"""Resolve numeric references locally while building the optional world index."""

from collections import defaultdict
from math import radians, isfinite
import struct

from engine.casc.archive import build, chunks, read
from engine.inspection.creature_skins import displays, models, rows

MISSING = (ValueError, KeyError, OSError, IndexError, NotImplementedError, struct.error)
CENTER = 51200 / 3


def placements(db):
    # Global WDT placements use zero origin. ADTs use a 32-tile offset.
    maps = {i for (i,) in db.execute("SELECT DISTINCT map FROM spawn")}
    for mid, wdt in rows(1349477, 0xD43AFAC3, {21: (5, 0)}):
        if mid not in maps or not wdt:
            continue
        try:
            world = dict(chunks(read(wdt)))
        except MISSING:
            continue
        sources = {
            v[1] for v in struct.iter_unpack("<8I", world.get("MAID", b"")) if v[1]
        }
        if world.get("MODF"):
            sources.add(0)
        seen = set()
        for source in sorted(sources):
            try:
                data = dict(chunks(read(source))) if source else world
                for (
                    fid,
                    uid,
                    a,
                    b,
                    d,
                    rx,
                    ry,
                    rz,
                    x0,
                    y0,
                    z0,
                    x1,
                    y1,
                    z1,
                    flags,
                    layout,
                    _,
                    scale,
                ) in struct.iter_unpack("<II12f4H", data.get("MODF", b"")):
                    if not fid or (uid, fid) in seen or abs(rx) + abs(rz) > 0.05:
                        continue
                    seen.add((uid, fid))
                    origin = CENTER if source else 0
                    yield (
                        fid,
                        mid,
                        uid,
                        origin - d,
                        origin - a,
                        b,
                        radians(ry + 180),
                        scale / 1024 if scale and flags & 4 else 1,
                        origin - z1,
                        origin - z0,
                        origin - x1,
                        origin - x0,
                        y0,
                        y1,
                        layout,
                    )
            except MISSING:
                continue


def real(v):
    value = struct.unpack("<f", struct.pack("<I", v))[0]
    return value if isfinite(value) and 0.01 < value < 30 else 1


def resolve(db):
    db.executescript("""
    CREATE TABLE client(build TEXT);
    CREATE TABLE placement(fid INT,map INT,uid INT,x REAL,y REAL,z REAL,yaw REAL,scale REAL,x0 REAL,x1 REAL,y0 REAL,y1 REAL,z0 REAL,z1 REAL,layout INT);
    CREATE TABLE appearance(id INTEGER PRIMARY KEY,fid INT,scale REAL,npc INT,t1 INT,t2 INT,t3 INT,t4 INT);
    CREATE TABLE npc(id INTEGER PRIMARY KEY,race INT,sex INT,skin INT,head INT,shoulder INT);
    CREATE TABLE component(display INT,side INT,race INT,sex INT,mid INT,tex INT);
    """)
    db.execute("INSERT INTO client VALUES(?)", (build,))
    db.executemany(
        "INSERT INTO placement VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", placements(db)
    )
    db.execute("CREATE INDEX building ON placement(fid)")
    ids = {
        i
        for (i,) in db.execute(
            "SELECT display FROM model UNION SELECT display FROM spawn"
        )
    }
    files = dict(models())
    extras = set()
    for display, model, scale, extra, *tx in displays(scale=True, extra=True):
        if display not in ids or not files.get(model):
            continue
        if extra:
            extras.add(extra)
        db.execute(
            "INSERT INTO appearance VALUES(?,?,?,?,?,?,?,?)",
            (display, files[model], real(scale), extra, *tx),
        )
    skins = {}
    for key, race, sex, _, sd, hd in rows(
        1264997,
        0x4D9FE25C,
        {0: (5, 0), 1: (3, 0), 2: (5, 0), 3: (3, 0), 5: (5, 0), 6: (5, 0)},
    ):
        if key in extras:
            skins[key] = (race, sex, hd or sd)
    armor = defaultdict(dict)
    for _, display, slot, npc in rows(
        1340661, 0xC2057F5B, {0: (5, 0), 1: (3, 0)}, parent=True, parent_ids=extras
    ):
        if slot in (0, 1):
            armor[npc][slot] = display
    # Old item_template.displayid is a fallback, retail ItemID is preferred.
    items = {
        i for row in db.execute("SELECT main,off,ranged FROM equip") for i in row if i
    }
    base = {}
    for _, item, modifier, appearance in rows(
        982457, 0x03A6C979, {0: (5, 0), 1: (5, 0), 2: (3, 0), 3: (5, 0)}
    ):
        if item in items and not modifier:
            base[item] = appearance
    wanted = set(base.values())
    looks = {
        i: d
        for i, d, _ in rows(982462, 0x481C4281, {1: (5, 0), 2: (5, 0)})
        if i in wanted and d
    }
    for item, key in base.items():
        if key in looks:
            db.execute(
                "INSERT INTO item VALUES(?,?,0) ON CONFLICT(id) DO UPDATE SET display=excluded.display",
                (item, looks[key]),
            )
    for item, slot in rows(841626, 0x9A2A4834, {3: (3, 0)}):
        if item in items:
            db.execute("UPDATE item SET slot=? WHERE id=?", (slot, item))
    wanted = {i for (i,) in db.execute("SELECT display FROM item")}
    wanted.update(d for parts in armor.values() for d in parts.values())
    pieces = []
    for display, m1, m2, t1, t2, k1, k2 in rows(
        1266429, 0x9F3AB8A9, {10: (4, 2), 11: (4, 2), 12: (4, 2)}
    ):
        if display in wanted:
            for side, (m, t, k) in enumerate(((m1, t1, k1), (m2, t2, k2))):
                if m and k != 1:
                    pieces.append((display, side, m, t))
    texture_ids = {r[2] for r in skins.values()} | {p[3] for p in pieces}
    textures = {
        res: file
        for file, usage, res in rows(
            982459,
            0xBD7C74C2,
            {0: (5, 0), 1: (1, 0)},
            parent=True,
            parent_ids=texture_ids - {0},
        )
        if not usage
    }
    for key, (race, sex, resource) in skins.items():
        gear = armor.get(key, {})
        db.execute(
            "INSERT INTO npc VALUES(?,?,?,?,?,?)",
            (key, race, sex, textures.get(resource, 0), gear.get(0, 0), gear.get(1, 0)),
        )
    wanted = {p[2] for p in pieces}
    models_by_resource = defaultdict(list)
    for file, res in rows(1337833, 0x2AE4E788, {1: (5, 0), 4: (1, 0)}):
        if res in wanted:
            models_by_resource[res].append(file)
    variants = {
        file: (race, sex, side)
        for file, sex, _, race, side in rows(
            1349053, 0xAD90D87A, {0: (3, 0), 1: (3, 0), 2: (3, 0), 3: (5, 0)}
        )
    }
    for display, side, m, t in pieces:
        for fid in models_by_resource[m]:
            race, sex, s = variants.get(fid, (0, 2, 3))
            if s in (side, 3):
                db.execute(
                    "INSERT INTO component VALUES(?,?,?,?,?,?)",
                    (display, side, race, sex, fid, textures.get(t, 0)),
                )
    db.execute("CREATE INDEX component_id ON component(display,side)")
