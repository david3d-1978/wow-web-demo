"""Small local Light/LightData samples for both renderers, in game coordinates."""

from collections import defaultdict
from functools import lru_cache
import math
import json
import struct

from .creature_skins import rows
from .localized import optional
from engine.casc.archive import chunks, read
from engine.formats.blp import blp
from engine.formats.binary import pair, u


def number(bits):
    value = struct.unpack("<f", struct.pack("<I", bits))[0]
    return value if math.isfinite(value) else 0.0


def lights():
    for uid, xyz, inner, outer, mid, params in rows(
        1375579, 0x5F16BC84, {i: (0, 0) for i in range(5)}
    ):
        origin = struct.unpack("<3f", xyz.to_bytes(12, "little"))
        yield (
            uid,
            (
                mid,
                origin,
                number(inner),
                number(outer),
                params & 65535,
                (params >> 16) & 65535,
            ),
        )


def zones():
    points = defaultdict(list)
    for _, xy, order, parent in rows(
        1310256, 0xDE2377FB, {0: (0, 0), 1: (3, 0)}, parent=True
    ):
        points[parent].append((order, *struct.unpack("<ff", xy.to_bytes(8, "little"))))
    fields = {1: (5, 0), 2: (5, 0), 4: (3, 0), 5: (3, 0), 7: (3, 0)}
    for uid, mid, light, low, high, condition in rows(1310253, 0x94CE95E0, fields):
        poly = sorted(points[uid])
        if len(poly) < 3:
            continue
        xs, ys = zip(*[(x, y) for _, x, y in poly])
        bounds = (min(xs), min(ys), max(xs), max(ys))
        yield mid, (condition, uid, light, bounds, number(low), number(high), poly)


# The first ten entries keep the original explorer contract. Next come ten
# packed sky/fog colors, eight scalars and two discrete LUT FileDataIDs.
def tracks():
    fields = {
        0: (5, 0),
        1: (1, 0),
        2: (3, 0),
        **{i: (5, 0) for i in (*range(3, 15), 35, 36, 41)},
        **{i: (3, 0) for i in (21, 24, 25, 26, 30, 31, 37, 39, 40)},
        22: (1, 0),
        23: (1, 0),
        32: (2, 0),
        33: (2, 0),
        38: (2, 0),
    }
    columns = sorted(fields)
    for row in rows(1375580, 0x360DA016, fields):
        v = dict(zip(columns, row))
        tick = v[2] & 65535
        if tick >= 2880:
            continue
        yield (
            v[1],
            [
                tick,
                *(v[i] & 0xFFFFFF for i in (3, 4, 5, 6, 10, 35)),
                round(number(v[21]) / 36, 2),
                round(number(v[22]), 4),
                round(number(v[38]), 2),
                *(v[i] & 0xFFFFFF for i in (7, 8, 9, 11, 12, 13, 14, 36, 39, 41)),
                *(round(number(v[i]), 6) for i in (23, 24, 25, 26, 30, 31, 37, 40)),
                v[32],
                v[33],
            ],
        )


def skies():
    for uid, flags, fid, _ in rows(
        1308501, 0x9D4956FF, {1: (3, 0), 2: (5, 0), 3: (3, 0)}
    ):
        if fid > 0:
            yield uid, (fid, flags)


def parameters():
    boxes = dict(optional(skies))
    for uid, sky, amount in rows(1334669, 0xA7F31923, {3: (1, 0), 5: (3, 0)}):
        yield uid, (round(max(0, min(1, number(amount))), 4), boxes.get(sky))


def directories():
    for mid, wdt in rows(1349477, 0xD43AFAC3, {21: (5, 0)}):
        if wdt:
            yield wdt, mid


@lru_cache(maxsize=1)
def catalog():
    curves, regions = defaultdict(list), defaultdict(list)
    for pid, frame in optional(tracks):
        curves[pid].append(frame)
    for frames in curves.values():
        frames.sort()
    for mid, region in optional(zones):
        regions[mid].append(region)
    return (
        dict(optional(directories)),
        dict(optional(lights)),
        regions,
        dict(curves),
        dict(optional(parameters)),
    )


def inside(x, y, poly):
    _, a, b = poly[-1]
    result = False
    for _, c, d in poly:
        if (b > y) != (d > y) and x < (c - a) * (y - b) / (d - b) + a:
            result = not result
        a, b = c, d
    return result


def sample(fid, position=None, *, placement=None):
    maps, points, regions, curves, params = catalog()
    if position is None:
        mid, position = placement(fid) if placement else (0, (0, 0, 0))
    else:
        mid = maps.get(fid, 0)
    x, y, z = position
    if not all(math.isfinite(n) for n in position):
        raise ValueError("Invalid light position")
    # Prefer unconditional zones, then the earliest scenario phase. The
    # offline client has no quest state for evaluating PlayerConditionID.
    chosen = None
    if any(position):
        for condition, uid, key, (a, b, c, d), low, high, poly in regions.get(mid, ()):
            if (
                a <= x <= c
                and b <= y <= d
                and low <= z <= high
                and key in points
                and inside(x, y, poly)
            ):
                score = (bool(condition), (c - a) * (d - b), uid, key)
                if not chosen or score < chosen:
                    chosen = score
    base = None
    closest = None
    for uid, (area, origin, inner, outer, clear, cloud) in points.items():
        if area != mid or clear not in curves:
            continue
        if not any(origin):
            base = uid
        elif outer > 0 and (distance := math.dist(position, origin)) < outer:
            ratio = max(0.0, distance - inner) / max(0.01, outer - inner)
            score = (ratio, outer, uid)
            if not closest or score < closest:
                closest = score
    main = chosen[-1] if chosen else base or 1

    def profile(uid):
        if uid not in points:
            return None
        clear, cloud = points[uid][-2:]
        if clear not in curves:
            return None
        return dict(
            id=uid,
            clear=curves[clear],
            cloud=curves.get(cloud, []),
            glow=params.get(clear, (0.18, None))[0],
            sky=params.get(clear, (0, None))[1],
            stormSky=params.get(cloud, (0, None))[1],
        )

    return dict(
        originHeight=position[2],
        main=profile(main) or profile(base) or profile(1),
        local=profile(closest[-1]) if closest else None,
        weight=round(1 - closest[0], 3) if closest else 0,
    )


@lru_cache(maxsize=1)
def resources():
    # Only permit assets declared in the public lighting tables.
    _, _, _, curves, params = catalog()
    return {
        "skybox": {sky[0] for _, sky in params.values() if sky},
        "grade": {
            fid for track in curves.values() for row in track for fid in row[-2:] if fid
        },
    }


def asset(kind, fid):
    if fid not in resources().get(kind, ()):
        raise FileNotFoundError(fid)
    if kind == "grade":
        with blp(fid) as image:
            if image.size not in ((1024, 32), (16, 4)):
                raise ValueError("Unexpected color cube dimensions")
            # The client flattens the blue slices horizontally. Keep this
            # layout and ignore alpha, which is zero in some valid LUTs.
            return image.tobytes()

    from engine.assets import prepare as p

    parts = dict(chunks(read(fid), False))
    md = parts["MD21"]
    count, seq = pair(md, 28)
    period = u(md, seq + 4) / 1000 if count else 0
    with p.pack_lock:
        try:
            model = p.model(fid, model_parts=parts, skybox=True)
            model = {
                k: model[k]
                for k in ("v", "t", "parts", "uvAnimations", "secondUV")
                if k in model
            }
            keys = list(p.textures)
            buf = bytes(p.blob)
        finally:
            p.blob.clear()
            p.textures.clear()
            p.props.clear()
            p.prop_colors.clear()
    if not model["parts"] or len(keys) > 48 or len(buf) > 8 * 1024**2:
        raise ValueError("Skybox exceeds the background budget")
    # Do image work outside the shared scene converter lock.
    images = [p.encode_texture(str(key), compact=True) for key in keys]
    meta = dict(
        model=model, period=period, length=len(buf), sizes=list(map(len, images))
    )
    header = json.dumps(meta, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    return b"".join((struct.pack("<I", len(header)), header, buf, *images))
