import json
import sqlite3
import struct
import tempfile
import unittest
from contextlib import closing
from math import pi
from pathlib import Path
from unittest.mock import patch

from engine.casc.archive import build
from engine.inspection.world_index import (
    INDEX,
    VERSION,
    load_sql,
    records,
    refresh_client,
)
from engine.inspection.world_population import (
    actor_packet,
    jobs_for,
    local,
    population,
    outdoor_cell,
)


class WorldIndexTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)

    def table(self, name, fields, values):
        q = chr(96)
        columns = ", ".join(q + field + q for field in fields.split())
        (self.path / (name + ".sql")).write_text(
            f"INSERT INTO {q}{name}{q} ({columns}) VALUES\n{values};\n"
            "DROP TABLE spawn;\n",
            encoding="utf8",
        )

    def test_azerothcore(self):
        self.table(
            "creature",
            "guid id1 map position_x position_y position_z orientation equipment_id movementtype phaseMask",
            "(4,8,43,-13,5,2,0,-1,2,1),(5,8,43,-12,6,3,0,0,0,2),(6,8,43,-12,6,3,0,0,0,1)",
        )
        self.table("game_event_creature", "eventEntry guid", "(1,6)")
        self.table("creature_template", "entry name", r"(8,'Guard, (Dun Morogh)')")
        self.table("creature_template_locale", "entry locale name", "(8,'zhCN','守卫')")
        self.table(
            "creature_template_model",
            "CreatureID Idx CreatureDisplayID DisplayScale Probability",
            "(8,0,45,1.5,1)",
        )
        self.table(
            "creature_equip_template", "CreatureID ID ItemID1 ItemID2", "(8,2,10,20)"
        )
        self.table("creature_addon", "guid path_id", "(4,299)")
        self.table(
            "waypoint_data",
            "id point position_x position_y position_z delay move_type",
            "(299,2,-13,5,2,1000,1),\n(299,1,-12,5,2,0,0)",
        )
        with closing(sqlite3.connect(":memory:")) as db:
            db.row_factory = sqlite3.Row
            load_sql(db, self.path)
            db.executescript(
                "CREATE TABLE appearance(id,fid,scale); INSERT INTO appearance VALUES(45,77,1);"
            )
            loc = dict(
                map=43,
                x=0,
                y=0,
                z=0,
                yaw=pi,
                scale=1,
                x0=-100,
                x1=100,
                y0=-100,
                y1=100,
                z0=-10,
                z1=10,
            )
            (job,) = jobs_for(db, loc)
            self.assertEqual(
                (job["kind"], job["zh"], job["scale"]), ("db.45.8.2", "守卫", 1.5)
            )
            self.assertEqual(job["origin"], [13, -5, 2])
            self.assertEqual(job["path"][0][:3], [12, -5, 2])
            self.assertEqual(job["path"][1][3:5], [1000, 1])
            self.assertEqual(job["en"], "Guard, (Dun Morogh)")

    def test_legacy_template_and_override(self):
        self.table(
            "creature",
            "guid id map position_x position_y position_z orientation modelid spawndist",
            "(8,5,0,1,2,3,0,99,4)",
        )
        self.table(
            "creature_template",
            "entry name modelid1 modelid2",
            r"(5,'Smith\'s assistant',7,9)",
        )
        with closing(sqlite3.connect(":memory:")) as db:
            load_sql(db, self.path)
            self.assertEqual(
                db.execute("SELECT display,wander FROM spawn").fetchone(), (99, 4)
            )
            self.assertEqual(
                db.execute("SELECT name FROM template").fetchone()[0],
                "Smith's assistant",
            )
            self.assertEqual(
                db.execute("SELECT display FROM model ORDER BY idx").fetchall(),
                [(7,), (9,)],
            )

    def test_game_cells(self):
        self.table(
            "creature",
            "guid id map position_x position_y position_z orientation spawntimesecs",
            "(1,8,0,-9460,60,57,0,90),(2,8,0,-9461,60,57,0,85),(3,8,1,-9460,60,57,0,90)",
        )
        self.table(
            "creature_template",
            "entry name modelid1 type faction minlevel maxlevel npcflag",
            "(8,'Forest Wolf',45,1,38,5,7,0)",
        )
        path = self.path / "test.sqlite3"
        self.assertEqual(outdoor_cell(0, 0, path), [])
        with closing(sqlite3.connect(path)) as db:
            load_sql(db, self.path)
            db.executescript(f"""
                PRAGMA user_version={VERSION};
                CREATE TABLE appearance(id,fid,scale);
                INSERT INTO appearance VALUES(45,77,1);
                CREATE TABLE client(build);
            """)
            db.execute("INSERT INTO client VALUES(?)", (build,))
            db.commit()
            (job,) = outdoor_cell(0, 0, path)
            self.assertEqual(job["origin"], [0, 0, 2])
            self.assertEqual(
                [
                    job[k]
                    for k in ("guid", "faction", "minlevel", "maxlevel", "respawn")
                ],
                [1, 38, 5, 7, 90],
            )
            self.assertEqual([j["guid"] for j in outdoor_cell(-1, 0, path)], [2])
            self.assertEqual(outdoor_cell(0, -1, path), [])
            self.assertEqual(
                [j["guid"] for j in outdoor_cell(0, 0, path, map_id=1)], [3]
            )
            self.assertEqual(outdoor_cell(0, 0, path, map_id=530), [])
            for col in ("minlevel", "maxlevel", "npcflag"):
                db.execute("ALTER TABLE template DROP COLUMN " + col)
            db.execute("ALTER TABLE spawn DROP COLUMN respawn")
            db.commit()
            (old,) = outdoor_cell(0, 0, path)
            self.assertEqual(old["respawn"], 0)
            self.assertEqual(old["kind"], job["kind"])
            db.execute("UPDATE client SET build='stale'")
            db.commit()
            self.assertEqual(outdoor_cell(0, 0, path), [])

    def test_failed_client_refresh_is_atomic(self):
        path = self.path / "world.sqlite3"
        with closing(sqlite3.connect(path)) as db:
            db.execute(f"PRAGMA user_version={VERSION}")
            for table in (
                "client",
                "placement",
                "appearance",
                "npc",
                "component",
                "spawn",
            ):
                db.execute(f"CREATE TABLE {table}(value)")
            db.execute("INSERT INTO spawn VALUES(123)")
            db.commit()
        original = path.read_bytes()
        with patch(
            "engine.inspection.world_data.resolve", side_effect=ValueError("bad layout")
        ):
            with self.assertRaisesRegex(ValueError, "bad layout"):
                refresh_client(path)
        self.assertEqual(path.read_bytes(), original)

    def test_transform_and_fallback(self):
        self.assertEqual(
            local(dict(x=1, y=2, z=3, scale=2, yaw=pi / 2), 1, 6, 9), [2, 0, 3]
        )
        path = self.path / "old.sqlite3"
        self.assertEqual(population(1, path), {"jobs": []})
        path.write_bytes(b"older version")
        self.assertTrue(population(1, path)["stale"])
        self.table("bad", "id name", "(1)")
        with self.assertRaises(ValueError):
            list(records(self.path, "bad"))


@unittest.skipUnless(INDEX.is_file(), "optional local world index")
class ResidentHeadTests(unittest.TestCase):
    def test_ironforge_and_inn_heads(self):
        city = population(113992)["jobs"]
        inn = population(106851)["jobs"]
        # Dinita, Lieutenant Rotimer, two different helmeted guards and
        # two human inn residents. Alternate faces on the same body.
        known = {j["display"]: j["kind"] for j in city + inn}
        if not {6588, 13850, 3524, 3525, 1291, 1296}.issubset(known):
            self.skipTest("different world snapshot")
        seen = {}
        for display in (6588, 13850, 3524, 3525, 1291, 1296, 13850):
            with self.subTest(display=display):
                packet = actor_packet(known[display])
                size = struct.unpack_from("<I", packet)[0]
                data = json.loads(packet[4 : 4 + size])
                actor = data["actor"]
                groups = {part[4]["geoset"] for part in actor["parts"]}
                tex = {
                    fx["textureType"]: str(data["textures"][i]).split("-")[-1]
                    for i, _, _, _, fx in actor["parts"]
                }
                self.assertNotIn(3201, groups)
                self.assertTrue(groups.intersection({3202, 3203, 3204}))
                self.assertNotEqual(tex[1], tex[19])
                self.assertNotEqual(tex[1], tex[6])
                self.assertEqual(seen.setdefault(display, (groups, tex)), (groups, tex))
                if display in (3524, 3525):
                    self.assertIn(11, [piece[3] for piece in actor["gear"]])
        self.assertNotEqual(seen[3524], seen[3525])


if __name__ == "__main__":
    unittest.main()
