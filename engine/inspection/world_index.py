"""Optional offline importer. Read world dump rows as data, never execute SQL."""

import argparse
import csv
from pathlib import Path
import re
import sqlite3
import tempfile
import time

from engine import ROOT

INDEX = ROOT / ".cache" / "world.sqlite3"
REVISION = "21969f5dbd69bb5688e2d93a717439c9609eadb7"
VERSION = 1
TABLES = (
    "creature",
    "creature_template",
    "creature_template_model",
    "creature_template_locale",
    "creature_addon",
    "creature_template_addon",
    "creature_equip_template",
    "waypoint_data",
    "game_event_creature",
    "item_template",
)

# A MySQL dump can put one tuple per line or many on the same line.
# Commas, parentheses and apostrophes inside a quoted field are data.
TUPLE = re.compile(r"\(((?:[^()'\\]|\\.|'(?:[^'\\]|\\.|'')*')*)\)")
INSERT = re.compile(
    r"INSERT INTO `(\w+)`\s*(?:\(([^)]*)\)\s*)?VALUES\s*",
    re.I,
)


def records(directory, table, required=()):
    path = directory / (table + ".sql")
    if not path.exists() and not required:
        return
    columns = []
    reading = False
    count = 0
    with path.open(encoding="utf-8-sig") as stream:
        for line in stream:
            line = line.strip()
            if not reading:
                if line.startswith("`"):
                    columns.append(line.split("`")[1].lower())
                    continue
                match = INSERT.match(line)
                if not match or match[1].lower() != table:
                    continue
                fields = (
                    [x.strip().strip("`").lower() for x in match[2].split(",")]
                    if match[2]
                    else columns
                )
                for key in required:
                    if not any(k in fields for k in key.split("|")):
                        raise ValueError(f"{table}: missing {key}")
                reading = True
                line = line[match.end() :]
            if not line:
                continue
            cursor = 0
            for row in TUPLE.finditer(line):
                if line[cursor : row.start()].strip(" ,"):
                    raise ValueError(f"{table}: unsupported tuple near {count}")
                values = next(
                    csv.reader(
                        [row[1]], quotechar="'", escapechar="\\", skipinitialspace=True
                    )
                )
                if len(fields) != len(values):
                    raise ValueError(f"{table}: columns differ at row {count}")
                yield dict(zip(fields, values))
                count += 1
                cursor = row.end()
            if line[cursor:].strip(" ,;"):
                raise ValueError(f"{table}: malformed INSERT")
            reading = not line.endswith(";")
    if reading or (required and not count):
        raise ValueError(f"{table}: incomplete world table")


def load_sql(db, directory):
    db.executescript("""
    CREATE TABLE spawn(guid INTEGER PRIMARY KEY,entry INT,map INT,x REAL,y REAL,z REAL,yaw REAL,gear INT,display INT,motion INT,wander REAL,respawn INT);
    CREATE TABLE template(entry INTEGER PRIMARY KEY,name TEXT,zh TEXT,type INT,faction INT,speed REAL,scale REAL,minlevel INT,maxlevel INT,npcflag INT);
    CREATE TABLE model(entry INT,idx INT,display INT,scale REAL,weight REAL,PRIMARY KEY(entry,idx)) WITHOUT ROWID;
    CREATE TABLE addon(guid INTEGER PRIMARY KEY,path INT);
    CREATE TABLE equip(entry INT,id INT,main INT,off INT,ranged INT,PRIMARY KEY(entry,id)) WITHOUT ROWID;
    CREATE TABLE waypoint(path INT,point INT,x REAL,y REAL,z REAL,yaw REAL,delay INT,mode INT,PRIMARY KEY(path,point)) WITHOUT ROWID;
    CREATE TABLE item(id INTEGER PRIMARY KEY,display INT,slot INT);
    """)
    events = {
        r["guid"]
        for r in records(directory, "game_event_creature")
        if int(r["evententry"]) > 0
    }

    def spawns():
        for r in records(
            directory,
            "creature",
            (
                "guid",
                "id1|id",
                "map",
                "position_x",
                "position_y",
                "position_z",
                "orientation",
            ),
        ):
            if (
                r["guid"] in events
                or not int(r.get("spawnmask", 1)) & 1
                or not int(r.get("phasemask", 1)) & 1
            ):
                continue
            yield (
                r["guid"],
                r.get("id1", r.get("id")),
                r["map"],
                r["position_x"],
                r["position_y"],
                r["position_z"],
                r["orientation"],
                0 if r.get("equipment_id") in (None, "NULL") else r["equipment_id"],
                0 if r.get("modelid") in (None, "NULL") else r["modelid"],
                r.get("movementtype", 0),
                r.get("wander_distance", r.get("spawndist", 0)),
                r.get("spawntimesecs", 0),
            )

    db.executemany("INSERT INTO spawn VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", spawns())
    db.execute("CREATE INDEX area ON spawn(map,x,y)")
    for r in records(directory, "creature_template", ("entry", "name")):
        if int(r.get("flags_extra", 0)) & 128:
            continue  # server-side trigger
        db.execute(
            "INSERT INTO template VALUES(?,?,NULL,?,?,?,?,?,?,?)",
            (
                r["entry"],
                r["name"],
                r.get("type", 0),
                r.get("faction", 0),
                r.get("speed_walk", 1),
                r.get("scale", 1),
                r.get("minlevel", 0),
                r.get("maxlevel", 0),
                r.get("npcflag", 0),
            ),
        )
        for i in range(4):
            mid = r.get(f"modelid{i + 1}")
            if mid and mid not in ("0", "NULL"):
                db.execute("INSERT INTO model VALUES(?,?,?,1,1)", (r["entry"], i, mid))
    for r in records(directory, "creature_template_model"):
        db.execute(
            "INSERT OR REPLACE INTO model VALUES(?,?,?,?,?)",
            (
                r["creatureid"],
                r["idx"],
                r["creaturedisplayid"],
                r.get("displayscale", 1),
                r.get("probability", 1),
            ),
        )
    if not db.execute("SELECT 1 FROM model LIMIT 1").fetchone():
        raise ValueError("Missing creature_template_model or modelid1..4")
    for r in records(directory, "creature_template_locale"):
        if r["locale"] == "zhCN" and r["name"] not in ("NULL", ""):
            db.execute(
                "UPDATE template SET zh=? WHERE entry=?", (r["name"], r["entry"])
            )
    for table, key in (
        ("creature_addon", "guid"),
        ("creature_template_addon", "entry"),
    ):
        for r in records(directory, table):
            if r.get("path_id") not in (None, "NULL", "0"):
                db.execute(
                    "INSERT INTO addon VALUES(?,?)",
                    (int(r[key]) * (1 if key == "guid" else -1), r["path_id"]),
                )
    for r in records(directory, "creature_equip_template"):
        db.execute(
            "INSERT INTO equip VALUES(?,?,?,?,?)",
            (r["creatureid"], r["id"], *(r.get(f"itemid{i}", 0) for i in (1, 2, 3))),
        )
    for r in records(directory, "waypoint_data"):
        db.execute(
            "INSERT INTO waypoint VALUES(?,?,?,?,?,?,?,?)",
            (
                r["id"],
                r["point"],
                r["position_x"],
                r["position_y"],
                r["position_z"],
                None if r.get("orientation") in (None, "NULL") else r["orientation"],
                r["delay"],
                r.get("move_type", 0),
            ),
        )
    items = {
        i for row in db.execute("SELECT main,off,ranged FROM equip") for i in row if i
    }
    for r in records(directory, "item_template"):
        if int(r["entry"]) in items:
            db.execute(
                "INSERT INTO item VALUES(?,?,?)",
                (r["entry"], r["displayid"], r["inventorytype"]),
            )


def build_index(directory, target=INDEX):
    from engine.inspection.world_data import resolve

    start = time.monotonic()
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as scratch:
        path = Path(scratch) / "world.sqlite3"
        db = sqlite3.connect(path)
        try:
            db.execute("PRAGMA journal_mode=OFF")
            db.execute("PRAGMA cache_size=-8192")
            load_sql(db, directory)
            print("Parsed world tables", round(time.monotonic() - start, 2), flush=True)
            resolve(db)
            db.execute(f"PRAGMA user_version={VERSION}")
            db.commit()
        finally:
            db.close()
        path.replace(target)
    print(
        target,
        round(target.stat().st_size / 1048576, 1),
        "MiB",
        round(time.monotonic() - start, 2),
        "s",
    )


def refresh_client(target=INDEX):
    """Re-resolve client data offline, replacing the index only after success."""
    from contextlib import closing
    from engine.inspection.world_data import resolve

    with tempfile.TemporaryDirectory(dir=target.parent) as scratch:
        path = Path(scratch) / "world.sqlite3"
        with closing(sqlite3.connect(path)) as db:
            with closing(
                sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True)
            ) as source:
                if source.execute("PRAGMA user_version").fetchone()[0] != VERSION:
                    raise ValueError("Index schema changed. Reimport world SQL.")
                source.backup(db)
            db.executescript("""
                DROP TABLE client;
                DROP TABLE placement;
                DROP TABLE appearance;
                DROP TABLE npc;
                DROP TABLE component;
            """)
            resolve(db)
            if not db.execute("SELECT 1 FROM appearance LIMIT 1").fetchone():
                raise ValueError("Missing client appearance data")
            db.commit()
        path.replace(target)
    print("Updated client mappings", target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--sql", type=Path, help="Folder of individual world SQL table dumps"
    )
    group.add_argument(
        "--download",
        action="store_true",
        help="Fetch the pinned AzerothCore world snapshot",
    )
    group.add_argument(
        "--refresh-client",
        action="store_true",
        help="Update client mappings from CASC without downloading SQL",
    )
    args = parser.parse_args()
    if args.refresh_client:
        refresh_client()
        return
    if args.sql:
        build_index(args.sql)
        return
    import shutil
    import urllib.request

    with tempfile.TemporaryDirectory() as scratch:
        for table in TABLES:
            url = f"https://raw.githubusercontent.com/azerothcore/azerothcore-wotlk/{REVISION}/data/sql/base/db_world/{table}.sql"
            print("Reading", table, flush=True)
            with (
                urllib.request.urlopen(url, timeout=120) as response,
                (Path(scratch) / (table + ".sql")).open("wb") as out,
            ):
                shutil.copyfileobj(response, out)
        build_index(Path(scratch))


if __name__ == "__main__":
    main()
