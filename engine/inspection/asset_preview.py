"""Convert a single model for the browser. No export files or disk cache."""

from array import array
from collections import defaultdict
from functools import lru_cache
import math
import re
import struct

from engine.formats import creature_effects
from engine.inspection.asset_catalog import available, locate, uints
from engine.inspection.weapons import component_default, journal as weapon_journal
from engine.casc.archive import chunks, read
from engine.inspection.creature_match import candidates, mesh_info, folders, SLOTS
from engine.inspection.creature_skins import display_index, rows
from engine.inspection.localized import optional
from engine.inspection.wmo_audio import soundtrack
from engine.inspection.mount_catalog import mount_mode, mount_pose
from engine.inspection.mount_customization import customization
from engine.inspection.mount_preview import resolve_actions, saddle
from engine.assets import equipment
from engine.assets.equipment import MOUNTS
from engine.assets import prepare as p, raid_sets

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


def unnamed_weapon_skins(db, fid, parts):
    """Resolve an unnamed raw weapon without depending on a local listfile."""
    try:
        models = weapon_journal(db).by_model
        if fid in models:
            return max(models[fid], key=len), "DB2"
        # Paired fist meshes have different IDs and vertex seams. Proximity
        # only limits the search. Require identical UV triangles on slot 2.
        faces = mesh_info(parts, uv=True).get(2)
        if faces and len(faces) >= 32:
            for delta in range(1, 9):
                for other in (fid + delta, fid - delta):
                    if other not in models:
                        continue
                    skin = next((s[2] for s in models[other] if s.get(2)), None)
                    if not skin:
                        continue
                    candidate = dict(chunks(read(other), False))
                    if faces == mesh_info(candidate, uv=True).get(2):
                        return {2: skin}, "同族 UV"
    except (
        ValueError,
        KeyError,
        IndexError,
        OSError,
        struct.error,
        NotImplementedError,
    ):
        pass
    return {}, ""


def colors(db, fid, parts, override, mesh=None, component=None):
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
    if component:
        for slot, file in component.skins.items():
            if slot not in selected and available(file):
                selected[slot] = file
                sources[slot] = "DB2"
    if choices:
        preset = choices[0]
        selected.update(preset["textures"])
        sources.update({k: preset["source"] for k in preset["textures"]})
    name = db.name(fid)
    creature = name.startswith("creature/")
    if not name and 2 in types and 2 not in selected and 2 not in override:
        skins, source = unnamed_weapon_skins(db, fid, parts)
        for slot, file in skins.items():
            if slot in types and slot not in selected and available(file):
                selected[slot] = file
                sources[slot] = source
    if not choices and types.intersection(SLOTS):
        # Missing accessories must not discard a valid body texture.
        for slot, tex in zip(SLOTS, next(iter(display_index().get(fid, {})), ())):
            if slot in types and tex and available(tex):
                selected[slot] = tex
                sources[slot] = "DB2 部分"
    missing = [k for k in sorted(types & {1, 2, 6, 11, 12, 13}) if not selected.get(k)]
    if name and missing and (not creature or len(types) == 1):
        stem = re.sub(r"_(?:hu|be|dw|ni|or|sc|gn|tr|ta|dr)[mf]$", "", name[:-3])
        if name.startswith("item/objectcomponents/weapon/"):
            # Paired fist models use ...left.m2 and ...right.m2 but share
            # ...blue.blp, ...gold.blp etc. Prefer DB2 above when present.
            stem = re.sub(r"_?(?:left|right)$", "", stem)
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


def sequences(parts, requested, *, ride=None, rider=False, walking=False):
    sk = dict(chunks(read(p.u(parts["SKID"])), False)) if parts.get("SKID") else None
    src = sk or parts
    m = src["SKS1"] if sk else parts["MD21"]
    count, offset = p.pair(m, 8 if sk else 28)
    if ride is not None:
        ride["actions"] = resolve_actions(m, offset, count)
        ride["skel"] = sk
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
    if walking:
        return {
            embedded[k]: 0
            for k in (0, 4, 5, 13, 15, 37, 38, 39, 91, 484, 806)
            if k in embedded
        }
    if rider:
        if 91 not in embedded:
            raise ValueError("当前角色没有可用的骑乘姿势")
        return {embedded[k]: 0 for k in (0, 15, 91, 484, 806) if k in embedded}
    # Prefer common locomotion clips when the client has hundreds of actions.
    priority = set(ride["actions"].values()) if ride else set()
    ordered = sorted(embedded, key=lambda sid: (sid not in priority, sid))
    chosen = {embedded[sid]: 0 for sid in ordered[:64]}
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


def model_data(
    db,
    fid,
    parts,
    override,
    anim,
    *,
    rider=False,
    walking=False,
    display=0,
    fitting=False,
):
    mesh = mesh_info(parts)
    component, palette = None, None
    if db.name(fid).startswith(
        ("item/objectcomponents/weapon/", "item/objectcomponents/shield/")
    ):
        component, palette = component_default(db, fid)
    variants = {52: component.override + 1} if component else None
    mesh[0].update(creature_effects.effect_slots(parts["MD21"]).intersection(SLOTS))
    mounts = db.localized.mounts.get(fid) if not (anim or rider or walking) else None
    ride = {} if mounts else None
    if display:
        if not mounts or display not in mounts:
            raise ValueError("坐骑展示记录与模型不匹配")
        # One file can have many colorways, including duplicate display rows.
        textures = mounts[display]["textures"]
        override = {**{k: v for k, v in zip(SLOTS, textures) if v}, **override}
    variant = (
        mounts.get(display) if display else next(iter((mounts or {}).values()), None)
    )
    custom = customization(variant["extra"]) if variant else None
    if custom:
        # Unlike ordinary creature palettes these choices also change the
        # mesh. Don't infer a skin from the first file in the directory.
        skins = {-1: 1, **custom["textures"], **override}
        choices = []
        slots = [
            dict(
                slot=k, id=skins.get(k), source="手动" if k in override else "DB2 定制"
            )
            for k in sorted(mesh[0])
            if skins.get(k)
        ]
    else:
        skins, slots, choices = colors(db, fid, parts, override, mesh, component)
    if display and not custom:
        for item in slots:
            if (
                item["slot"] in SLOTS
                and item["id"] == textures[SLOTS.index(item["slot"])]
            ):
                item["source"] = "DB2"
    chosen = sequences(parts, anim, ride=ride, rider=rider, walking=walking)
    # Missing replacements are previewed in neutral grey, never as another file.
    for key in ("neutral", "opaque-neutral", "mask-neutral"):
        p.textures[key] = len(p.textures)
    for tex in uints(parts.get("TXID", b"")):
        if not available(tex):
            for key in (tex, f"opaque-{tex}", f"mask-{tex}"):
                p.textures[key] = p.textures["neutral"]
    obj = p.model(
        fid,
        skins,
        custom=fid in CUSTOM,
        preview=chosen,
        variants=variants,
        geosets=custom and custom["geosets"],
    )
    if rider or fitting or walking or fid in CUSTOM:
        # Shared sockets and closed-finger rotations for independently loaded
        # weapons. Preserve all other tracks, including the mounted posture.
        m = parts["MD21"]
        if "sockets" not in obj:
            obj["sockets"] = dict(
                struct.unpack_from("<IH", m, p.u(m, 244) + 40 * i)
                for i in range(p.u(m, 240))
            )
        keys = obj.pop("fingerKeys", None) or p.table(m, 52, "h")[8:18].tolist()
        hand = {i: (1 if n < 5 else 2) for n, i in enumerate(keys) if i >= 0}
        for i, bone in enumerate(obj["bones"]):
            if bone[0] in hand:
                hand[i] = hand[bone[0]]
        grip = obj["clips"].get(15)
        if grip:
            obj["grip"] = [
                [hand[i], i, values]
                for i, channel, _, values, *_ in grip[1]
                if i in hand and channel == 1
            ]
        if rider or walking:
            obj["clips"].pop(15, None)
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
        if fitting:
            keep.update((1, 403, 503, 1302, 1502, 2002))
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
    p.bind_effects(obj, parts, skins, chosen, variants, palette)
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
    if ride is not None:
        ride["seat"] = saddle(parts["MD21"], ride.pop("skel"), obj["bones"])
        ride["riders"] = {key: look["model"] for key, look in p.LOOKS.items()}
        ride["variants"] = mounts
        ride["mode"] = mount_mode(fid)
        ride["pose"] = mount_pose(fid)
        if custom:
            ride["customization"] = custom
        ride["actions"] = {
            name: id for name, id in ride["actions"].items() if id in obj["clips"]
        }
    return dict(
        ride=ride,
        actor=obj,
        palettes=list(variants.values()),
        slots=[s for s in slots if s["slot"] in used],
        body=fid in p.PLAYERS and 1 not in override,
    )


# Local WMO coordinates, independent of ADT placement. The mine's exterior
# portals are deep inside the instance. The old keep has no portal records.
ENTRANCES = {
    108483: (271.8, -132.3, 31.3, 1, 1),
    106681: (4, -3, -0.4, -1, 0),
}


def walk_hints(fid, parts, loaded, portals):
    """Door sills and facing directions. The viewer verifies actual clearance."""
    if fid in ENTRANCES:
        return [ENTRANCES[fid]]
    info = parts.get("MOGI", b"")
    indoor = {
        i: not (p.u(info, 32 * i) & 0x48) for i in loaded if 32 * i + 32 <= len(info)
    }
    if not any(indoor.values()):
        return None
    refs = {}
    links = parts.get("MOPR", b"")
    for offset in range(0, len(links) - 7, 8):
        portal, group, side = struct.unpack_from("<HHh", links, offset)
        if group in indoor and side in (-1, 1):
            refs.setdefault(portal, []).append((group, side))
    vertices = parts.get("MOPV", b"")
    planes = parts.get("MOPT", b"")
    doors = []
    if all(indoor.values()):
        # An entirely indoor instance may share its entrance hall with
        # the outdoor cave. Prefer the actual instanceportal.m2 placement
        # over arbitrary room-to-room links. Its pivot sits below the sill.
        ids = parts.get("MODI", b"")
        props = parts.get("MODD", b"")
        for offset in range(0, len(props) - 39, 40):
            ref = 4 * (p.u(props, offset) & 0xFFFFFF)
            if ref + 4 > len(ids) or p.u(ids, ref) != 197007:
                continue
            x, y, z, qx, qy, qz, qw, scale = struct.unpack_from(
                "<8f", props, offset + 4
            )
            dx, dy = 2 * (qy * qy + qz * qz) - 1, -2 * (qx * qy + qw * qz)
            if all(map(math.isfinite, (x, y, z, dx, dy, scale))):
                doors.append(
                    ((-1, offset, 0), (x + dx, y + dy, z + scale * 0.8, dx, dy))
                )
    for i, sides in refs.items():
        if len(sides) != 2 or (i + 1) * 20 > len(planes):
            continue
        start, n, nx, ny, nz, _ = struct.unpack_from("<HH4f", planes, 20 * i)
        if n < 3 or (start + n) * 12 > len(vertices):
            continue
        points = struct.iter_unpack("<3f", vertices[start * 12 : (start + n) * 12])
        xs, ys, zs = zip(*points)
        if len(loaded) >= 24:
            # Visibility includes windows and vertical shafts even when the
            # player cannot walk through them.
            portals.append(
                [
                    sides[0][0],
                    sides[1][0],
                    min(xs),
                    min(ys),
                    min(zs),
                    max(xs),
                    max(ys),
                    max(zs),
                ]
            )
        sides = [(indoor[g], side) for g, side in sides]
        if abs(nz) > 0.4 or not any(room for room, _ in sides):
            continue
        z = min(zs)
        width = math.hypot(max(xs) - min(xs), max(ys) - min(ys))
        if (
            max(zs) - z < 1.9
            or width < 1.1
            or not all(map(math.isfinite, (nx, ny, z, width)))
        ):
            continue
        x, y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        # Each MOPR points to the neighbour. Its side describes the
        # originating room, so follow the outdoor reference into the room.
        interior = all(room for room, _ in sides)
        for room, side in sides:
            if interior or not room:
                doors.append(
                    (
                        (interior, z if not interior else i, -width),
                        (x, y, z, nx * side, ny * side),
                    )
                )
    return [door for _, door in sorted(doors)[:32]]


def _minimap_rows():
    # WMOMinimapTexture is related to the WMO root ID, not the file ID.
    fields = {0: (3, 0), 1: (3, 0), 2: (3, 0), 3: (5, 0)}
    yield from rows(1323241, 0x01230A50, fields, parent=True)


@lru_cache(maxsize=1)
def _minimap_index():
    # Only keep compact numeric references. Never read BLPs during preview.
    roots = defaultdict(lambda: array("I"))
    for _, group, x, y, file, root in optional(_minimap_rows):
        if root and file:
            roots[root].extend((group, x & 255, y & 255, file))
    return roots


def minimap_tiles(parts, meshes):
    tiles = _minimap_index().get(p.u(parts["MOHD"], 32))
    bounds = parts.get("MOGI", b"")
    if not tiles:
        return
    groups = {mesh["room"]: mesh for mesh in meshes}
    for room, col, row, fid in struct.iter_unpack("<4I", tiles):
        if room not in groups or (room + 1) * 32 > len(bounds) or not available(fid):
            continue
        # Each 256px tile covers 128 local units, anchored at the lower
        # left of its group. Edge tiles can be smaller and alpha-padded.
        x, y = struct.unpack_from("<2f", bounds, room * 32 + 4)
        groups[room].setdefault("tiles", []).append([fid, x + col * 128, y + row * 128])


def has_population(fid):
    # Only needed for walkable shells that have no decor of their own.
    from engine.inspection.world_population import population

    return bool(population(fid)["jobs"])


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
    limit = 104  # Include all Ironforge groups, still cap larger cities.
    loaded = set(selected[:limit])
    portals = []
    walk = None if group else walk_hints(fid, parts, loaded, portals)
    # Duskwood and Goldshire ADTs select both Set_C and NameSet 2.
    # Doodad sets and audio name sets are otherwise independent.
    count = len(parts.get("MODS", b"")) // 32
    nameset = 2 if fid in (106747, 106851) else 0
    layout = 2 if nameset and count > 2 else int(count > 1)
    placements = []
    result = p.wmo(
        parts,
        [[0, 0, 0, 0, 0, 0, 1, layout]],
        selected=loaded,
        collision=walk is not None,
        doodads=placements,
    )

    meshes = [g for g in result["groups"] if g["parts"]]
    if not meshes:
        raise ValueError("分组没有可见批次，请切换到根文件或其他分组")
    if walk:
        minimap_tiles(parts, meshes)
    return dict(
        groups=meshes,
        walk=walk,
        sound=soundtrack(p.u(parts["MOHD"], 32), nameset) if walk else None,
        hasPopulation=walk is not None
        and not placements
        and not result["lights"]
        and has_population(fid),
        decor=dict(
            placements=placements,
            lights=result["lights"],
            layout=layout,
            portals=portals,
            rooms=[g["room"] for g in meshes],
        )
        if placements or (not group and result["lights"])
        else None,
        partial=len(selected) > limit or (not group and len(selected) < len(groups)),
    )


def preview(
    db,
    fid,
    group=0,
    anim=0,
    override=(),
    *,
    rider=False,
    walking=False,
    display=0,
    raid=0,
):
    if raid and (
        fid not in CUSTOM
        or group
        or anim
        or override
        or display
        or raid not in raid_sets.sets()
    ):
        raise ValueError("无效的套装预览")
    if walking and (fid not in CUSTOM or group or anim or override or display or rider):
        raise ValueError("漫游角色参数无效")
    if rider and (fid not in CUSTOM or group or anim or override or display):
        raise ValueError("骑手参数无效")
    locate(fid)
    with p.pack_lock:
        try:
            data = read(fid)
            if data[:4] == b"MD21":
                result = model_data(
                    db,
                    fid,
                    dict(chunks(data, False)),
                    dict(override),
                    anim,
                    rider=rider,
                    walking=walking,
                    display=display,
                    fitting=bool(raid),
                )
                if raid:
                    result["outfit"] = raid_sets.outfit(raid, CUSTOM[fid])
            elif data[:4] == b"REVM":
                result = building(fid, dict(chunks(data)), group)
            else:
                raise ValueError("选择 M2 模型或 WMO 建筑后可进行三维预览")
            return _packet(result)
        finally:
            p.blob.clear()
            p.textures.clear()


_packet = p.model_packet


def doodad_packet(ids):
    """Pack one bounded batch of M2 models, independent of instance positions."""
    with p.pack_lock:
        try:
            for fid in ids:
                p.props[fid] = []
            return _packet(dict(props=p.prop_models()))
        finally:
            p.props.clear()
            p.blob.clear()
            p.textures.clear()


def _armory():
    # Match the game's equipment names, handedness and calibrated M2 scales.
    kinds = {
        item: kind
        for kind, keys in equipment.WEAPON_KINDS.items()
        for item in keys.split()
    }
    titles = {key: name for key, name, *_ in equipment.ITEMS}
    titles.update({key: name for key, _, name, *_ in equipment.MINE_ITEMS})
    for key, name, kind, *_ in equipment.class_gear.WEAPONS:
        kinds[key] = kind
        titles[key] = name
    icons = {key: icon for key, _, _, icon, *_ in equipment.ITEMS}
    icons.update({key: icon for key, _, _, _, icon, *_ in equipment.MINE_ITEMS})
    icons.update(
        {
            key: equipment.class_gear.ICONS[kind]
            for key, _, kind, *_ in equipment.class_gear.WEAPONS
        }
    )
    for slot, fid, texture, scale, key in MOUNTS:
        if slot not in (0, 1, 2):
            continue
        kind = kinds[key] if slot else "shield"
        yield (
            key,
            dict(
                id=key,
                name=titles[key],
                icon=icons[key],
                kind=kind,
                slot=slot,
                file=fid,
                texture=texture,
                scale=scale,
                twoHand=kind not in ("shield", "sword", "axe", "mace", "wand"),
            ),
        )


ARMORY = dict(_armory())


def weapon(key, display=None, book=None):
    options = {}
    fallback = []
    if display:
        fid = display.file
        source = dict(chunks(read(fid), False))
        m = source["MD21"]
        slots = {p.u(m, p.u(m, 84) + 16 * i) for i in range(p.u(m, 80))}
        skins = book.resolve_skins(display, slots)
        fallback = sorted(skins.keys() - display.skins.keys())
        options = dict(
            model_parts=source,
            particle_colors=book.palettes.get(display.color),
            variants={52: display.override + 1},
        )
    else:
        spec = ARMORY[key]
        fid, skins = spec["file"], {2: spec["texture"]}
    with p.pack_lock:
        try:
            model = p.model(fid, skins, equipment=True, **options)
            if not model["parts"] and not model["emitters"] and not model["ribbons"]:
                raise ValueError("当前外观缺少可用模型")
            model["file"] = fid
            return _packet(dict(weapon=model, skins=skins, fallback=fallback))
        finally:
            p.blob.clear()
            p.textures.clear()
