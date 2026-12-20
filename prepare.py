"""Convert Goldshire's local ADT, WMO, M2 and BLP data into in-memory browser payloads."""

import struct
import sys
from pathlib import Path
from threading import Lock
from functools import lru_cache
import numpy as np
from casc import read, chunks, build, index as casc_index
from atlas import atlas_metadata, records, assemble
from blp import blp
from equipment import inventory_assets, MOUNTS, SOUNDS
from PIL import Image
from io import BytesIO
from collections import defaultdict
import json
import tier_sets

pack_lock = Lock()
images = {}
tile_version = f"{build}-v4"
# CASC FileDataIDs only. The browser requests one track at a time.
MUSIC = {
    "forestDay": [53492, 53493, 53494],
    "forestNight": [53495, 53496, 53497, 53498],
    "stormwind": [53211, 53205, 53206, 53207, 53208],
    "inn": [53737, 53738, 53748, 53749, 53750, 53751],
    "westfallDay": [441848, 441849, 53680],
    "westfallNight": [441849, 441848, 53682],
    "tunnel": [53231, 53232],
    "deadmines": [53240, 53243, 53244, 53245, 53246],
}
AMBIENCE = {
    "forestDay": 539131,
    "forestNight": 539108,
    "cityDay": 537411,
    "cityNight": 537413,
    "westfallDay": 539006,
    "westfallNight": 539121,
    "inn": 537422,
    "cave": 537385,
    "deadmines": 539071,
    "rain": 538981,
    "storm": 538982,
    "thunder1": 656081,
    "thunder2": 656083,
    "thunder3": 656085,
}
blob = bytearray()
textures = {}
props = defaultdict(list)
prop_colors = defaultdict(dict)
houses = defaultdict(list)
seen = set()
origin = np.array([-9460.0, 60.0, 55.0])


def u(b, p=0):
    return struct.unpack_from("<I", b, p)[0]


def pair(b, p):
    return struct.unpack_from("<II", b, p)


def table(b, p, dtype):
    n, o = pair(b, p)
    return np.frombuffer(b, dtype, n, o)


def pack(a, fmt="f"):
    a = np.ascontiguousarray(a, dtype=fmt)
    blob.extend(bytes(-len(blob) % 4))
    ptr = len(blob)
    blob.extend(a.tobytes())
    return [ptr, a.size]


def webp(image, **options):
    buffer = BytesIO()
    image.save(buffer, format="WEBP", method=0, **options)
    return buffer.getvalue()


def save_image(image, name, **options):
    images[name] = webp(image, **options)


def texture(fid, *, opaque=False):
    # Only record the material dependency. Decode BLP on a texture request.
    key = f"opaque-{fid}" if opaque else fid
    if key not in textures:
        casc_index.locate(int(fid))
        textures[key] = len(textures)
    return textures[key]


def reflection_mask(fid):
    return textures.setdefault(f"mask-{fid}", len(textures))


def encode_texture(key, compact=False):
    im = blp(int(key.rsplit("-", 1)[-1]), 256 if compact else None)
    # Preserve RGB even at alpha zero, or use alpha as a reflection mask.
    if key.startswith("opaque-"):
        im = im.convert("RGB")
    elif key.startswith("mask-"):
        im = im.getchannel("A")
    limit = 256 if compact else 1024
    im.thumbnail((limit, limit))
    return webp(im, lossless=True, exact=True)


# M2, skin, upper/lower face, hair texture and hairstyle. Base clothes stay under all gear.
AVATARS = {
    "human": (119940, 120191, 120061, 119941, None, 1),
    "humanFemale": (119563, 119887, 119715, 119564, 119900, 4),
    "elfMale": (1853408, 1098758, 1098515, None, 1100314, 2),
    "elfFemale": (1839709, 1098217, 1097964, None, 1100395, 3),
}
LOOKS = json.loads(
    Path(__file__).with_name("appearances.json").read_text(encoding="utf8")
)
PLAYERS = {row[0] for row in AVATARS.values()} | {v["model"] for v in LOOKS.values()}


def outfit(key):
    _, skin, upper, lower, _, _ = AVATARS[key]
    body = blp(skin).copy()
    # SDR has a 1024 x 512 atlas with a dedicated right half for the face.
    overlays = []
    if lower:
        overlays = [(upper, 0, 320, 64), (lower, 0, 384, 128)]
    else:
        body.alpha_composite(blp(upper), (512, 0))
        if key == "elfFemale":
            body.alpha_composite(blp(1112563), (512, 0))
    if key == "human":
        overlays += [
            (120254, 0, 320, 64),
            (120224, 0, 384, 128),
            (119384, 0, 384, 128),
            (119474, 0, 320, 64),
        ]
    for fid, x, y, h in overlays:
        body.alpha_composite(blp(fid).resize((256, h)), (x, y))
    underclothes(body)
    save_image(body.convert("RGB"), key + ".webp", lossless=True)
    textures[key] = len(textures)


def underclothes(body):
    for fid, x, y, h in [
        (151146, 0, 0, 128),
        (148742, 0, 128, 128),
        (160054, 256, 128, 64),
        (162705, 256, 0, 128),
        (157362, 256, 192, 128),
        (154742, 256, 320, 128),
        (154740, 256, 320, 128),
        (152647, 256, 448, 64),
    ]:
        body.alpha_composite(blp(fid).resize((256, h)), (x, y))


def skin_image(key, skin, face, color, feature):
    spec = LOOKS[key]
    body = blp(spec["skin"][skin]).copy()
    body.alpha_composite(blp(spec["face"][face][skin]), (512, 0))
    if "scalp" in spec:
        body.alpha_composite(blp(spec["scalp"][color]), (512, 0))
    if feature and "marks" in spec:
        body.alpha_composite(blp(spec["marks"][feature - 1][color]), (512, 0))
    underclothes(body)
    return webp(body.convert("RGB"), lossless=True)


def skeleton(
    m,
    scenery=False,
    external=None,
    citizen=False,
    flying=False,
    skel=None,
    player=False,
):
    # M2CompBone pivots are in model space. Three bones use offsets from their parents.
    # SKEL separates bone tracks and sequence headers into two address spaces.
    sequences = skel["SKS1"] if skel else m
    if skel:
        m = skel["SKB1"]
    n, o = pair(m, 0 if skel else 44)
    bones = []
    for i in range(n):
        p = o + i * 88
        parent = struct.unpack_from("<h", m, p + 8)[0]
        bones.append([parent, *struct.unpack_from("<3f", m, p + 76)])
    seq = {}
    shared_tracks = {}
    loops = table(sequences, 0 if skel else 20, "I").tolist()
    ns, os = pair(sequences, 8 if skel else 28)
    for j in range(ns):
        sid, variant, duration, speed, flags = struct.unpack_from(
            "<HHIfI", sequences, os + j * 64
        )
        # AFID clips keep the M2Track array descriptors inside MD21, but point
        # their timestamps and values into a separate .anim file.
        extra = (external or {}).get(sid)
        # Smite needs only his combat and movement clips. Elves use the player list.
        if skel and not player and sid not in (0, 1, 5, 9, 17, 18, 25, 26, 27, 53, 87):
            continue
        if not player and sid in (48, 49, 50, 51, 52, 54):
            continue
        if flying and sid not in (0, 4, 5, 13, 229, 233, 234, 321, 322):
            continue
        if citizen and sid not in (0, 4, 60, 66, 67):
            continue
        if (
            (
                sid != 0
                if scenery
                else (not skel or player)
                and sid
                not in (
                    0,
                    1,
                    4,
                    5,
                    8,
                    9,
                    12,
                    13,
                    15,
                    16,
                    17,
                    18,
                    19,
                    21,
                    22,
                    23,
                    27,
                    28,
                    29,
                    46,
                    48,
                    49,
                    50,
                    51,
                    52,
                    54,
                    87,
                    53,
                    58,
                    24,
                    25,
                    26,
                    37,
                    38,
                    39,
                    57,
                    59,
                    91,
                    654,
                    146,
                    147,
                    148,
                    149,
                    150,
                    151,
                )
            )
            or variant
            or not flags & 32
        ) and not ((extra or ((citizen or flying) and flags & 32)) and not variant):
            continue
        payload = read(extra) if extra and not flags & 32 else m
        if payload[:4] == b"AFM2":
            payload = dict(chunks(payload, False))["AFSB" if skel else "AFM2"]
        tracks = []
        for i in range(n):
            for k in range(3):
                p = o + i * 88 + 16 + k * 20
                inter, gl = struct.unpack_from("<Hh", m, p)
                if p in shared_tracks:
                    tracks.append(shared_tracks[p])
                    continue
                ix = 0 if gl >= 0 else j
                if min(u(m, p + 4), u(m, p + 12)) <= ix:
                    continue
                source = m if gl >= 0 else payload
                nt, ot = pair(m, u(m, p + 8) + ix * 8)
                t = np.frombuffer(source, "I", nt, ot)
                nv, ov = pair(m, u(m, p + 16) + ix * 8)
                if not nv or len(t) != nv:
                    continue
                if k == 1:
                    q = (
                        np.frombuffer(source, "h", 4 * nv, ov)
                        .astype(float)
                        .reshape(-1, 4)
                    )
                    q = np.where(q < 0, q + 32768, q - 32767) / 32767
                    v = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-8)
                else:
                    v = np.frombuffer(source, "f", 3 * nv, ov).reshape(-1, 3)
                    if k == 0:
                        pa = bones[i][0]
                        v = (
                            v
                            + np.array(bones[i][1:])
                            - (np.array(bones[pa][1:]) if pa >= 0 else 0)
                        )
                tracks.append(
                    [
                        i,
                        k,
                        pack(t / 1000),
                        pack(v),
                        inter,
                        loops[gl] / 1000 if gl >= 0 else 0,
                    ]
                )
                if gl >= 0:
                    shared_tracks[p] = tracks[-1]
        seq[sid] = [duration / 1000, tracks]
    return dict(
        bones=bones,
        clips=seq,
        billboards=[i for i in range(n) if u(m, o + i * 88 + 4) & 8],
    )


def emitter(m, p, tx):
    # M2Particle (post-Wrath). The emitter controls in this tile are constant.
    def floats(off, n=1):
        return struct.unpack_from("<" + "f" * n, m, p + off)

    def value(off):
        if not u(m, p + off + 12):
            return 0
        n, o = pair(m, u(m, p + off + 16))
        return struct.unpack_from("<f", m, o)[0] if n else 0

    def curve(off, fmt, width, divisor):
        times = table(m, p + off, "H") / 32767
        count, at = pair(m, p + off + 8)
        items = np.frombuffer(m, fmt, count * width, at).reshape(-1, width) / divisor
        return np.column_stack([times, items]).tolist()

    # Some M2 effects (including Learn) pack direction and magnitude into
    # four bytes. Reading those bytes as an IEEE float can produce NaN.
    def gravity():
        if not u(m, p + 4) & 0x800000:
            return [0, 0, -value(132)]
        if not u(m, p + 144):
            return [0, 0, 0]
        n, offset = pair(m, u(m, p + 148))
        if not n:
            return [0, 0, 0]
        x, y, z = struct.unpack_from("<bbh", m, offset)
        x, y, mag = x / 128, y / 128, z * 0.04238648
        return [x * abs(mag), y * abs(mag), mag * max(0, 1 - x * x - y * y) ** 0.5]

    bone, tex = struct.unpack_from("<HH", m, p + 20)
    flags = u(m, p + 4)
    return dict(
        local=bool(flags & 0x10),
        follow=floats(432, 4) if flags & 0x4000 else None,
        position=floats(8, 3),
        bone=bone,
        texture=texture(u(tx, 4 * (tex & 31 if tex >= len(tx) // 4 else tex))),
        shape=m[p + 41],
        tail=floats(348)[0] if u(m, p + 4) & 0x40000 else 0,
        emission=channel(m, p + 176, "f", 1),
        enabled=channel(m, p + 456, "B", 1),
        blend=m[p + 40],
        grid=struct.unpack_from("<HH", m, p + 48),
        speed=value(52),
        variation=value(72),
        spread=value(92),
        azimuth=value(112),
        gravity=gravity(),
        life=value(152),
        lifeVar=floats(172)[0],
        rate=value(176),
        rateVar=floats(196)[0],
        width=value(200),
        depth=value(220),
        color=curve(260, "f", 3, 255),
        alpha=curve(276, "h", 1, 32767),
        scale=curve(292, "f", 2, 1),
        scaleVar=floats(308, 2),
        cells=curve(316, "H", 1, 1),
        drag=floats(372)[0],
        spin=floats(376, 4),
        wind=floats(416, 3),
    )


def channel(m, p, kind, width):
    # Animated material tracks (including M2 global sequences).
    interp, gl = struct.unpack_from("<Hh", m, p)
    if not u(m, p + 4) or not u(m, p + 12):
        return None
    t = table(m, u(m, p + 8), "I")
    n, o = pair(m, u(m, p + 16))
    if not n or n != len(t):
        return None
    data = np.frombuffer(m, kind, n * width, o).reshape(n, width)
    duration = u(m, u(m, 24) + gl * 4) if gl >= 0 else u(m, u(m, 32) + 4)
    return [
        duration / 1000,
        np.column_stack([t / 1000, data / (32767 if kind == "h" else 1)]).tolist(),
    ]


def model(fid, skins=None, equipment=False, spell=False, citizen=False, custom=False):
    c = dict(chunks(read(fid), False))
    m = c["MD21"]
    s = read(u(c["SFID"]))
    n, p = pair(m, 60)
    vert = np.frombuffer(m, "f", 12 * n, p).reshape(-1, 12)
    remap = table(s, 4, "H")
    tri = remap[table(s, 12, "H")]
    lookup = table(m, 128, "H")
    parts = []
    indices = []
    ns, os = pair(s, 28)
    nb, ob = pair(s, 36)
    for i in range(nb):
        batch = struct.unpack_from("<BB11H", s, ob + 24 * i)
        section = batch[3]
        gid, level, _, _, start, count = struct.unpack_from("<6H", s, os + section * 48)
        if fid == 968705 and gid not in {
            0,
            1,
            101,
            201,
            401,
            702,
            1301,
            1601,
            1701,
            1801,
            2201,
            2401,
            3201,
            3301,
            3601,
            3701,
            3901,
            5101,
        }:
            continue
        if (
            fid in PLAYERS
            and not (custom and (gid < 10 or 100 <= gid < 400 or gid == 1901))
            and gid
            not in {
                2001,
                2201,
                2301,
                1702,
                2,
                3,
                4,
                702,
                1302,
                1802,
                0,
                1,
                401,
                403,
                501,
                503,
                701,
                1301,
                1502,
                1801,
            }
        ):
            continue
        if not count:
            continue
        flags, blend = struct.unpack_from("<HH", m, u(m, 116) + 4 * batch[6])
        tid = int(lookup[batch[9]])
        kind = u(m, u(m, 84) + 16 * tid)
        tex = (skins or {}).get(kind, u(c["TXID"], 4 * tid))
        if custom and tex == 120792:
            # Some retail builds omit the original male night elf glow.
            try:
                casc_index.locate(tex)
            except KeyError:
                tex = 120591
        if not tex:
            continue
        start += level << 16
        if start + count > len(tri):
            continue
        part = [
            texture(tex, opaque=tex not in AVATARS and blend in (0, 3, 5, 6)),
            len(indices),
            count,
            blend,
        ]
        fx = dict(flags=flags, unlit=bool(flags & 1))
        if batch[8] == 2 and batch[2] in (32768, 32769, 32770, 14, 15):
            env = u(c["TXID"], 4 * int(lookup[batch[9] + 1]))
            if env:
                fx.update(env=texture(env), shader=batch[2], mask=reflection_mask(tex))
        if not skins or equipment:
            if batch[5] != 65535:
                base = u(m, 76) + 40 * batch[5]
                fx["color"] = channel(m, base, "f", 3)
                fx["opacity"] = channel(m, base + 20, "h", 1)
            if batch[12] < u(m, 152):
                uv = int(table(m, 152, "h")[batch[12]])
                if uv >= 0:
                    fx["scroll"] = channel(m, u(m, 100) + 60 * uv, "f", 3)
            if batch[11] < u(m, 144):
                index = int(table(m, 144, "h")[batch[11]])
                if index >= 0:
                    weight = channel(m, u(m, 92) + 20 * index, "h", 1)
                    if weight and (len(weight[1]) > 1 or weight[1][0][1] != 1):
                        fx["weight"] = weight
        if fid in PLAYERS:
            fx["geoset"] = gid
            fx["fixedMap"] = kind in (0, 6)
            if custom and kind == 6:
                fx["hair"] = True
        part.append(fx)
        # City outfits are fixed. Adjacent sections with identical opaque
        # or alpha-tested materials can be drawn in a single call.
        if (
            citizen
            and parts
            and blend <= 1
            and parts[-1][0] == part[0]
            and parts[-1][3:] == part[3:]
        ):
            parts[-1][2] += count
        else:
            parts.append(part)
        indices.extend(tri[start : start + count])
    # HD player models store every customization in one vertex array.
    # Compact the fixed NPC skin with the same remap for its bone weights.
    used = slice(None)
    if fid == 968705 or fid in PLAYERS:
        used, indices = np.unique(indices, return_inverse=True)
        vert = vert[used]
    item = dict(
        v=pack(vert[:, [0, 1, 2, 5, 6, 7, 8, 9]]), t=pack(indices, "H"), parts=parts
    )
    if skins and not equipment:
        extra = {}
        if (
            citizen
            or fid in PLAYERS
            or fid
            in (
                124467,
                124490,
                124540,
                124482,
                124444,
                124463,
                124448,
                124544,
                124547,
                124472,
                124475,
                124478,
            )
        ):
            extra = {
                a: f
                for a, b, f in struct.iter_unpack("<HHI", c.get("AFID", b""))
                if not b
                and a in ((51, 52, 54, 61, 74) if fid in PLAYERS else (60, 66, 67))
            }
        skel = (
            dict(chunks(read(u(c["SKID"])), False))
            if fid == 968705 or (fid in PLAYERS and "SKID" in c)
            else None
        )
        if skel and fid in PLAYERS:
            extra = {
                a: f
                for a, b, f in struct.iter_unpack("<HHI", skel["AFID"])
                if not b and a in (51, 52, 54, 61, 74)
            }
            item["fingerKeys"] = table(skel["SKB1"], 8, "h")[8:18].tolist()
        item.update(
            skeleton(
                m,
                external=extra,
                citizen=citizen,
                flying=fid == 124298,
                skel=skel,
                player=fid in PLAYERS,
            )
        )
        if skel:
            att = skel["SKA1"]
            item["sockets"] = dict(
                struct.unpack_from("<IH", att, u(att, 4) + 40 * i)
                for i in range(u(att))
            )
        if fid in (125614, 125620, 124298):
            # Attachment 0 is the animated saddle, in model coordinates.
            item["seat"] = next(
                bone
                for i in range(u(m, 240))
                for attach, bone in [struct.unpack_from("<IH", m, u(m, 244) + 40 * i)]
                if attach == 0
            )
        item["skin"] = pack(
            np.frombuffer(m, "B", 48 * n, p).reshape(-1, 48)[used, 12:20], "B"
        )
    elif not equipment or u(m, 296):
        item["placements"] = [] if spell or equipment else props[fid]
        if fid in prop_colors:
            item["tints"] = prop_colors[fid]
        if not spell and u(m, 264):
            item["lamps"] = []
            for i in range(u(m, 264)):
                at = u(m, 268) + 156 * i
                kind, bone, *position = struct.unpack_from("<Hh3f", m, at)
                if kind == 1:
                    item["lamps"].append(
                        dict(
                            bone=bone,
                            position=position,
                            color=channel(m, at + 56, "f", 3),
                            intensity=channel(m, at + 76, "f", 1),
                            radius=channel(m, at + 116, "f", 1),
                            enabled=channel(m, at + 136, "B", 1),
                        )
                    )
        item["emitters"] = [
            emitter(m, u(m, 300) + 492 * i, c["TXID"]) for i in range(u(m, 296))
        ]
        if (
            spell
            or equipment
            or any(
                u(m, u(m, 48) + i * 88 + 20 + k * 20)
                for i in range(u(m, 44))
                for k in range(3)
            )
        ):
            rig = skeleton(m, True)
            if spell or equipment or rig["clips"].get(0, [0, []])[1]:
                item.update(rig)
                item["skin"] = pack(
                    np.frombuffer(m, "B", 48 * n, p).reshape(-1, 48)[:, 12:20], "B"
                )
        # Collision hulls are independent of leaves, variations and render batches.
        if u(m, 216) and u(m, 224):
            item["hull"] = [
                pack(np.frombuffer(m, "f", 3 * u(m, 224), u(m, 228))),
                pack(table(m, 216, "H"), "H"),
            ]
    return item


def owner(x, y):
    return (
        int((51200 / 3 - origin[1] - y) * 3 / 1600),
        int((51200 / 3 - origin[0] - x) * 3 / 1600),
    )


# MD_GoldMine, SpiderMine, dens and mountain caves in the streamed zones.
CAVES = {110342, 110497, 110750, 110761, 110773, 111137, 111185, 111186, 111211, 111538}
WINDOWS = {
    127059,
    130116,
    130117,
    130118,
    130119,
    130120,
    130136,
    130137,
    130138,
    130142,
    130143,
    130144,
    130145,
    130148,
    130149,
    464043,
    464048,
    464334,
}


def wmo_parts(fid, col, row):
    # Districts can share one distant pivot. Page group bounds, lights and
    # doodads separately, retaining a single shared mesh for ordinary houses.
    c = dict(chunks(read(fid)))
    bounds = np.frombuffer(c["MOGI"], "f").reshape(-1, 8)[:, 1:7]
    centers = (bounds[:, :3] + bounds[:, 3:]) * 0.5
    if len(bounds) <= 32 and np.max(np.abs(centers[:, :2]), initial=0) < 170:
        locs = [loc for loc in houses[fid] if owner(*loc[:2]) == (col, row)]
        if locs:
            yield wmo(c, locs, cave=fid in CAVES)
        return
    for loc in houses[fid]:
        # Same ZYX transform as placement() in world.js.
        a, b, g = np.deg2rad([loc[5], loc[3], loc[4]])
        ca, cb, cg = np.cos([a, b, g])
        sa, sb, sg = np.sin([a, b, g])
        rot = (
            np.array(
                [
                    [cg * cb, cg * sb * sa - sg * ca, cg * sb * ca + sg * sa],
                    [sg * cb, sg * sb * sa + cg * ca, sg * sb * ca - cg * sa],
                ]
            )
            * loc[6]
        )

        def owns(point):
            return owner(*(rot @ point + loc[:2])) == (col, row)

        groups = {i for i, p in enumerate(centers) if owns(p)}
        if groups:
            # The Moonbrook hideout has overlapping floors. MOPY includes
            # invisible walking surfaces and excludes decorative timber.
            yield wmo(
                c, [loc], groups, owns, collision=fid == 108444, cave=fid in CAVES
            )


# Standalone inns have their own WMO. Stormwind taverns share the city
# root with other buildings, so identify their interior groups instead.
INN_WMOS = {53, 133, 144, 153, 176}
STORMWIND_TAVERNS = {
    27366,
    *range(27373, 27379),
    *range(27445, 27450),
    27807,
    27835,
    27839,
    27872,
}


def wmo(c, locs, selected=None, owns=None, collision=False, cave=False):
    groups = []
    interior_props = set()
    ambient = np.frombuffer(c["MOHD"], "B", 3, 28)[::-1] / 255
    for index, gid in enumerate(np.frombuffer(c["GFID"], "I")[: u(c["MOHD"], 4)]):
        if not gid or (selected is not None and index not in selected):
            continue
        group = dict(chunks(read(gid)))["MOGP"]
        # MOTV and MOCV occur once per layer. Layer 0 holds diffuse UVs and
        # baked lighting even where a second, mostly unused UV set exists.
        sub = {}
        secondary = {}
        for key, data in chunks(group[68:]):
            if key in sub and key in ("MOTV", "MOCV"):
                secondary.setdefault(key, data)
            else:
                sub[key] = data
        if not sub.get("MOBA"):
            continue
        n = len(sub["MOVT"]) // 12
        v = np.column_stack(
            [
                np.frombuffer(sub[k], "f").reshape(n, -1)
                for k in ["MOVT", "MONR", "MOTV"]
            ]
        )
        parts = []
        weight = None
        if secondary.get("MOTV") and secondary.get("MOCV"):
            weight = np.frombuffer(secondary["MOCV"], "B").reshape(n, 4)[:, 3]
        layered = False
        for large, start, count, first, last, flags, legacy in struct.iter_unpack(
            "<10xHI3HBB", sub["MOBA"]
        ):
            # Post-Legion SMOBatch repurposes the last bounding-box word.
            mat = large if flags & 2 else legacy
            shader, blend, tex = struct.unpack_from("<3I", c["MOMT"], 64 * mat + 4)
            if not tex:
                continue
            part = [texture(tex, opaque=blend == 0), start, count, blend]
            # TwoLayerDiffuseOpaque uses MOCV2.a as the primary layer weight.
            # Skip the extra sampler and attributes for fully primary batches.
            if (
                shader == 13
                and weight is not None
                and np.any(weight[first : last + 1] != 255)
            ):
                tex2 = u(c["MOMT"], 64 * mat + 24)
                if tex2:
                    part.append(dict(layer=texture(tex2, opaque=True)))
                    layered = True
            if tex in WINDOWS:
                if len(part) == 4:
                    part.append({})
                part[4]["window"] = True
            parts.append(part)
        entry = dict(
            v=pack(v), t=pack(np.frombuffer(sub["MOVI"], "H"), "H"), parts=parts
        )
        if cave:
            entry["cave"] = True
        if collision or cave:
            # MOPY has one pair (flags, material) per triangle. Keep the
            # invisible collision faces and omit decorative, non-solid ones.
            flags = np.frombuffer(sub["MOPY"], "B")[::2]
            faces = np.frombuffer(sub["MOVI"], "H").reshape(-1, 3)
            entry["collision"] = pack(faces[(flags & 4) == 0], "H")
        if layered:
            entry.update(
                layerUV=pack(np.frombuffer(secondary["MOTV"], "f")),
                layerWeight=pack(weight, "B"),
            )
        outside = bool(u(group, 8) & 0x48)
        if not outside:
            entry["indoor"] = True
            if u(c["MOHD"], 32) in INN_WMOS or u(group, 56) in STORMWIND_TAVERNS:
                entry["inn"] = True
            interior_props.update(np.frombuffer(sub.get("MODR", b""), "H").tolist())
        if sub.get("MOCV"):
            # CImVector is BGRA. Preserve the portal blend of transition batches.
            cv = np.frombuffer(sub["MOCV"], "B").reshape(n, 4)[:, [2, 1, 0, 3]].copy()
            trans = struct.unpack_from("<H", group, 40)[0]
            boundary = (
                struct.unpack_from("<H", sub["MOBA"], 24 * trans - 4)[0] + 1
                if trans
                else 0
            )
            cv[boundary:, 3] = 255 if outside else 0
            entry.update(light=pack(cv, "B"), ambient=ambient.tolist())
        groups.append(entry)
    for loc in locs:
        for i in {0, loc[-1]}:
            if 32 * i + 28 > len(c.get("MODS", b"")):
                continue
            start, n = pair(c["MODS"], 32 * i + 20)
            for j in range(start, start + n):
                ref, *tr = struct.unpack_from("<I8f", c["MODD"], 40 * j)
                if owns and not owns(tr[:3]):
                    continue
                mid = u(c["MODI"], 4 * (ref & 0xFFFFFF))
                if mid:
                    if j in interior_props:
                        prop_colors[mid][len(props[mid])] = list(
                            c["MODD"][40 * j + 36 : 40 * j + 39][::-1]
                        )
                    props[mid].append([*tr, *loc[:7]])
    lights = []
    for kind, _, _, _, color, x, y, z, power, *params in struct.iter_unpack(
        "<4BI10f", c.get("MOLT", b"")
    ):
        if kind == 0 and (not owns or owns([x, y, z])):
            lights.append([[x, y, z], color & 0xFFFFFF, power, params[-1]])
    return dict(groups=groups, placements=locs, lights=lights)


def objects(fid, col, row):
    c = dict(chunks(read(fid)))
    for kind, fmt, pool in [("MODF", "<II12f4H", houses), ("MDDF", "<II6fHH", props)]:
        for rec in struct.iter_unpack(fmt, c.get(kind, b"")):
            mid, uid, a, b, d, rx, ry, rz = rec[:8]
            x, y, z = np.array([51200 / 3 - d, 51200 / 3 - a, b]) - origin
            # Adjacent ADTs repeat placements. Only the tile containing the pivot owns them.
            if uid in seen or not mid or (kind == "MDDF" and owner(x, y) != (col, row)):
                continue
            seen.add(uid)
            if kind == "MODF":
                pool[mid].append(
                    [x, y, z, rx, ry + 180, rz, rec[-1] / 1024 or 1, rec[-3]]
                )
            else:
                pool[mid].append([x, y, z, rx, ry + 180, rz, rec[8] / 1024])


def alpha(buf, flags):
    if flags & 512:
        result = bytearray()
        i = 0
        while len(result) < 4096:
            v = buf[i]
            i += 1
            n = v & 127
            if v & 128:
                result.extend(buf[i : i + 1] * n)
                i += 1
            else:
                result.extend(buf[i : i + n])
                i += n
        buf = result
    return np.frombuffer(buf, "B", 4096).reshape(64, 64)


@lru_cache(maxsize=1)
def catalog():
    maid = dict(chunks(read(775971)))["MAID"]
    return {
        (i % 64, i // 64): entry
        for i, entry in enumerate(struct.iter_unpack("<8I", maid))
        if entry[0] and entry[3]
    }


@lru_cache(maxsize=1)
def distant_heights():
    wdl = read(775970)
    offsets = next(data for tag, data in chunks(wdl) if tag == "MAOF")
    return wdl, offsets


def horizon(col, row):
    # MARE stores 17x17 corners followed by the 16x16 fan centers.
    wdl, offsets = distant_heights()
    offset = u(offsets, 4 * (row * 64 + col))
    if not offset or wdl[offset : offset + 4] != b"ERAM":
        raise FileNotFoundError("Missing WDL terrain")
    mini = catalog()[col, row][-1]
    if not mini:
        raise FileNotFoundError("Missing WDL color map")
    colors = (
        blp(mini, 128).convert("RGBA").resize((128, 128), Image.Resampling.BILINEAR)
    )
    return bytes(wdl[offset + 8 : offset + 8 + 545 * 2]) + colors.tobytes()


def terrain(col, row, entry, name):
    texids = []
    weights = np.zeros((1024, 1024, 4), np.uint8)
    layers = np.zeros((16, 16, 4), np.uint8)
    heights = np.zeros((16, 16, 145), np.float32)
    holes = np.zeros((16, 16, 8), np.uint8)
    areas = np.zeros((16, 16), np.uint32)
    water = []
    base, objs, _, tex, *_, mini = entry
    if objs:
        objects(objs, col, row)
    if mini:
        try:
            save_image(blp(mini).resize((512, 512)), name + ".webp", quality=94)
        except (KeyError, OSError):
            print("Missing minimap", mini, file=sys.stderr)
    root = list(chunks(read(base)))
    liquid = dict(root).get("MH2O", b"")
    tc = list(chunks(read(tex)))
    ids = np.frombuffer(dict(tc)["MDID"], "I").tolist()
    for i, (m, t) in enumerate(
        zip([v for k, v in root if k == "MCNK"], [v for k, v in tc if k == "MCNK"])
    ):
        x, y = pair(m, 4)
        areas[y, x] = u(m, 52)
        if u(m) & 0x10000:
            holes[y, x] = np.frombuffer(m, "B", 8, 20)
        elif any(m[60:62]):
            # The legacy mask has one bit per 2x2 terrain cells.
            bits = np.unpackbits(np.frombuffer(m, "B", 2, 60), bitorder="little")
            blocks = bits.reshape(4, 4).repeat(2, axis=0).repeat(2, axis=1)
            holes[y, x] = np.packbits(blocks, axis=1, bitorder="little")[:, 0]
        heights[y, x] = (
            np.frombuffer(dict(chunks(m[128:]))["MCVT"], "f")
            + struct.unpack_from("<f", m, 112)[0]
            - 55
        )
        if liquid and u(liquid, i * 12):
            _, _, z, _, dx, dy, w, h, bm, _ = struct.unpack_from(
                "<HHff4BII", liquid, u(liquid, i * 12)
            )
            for j in range(w * h):
                if not bm or liquid[bm + j // 8] & (1 << (j % 8)):
                    water.append([x * 8 + dx + j % w, y * 8 + dy + j // w, z - 55])
        c = dict(chunks(t))
        for k, (idx, flags, ofs, _) in enumerate(struct.iter_unpack("<4I", c["MCLY"])):
            fid = ids[idx]
            if fid not in texids:
                texids.append(fid)
            layers[y, x, k] = texids.index(fid)
            if k:
                weights[y * 64 : y * 64 + 64, x * 64 : x * 64 + 64, k - 1] = alpha(
                    c["MCAL"][ofs:], flags
                )
    tilemaps = np.stack([np.asarray(blp(i).resize((256, 256))) for i in texids])
    return dict(
        height=pack(heights),
        holes=pack(holes, "B"),
        areas=areas.ravel().tolist(),
        alpha=pack(weights, "B"),
        layers=pack(layers, "B"),
        maps=pack(tilemaps, "B"),
        water=water,
    )


def tile(col, row):
    entry = catalog()[col, row]
    name = f"tile-{tile_version}-{col}-{row}"
    land = terrain(col, row, entry, name)
    buildings = {}
    for fid in houses:
        try:
            for i, building in enumerate(wmo_parts(fid, col, row)):
                buildings[f"{fid}-{i}"] = building
        except (
            KeyError,
            ValueError,
            OSError,
            IndexError,
            struct.error,
            NotImplementedError,
        ) as err:
            print("Skipped WMO", fid, err, file=sys.stderr)
    return dict(
        col=col,
        row=row,
        mini=name + ".webp" in images,
        terrain=land,
        buildings=buildings,
        props=prop_models(),
        textures=list(textures),
    )


def prop_models():
    models = {}
    for fid in props:
        try:
            obj = model(fid)
            if obj["parts"] or obj["emitters"]:
                models[fid] = obj
        except (
            KeyError,
            ValueError,
            OSError,
            IndexError,
            struct.error,
            NotImplementedError,
        ) as err:
            print("Skipped prop", fid, err, file=sys.stderr)
    return models


def mine_surroundings():
    # Map 36's two central ADTs surround the ship. Bring their placement
    # into the interior WMO's coordinate frame instead of duplicating the hull.
    land = []
    for row, base in [(31, 780701), (32, 780706)]:
        land.append(terrain(33, row, [base, 0, 0, base + 3, 0], "mine"))
        objects(base + 1, 33, row)
    pivot = houses.pop(108483)[0]
    angle = np.deg2rad(-pivot[4])
    c, s = np.cos(angle), np.sin(angle)

    def local(loc):
        x, y, z = np.subtract(loc[:3], pivot[:3])
        return [
            5000 + c * x - s * y,
            5000 + s * x + c * y,
            z,
            loc[3],
            loc[4] - pivot[4],
            *loc[5:],
        ]

    # Outdoor torch, lantern and stalactite placements. Skip the distant
    # backdrop objects outside the playable rooms.
    for fid, locations in props.items():
        props[fid] = [local(p) for p in locations if abs(p[2] - pivot[2]) < 85]
    structures = {
        str(fid): wmo(dict(chunks(read(fid))), [local(p) for p in locations])
        for fid, locations in houses.items()
        if fid in (108538, 114107, 114109)
    }
    plans = []
    order = sorted(range(1, 13), key=str)
    for zone, first in [(291, 449591), (292, 449603)]:
        bounds = next(
            bounds
            for _, parent, (bounds, priority, map_id) in records(1957219, [2, 5, 6])
            if parent == zone and map_id == 36 and not priority
        )
        art = assemble(
            blp,
            (1002, 668),
            [(i // 4, i % 4, first + order.index(i + 1)) for i in range(12)],
        )
        plans.append([bounds, pack(np.frombuffer(webp(art, quality=91), "B"), "B")])
    return structures, dict(land=land, pivot=pivot, plans=plans)


def equip_player_items(actor, fid, only=None):
    """Trainers use the same M2 attachments and weapons as the player."""
    m = dict(chunks(read(fid), False))["MD21"]
    actor["gear"] = [
        [
            struct.unpack_from("<H", m, u(m, 244) + 40 * slot + 4)[0],
            model(mid, {2: skin}, True),
            scale,
            slot,
            item,
        ]
        for slot, mid, skin, scale, item in MOUNTS
        if only is None or item == only
    ]


def population(region):
    # Independent packs shared across the ADTs of each populated region.
    residents = [
        ("guard", 124494, 124493),
        ("citizen", 124468, 124470),
        ("noble", 124506, 124505),
        ("worker", 124490, 124492),
        ("mage", 124448, 124449),
        ("ranger", 124544, 124545),
        ("priest", 124485, 124488),
        ("smith", 124482, 124484),
        ("host", 124467, 124466),
        ("officer", 124540, 124542),
        ("warrior", 124547, 124549),
    ]
    if region == "westfall":
        residents = [
            r
            for r in residents
            if r[0]
            in ("guard", "officer", "warrior", "smith", "host", "worker", "noble")
        ]
    if region in ("deadmines", "kobolds"):
        residents = []
    actors = {
        name: model(fid, {11: skin}, citizen=True) for name, fid, skin in residents
    }

    def equip(name, fid, pieces):
        m = dict(chunks(read(fid), False))["MD21"]
        sockets = actors[name].pop("sockets", None) or dict(
            struct.unpack_from("<IH", m, u(m, 244) + 40 * i) for i in range(u(m, 240))
        )
        actors[name]["gear"] = [
            [sockets[slot], model(mid, {2: tex}, equipment=True), scale, slot, item]
            for slot, mid, tex, scale, item in pieces
            if slot in sockets
        ]

    for name, fid, _ in residents:
        if name in ("ranger", "mage"):
            equip_player_items(
                actors[name], fid, "shortBow" if name == "ranger" else "apprenticeStaff"
            )
        if name in ("guard", "officer", "warrior"):
            equip(
                name,
                fid,
                [
                    (0, 2180614, 2182668, 1.12, "kite"),
                    (1, 2180605, 2182691, 0.9, "sword"),
                ],
            )
    sounds = {}
    if region == "kobolds":
        # M2 attachment 1 follows the pick hand during work and attack.
        for name, skin in (("miner", 124693), ("foreman", 124692)):
            actors[name] = model(124691, {11: skin})
            equip(
                name,
                124691,
                [(1, 144607, 144609, 0.84 if name == "miner" else 1.0, "pick")],
            )
        for key, fid in dict(
            koboldAggro=553311,
            koboldWound=553313,
            koboldSwing=553319,
            koboldDeath=553318,
            koboldPick=569801,
            koboldPickB=569811,
        ).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
    if region in ("westfall", "deadmines"):
        actors["miner"] = model(124490, {11: 124491})
        equip("miner", 124490, [(1, 144607, 144609, 1.12, "pick")])
    if region == "westfall":
        for key, fid in dict(pickA=569801, pickB=569811, portal=597068).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
        actors["defias"] = model(124553, {11: 124556})
        equip(
            "defias",
            124553,
            [(slot, 146068, 146071, 1.12, "dagger") for slot in (1, 2)],
        )
        actors["harvest"] = model(124235, {11: 124240, 12: 124237})
        actors["riverpaw"] = model(124173, {11: 124174})
        equip("riverpaw", 124173, [(1, 146643, 146644, 1.05, "mace")])
        for kind, ids in {
            "defias": (540727, 540723, 540722),
            "harvest": (551618, 551629, 551623),
            "riverpaw": (550341, 550333, 550348),
        }.items():
            for event, fid in zip(("Aggro", "Swing", "Death"), ids):
                sounds[kind + event] = pack(np.frombuffer(read(fid), "B"), "B")
    if region == "deadmines":
        # This is the interior WMO. The Moonbrook hideout belongs to the
        # outdoor ADT. Translate the interior to an isolated coordinate space.
        structures, maps = mine_surroundings()
        root = dict(chunks(read(108483)))
        mine = wmo(root, [[5000, 5000, 0, 0, 0, 0, 1, 0]], collision=True)
        # Interactive doors are normally placed and advanced by the server.
        for fid in (197803, 197804):
            props.pop(fid, None)
        scenery = prop_models()
        # Game objects use the same packed bone clips as creatures. Placement,
        # collision and animation state belong to the current instance.
        for key, fid in dict(
            gate=197804, ironGate=197803, cannon=198082, powder=198173, chest=196976
        ).items():
            actors[key] = model(fid, {99: 0})
        actors["goblin"] = model(124224, {11: 124223})
        equip(
            "goblin",
            124224,
            [
                (1, 144416, 144417, 1, "axe"),
                (1, 147339, 147342, 0.77, "harpoon"),
                (1, 146643, 146644, 1.1, "maul"),
            ],
        )
        actors["parrot"] = model(125395, {11: 125403})
        actors["golem"] = model(124243, {99: 0})
        actors["cookie"] = model(125024, {11: 125038})
        equip("cookie", 125024, [(1, 146645, 146647, 1, "tenderizer")])
        actors["smite"] = model(968705, {1: 974717, 8: 976670, 6: 976670, 19: 976670})
        equip(
            "smite",
            968705,
            [
                (1, 144416, 144419, 1.55, "axe"),
                (2, 144416, 144418, 1.55, "second"),
                (1, 146737, 146736, 1.12, "hammer"),
            ],
        )
        actors["shredder"] = model(124225, {12: 124228, 13: 124231})
        actors["ogre"] = model(125263, {11: 125281})
        equip("ogre", 125263, [(1, 146643, 146644, 1.6, "maul")])
        for kind, skin in (
            ("pirate", 124557),
            ("blackguard", 124555),
            ("edwin", 124556),
        ):
            actors[kind] = model(124553, {11: skin})
            gear = [(1, 148120, 148124 if kind == "edwin" else 148122, 1.12, "cutlass")]
            if kind == "edwin":
                gear.append((2, 148120, 148123, 1.06, "saber"))
            elif kind == "blackguard":
                gear.append((2, 146068, 146071, 1.12, "knife"))
            equip(kind, 124553, gear)
        for kind, ids in {
            "parrot": (558085, 558088, 558091),
            "golem": (551618, 551629, 551623),
            "goblin": (550748, 550752, 550762),
            "cookie": (555997, 556003, 555995),
            "smite": (542892, 542889, 542895),
            "rogue": (540727, 540723, 540722),
            "shredder": (550823, 550821, 550829),
            "ogre": (557656, 557659, 557653),
        }.items():
            for event, fid in zip(("Aggro", "Swing", "Death"), ids):
                sounds[kind + event] = pack(np.frombuffer(read(fid), "B"), "B")
        for key, fid in dict(
            edwinAggro=547946,
            edwin75=547945,
            edwin50=547944,
            edwin25=547947,
            edwinSlay=547943,
            mineDoor=566593,
            gateOpen=565718,
            gateBlast=566475,
            cannonFire=566101,
            alarm=555866,
            alarm2=555865,
            axes=555864,
            hammer=555867,
            ogreCall=559125,
            whistle=566431,
        ).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
        return dict(
            actors=actors,
            sounds=sounds,
            buildings={"mine": mine, **structures},
            props=scenery,
            interior=maps,
            spells={
                name: model(fid, spell=True)
                for name, fid in dict(
                    blast=165744, acid=165533, slag=165537, chill=165535, venom=166643
                ).items()
            },
            bridge=texture(127283, opaque=True),
            textures=list(textures),
        )
    return dict(actors=actors, textures=list(textures), sounds=sounds)


@lru_cache(maxsize=1)
def airways():
    # TaxiNodes, TaxiPath and TaxiPathNode from this build. Return flights
    # have their own curves and DB2 rows need not be in sequence order.
    nodes = {
        key: dict(name=name, position=(np.array(pos) - origin).tolist())
        for _, _, (name, pos, key) in records(1068100, [0, 1, 4])
        if key in (582, 2, 4)
    }
    paths = {
        key: (start, end, price)
        for _, _, (key, start, end, price) in records(1067802, [0, 1, 2, 3])
        if {start, end} in ({582, 2}, {2, 4})
    }
    samples = defaultdict(list)
    for _, key, (pos, order) in records(1000437, [0, 3]):
        if key in paths:
            samples[key].append((order, (np.array(pos) - origin).tolist()))
    for key, (start, end, price) in paths.items():
        if len(samples[key]) < 2:
            raise ValueError("Incomplete gryphon route")
        route = dict(
            path=key,
            to=end,
            price=price or 10000,
            points=[p for _, p in sorted(samples[key])],
        )
        if start == 2 and end == 4:
            nodes[start]["westfall"] = route
        else:
            nodes[start].update(route)
    return nodes


def dress_avatar(hero, fid, helms=None):
    human = dict(chunks(read(fid), False))["MD21"]
    sockets = hero.get("sockets") or dict(
        struct.unpack_from("<IH", human, u(human, 244) + 40 * i)
        for i in range(u(human, 240))
    )
    hero["sockets"] = {slot: sockets[slot] for slot in (0, 1, 2, 5, 6, 11)}
    hero["leftHand"] = sockets[2]
    # Only helmets have race-specific geometry. Share weapons and shoulders in the browser.
    if helms:
        hero["helms"] = {
            item: model(helms[str(mid)], {2: skin}, True)
            for slot, mid, skin, _, item in MOUNTS
            if slot == 11
        }
    elif fid == 119940:
        equip_player_items(hero, fid)
    else:
        hero["helms"] = {}
        for slot, mid, skin, _, item in MOUNTS:
            if slot != 11:
                continue
            offset = (
                1 if fid == 119563 else (8 if mid == 139630 else 10) + (fid == 1839709)
            )
            hero["helms"][item] = model(mid - offset, {2: skin}, True)
    # Ignore missing key bones. -1 is also every root's parent.
    keys = hero.pop("fingerKeys", None)
    fingers = {int(i) for i in (keys or table(human, 52, "h")[8:18]) if i >= 0}
    for i, bone in enumerate(hero["bones"]):
        if bone[0] in fingers:
            fingers.add(i)
    grip = [track for track in hero["clips"][15][1] if track[0] in fingers]
    for clip in hero["clips"].values():
        clip[1] = [track for track in clip[1] if track[0] not in fingers] + grip


def appearance_pack(key):
    spec = LOOKS[key]
    fid = spec["model"]
    hero = model(fid, {1: spec["skin"][0], 2: 137367, 6: spec["hair"][0]}, custom=True)
    hero.update(female=key.endswith("Female"), custom=key)
    dress_avatar(hero, fid, spec["helm"])
    hair = [texture(f) for f in spec["hair"]]
    return dict(actor=hero, textures=list(textures), hair=hair)


def shared():
    for key, fid in {
        "races": 131152,
        "dice": 131147,
        "sex": 131149,
        "factions": 131148,
        "rotate": 131156,
    }.items():
        save_image(blp(fid), key + ".webp", lossless=True)
    for key in AVATARS:
        outfit(key)
    animals = {
        "falconer": (124475, {11: 124476}),
        "gryphon": (124298, {11: 124303, 12: 124306, 13: 124291}),
        "bayHorse": (125614, {11: 125622}),
        "swiftHorse": (125620, {11: 125631, 12: 125615}),
        "stable": (124482, {11: 124483}),
        "gnoll": (124173, {11: 124174}),
        "murloc": (125024, {11: 125036}),
        "bear": (123040, {11: 123045}),
        "kobold": (124691, {11: 124693}),
        "bandit": (124553, {11: 124557}),
        "deer": (123362, {11: 123363}),
        "boar": (123090, {11: 123093}),
        "rabbit": (125512, {11: 125516}),
        "sheep": (125865, {11: 125864}),
        "wolf": (126487, {11: 126498, 12: 126499}),
        "merchant": (124467, {11: 124465}),
        "weapons": (124482, {11: 124483}),
        "armorer": (124444, {11: 124447}),
        "inn": (124463, {11: 124462}),
        "farmer": (124490, {11: 124491}),
        "captain": (124540, {11: 124542}),
        "trainer": (124547, {11: 124548}),
        "mageCoach": (124448, {11: 124449}),
        "ranger": (124544, {11: 124545}),
        "warden": (124472, {11: 124474}),
        "marshal": (124478, {11: 124479}),
        "hogger": (4665405, {11: 0}),
    }
    actors = {k: model(*v) for k, v in animals.items()}
    actors["billy"] = model(124495, {11: 124499}, citizen=True)
    actors["bernice"] = model(124452, {11: 124454}, citizen=True)
    equip_player_items(actors["mageCoach"], 124448, "apprenticeStaff")
    equip_player_items(actors["ranger"], 124544, "shortBow")
    frame = assemble(
        blp,
        (350, 440),
        [(0, 0, 137041), (0, 1, 137042), (1, 0, 137039), (1, 1, 137040)],
    )
    save_image(frame, "flight-frame.webp", lossless=True)
    save_image(blp(236409), "ui236409.webp", lossless=True)
    for name, fid in (("here", 137037), ("there", 137033), ("ring", 137034)):
        save_image(blp(fid), "flight-" + name + ".webp", lossless=True)
    for key, fid in [("offer", 130731), ("progress", 130735), ("turnin", 130738)]:
        actors[key] = model(fid, spell=True)
    frame = Image.new("RGBA", (384, 456))
    for i, fid in enumerate([136789, 136790, 136784, 136786]):
        frame.paste(blp(fid), (256 * (i % 2), 256 * (i // 2)))
    save_image(frame, "quest-frame.webp", lossless=True)
    for name, parts in (
        ("trainer", [130970, 130971, 130962, 130963]),
        ("spellbook", [136839, 136840, 136836, 136837]),
    ):
        frame = Image.new("RGBA", (384, 512))
        for i, fid in enumerate(parts):
            frame.paste(blp(fid), (256 * (i % 2), 256 * (i // 2)))
        save_image(frame, f"{name}.webp", lossless=True)
    for tree, first in (
        ("arms", 136981),
        ("fury", 136985),
        ("protection", 136989),
        ("sorcery", 136900),
        ("flame", 136904),
        ("frost", 136908),
        ("beasts", 136888),
        ("marks", 136892),
        ("survival", 136896),
    ):
        panel = Image.new("RGBA", (300, 331))
        for i, offset in enumerate((2, 3, 0, 1)):
            panel.paste(blp(first + offset), (256 * (i % 2), 256 * (i // 2)))
        save_image(panel, f"tree-{tree}.webp", lossless=True)
    save_image(blp(130813).crop((3, 27, 29, 59)), "talent.webp", lossless=True)
    save_image(blp(530420).crop((0, 0, 300, 336)), "parchment.webp", lossless=True)
    save_image(blp(130828).crop((1, 1, 79, 22)), "quest-button.webp", lossless=True)
    for fid in (
        132048,
        132049,
        365195,
        136783,
        136797,
        386851,
        386852,
        133288,
        133750,
        133848,
        133952,
    ):
        save_image(blp(fid), f"ui{fid}.webp", lossless=True)
    equipment = inventory_assets(blp, texture, save_image)
    equipment["raidSets"] = tier_sets.SETS
    save_image(blp(136514), "ui136514.webp", lossless=True)
    for key, (fid, _, _, _, hair, style) in AVATARS.items():
        hero = actors[key] = model(fid, {1: key, 2: 137367, 6: hair})
        hero.update(bodyKey=key, style=style, female=key.endswith("Female"))
        dress_avatar(hero, fid)
    spells = {
        name: model(fid, spell=True)
        for name, fid in {
            "emberBolt": 166128,
            "iceBolt": 166214,
            "arcaneBurst": 165578,
            "arrowShot": 198642,
            "arrowLeft": 198642,
            "arrowRight": 198642,
            "preFire": 166121,
            "preIce": 166379,
            "evocation": 166734,
            "fireBlast": 166131,
            "frostNova": 166210,
            "explosion": 165576,
            "arcanePower": 165589,
            "pyroblast": 166674,
            "iceBarrier": 166388,
            "serpent": 166648,
            "arcaneShot": 165592,
            "callWolf": 165668,
            "chimera": 165791,
            "chimeraHit": 165790,
            "explosive": 240890,
            "explosiveHit": 240889,
            "iceHit": 166389,
            "charge": 1109884,
            "impact": 1109883,
            "strike": 166986,
            "sunder": 166996,
            "thunder": 167120,
            "block": 1336619,
            "level": 166464,
            "learn": 166457,
            "execute": 1274645,
            "rend": 1373313,
            "overpower": 1373322,
            "shout": 1138011,
            "mortal": 1139033,
            "bloodthirst": 1275311,
            "shieldSlam": 1257351,
        }.items()
    }
    for icon, fid in {
        "mendPet": 132179,
        "bayHorse": 132261,
        "gryphon": 132239,
        "swiftHorse": 852890,
        "mage": 626001,
        "warrior": 626008,
        "archer": 626000,
        "fireball": 135808,
        "missile": 135731,
        "autoShot": 132208,
        "fireBlast": 135807,
        "frostNova": 135848,
        "explosion": 136116,
        "evocation": 136075,
        "mind": 135932,
        "clarity": 136170,
        "resonance": 136096,
        "meditation": 135738,
        "arcanePower": 136048,
        "kindling": 135812,
        "ignite": 135818,
        "scorch": 135810,
        "molten": 135820,
        "pyroblast": 135826,
        "shards": 135855,
        "permafrost": 135837,
        "coldSnap": 135865,
        "iceArmor": 135843,
        "iceBarrier": 135850,
        "serpent": 132272,
        "multiShot": 132330,
        "arcaneShot": 132218,
        "callWolf": 132161,
        "bond": 132203,
        "endurance": 132165,
        "frenzy": 132158,
        "pack": 132164,
        "wrath": 132166,
        "lethal": 132169,
        "hawk": 132222,
        "barrage": 132205,
        "quiver": 132204,
        "chimera": 236176,
        "venom": 132211,
        "instinct": 132214,
        "trap": 132159,
        "survivor": 132160,
        "explosive": 236178,
        "frostbolt": 135846,
        "arcane": 135735,
        "aimed": 132157,
        "quick": 132204,
        "pin": 132213,
        "attack": 135274,
        "arrows": 136961,
        "talentRank": 136960,
        "mortal": 132355,
        "bloodthirst": 136012,
        "shieldSlam": 132357,
        "mastery": 132367,
        "rush": 132337,
        "impale": 132282,
        "wounds": 132364,
        "cruelty": 132352,
        "anger": 132344,
        "flurry": 132347,
        "finisher": 135358,
        "toughness": 132341,
        "vitality": 236313,
        "bulwark": 132360,
        "storm": 136105,
        "book": 136830,
        "execute": 135358,
        "rend": 132155,
        "overpower": 132223,
        "shout": 132333,
        "charge": 132337,
        "strike": 132282,
        "sunder": 132363,
        "thunder": 136105,
        "block": 132110,
    }.items():
        save_image(blp(fid), f"{icon}.webp", lossless=True)
    sounds = {}
    for name, fid in {
        "gryphon": 551343,
        "falconer": 552149,
        "takeoff": 551348,
        "flap1": 564176,
        "flap2": 564177,
        "guard": 552219,
        "guardAlt": 552229,
        "townswoman": 552141,
        "townsman": 552210,
        "billy": 552170,
        "baker": 552204,
        "stable": 552211,
        "whinny": 552091,
        "hoof1": 552087,
        "hoof2": 552071,
        "greatsword": 567899,
        "greataxe": 567661,
        "maul": 567833,
        "polearm": 567895,
        "axe": 567621,
        "mace": 567776,
        "staff": 567788,
        "parry1": 567843,
        "parry2": 567849,
        "bow": 567674,
        "fireball": 568461,
        "preFire": 568462,
        "preIce": 568220,
        "fireBlast": 569449,
        "frostNova": 569378,
        "explosion": 568678,
        "evocation": 568713,
        "arcanePower": 568844,
        "pyroblast": 568461,
        "iceBarrier": 569310,
        "serpent": 568950,
        "arcaneShot": 569631,
        "callWolf": 569105,
        "wrath": 569109,
        "chimera": 568867,
        "explosive": 568782,
        "explosiveHit": 568651,
        "frostbolt": 568421,
        "arcane": 568471,
        "sword": 567880,
        "talentsOpen": 567412,
        "talentsClose": 567424,
        "talentPick": 1489468,
        "respec": 598283,
        "mortal": 1093783,
        "bloodthirst": 1276021,
        "shieldSlam": 1318269,
        "charge": 1093773,
        "impact": 1093778,
        "strike": 569694,
        "block": 567863,
        "thunder": 569222,
        "merchant": 552133,
        "farmer": 552187,
        "captain": 552211,
        "trainer": 552213,
        "warden": 552119,
        "learn": 1133996,
        "bookOpen": 567440,
        "bookClose": 567496,
        "pickupSkill": 567489,
        "placeSkill": 567524,
        "execute": 567983,
        "rend": 568003,
        "overpower": 568664,
        "shout": 568028,
        "roar": 1343322,
        "accept": 567400,
        "objective": 567516,
        "complete": 567439,
        "level": 567431,
        "journalOpen": 567504,
        "journalClose": 567508,
        **SOUNDS,
    }.items():
        ogg = read(fid)
        assert ogg.startswith(b"OggS")
        sounds[name] = pack(np.frombuffer(ogg, "B"), "B")
    info = dict(
        airways=airways(),
        equipment=equipment,
        spells=spells,
        sounds=sounds,
        build=build,
        tileVersion=tile_version,
        atlas=atlas_metadata(),
        palettes={key: spec["swatches"] for key, spec in LOOKS.items()},
        tiles=list(catalog()),
        music=MUSIC,
        actors=actors,
        textures=list(textures),
    )
    return info


def bundle(coords=None):
    """Serialize one complete generation; never split a JSON/bin pair across builds."""
    global blob, images
    with pack_lock:
        try:
            if coords is None:
                name = "world"
                info = shared()
            elif isinstance(coords, str) and coords in LOOKS:
                name = "avatar-" + coords
                info = appearance_pack(coords)
            elif coords in tier_sets.PACKS:
                name = coords
                info = tier_sets.outfit(name, model, texture)
                info["textures"] = list(textures)
            elif coords in ("stormwind", "westfall", "deadmines", "kobolds"):
                name = coords
                info = population(coords)
            else:
                name = f"tile-{tile_version}-{coords[0]}-{coords[1]}"
                info = tile(*coords)
            images[name + ".json"] = json.dumps(
                info, separators=(",", ":"), allow_nan=False
            ).encode()
            images[name + ".bin"] = blob
            return images, tuple(str(t) for t in textures if t not in AVATARS)
        finally:
            # No back-references from the converter to an evicted pack.
            blob = bytearray()
            images = {}
            for store in (textures, props, houses, prop_colors, seen):
                store.clear()


if __name__ == "__main__":
    samples = [None, (31, 49), (32, 49)] if len(sys.argv) == 1 else []
    if len(sys.argv) == 4 and sys.argv[1] == "--tile":
        samples = [(int(sys.argv[2]), int(sys.argv[3]))]
    if not samples:
        raise SystemExit("usage: python prepare.py [--tile COL ROW]")
    for coords in samples:
        files, keys = bundle(coords)
        print(
            coords or "world",
            sum(map(len, files.values())),
            "bytes in memory,",
            len(keys),
            "textures",
        )
        del files
