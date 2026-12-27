"""Shared in-memory conversion of local ADT, WMO, M2 and BLP data."""

import struct
import sys
from pathlib import Path
from threading import Lock
from functools import lru_cache
import numpy as np
from engine.casc.archive import read, chunks, build, index as casc_index
from engine.formats.blp import blp
from PIL import Image
from io import BytesIO
from collections import defaultdict
import json
from engine.formats import m2_layers
from engine.formats.binary import pair, table, u
from engine.formats.creature_effects import extract

pack_lock = Lock()
images = {}
tile_version = f"{build}-v4"

blob = bytearray()
textures = {}
props = defaultdict(list)
prop_colors = defaultdict(dict)
houses = defaultdict(list)
seen = set()
origin = np.array([-9460.0, 60.0, 55.0])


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


def model_packet(result):
    result["textures"] = [
        key if slot == i else "neutral"
        for i, (key, slot) in enumerate(textures.items())
    ]
    header = json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
    header += b" " * (-len(header) % 4)
    return struct.pack("<I", len(header)) + header + blob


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
    flight_clips=(),
    skel=None,
    player=False,
    preview=None,
    selected=None,
    ranged=False,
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
        if preview is not None:
            # A standalone preview can request a specific AFID variant or a
            # bounded set of embedded sequences without loading every .anim.
            if j not in preview:
                continue
            extra = preview[j]
        # Smite needs only his combat and movement clips. Elves use the player list.
        if (
            preview is None
            and skel
            and not player
            and sid not in (0, 1, 5, 9, 17, 18, 25, 26, 27, 53, 87)
        ):
            continue
        if preview is None and not player and sid in (48, 49, 50, 51, 52, 54):
            continue
        if preview is None and flight_clips and sid not in (0, 4, 5, 13, *flight_clips):
            continue
        if preview is None and citizen and sid not in (0, 4, 60, 66, 67):
            continue
        skip = (
            (
                sid != 0
                and not (ranged and sid in (160, 161) and duration and not flags & 64)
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
                    484,  # Reclined mount
                    806,  # Chopper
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
        ) and not (
            (extra or ((citizen or flight_clips) and flags & 32)) and not variant
        )
        if preview is None and skip:
            continue
        if selected is not None:
            selected[j] = extra or 0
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
        key = f"{sid}.{variant}" if preview is not None and variant else sid
        seq[key] = [duration / 1000, tracks]
    return dict(
        bones=bones,
        clips=seq,
        billboards=[i for i in range(n) if u(m, o + i * 88 + 4) & 8],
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


def material_layers(m, tx, skins, batch, lookup, fx, tex, blend):
    """Bind sampled layers even when they share an image but not a UV set."""
    shader, count = batch[2], batch[8]
    spec = m2_layers.layout(shader, count)
    if not spec:
        return
    pixel, coords, edge = spec
    if len(coords) > count:
        return
    transforms = table(m, 152, "H")
    refs = []
    wrap = []
    for layer, coord in enumerate(coords):
        idx = int(lookup[batch[9] + layer])
        offset = u(m, 84) + 16 * idx
        wrap.append(u(m, offset + 4) & 3)
        k = batch[12] + layer
        ref = int(transforms[k]) if k < len(transforms) else -1
        refs.append(ref if coord != "E" and ref < u(m, 96) else -1)
        if layer == 0:
            continue
        slot = u(m, offset)
        file = skins.get(slot, u(tx, 4 * idx))
        if not file or file == "neutral":
            fx["missingLayer"] = layer
            return
        name = "glow" if layer == 2 else "env" if coord == "E" else "overlay"
        if layer == 3:
            name = "coverage"
        fx[name] = texture(file)
        fx[name + "Type"] = slot
    if pixel in m2_layers.BASE_MASK and blend in (0, 3, 5, 6) and tex not in AVATARS:
        fx["mask"] = reflection_mask(tex)
    if "2" in coords:
        fx["secondUV"] = True
    if any(k >= 0 for k in refs):
        fx["uvRefs"] = refs
    if count > 1 or edge or coords != "1" or "uvRefs" in fx:
        fx.update(shader=shader, pixel=pixel, coords=coords, edge=edge, wrap=wrap)


def bind_effects(item, parts, skins, selected, variants=None, particle_colors=None):
    # The browser filters geosets before reaching this same packing step.
    item["uvAnimations"] = {}
    bones = len(item["bones"]) if "bones" in item else u(parts["MD21"], 44)
    item["emitters"], item["ribbons"], item["effectIssues"] = extract(
        parts,
        bones,
        skins or {},
        selected,
        item["parts"],
        item["uvAnimations"],
        variants,
        particle_colors,
    )
    for e in item["emitters"] + item["ribbons"]:
        for layer in [e, *e.get("layers", [])]:
            layer["texture"] = texture(layer["texture"])


def _frostmourne_mist(emitters, vertices):
    """Equipment-only art direction. Keep the raw M2 preview unmodified."""
    tip = float(vertices[:, 0].max())
    width = 2 * float(np.abs(vertices[:, 1]).max())
    for e in emitters:
        if e["texture"] != textures.get(145520) or e["bone"] not in (8, 10, 12):
            continue
        distance = tip - e["position"][0]
        if distance <= 0 or e["life"] <= 0:
            continue
        # These stationary mist emitters have unrotated bones. The M2
        # emitter basis turns -Y into blade-local +X. Reach the tip as
        # opacity fades out, and let wisps pass on both sides of the mesh.
        e.update(
            local=True,
            follow=None,
            width=width,
            gravity=[0, -2 * distance / e["life"] ** 2, 0],
        )


def model(
    fid,
    skins=None,
    equipment=False,
    spell=False,
    citizen=False,
    custom=False,
    preview=None,
    static_prop=False,
    flying=False,
    skeleton_override=None,
    geosets=None,
    model_parts=None,
    skybox=False,
    variants=None,
    particle_colors=None,
    body_atlas=False,
):
    c = model_parts or dict(chunks(read(fid), False))
    m = c["MD21"]
    s = read(u(c["SFID"]))
    n, p = pair(m, 60)
    vert = np.frombuffer(m, "f", 12 * n, p).reshape(-1, 12)
    remap = table(s, 4, "H")
    tri = remap[table(s, 12, "H")]
    lookup = table(m, 128, "H")
    # The map explorer intentionally instances distant scenery without animation.
    animated = not static_prop
    selected = {}
    parts = []
    indices = []
    ns, os = pair(s, 28)
    nb, ob = pair(s, 36)
    if variants:
        groups = {struct.unpack_from("<H", s, os + i * 48)[0] for i in range(ns)}
        # Preserve lone base sections even when a variant exists only for
        # PGD1 particles. Select alternatives only within their own group.
        choices = {gid // 100 for gid in groups if gid % 100 == 2}
        filtered = {
            gid
            for gid in groups
            if gid // 100 in choices
            and gid // 100 in variants
            and gid % 100 != variants[gid // 100]
        }
        if filtered and groups - filtered:
            geosets = (groups if geosets is None else geosets) - filtered
    for i in range(nb):
        batch = struct.unpack_from("<BB11H", s, ob + 24 * i)
        section = batch[3]
        gid, level, _, _, start, count = struct.unpack_from("<6H", s, os + section * 48)
        # Discard unselected customization alternatives before compacting
        # the vertices. Some complete character meshes exceed 16-bit indices.
        if geosets is not None and gid not in geosets:
            continue
        # Alternative Fire Hawk flame meshes. The public displays specify
        # no override, so use the first variation as on the unarmored model.
        if fid == 512303 and gid == 102:
            continue
        if (
            fid == 968705
            and geosets is None
            and gid
            not in {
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
            }
        ):
            continue
        if (
            fid in PLAYERS
            and not (custom and (gid < 10 or 100 <= gid < 400 or gid == 1901))
            and gid
            not in {
                2001,
                2002,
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
        # Type 1 on a merged sleeve samples the dressed character atlas.
        # Reuse the armor's existing map index until the avatar is bound.
        atlas = body_atlas and kind == 1 and not tex
        if atlas:
            tex = skins.get(2)
        if (custom or preview is not None) and tex == 120792:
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
        if atlas:
            fx["bodyAtlas"] = True
        # 0x8003 uses the base UV again for an additive third texture.
        glow_layer = batch[8] == 3 and batch[2] == 0x8003
        if animated:
            material_layers(m, c["TXID"], skins or {}, batch, lookup, fx, tex, blend)
        elif glow_layer or (
            batch[8] == 2 and batch[2] in (32768, 32769, 32770, 14, 15)
        ):
            env_index = int(lookup[batch[9] + 1])
            env_type = u(m, u(m, 84) + 16 * env_index)
            env = (skins or {}).get(env_type, u(c["TXID"], 4 * env_index))
            if env and env != "neutral":
                fx.update(env=texture(env), shader=batch[2])
                if batch[2] != 14:
                    fx["mask"] = reflection_mask(tex)
                if glow_layer:
                    index = int(lookup[batch[9] + 2])
                    slot = u(m, u(m, 84) + 16 * index)
                    glow = (skins or {}).get(slot, u(c["TXID"], 4 * index))
                    if glow and glow != "neutral":
                        fx.update(glow=texture(glow), glowType=slot)
        if preview is not None:
            fx["geoset"] = gid
            fx["textureType"] = kind
        if animated and (batch[5] != 65535 or batch[11] < u(m, 144)):
            fx["effectIndices"] = (batch[5], batch[11], batch[8], not batch[0] & 64)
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
    if fid == 968705 or fid in PLAYERS or preview is not None:
        used, indices = np.unique(
            np.asarray(indices, dtype=np.intp), return_inverse=True
        )
        vert = vert[used]
        if preview is not None and len(used) > 65536:
            raise ValueError("模型顶点数超出当前预览器的 16 位索引上限")
    item = dict(
        v=pack(vert[:, [0, 1, 2, 5, 6, 7, 8, 9]]), t=pack(indices, "H"), parts=parts
    )
    if any(part[4].get("secondUV") for part in parts):
        item["secondUV"] = pack(vert[:, 10:12])
    if static_prop:
        # Only the small collision hull is needed for map travel, not the
        # prop's skeleton, render mesh copies or animation tables.
        if u(m, 216) and u(m, 224):
            item["hull"] = [
                pack(np.frombuffer(m, "f", 3 * u(m, 224), u(m, 228))),
                pack(table(m, 216, "H"), "H"),
            ]
        item["placements"] = props[fid]
        if fid in prop_colors:
            item["tints"] = prop_colors[fid]
        return item
    if skybox:
        # Sky layers use their texture/opacity tracks. Avoid packing collision
        # and full bone clips (up to tens of MiB) for background geometry.
        pass
    elif skins and not equipment:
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
        skel = skeleton_override or (
            dict(chunks(read(u(c["SKID"])), False))
            if fid == 968705
            or ((fid in PLAYERS or preview is not None) and "SKID" in c)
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
                # The mounted Fire Hawk uses the vehicle animation bank.
                flight_clips=(548, 556, 552, 554, 564, 39, 94)
                if fid == 514089
                else (229, 233, 234, 321, 322, 458, 464, 94)
                if flying or fid == 124298
                else (37, 38, 39, 94) if fid in (125614, 125620) else (),
                skel=skel,
                player=fid in PLAYERS,
                preview=preview,
                selected=selected,
            )
        )
        if skel and "SKA1" in skel:
            att = skel["SKA1"]
            item["sockets"] = dict(
                struct.unpack_from("<IH", att, u(att, 4) + 40 * i)
                for i in range(u(att))
            )
        if fid in (125614, 125620, 124298, 514089):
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
    else:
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
        # Fitted collections bind the avatar skeleton, never their own mixer.
        if not body_atlas and (
            spell
            or (equipment and (u(m, 296) or u(m, 288)))
            or any(
                u(m, u(m, 48) + i * 88 + 20 + k * 20)
                for i in range(u(m, 44))
                for k in range(3)
            )
        ):
            # A weapon's draw/release tracks are independent of the wearer's
            # animation IDs. Only embedded, non-alias sequences are eligible.
            rig = skeleton(m, True, selected=selected, ranged=equipment)
            if spell or equipment or rig["clips"].get(0, [0, []])[1]:
                item.update(rig)
                item["skin"] = pack(
                    np.frombuffer(m, "B", 48 * n, p).reshape(-1, 48)[:, 12:20], "B"
                )
        # Collision hulls are independent of leaves, variations and render batches.
        if not equipment and u(m, 216) and u(m, 224):
            item["hull"] = [
                pack(np.frombuffer(m, "f", 3 * u(m, 224), u(m, 228))),
                pack(table(m, 216, "H"), "H"),
            ]
    if animated and preview is None:
        if not selected and (not skins or equipment):
            # An instanced prop may have texture animation but no bone motion.
            for j in range(u(m, 28)):
                sid, v, _, _, flags = struct.unpack_from("<HHIfI", m, u(m, 32) + 64 * j)
                if sid == v == 0 and flags & 32:
                    selected[j] = 0
                    break
        bind_effects(item, c, skins, selected, variants, particle_colors)
        if equipment and fid == 148362:
            _frostmourne_mist(item["emitters"], vert)
        if equipment and (not item.get("bones") or body_atlas):
            # Material-only attachments have no mixer to wrap local time.
            if item["uvAnimations"] or any("effectTracks" in b[4] for b in parts):
                for j in selected:
                    item["animPeriod"] = u(m, u(m, 32) + j * 64 + 4) / 1000
                    break
    if item.get("bones"):
        item["soundModel"] = fid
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


WMO_DETAIL = {6, 7, 8, 9, 11, 12, 15, 17, 18, 19, 20, 22}
WMO_THIRD_UV = {18, 20, 22}


def wmo_material(record):
    """Map MOMT texture roles to the shared scene/preview material."""
    flags, shader, _, base, _, _, second, _, _, third, *extra = record

    def optional(fid, opaque=False):
        if fid:
            try:
                return texture(fid, opaque=opaque)
            except KeyError:
                pass
        return None

    fx = dict(wmo=shader, flags=flags & 7, unlit=bool(flags & 1))
    if shader == 23:
        # MapObjDFShader: the first slot is the environment, even when
        # it is zero. The next four are diffuse + gloss, then height maps.
        diffuse = [optional(fid) for fid in (second, third, *extra[:2])]
        primary = next((slot for slot in diffuse if slot is not None), None)
        if primary is None:
            return None
        fx.update(
            surfaces=diffuse,
            heights=[optional(fid) for fid in extra[2:]],
            reflection=optional(base, True),
        )
        return primary, fx
    primary = optional(base)
    if primary is None:
        return None
    if shader in (3, 5, 7, 11, 12, 17, 22):
        fx["reflection"] = optional(third if shader == 7 else second, True)
    if shader in WMO_DETAIL:
        fx["detail"] = optional(third if shader in (11, 12, 17, 22) else second)
    if shader in (18, 20):
        fx["modulation"] = optional(third)
    if shader == 22:
        fx["depthLayers"] = [optional(fid) for fid in extra[:3]]
    return primary, fx


def wmo_ambient(c, layout):
    """WmoObject::calculateAmbient: MAVG set, first MAVD, then MOHD."""
    for tag in ("MAVG", "MAVD"):
        records = c.get(tag, b"")
        if len(records) < 48:
            continue
        offset = 0
        if tag == "MAVG":
            for i in range(0, len(records) - 47, 48):
                if struct.unpack_from("<H", records, i + 36)[0] in (0, layout):
                    offset = i
                    break
        count = 3 if u(records, offset + 32) & 1 else 1
        colors = np.frombuffer(records, "B", 4 * count, offset + 20).reshape(-1, 4)
        return (colors[:, 2::-1].ravel() / 255).tolist()
    return (np.frombuffer(c["MOHD"], "B", 3, 28)[::-1] / 255).tolist()


def fix_wmo_light(cv, header, boundary, outside):
    """WmoGroupGeom::fixColorVertexAlpha, saturated before packing to bytes."""
    flags = u(header, 60)
    if not flags & 8:
        # Older WMOs encode brightness in alpha. Remove the ambient term
        # before adding room lighting, but preserve portal interpolation.
        base = 0 if flags & 2 else np.frombuffer(header, "B", 3, 28)[::-1]
        rgb = cv[:, :3].astype("f")
        alpha = cv[:, 3:4]
        if boundary:
            rgb[:boundary] -= base
            rgb[:boundary] *= 1 - alpha[:boundary].astype("f") / 255
        rgb[boundary:] *= 1 + alpha[boundary:].astype("f") / 64
        rgb[boundary:] -= base
        rgb *= 0.5
        cv[:, :3] = np.clip(rgb, 0, 255, out=rgb)
    cv[boundary:, 3] = 255 if outside else 0


def daylight_rooms(c, rooms):
    """Expose room bounds, pane batches and exterior portals for small buildings."""
    if not rooms or len(rooms) > 32 or sum(g["t"][1] for g in rooms.values()) > 600000:
        return
    bounds = c.get("MOGI", b"")
    portals = c.get("MOPT", b"")
    points = c.get("MOPV", b"")
    refs = defaultdict(list)
    for i in range(0, len(c.get("MOPR", b"")) - 7, 8):
        key, neighbor, side = struct.unpack_from("<HHh", c["MOPR"], i)
        if neighbor in rooms and side in (-1, 1):
            refs[key].append((neighbor, side))
    doors = defaultdict(list)
    for key, links in refs.items():
        if len(links) != 2 or len(portals) < 20 * (key + 1):
            continue
        inside = [g for g, _ in links if rooms[g].get("indoor")]
        if len(inside) != 1:
            continue
        # MOPR names the adjacent room. The record pointing outside
        # carries the sign of the interior half-space.
        side = next(s for g, s in links if g != inside[0])
        first, n, x, y, z, _ = struct.unpack_from("<HH4f", portals, 20 * key)
        if not 3 <= n <= 16 or abs(z) > 0.45 or len(points) < 12 * (first + n):
            continue
        poly = np.frombuffer(points, "<f4", 3 * n, 12 * first).reshape(-1, 3)
        size = np.ptp(poly, axis=0)
        if not (1.7 <= size[2] <= 8 and 0.85 <= np.linalg.norm(size[:2]) <= 9):
            continue
        normal = np.array([x, y, z]) * side
        if not np.isfinite(poly).all() or not np.isfinite(normal).all():
            continue
        if np.dot(np.cross(poly[1] - poly[0], poly[2] - poly[0]), normal) < 0:
            poly = poly[::-1]
        doors[inside[0]].append(poly.tolist())
    if not doors and not any(
        any(len(p) > 4 and p[4].get("window") for p in g["parts"])
        for g in rooms.values()
        if g.get("indoor")
    ):
        return
    for i, g in rooms.items():
        if g.get("indoor") and len(bounds) >= 32 * (i + 1):
            g["daylight"] = dict(
                building=u(c["MOHD"], 32),
                bounds=struct.unpack_from("<6f", bounds, 32 * i + 4),
                doors=doors.get(i, []),
            )


def wmo(c, locs, selected=None, owns=None, collision=False, cave=False, doodads=None):
    groups = []
    rooms = {}
    interior_props = set()
    referenced = defaultdict(list)
    ambient = wmo_ambient(c, locs[0][-1])
    materials = {}
    motion = c.get("MOUV", b"")
    for index, gid in enumerate(np.frombuffer(c["GFID"], "I")[: u(c["MOHD"], 4)]):
        if not gid or (selected is not None and index not in selected):
            continue
        group = dict(chunks(read(gid)))["MOGP"]
        # A secondary MOCV may be present without baked light. MOC2 is a
        # separate BGRA stream, not a third copy of MOCV.
        sub, coords, colors = {}, [], []
        for key, data in chunks(group[68:]):
            if key == "MOTV":
                coords.append(data)
            elif key == "MOCV":
                colors.append(data)
            sub.setdefault(key, data)
        if colors and u(group, 8) & 4:
            colors.pop(0)
        else:
            sub.pop("MOCV", None)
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
        if colors and len(colors[0]) == n * 4:
            weight = np.frombuffer(colors[0], "B").reshape(n, 4)[:, 3]
        layered = modern = third_uv = False
        for large, start, count, first, last, flags, legacy in struct.iter_unpack(
            "<10xHI3HBB", sub["MOBA"]
        ):
            # Post-Legion SMOBatch repurposes the last bounding-box word.
            mat = large if flags & 2 else legacy
            record = struct.unpack_from("<16I", c["MOMT"], 64 * mat)
            shader, blend, tex = record[1:4]
            speed = (
                struct.unpack_from("<4f", motion, mat * 16)
                if len(motion) >= (mat + 1) * 16
                else None
            )
            if shader in WMO_DETAIL or shader in (1, 2, 3, 5, 23):
                if mat not in materials:
                    materials[mat] = wmo_material(record)
                if not materials[mat]:
                    continue
                primary, fx = materials[mat]
                part = [primary, start, count, blend, fx]
                modern |= shader == 23
                layered |= shader in WMO_DETAIL
                third_uv |= shader in WMO_THIRD_UV
            elif tex:
                part = [texture(tex, opaque=blend == 0), start, count, blend]
            else:
                continue
            # TwoLayerDiffuseOpaque uses MOCV2.a as the primary layer weight.
            # Skip the extra sampler and attributes for fully primary batches.
            if (
                shader == 13
                and len(coords) > 1
                and weight is not None
                and np.any(weight[first : last + 1] != 255)
            ):
                tex2 = u(c["MOMT"], 64 * mat + 24)
                if tex2:
                    part.append(dict(layer=texture(tex2, opaque=True)))
                    layered = True
            if record[0] & 3 and (len(part) == 4 or "flags" not in part[4]):
                if len(part) == 4:
                    part.append({})
                part[4].update(flags=record[0] & 7, unlit=bool(record[0] & 1))
            if speed and any(speed) and np.isfinite(speed).all():
                if len(part) == 4:
                    part.append({})
                part[4]["wmoScroll"] = speed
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
            # MPY2 widens each (flags, material) pair to two uint16s.
            # Keep invisible collision faces and omit decorative details.
            faces = np.frombuffer(sub["MOVI"], "H").reshape(-1, 3)
            if "MPY2" in sub:
                flags = np.frombuffer(sub["MPY2"], "<u2")[::2]
            else:
                flags = np.frombuffer(sub.get("MOPY", b""), "B")[::2]
            if len(flags) == len(faces):
                entry["collision"] = pack(faces[(flags & 4) == 0], "H")
        if layered or modern:
            # Large tiled UVs lose their fractional part at half precision.
            sets = 4 if modern else 3 if third_uv else 2
            uv = [
                pack(np.frombuffer(buf, "f")) if len(buf) == n * 8 else None
                for buf in coords[1:sets]
            ]
            if uv:
                entry["layerUV"] = uv[0]
            if layered:
                entry["layerWeight"] = pack(
                    weight if weight is not None else np.full(n, 255, "B"), "B"
                )
            if modern or third_uv:
                entry["surfaceUV"] = uv[1:]
            if modern:
                if len(sub.get("MOC2", b"")) == n * 4:
                    entry["surfaceWeights"] = pack(np.frombuffer(sub["MOC2"], "B"), "B")
                else:
                    entry["surfaceWeights"] = pack(np.tile([0, 0, 255, 0], (n, 1)), "B")
        if doodads is not None:
            entry["room"] = index
            for ref in np.frombuffer(sub.get("MODR", b""), "H").tolist():
                referenced[ref].append(index)
        outside = bool(u(group, 8) & 0x48)
        if not outside:
            entry["indoor"] = True
            entry["audioRoom"] = [u(c["MOHD"], 32), u(group, 56)]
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
            fix_wmo_light(cv, c["MOHD"], boundary, outside)
            entry.update(light=pack(cv, "B"), ambient=ambient)
        elif not outside and (c.get("MAVG") or c.get("MAVD")):
            entry.update(light=pack(np.zeros((n, 4), "B"), "B"), ambient=ambient)
        groups.append(entry)
        rooms[index] = entry
    if not cave and u(c["MOHD"], 4) <= 32:
        daylight_rooms(c, rooms)
    for loc in locs:
        for i in {0, loc[-1]}:
            if 32 * i + 28 > len(c.get("MODS", b"")):
                continue
            start, n = pair(c["MODS"], 32 * i + 20)
            for j in range(start, start + n):
                if doodads is not None and j not in referenced:
                    continue
                if (j + 1) * 40 > len(c.get("MODD", b"")):
                    break
                ref, *tr = struct.unpack_from("<I8f", c["MODD"], 40 * j)
                if owns and not owns(tr[:3]):
                    continue
                offset = 4 * (ref & 0xFFFFFF)
                if offset + 4 > len(c.get("MODI", b"")):
                    continue
                mid = u(c["MODI"], offset)
                if not mid:
                    continue
                tint = None
                if j in interior_props:
                    tint = list(c["MODD"][40 * j + 36 : 40 * j + 39][::-1])
                if doodads is not None:
                    # Inspect the WMO in its own coordinates. Leave the ADT
                    # placement lists untouched and defer M2 reads to demand.
                    doodads.append([mid, *tr, tint, referenced[j]])
                else:
                    if tint is not None:
                        prop_colors[mid][len(props[mid])] = tint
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
    # Keep the original four-layer packet for older terrain. Additional
    # groups of four layers only allocate masks for chunks that use them.
    overlays = []
    heights = np.zeros((16, 16, 145), np.float32)
    holes = np.zeros((16, 16, 8), np.uint8)
    areas = np.zeros((16, 16), np.uint32)
    water = []
    base, objs, _, tex, *_, mini = entry
    if objs:
        objects(objs, col, row)
    if mini and name:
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
        for k, (idx, flags, ofs, _) in enumerate(struct.iter_unpack("<4I", c.get("MCLY", b""))):
            fid = ids[idx]
            if fid not in texids:
                texids.append(fid)
            slot = texids.index(fid)
            if k < 4:
                layers[y, x, k] = slot
                if k:
                    weights[y * 64 : y * 64 + 64, x * 64 : x * 64 + 64, k - 1] = alpha(
                        c["MCAL"][ofs:], flags
                    )
                continue
            page, channel = divmod(k - 4, 4)
            if page == len(overlays):
                overlays.append((np.zeros((32, 16, 4), np.uint8), []))
            info, masks = overlays[page]
            if channel == 0:
                # Upper half holds texture indices, lower half the mask
                # slice and active channel count. Slice 0 is valid.
                info[16 + y, x, 0] = len(masks)
                masks.append(np.zeros((64, 64, 4), np.uint8))
            info[y, x, channel] = slot
            info[16 + y, x, 1] = channel + 1
            masks[-1][:, :, channel] = alpha(c["MCAL"][ofs:], flags)
    # The standalone map inspector uses a smaller native mip for distant terrain.
    size = 256 if name else 128
    tilemaps = np.stack(
        [
            np.asarray(
                blp(i, None if name else size).convert("RGBA").resize((size, size))
            )
            for i in texids
        ]
    )
    result = dict(
        height=pack(heights),
        holes=pack(holes, "B"),
        areas=areas.ravel().tolist(),
        alpha=pack(weights, "B"),
        layers=pack(layers, "B"),
        maps=pack(tilemaps, "B"),
        water=water,
    )
    if overlays:
        result["overlays"] = [
            [pack(info, "B"), pack(masks, "B")] for info, masks in overlays
        ]
    return result


def tile(col, row, entry=None):
    name = None if entry else f"tile-{tile_version}-{col}-{row}"
    if entry is None:
        entry = catalog()[col, row]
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
        mini=bool(name and name + ".webp" in images),
        terrain=land,
        buildings=buildings,
        props=prop_models(static=name is None),
        textures=list(textures),
    )


def prop_models(static=False):
    models = {}
    for fid in props:
        try:
            obj = model(fid, static_prop=static)
            if (
                obj["parts"]
                or obj.get("emitters")
                or obj.get("ribbons")
                or obj.get("lamps")
            ):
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


def actor_skins():
    return {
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
