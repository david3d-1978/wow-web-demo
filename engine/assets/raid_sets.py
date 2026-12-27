"""Raid appearance journal. Only public TransmogSet members from known raid groups."""

from collections import defaultdict
from functools import lru_cache
from threading import Lock
import struct

import numpy as np
from engine.assets import prepare as p
from engine.casc.archive import chunks, read
from engine.inspection.creature_skins import rows

# TransmogSetGroup, in raid order. 22–27 are armor-type appearances.
GROUPS = (
    44,
    43,
    42,
    41,
    40,
    39,
    38,
    37,
    36,
    35,
    34,
    33,
    32,
    31,
    10,
    30,
    29,
    28,
    8,
    56,
    62,
    166,
    169,
    172,
    176,
    183,
    190,
    192,
    195,
    211,
    225,
    273,
    305,
    330,
    372,
    404,
)
CLASSES = "战士 圣骑士 猎人 潜行者 牧师 死亡骑士 萨满祭司 法师 术士 武僧 德鲁伊 恶魔猎手 唤魔师".split()
RACES = {"human": 1, "orc": 2, "dwarf": 3, "nightElf": 4, "undead": 5, "bloodElf": 10}
VARIANTS = {
    13193: "普通",
    2015: "英雄",
    13145: "史诗",
    1641: "随机",
    13293: "10人",
    13291: "25人",
    13292: "英雄",
}
SLOTS = {
    1: "头部",
    3: "肩部",
    5: "胸部",
    20: "长袍",
    9: "手腕",
    10: "手套",
    6: "腰带",
    7: "腿部",
    8: "脚部",
    16: "披风",
}
ATLAS = (
    (0, 0, 128),
    (0, 128, 128),
    (0, 256, 64),
    (256, 0, 128),
    (256, 128, 64),
    (256, 192, 128),
    (256, 320, 128),
    (256, 448, 64),
)
_lock = Lock()


@lru_cache(maxsize=1)
def sets():
    locations = dict(rows(1576116, 0xEDA13DE2, {}, strings=(0,)))
    result = {}
    for key, mask, flags, group, label, name in rows(
        1376213,
        0xC6875C71,
        {1: (5, 0), 2: (5, 0), 4: (3, 0), 5: (5, 0), 6: (5, 0)},
        strings=(0,),
    ):
        if group not in GROUPS or label not in VARIANTS or not name:
            continue
        tier = GROUPS.index(group) + 1
        variant = VARIANTS[label]
        if tier == 9:
            variant = "联盟" if flags & 4 else "部落"
        if tier <= 6:
            variant = "经典"
        if tier == 10 and label == 13291:
            variant = "圣化"
        result[key] = dict(
            id=key,
            tier=tier,
            name=name,
            mask=mask,
            source=locations[group],
            variant=variant,
        )
    return result


def journal():
    with _lock:
        return dict(
            classes=CLASSES,
            sets=list(sets().values()),
            bodies={k: v["model"] for k, v in p.LOOKS.items()},
        )


@lru_cache(maxsize=1)
def _items():
    # One appearance may have dozens of alternate sources. Bit zero marks
    # the primary item for the slot. Avoid holding entire DB2 tables.
    wanted = defaultdict(list)
    for _, key, modified, flags in rows(
        1376212, 0xE6EFF061, {0: (1, 0), 1: (1, 0), 2: (3, 0)}
    ):
        if flags & 1 and key in sets():
            wanted[modified].append(key)
    appearances = defaultdict(list)
    ids = set()
    for modified, item, appearance in rows(
        982457, 0x03A6C979, {0: (5, 0), 1: (5, 0), 3: (5, 0)}
    ):
        if modified in wanted:
            ids.add(item)
            appearances[appearance].append((item, modified))
    slots = {
        item: slot
        for item, slot in rows(841626, 0x9A2A4834, {3: (3, 0)})
        if item in ids and slot in SLOTS
    }
    outfits = defaultdict(list)
    displays = set()
    for appearance, display, icon in rows(982462, 0x481C4281, {1: (5, 0), 2: (5, 0)}):
        for item, modified in appearances.get(appearance, ()):
            if item not in slots:
                continue
            displays.add(display)
            for key in wanted[modified]:
                outfits[key].append((slots[item], item, display, icon))
    models = set()
    textures = set()
    records = {}
    layers = defaultdict(list)
    styles = {}
    for display, override, color, m1, m2, t1, t2, k1, k2, *groups in rows(
        1266429,
        0x9F3AB8A9,
        {0: (3, 0), 2: (3, 0), 10: (4, 2), 11: (4, 2), 12: (4, 2), 14: (4, 6)},
    ):
        if display in displays:
            records[display] = ((m1, t1, k1), (m2, t2, k2))
            styles[display] = (override, color, groups)
            models.update((m1, m2))
            textures.update((t1, t2))
    for _, region, resource, display in rows(
        1280614, 0xAA462C0E, {0: (3, 0), 1: (5, 0)}, parent=True, parent_ids=displays
    ):
        if 0 <= region < len(ATLAS):
            layers[display].append((region, resource))
            textures.add(resource)
    extra = defaultdict(dict)
    for _, resource, kind, side, display in rows(
        4050937,
        0x52510D63,
        {0: (5, 0), 1: (3, 0), 2: (5, 0)},
        parent=True,
        parent_ids=displays,
    ):
        if resource and kind:
            extra[display, side][kind] = resource
            textures.add(resource)
    textures.discard(0)
    models.discard(0)
    tf = {
        file: res
        for file, usage, res in rows(
            982459, 0xBD7C74C2, {0: (5, 0), 1: (1, 0)}, parent=True, parent_ids=textures
        )
        if not usage
    }
    mf = {
        file: res
        for file, res in rows(1337833, 0x2AE4E788, {1: (5, 0), 4: (1, 0)})
        if res in models
    }
    components = defaultdict(list)
    skins = defaultdict(list)
    for file, sex, _, race, side in rows(
        1349053, 0xAD90D87A, {0: (3, 0), 1: (3, 0), 2: (3, 0), 3: (5, 0)}
    ):
        if file in mf:
            components[mf.pop(file)].append((file, sex, race, side))
    for file, res in mf.items():
        components[res].append((file, 2, 0, 3))
    for file, sex, _, race in rows(
        1278239, 0xB32B030A, {0: (3, 0), 1: (3, 0), 2: (3, 0)}
    ):
        if file in tf:
            skins[tf.pop(file)].append((file, sex, race, 3))
    for file, res in tf.items():
        skins[res].append((file, 2, 0, 3))
    return outfits, records, layers, extra, components, skins, styles


@lru_cache(maxsize=1)
def icons():
    return {icon for outfit in _items()[0].values() for _, _, _, icon in outfit if icon}


# ItemDisplayInfo.AttachmentGeosetGroup indices depend on the inventory
# slot. Shared fitted armor may receive selections from several items.
_FITTED = {
    1: (27, 21),
    3: (26,),
    5: (8, 10, 13, 22, 28),
    20: (8, 10, 13, 22, 28),
    6: (18,),
    7: (11, 9, 13),
    8: (5, 20),
    10: (4, 23),
    16: (15,),
}
_ATTACHED = {11: 27, 5: 26, 6: 26, 53: 18}


@lru_cache(maxsize=1)
def _palettes():
    wanted = {color for _, color, _ in _items()[-1].values() if color}
    try:
        return {
            key: tuple(colors)
            for key, *colors in rows(
                1284820, 0xD58506F1, {0: (4, 3), 1: (4, 3), 2: (4, 3)}
            )
            if key in wanted
        }
    except (KeyError, ValueError, OSError, NotImplementedError, struct.error):
        return {}


def resolve(key, body, options=None):
    if key not in sets() or body not in p.LOOKS:
        raise ValueError("无效的套装或体型")
    race = RACES[body.removesuffix("Female").removesuffix("Male")]
    sex = int(body.endswith("Female"))
    outfits, records, layers, extra, components, skins, styles = _items()

    def choose(group, side=3):
        return max(
            (
                (int(r == race), int(g == sex), int(s == side), f)
                for f, g, r, s in group
                if r in (0, race) and g in (2, 3, sex) and s in (3, side)
            ),
            default=(0, 0, 0, None),
        )[-1]

    def alternate_layer(item, slot, region):
        for other, members2 in outfits.items():
            if sets()[other]["tier"] != sets()[key]["tier"]:
                continue
            for slot2, item2, display2, _ in members2:
                if item2 != item or slot2 != slot:
                    continue
                for region2, res2 in layers.get(display2, ()):
                    if region2 == region and (file := choose(skins.get(res2, ()))):
                        yield sets()[other]["variant"] != "普通", other, file

    pieces = []
    missing = []
    models = {}
    unresolved = []
    paint = []
    cloak = None
    robe = False
    members = outfits.get(key, ())
    # A belt's second component can list the same full-body model as the
    # chest/gloves but mark it as a rigid attachment. The fitted reference
    # wins for this outfit, independent of item order. Keep separate buckles.
    fitted = {
        model
        for _, _, display, _ in members
        for model, _, kind in records.get(display, ())
        if model and kind == 1
    }
    for slot, item, display, icon in sorted(
        members, key=lambda v: list(SLOTS).index(v[0])
    ):
        pieces.append(
            dict(slot=slot, label=SLOTS[slot], id=item, display=display, icon=icon)
        )
        robe |= slot == 20
        for region, res in layers.get(display, ()):
            group = skins.get(res, ())
            fid = choose(group)
            # Some atlas regions exist for just one sex in the public table.
            # The UV rectangle is shared, unlike a fitted mesh.
            if not fid and len(group) == 1 and group[0][2] == 0:
                fid = group[0][0]
            # Some public texture resources have no TextureFileData row.
            # Restrict substitutions to the same item, tier and atlas region.
            if not fid and not group:
                match = min(alternate_layer(item, slot, region), default=None)
                if match:
                    _, other, fid = match
                    pieces[-1].setdefault("fallback", []).append([region, other, fid])
            if fid:
                paint.append((region, slot, fid))
            else:
                missing.append(SLOTS[slot])
        for side, (model, tex, _) in enumerate(records.get(display, ())):
            if slot == 16 and tex and not model:
                cloak = choose(skins.get(tex, ()))
            if not model:
                continue
            fid = choose(components.get(model, ()), side)
            if not fid:
                missing.append(SLOTS[slot])
                continue
            types = {2: tex, **extra.get((display, side), {})}
            files = {
                kind: choose(skins.get(res, ())) for kind, res in types.items() if res
            }
            attach = (
                -1
                if model in fitted
                else {1: 11, 3: 6 - side, 6: 53, 16: 12}.get(slot, -1)
            )
            if options is not None:
                opt = options.setdefault((fid, attach), {"variants": {}})
                override, color, groups = styles[display]
                variants = opt["variants"]
                if attach == -1:
                    opt["body_atlas"] = True
                    for group, value in zip(_FITTED.get(slot, ()), groups):
                        if value < 99:
                            variants[group] = max(variants.get(group, 1), value + 1)
                elif attach in _ATTACHED and override < 99:
                    variants[_ATTACHED[attach]] = override + 1
                if color:
                    opt["particle_colors"] = _palettes().get(color)
            # Several items can reference the very same body mesh. One may
            # supply the glow and mask slots which another leaves unresolved.
            unresolved.extend(
                ((fid, attach), k, slot) for k, v in files.items() if not v
            )
            models.setdefault((fid, attach), {}).update(
                {k: v for k, v in files.items() if v}
            )
    missing.extend(SLOTS[slot] for part, k, slot in unresolved if k not in models[part])
    # Dress from the inside out. A robe covers the legs; belt and gloves go last.
    order = (7, 8, 5, 20, 9, 10, 6)
    paint.sort(key=lambda x: order.index(x[1]) if x[1] in order else 0)
    return pieces, models, paint, robe, cloak, missing


def _bones(m, skel):
    source, offset = (skel["SKB1"], 0) if skel else (m, 44)
    n, o = p.pair(source, offset)
    names = [p.u(source, o + 88 * i + 12) for i in range(n)]
    pivots = np.array(
        [struct.unpack_from("<3f", source, o + 88 * i + 76) for i in range(n)]
    )
    return names, pivots


@lru_cache(maxsize=len(p.LOOKS))
def _body(body):
    parts = dict(chunks(read(p.LOOKS[body]["model"]), False))
    m = parts["MD21"]
    skel = dict(chunks(read(p.u(parts["SKID"])), False)) if "SKID" in parts else None
    att, base = (skel["SKA1"], 0) if skel else (m, 240)
    n, offset = p.pair(att, base)
    sockets = dict(struct.unpack_from("<IH", att, offset + i * 40) for i in range(n))
    names, pivots = _bones(m, skel)
    # Only unambiguous M2CompBone name hashes are usable across skeletons.
    lookup = {}
    for i, name in enumerate(names):
        if name:
            lookup[name] = i if name not in lookup else None
    return sockets, lookup, pivots


def _fit_skin(m, lookup, bones):
    # Mesh and character bone indices differ. A knee and its helper bone
    # can have identical pivots yet rotate differently during a run.
    names, pivots = _bones(m, None)
    n, start = p.pair(m, 60)
    skin = np.frombuffer(m, "B", 48 * n, start).reshape(-1, 48)[:, 12:20].copy()
    indices = skin[:, 4:]
    active = skin[:, :4] != 0
    indices[~active] = 0
    if not len(pivots) or not n or indices.max() >= len(pivots):
        raise ValueError("incompatible collection skeleton")
    remap = np.zeros(len(names), dtype=np.uint8)
    for i in np.unique(indices[active]):
        target = lookup.get(names[i])
        # Some meshes have correctly fitted vertices but pivots from a
        # different build of the rig. Only use distance for unnamed bones.
        if target is None:
            distances = np.linalg.norm(bones - pivots[i], axis=1)
            target = int(distances.argmin())
            if distances[target] > 0.08:
                raise ValueError("incompatible collection bone")
        if target > 255:
            raise ValueError("bone overflow")
        remap[i] = target
    indices[:] = remap[indices]
    return skin


def component(fid, slot, skins, body, options, source):
    model = p.model(fid, skins, equipment=True, model_parts=source, **options)
    if not model["parts"]:
        raise ValueError("empty model")
    if slot == -1:
        _, lookup, bones = _body(body)
        model["skin"] = p.pack(_fit_skin(source["MD21"], lookup, bones), "B")
    model["file"] = fid
    return model


def outfit(key, body):
    options = {}
    pieces, models, paint, robe, cloak, missing = resolve(key, body, options)
    if not pieces:
        raise ValueError("套装没有可用部件")
    sockets = _body(body)[0]
    parts = []
    for (fid, slot), skins in models.items():
        try:
            source = dict(chunks(read(fid), False))
            model = component(fid, slot, skins, body, options[fid, slot], source)
            parts.append([slot, model])
        except (
            KeyError,
            ValueError,
            IndexError,
            struct.error,
            OSError,
            NotImplementedError,
        ):
            missing.append(f"模型 {fid}")
    return dict(
        pieces=pieces,
        parts=parts,
        robe=robe,
        sockets=sockets,
        cloak=p.texture(cloak) if cloak else None,
        layers=[[*ATLAS[r], p.texture(file)] for r, _, file in paint],
        missing=sorted(set(missing)),
    )
