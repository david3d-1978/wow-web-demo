"""Convert a single model for the browser. No export files or disk cache."""

import json
import re
import struct

from engine.formats import creature_effects
from engine.inspection.asset_catalog import available, locate, uints
from engine.casc.archive import chunks, read
from engine.inspection.creature_match import candidates, mesh_info, folders, SLOTS
from engine.inspection.creature_skins import display_index
from engine.assets.equipment import MOUNTS
from engine.assets import prepare as p

BODIES = {data[0]: key for key, data in p.AVATARS.items()}
CUSTOM = {data["model"]: key for key, data in p.LOOKS.items()}
DEFAULTS = dict(p.actor_skins().values())
DEFAULTS.update({124494: {11: 124493}, 124495: {11: 124499}, 124452: {11: 124454}})
for _, mid, tex, *_ in MOUNTS:
    DEFAULTS.setdefault(mid, {2: tex})


def body_image(fid):
    if fid in CUSTOM:
        return p.skin_image(CUSTOM[fid], 0, 0, 0, 0)
    if fid not in BODIES:
        raise ValueError("没有对应体型")
    with p.pack_lock:
        key = BODIES[fid]
        try:
            p.outfit(key)
            return p.images[key + ".webp"]
        finally:
            p.images.clear()
            p.textures.clear()


def colors(db, fid, parts, override, mesh=None):
    types, _, glow = mesh or mesh_info(parts)
    selected = DEFAULTS.get(fid, {}).copy()
    if fid in CUSTOM:
        look = p.LOOKS[CUSTOM[fid]]
        selected.update({1: look["skin"][0], 6: look["hair"][0], 2: 137367})
    elif fid in BODIES:
        _, base, _, _, hair, _ = p.AVATARS[BODIES[fid]]
        selected.update({1: base, 6: hair, 2: 137367})
    choices = (
        candidates(db, fid, parts, types, selected, glow)
        if fid not in p.PLAYERS
        else []
    )
    sources = {slot: "项目配置" for slot in selected}
    if choices:
        preset = choices[0]
        selected.update(preset["textures"])
        sources.update({k: preset["source"] for k in preset["textures"]})
    name = db.name(fid)
    creature = name.startswith("creature/")
    if not choices and types.intersection(SLOTS):
        # Missing accessories must not discard a valid body texture.
        for slot, tex in zip(SLOTS, next(iter(display_index().get(fid, {})), ())):
            if slot in types and tex and available(tex):
                selected[slot] = tex
                sources[slot] = "DB2 部分"
    missing = [k for k in sorted(types & {1, 2, 6, 11, 12, 13}) if not selected.get(k)]
    if name and missing and (not creature or len(types) == 1):
        stem = re.sub(r"_(?:hu|be|dw|ni|or|sc|gn|tr|ta|dr)[mf]$", "", name[:-3])
        files = []
        if creature:
            directory, _, base = stem.rpartition("/")
            items = (
                (i, directory + "/" + file)
                for file, i in folders(db)[directory].items()
                if file.startswith(base)
            )
        else:
            items = db.matches(stem)
        for item, path in items:
            if path.startswith(stem) and path.endswith(".blp") and available(item):
                files.append((len(path), item))
                if len(files) >= 24:
                    break
        for k, (_, tex) in zip(missing, sorted(files)):
            selected[k] = tex
            sources[k] = "同名匹配"
    slots = []
    skins = {-1: 1}  # Keep the skeleton even for models with no replaceable texture.
    for k in sorted(types):
        tex = override.get(k, selected.get(k))
        if tex and available(tex):
            skins[k] = tex
        else:
            tex = None
            skins[k] = "neutral"
        source = "手动" if k in override else sources.get(k, "未指定")
        slots.append(dict(slot=k, id=tex, source=source if tex else "未指定"))
    return skins, slots, choices


def sequences(parts, requested):
    sk = dict(chunks(read(p.u(parts["SKID"])), False)) if parts.get("SKID") else None
    src = sk or parts
    m = src["SKS1"] if sk else parts["MD21"]
    count, offset = p.pair(m, 8 if sk else 28)
    extern = {
        (a, v): f for a, v, f in struct.iter_unpack("<HHI", src.get("AFID", b"")) if f
    }
    embedded, variants = {}, {}
    for i in range(count):
        sid, variant, duration, _, flags = struct.unpack_from(
            "<HHIfI", m, offset + 64 * i
        )
        external = extern.get((sid, variant))
        if requested and external == requested:
            return {i: external}
        if flags & 32 and duration and not flags & 64:
            if variant:
                variants[i] = (sid, variant)
            else:
                embedded.setdefault(sid, i)
    if requested:
        raise ValueError("此动画不在所选模型的 AFID 中")
    # Prefer common locomotion clips when the client has hundreds of actions.
    chosen = {embedded[sid]: 0 for sid in sorted(embedded)[:64]}
    # Some effects only exist on variants (e.g. Treasure Goblin's deaths).
    # Don't fetch unrelated clips or displace the normal locomotion set.
    if variants and len(chosen) < 64:
        data = parts["MD21"]
        n, base = p.pair(data, 96)
        extra = set()
        for a in range(base, base + 60 * n, 20):
            _, gl, nt, ot, nv, ov = struct.unpack_from("<HhIIII", data, a)
            if gl >= 0 or min(nt, nv) < 2:
                continue

            def has_keys(j):
                return (
                    j < min(nt, nv) and p.u(data, ot + j * 8) and p.u(data, ov + j * 8)
                )

            if not any(map(has_keys, chosen)):
                extra.update(filter(has_keys, variants))
        chosen.update(dict.fromkeys(sorted(extra)[: 64 - len(chosen)], 0))
    return chosen


def model_data(db, fid, parts, override, anim):
    mesh = mesh_info(parts)
    mesh[0].update(creature_effects.effect_slots(parts["MD21"]).intersection(SLOTS))
    skins, slots, choices = colors(db, fid, parts, override, mesh)
    chosen = sequences(parts, anim)
    # Missing replacements are previewed in neutral grey, never as another file.
    for key in ("neutral", "opaque-neutral", "mask-neutral"):
        p.textures[key] = len(p.textures)
    for tex in uints(parts.get("TXID", b"")):
        if not available(tex):
            for key in (tex, f"opaque-{tex}", f"mask-{tex}"):
                p.textures[key] = p.textures["neutral"]
    obj = p.model(fid, skins, custom=fid in CUSTOM, preview=chosen)
    if fid in p.PLAYERS:
        style = 2 if fid in CUSTOM else p.AVATARS[BODIES[fid]][5]
        keep = {
            0,
            style,
            401,
            501,
            701 if fid == 119940 else 702,
            1301,
            1702,
            1801 if fid == 119940 else 1802,
            2001,
            2201,
            2301,
        }
        obj["parts"] = [part for part in obj["parts"] if part[4].get("geoset") in keep]
    used = {part[4]["textureType"] for part in obj["parts"]}
    used.update(part[4].get("glowType") for part in obj["parts"])
    used.update(part[4].get("envType") for part in obj["parts"])
    used.update(part[4].get("overlayType") for part in obj["parts"])
    # An unassigned additive pass should not paint solid grey over a known
    # diffuse surface. Keep its slot visible for manual texture selection.
    visible = [
        part
        for part in obj["parts"]
        if part[3] < 3 or skins.get(part[4]["textureType"]) != "neutral"
    ]
    if visible:
        obj["parts"] = visible
    p.bind_effects(obj, parts, skins, chosen)
    if not obj["parts"] and not obj["emitters"] and not obj["ribbons"]:
        raise ValueError("没有可绘制的网格或特效")
    for e in obj["emitters"] + obj["ribbons"]:
        for layer in [e, *e.get("layers", [])]:
            used.add(layer["textureType"])
    # Variations can differ only in a texture unused by this mesh.
    variants = {}
    for choice in choices:
        files = {k: v for k, v in choice["textures"].items() if k in used}
        if files:
            label = db.localized.displays.get(choice["display"])
            variants.setdefault(
                tuple(files.items()), dict(choice, textures=files, label=label)
            )
    obj["clips"] = {
        k: v
        for k, v in obj["clips"].items()
        if v[0] > 0
        and (v[1] or obj["emitters"] or obj["ribbons"] or obj["uvAnimations"])
    }
    return dict(
        actor=obj,
        palettes=list(variants.values()),
        slots=[s for s in slots if s["slot"] in used],
        body=fid in p.PLAYERS and 1 not in override,
    )


def building(fid, parts, group):
    if "MOHD" not in parts or "GFID" not in parts:
        raise ValueError("需从 WMO 根文件打开此分组")
    groups = struct.unpack_from("<%dI" % p.u(parts["MOHD"], 4), parts["GFID"])
    if group and group not in groups:
        raise ValueError("此分组不属于所选 WMO")
    selected = [
        i
        for i, g in enumerate(groups)
        if g and (not group or g == group) and available(g)
    ]
    # Never expand a whole city in one request. Individual groups stay navigable.
    limit = 96
    result = p.wmo(parts, [], selected=set(selected[:limit]))
    meshes = [g for g in result["groups"] if g["parts"]]
    if not meshes:
        raise ValueError("分组没有可见批次，请切换到根文件或其他分组")
    return dict(
        groups=meshes,
        partial=len(selected) > limit or (not group and len(selected) < len(groups)),
    )


def preview(db, fid, group=0, anim=0, override=()):
    locate(fid)
    with p.pack_lock:
        try:
            data = read(fid)
            if data[:4] == b"MD21":
                result = model_data(
                    db, fid, dict(chunks(data, False)), dict(override), anim
                )
            elif data[:4] == b"REVM":
                result = building(fid, dict(chunks(data)), group)
            else:
                raise ValueError("选择 M2 模型或 WMO 建筑后可进行三维预览")
            result["textures"] = [
                key if slot == i else "neutral"
                for i, (key, slot) in enumerate(p.textures.items())
            ]
            header = json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
            header += b" " * (-len(header) % 4)
            return struct.pack("<I", len(header)) + header + p.blob
        finally:
            p.blob.clear()
            p.textures.clear()
