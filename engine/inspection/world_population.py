"""Read-only game and WMO population queries. The world index is always optional."""

from collections import OrderedDict
from contextlib import contextmanager
from functools import lru_cache
from math import cos, sin, tau
import re
import sqlite3
import struct

from engine.assets import prepare as p
from engine.casc.archive import build, chunks, index, read
from engine.inspection.world_index import INDEX, VERSION
from engine.inspection.mount_customization import resolve_extras


MAX_SPAWNS = 1024
MAX_POINTS = 4096


@contextmanager
def connect(path=INDEX):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA cache_size=-2048")
        if (
            db.execute("PRAGMA user_version").fetchone()[0] != VERSION
            or db.execute("SELECT build FROM client").fetchone()[0] != build
        ):
            raise ValueError("Rebuild the local world index")
        yield db
    finally:
        db.close()


def local(loc, x, y, z):
    dx = x - loc["x"]
    dy = y - loc["y"]
    a = loc["yaw"]
    s = loc["scale"]
    return [
        round((dx * cos(a) + dy * sin(a)) / s, 3),
        round((dy * cos(a) - dx * sin(a)) / s, 3),
        round((z - loc["z"]) / s, 3),
    ]


def jobs_for(db, loc, *, outdoor=False):
    actors = db.execute(
        """
        SELECT s.*,t.*,
               coalesce(a.path,b.path,0) AS route
        FROM spawn s JOIN template t USING(entry)
        LEFT JOIN addon a ON a.guid=s.guid LEFT JOIN addon b ON b.guid=-s.entry
        WHERE s.map=:map AND s.x BETWEEN :x0 AND :x1 AND s.y BETWEEN :y0 AND :y1 AND s.z BETWEEN :z0 AND :z1
        ORDER BY s.motion=2 DESC, s.guid LIMIT 2048
    """,
        dict(loc),
    )
    jobs = []
    budget = 1024 if outdoor else MAX_POINTS
    for row in actors:
        if outdoor and (row["x"] >= loc["x1"] or row["y"] >= loc["y1"]):
            continue
        entry = row["entry"]
        if row["type"] == 11 or row["name"].startswith(("Invisible", "[DND]")):
            continue
        display = row["display"]
        factor = 1
        if not display:
            choices = db.execute(
                "SELECT * FROM model WHERE entry=? AND display>0 ORDER BY idx", (entry,)
            ).fetchall()
            if not choices:
                continue
            # A stable weighted choice avoids changing a guard's face on every load.
            ticket = (
                ((row["guid"] * 2654435761) % 2**32)
                / 2**32
                * sum(max(0, m["weight"]) for m in choices)
            )
            for m in choices:
                ticket -= max(0, m["weight"])
                if ticket <= 0:
                    break
            display = m["display"]
            factor = m["scale"] or 1
        appearance = db.execute(
            "SELECT * FROM appearance WHERE id=?", (display,)
        ).fetchone()
        if not appearance:
            continue
        gear = row["gear"]
        if gear < 0:
            keys = db.execute(
                "SELECT id FROM equip WHERE entry=? ORDER BY id", (entry,)
            ).fetchall()
            gear = keys[row["guid"] % len(keys)][0] if keys else 0
        path = []
        if row["motion"] == 2 and row["route"] and budget:
            for point in db.execute(
                "SELECT * FROM waypoint WHERE path=? ORDER BY point LIMIT ?",
                (row["route"], min(64 if outdoor else 256, budget)),
            ):
                pos = local(loc, point["x"], point["y"], point["z"])
                face = point["yaw"]
                path.append(
                    [
                        *pos,
                        point["delay"],
                        point["mode"],
                        round((face - loc["yaw"]) % tau, 4) if face else None,
                    ]
                )
            budget -= len(path)
        origin = local(loc, row["x"], row["y"], row["z"])
        jobs.append(
            dict(
                guid=row["guid"],
                entry=entry,
                display=display,
                gear=gear,
                model=appearance["fid"],
                kind=f"db.{display}.{entry if gear else 0}.{gear}",
                en=row["name"],
                zh=row["zh"] or row["name"],
                type=row["type"],
                facing=round((row["yaw"] - loc["yaw"]) % tau, 4),
                scale=round(
                    (row["scale"] or 1) * factor * appearance["scale"] / loc["scale"], 4
                ),
                speed=round(2.5 * (row["speed"] or 1) / loc["scale"], 3),
                origin=origin,
                path=path,
                route=row["route"] if path else 0,
                wander=row["wander"] / loc["scale"] if row["motion"] == 1 else 0,
            )
        )
        if outdoor:
            # Older v1 indexes predate these optional gameplay columns.
            values = dict(row)
            jobs[-1].update(
                {
                    key: int(values.get(key) or 0) if values.get(key) != "NULL" else 0
                    for key in ("faction", "minlevel", "maxlevel", "npcflag", "respawn")
                }
            )
        if len(jobs) >= (192 if outdoor else MAX_SPAWNS):
            break
    return jobs


def game_index_ready(path=INDEX):
    if not path.is_file():
        return False
    try:
        with connect(path) as db:
            db.execute("SELECT guid FROM spawn LIMIT 1")
            return True
    except (sqlite3.Error, ValueError, TypeError):
        return False


CELL = 128


@lru_cache(maxsize=1)
def _indexed_maps(stamp):
    from engine.inspection.creature_skins import rows

    with connect() as db:
        maps = {row[0] for row in db.execute("SELECT DISTINCT map FROM spawn")}
    return {
        wdt: mid
        for mid, wdt in rows(1349477, 0xD43AFAC3, {21: (5, 0)})
        if wdt and mid in maps
    }


def outdoor_map(wdt):
    try:
        return _indexed_maps(INDEX.stat().st_mtime_ns).get(wdt)
    except (
        sqlite3.Error,
        OSError,
        KeyError,
        ValueError,
        TypeError,
        NotImplementedError,
        struct.error,
    ):
        return None


def outdoor_cell(i, j, path=INDEX, *, map_id=None):
    """Both ADT renderers use the same world origin. Keep the game's smaller bounds."""
    if not path.is_file() or abs(i) > 220 or abs(j) > 220:
        return []
    if map_id is None:
        if not (-23 <= i <= 13 and -20 <= j <= 20):
            return []
        map_id = 0
    x, y, z = map(float, p.origin)
    x0, y0 = x + i * CELL, y + j * CELL
    loc = dict(
        map=map_id,
        x=x,
        y=y,
        z=z,
        scale=1,
        yaw=0,
        x0=x0,
        x1=x0 + CELL,
        y0=y0,
        y1=y0 + CELL,
        z0=-4096,
        z1=4096,
    )
    try:
        with connect(path) as db:
            return jobs_for(db, loc, outdoor=True)
    except (sqlite3.Error, ValueError, TypeError, OverflowError):
        return []


def population(fid, path=INDEX):
    if not path.is_file():
        return dict(jobs=[])
    try:
        with connect(path) as db:
            # One model may stand in many places. Never superpose spawns from
            # different villages. Prefer the original inn, otherwise the busiest.
            locations = db.execute(
                """
               SELECT *, (SELECT count(*) FROM spawn s WHERE s.map=p.map AND
                 s.x BETWEEN p.x0 AND p.x1 AND s.y BETWEEN p.y0 AND p.y1 AND s.z BETWEEN p.z0 AND p.z1) AS n
               FROM placement p WHERE fid=? ORDER BY ((fid=106851 AND uid=71414) OR (fid=106747 AND uid=28659)) DESC, n DESC,map,uid LIMIT 4
            """,
                (fid,),
            )
            for loc in locations:
                if loc["n"] and (jobs := jobs_for(db, loc)):
                    return dict(map=loc["map"], uid=loc["uid"], jobs=jobs)
    except (sqlite3.Error, ValueError, TypeError, OverflowError):
        return dict(jobs=[], stale=True)
    return dict(jobs=[])


def recipe(db, kind):
    if not re.fullmatch(r"db[.]\d{1,9}[.]\d{1,9}[.]\d{1,4}", kind):
        raise KeyError(kind)
    display, entry, gear = map(int, kind.split(".")[1:])
    row = db.execute(
        "SELECT a.*,n.race,n.sex,n.skin,n.head,n.shoulder FROM appearance a LEFT JOIN npc n ON n.id=a.npc WHERE a.id=?",
        (display,),
    ).fetchone()
    if not row:
        raise KeyError(kind)
    items = db.execute(
        "SELECT main,off,ranged FROM equip WHERE entry=? AND id=?", (entry, gear)
    ).fetchone()
    pieces = []

    def attach(display, slot, side=0):
        component = db.execute(
            """SELECT mid,tex FROM component WHERE display=? AND side=? AND
        race IN (0,?) AND sex IN (2,3,?) ORDER BY race DESC,sex,mid LIMIT 1""",
            (display, side, row["race"], row["sex"]),
        ).fetchone()
        if component:
            pieces.append((slot, *component))

    if row["head"]:
        attach(row["head"], 11)
    if row["shoulder"]:
        attach(row["shoulder"], 6)
        attach(row["shoulder"], 5, 1)
    if items:
        for hand, item in enumerate((items[0] or items[2], items[1])):
            if not item:
                continue
            ref = db.execute(
                "SELECT display,slot FROM item WHERE id=?", (item,)
            ).fetchone()
            if ref:
                attach(ref[0], 0 if ref[1] == 14 else hand + 1)
    return row, pieces


@lru_cache(maxsize=1)
def _head_choices(index_stamp):
    # Existing local world indexes already contain CreatureDisplayInfoExtra
    # IDs. Resolve their options once per index, without a rebuild or export.
    with connect() as db:
        ids = {r[0] for r in db.execute("SELECT id FROM npc")}
    try:
        resolved = resolve_extras(ids)
    except (
        ValueError,
        KeyError,
        OSError,
        IndexError,
        NotImplementedError,
        struct.error,
    ):
        return {}
    return {
        extra: (
            tuple(value["geosets"] or ()),
            tuple(
                (slot, tex)
                for slot, tex in value["textures"].items()
                if slot in (6, 8, 10, 19, 20)
            ),
        )
        for extra, value in resolved.items()
    }


def available(fid):
    try:
        index.locate(fid)
        return True
    except KeyError:
        return False


def npc_appearance(record):
    skins = {11 + i: record[f"t{i + 1}"] for i in range(4) if record[f"t{i + 1}"]}
    if not record["race"]:
        return skins, None
    if not record["skin"]:
        raise ValueError("No public baked NPC skin")
    # The baked atlas already contains skin, face and clothing. It is NOT
    # a hair or iris texture. Those layers use independent UV layouts.
    skins.update({1: record["skin"], 2: 137367})
    choices, materials = _head_choices(INDEX.stat().st_mtime_ns).get(
        record["npc"], ((), ())
    )
    skins.update((slot, tex) for slot, tex in materials if available(tex))
    # HD 3201 is the cut-down neck, 3202 includes the face. The latter
    # is also needed under helmets. Zero variants turn off optional parts.
    # 17xx adds a magical eye glow. Only enable it on explicit choices.
    groups = {0, 401, 501, 702, 1301, 1802, 2001, 2201, 2301, 3202, 3301, 5101}
    for group in {gid // 100 for gid in choices}:
        if group in (0, 1, 2, 3, 7, 16, 17, 24, 32, 34, 35, 36, 37, 39, 40, 41, 51):
            selected = {gid for gid in choices if gid // 100 == group and gid % 100}
            if group == 32 and not selected:
                continue
            if group:
                groups = {gid for gid in groups if gid // 100 != group}
            groups.update(selected)
    return skins, frozenset(groups)


# The same HD skeleton and vertex data occur under hundreds of baked
# appearances. Cache only converted bodies, not decompressed source files.
_bodies = OrderedDict()


def base_model(record, combat=False):
    fid = record["fid"]
    skins, geosets = npc_appearance(record)
    # Only the baked body atlas can be swapped on a cache hit. Different
    # beards, hair meshes and eye materials must not leak between NPCs.
    key = (
        fid,
        combat,
        geosets,
        tuple(sorted((k, v) for k, v in skins.items() if k != 1)),
    )
    if key in _bodies:
        _bodies.move_to_end(key)
        actor, sockets, blob, slots, base = _bodies[key]
        p.blob.extend(blob)
        for tex, slot in slots.items():
            if base:
                if tex == base:
                    tex = record["skin"]
                elif tex == f"opaque-{base}":
                    tex = f"opaque-{record['skin']}"
                elif tex == f"mask-{base}":
                    tex = f"mask-{record['skin']}"
            p.textures[tex] = slot
        return actor.copy(), sockets
    parts = dict(chunks(read(fid), False))
    m = parts["MD21"]
    sk = dict(chunks(read(p.u(parts["SKID"])), False)) if parts.get("SKID") else None
    src = sk or parts
    seq = src["SKS1"] if sk else m
    count, offset = p.pair(seq, 8 if sk else 28)
    selected = {}
    for j in range(count):
        action, variant, duration, _, flags = struct.unpack_from(
            "<HHIfI", seq, offset + j * 64
        )
        if (
            not variant
            and duration
            and flags & 32
            and not flags & 64
            and (
                action in (0, 4, 5, 60, 66, 67)
                or combat
                and action in (1, 8, 9, 16, 17, 25, 26, 53)
            )
        ):
            selected[j] = 0
    if sk:
        parts["SKS1"] = sk["SKS1"]
    actor = p.model(
        fid,
        skins or {-1: 1},
        preview=selected,
        geosets=geosets,
        skeleton_override=sk,
        model_parts=parts,
    )
    if not actor["parts"] or 0 not in actor["clips"]:
        raise ValueError("Missing NPC mesh or idle animation")
    p.bind_effects(actor, parts, skins, selected)
    att, base = (sk["SKA1"], 0) if sk and "SKA1" in sk else (m, 240)
    n, at = p.pair(att, base)
    sockets = dict(struct.unpack_from("<IH", att, at + i * 40) for i in range(n))

    if len(p.blob) < 2 * 1024**2:
        _bodies[key] = (
            actor,
            sockets,
            bytes(p.blob),
            p.textures.copy(),
            record["skin"],
        )
        if len(_bodies) > 8:
            _bodies.popitem(last=False)
    return actor.copy(), sockets


def actor_packet(kind, *, combat=False, texture_keys=None):
    with connect() as db:
        record, gear = recipe(db, kind)
    fid = record["fid"]
    with p.pack_lock:
        try:
            actor, sockets = base_model(record, combat)
            for slot, mid, tex in gear:
                if sockets.get(slot, 9999) >= len(actor["bones"]):
                    continue
                try:
                    piece = p.model(mid, {2: tex} if tex else {}, equipment=True)
                except (
                    ValueError,
                    KeyError,
                    OSError,
                    IndexError,
                    NotImplementedError,
                    struct.error,
                ):
                    continue
                if piece["parts"]:
                    actor.setdefault("gear", []).append(
                        [sockets[slot], piece, 1, slot, str(mid)]
                    )
            if texture_keys is not None:
                texture_keys.update(map(str, p.textures))
            return p.model_packet(dict(actor=actor, model=fid))
        finally:
            p.blob.clear()
            p.textures.clear()


def placement(fid, offset=None):
    if INDEX.is_file():
        try:
            with connect() as db:
                row = db.execute(
                    """SELECT map,x,y,z,yaw,scale FROM placement WHERE fid=?
                    ORDER BY ((fid=106851 AND uid=71414) OR (fid=106747 AND uid=28659)) DESC,map,uid LIMIT 1""",
                    (fid,),
                ).fetchone()
                if row:
                    mid, x, y, z, angle, scale = row
                    a, b, c = offset or (0, 0, 0)
                    return mid, (
                        x + scale * (a * cos(angle) - b * sin(angle)),
                        y + scale * (a * sin(angle) + b * cos(angle)),
                        z + c * scale,
                    )
        except (sqlite3.Error, ValueError, TypeError):
            pass
    return 0, (0.0, 0.0, 0.0)
