"""Evidence for creature texture assignments. Only read named local resources."""

from collections import defaultdict
from functools import lru_cache
import re
import struct

import numpy as np

from engine.inspection.asset_catalog import available
from engine.casc.archive import chunks, read
from engine.inspection.creature_skins import display_index
from engine.formats.binary import pair, table, u

SLOTS = (11, 12, 13, 5)

# The optional listfile normally identifies the body, body flame and wing flame.
# Match the exact bad DB2 row so corrected or different builds stay untouched.
FLAME_REPAIRS = {
    (512303, 38370, (512371, 512374, 512302)): (512367, 512370, 512373),
    (512819, 38244, (513946, 512370, 513946)): (513946, 512370, 512373),
}

# Non-obvious relatives found by comparing UV faces across the installation.
# These are candidates, not assignments. Check the actual meshes on every build.
RELATIVES = {
    "dreammoonkin": "druidowlbear2",
    "rakazodu": "trolllich",
    "apprentice_souschef": "pandarenmalekid",
    "eyeofkilrog_pet": "spells",
    "goblinboar": "boar2",
    "boarhuffer": "boar2",
    "valkierdark": "valkier",
    "humanmalewizard": "humanmaleblacksmith",
    "faeriedragonghost": "faeriedragon3",
}
READ_ERRORS = (
    KeyError,
    ValueError,
    IndexError,
    OSError,
    struct.error,
    NotImplementedError,
)


def mesh_info(parts, uv=False, *, secondary=None):
    """Use the drawn SKIN batches. Ignore unused MD21 declarations and empty batches."""
    m = parts["MD21"]
    skin = read(u(parts["SFID"]))
    lookup = table(m, 128, "H")
    offsets = u(m, 84)
    n, base = pair(skin, 36)
    slots = set()
    fixed = set()
    groups = defaultdict(set)
    glow = set()
    for j in range(n):
        batch = struct.unpack_from("<BB11H", skin, base + 24 * j)
        _, high, _, _, start, count = struct.unpack_from(
            "<6H", skin, u(skin, 32) + 48 * batch[3]
        )
        start += high << 16
        if not count or start + count > u(skin, 12):
            continue
        for layer in range(batch[8]):
            i = int(lookup[batch[9] + layer])
            slot = u(m, offsets + 16 * i)
            if not slot:
                fixed.add(u(parts["TXID"], 4 * i))
                continue
            slots.add(slot)
            if layer and secondary is not None:
                secondary.add(slot)
            if batch[2] == 32771 and layer == 2:
                glow.add(slot)
            if uv:
                groups[slot].add((start, count))
    if not uv:
        return slots, fixed, glow
    # Compare per-slot faces ignoring seam splits, vertex order and winding.
    count, offset = pair(m, 60)
    if count > 65536 or u(skin, 12) > 120000:
        return {}
    positions = np.frombuffer(m, "<f4", count * 12, offset).reshape(-1, 12)[:, 8:10]
    coords = np.ascontiguousarray(positions).view("<u8").ravel()
    indices = table(skin, 4, "H")[table(skin, 12, "H")]
    result = {}
    for slot, spans in groups.items():
        used = np.concatenate([indices[start : start + n] for start, n in spans])
        faces = np.sort(coords[used].reshape(-1, 3), axis=1)
        result[slot] = {face.tobytes() for face in faces}
    return result


@lru_cache(maxsize=1)
def folders(db):
    by_folder = defaultdict(dict)
    for fid, path in db.matches("creature/"):
        if path.startswith("creature/") and path.endswith((".blp", ".m2")):
            folder, _, filename = path.rpartition("/")
            by_folder[folder][filename] = fid
    return by_folder


def family_names(folder, stem):
    # Some low detail variants live in separate directories.
    base = folder.split("/")[-1]
    if base in RELATIVES:
        yield RELATIVES[base]
    for name in dict.fromkeys([base, stem]):
        yield name
        root = re.sub(
            r"(?:_?(?:megalow|lowres|low\d*|legacy|pet|nobody|sorted|1batch|arm|sword|spiked|small))+$",
            "",
            name,
        )
        if len(root) >= 4 and root != name:
            yield root


def siblings(db, path, fid):
    folder, _, filename = path.rpartition("/")
    stem = filename[:-3]
    dirs = folders(db)
    found = {}
    for key in family_names(folder, stem):
        for file, i in dirs.get("creature/" + key, {}).items():
            if file.endswith(".m2") and i != fid:
                found[i] = file[:-3]

    def rank(i):
        name = found[i]
        return (-len(common_prefix(stem, name)), len(name), i)

    return sorted(found, key=rank)[:16]


def common_prefix(a, b):
    return a[
        : next((j for j, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    ]


def uv_matches(db, path, fid, parts, slots):
    """Use only a single donor covering all requested texture types."""
    donors = siblings(db, path, fid)
    if not donors:
        return []
    target = mesh_info(parts, True)
    if not all(len(target.get(k, ())) >= 8 for k in slots):
        return []

    def points(faces):
        uv = np.frombuffer(b"".join(faces), "<f4").reshape(-1, 2)
        return {p.tobytes() for p in np.rint(uv * 128)}

    matches = []
    for donor in donors:
        try:
            other = mesh_info(dict(chunks(read(donor), False)), True)
        except READ_ERRORS:
            continue
        if (
            len(slots) > 1
            and set(other) == {11}
            and all(target[k] <= other[11] for k in slots)
        ):
            # Some variants split one original atlas over several batches.
            matches.append((1.0, donor, "共图"))
            continue
        if not all(k in other for k in slots):
            continue
        score = min(len(target[k] & other[k]) / len(target[k]) for k in slots)
        if score >= 0.70:
            matches.append((score, donor, "面"))
        elif re.search(r"(?:mega)?low\d*$", path[:-3]) or score >= 0.60:
            # Different tessellation on low-detail meshes. Only consider
            # related names and require substantial UV point overlap.
            ratios = []
            for slot in slots:
                a, b = points(target[slot]), points(other[slot])
                ratios.append(len(a & b) / len(a) if len(a) >= 32 else 0)
            if min(ratios) >= 0.73:
                matches.append((min(ratios), donor, "点"))
    return sorted(matches, key=lambda x: (x[2] != "面", -x[0], x[1]))


def skin_names(files, stem):
    for name, item in files.items():
        if not (name.startswith(stem) and name.endswith(".blp")):
            continue
        suffix = name[len(stem) : -4].lstrip("_")
        if suffix.startswith("skin") and not re.search(
            "alpha|mask|glow|specular|normalmap|wing", suffix
        ):
            yield item


def paired(files, patterns):
    """Join material roles by the same color token, never by name length."""
    for name in files:
        if not name.endswith(".blp"):
            continue
        match = re.fullmatch(re.escape(patterns[0]).replace(r"\*", "(.*?)"), name[:-4])
        if not match:
            continue
        color = match.group(1) if match.groups() else ""
        values = [files.get(p.replace("*", color) + ".blp") for p in patterns]
        if all(values):
            yield values


# Legacy naming conventions for meshes without a complete display record.
# Asterisk binds one shared color across the entire row. No file numbers.
ROLE_NAMES = {
    "doomguard": ("balrogskin*", "balrogwing*"),
    "succubus": ("succubusnewskin*", "succubusskinwing*", "succubushair*"),
    "windserpent": ("windserpentskin*", "windserpentwingskin*"),
    "spectralsaberworg2": ("spectralsaberworg2*", "spectralsaberworg2_lightning*"),
    "seavrykulmale": ("seavrykulmaleskin*", "seavrykulmalebeard*", "seavrykulmalenet*"),
    "valkierdark": ("valkierfemaleskin*", "valkierfemalehair*", "valkierwing*"),
    "orcmalewarriorheavy": ("orcnpcskin", "orcmalesamuhairskin"),
    "highelf": ("highelfmalepriest", "highelfmalehair*"),
    "dryad": ("dryadskin*", "dryadeyeglow"),
    "wyvern": ("wyvernskin01*", "wyvernskin02*"),
    "northrendbearmount": ("northrendbearmountskin*1", "northrendbearmountskin*2"),
    "twilightascendantearth": (
        "twillightascendantearth01",
        "twillightascendantearth02",
    ),
    "roguemount": ("roguemountraven_*", "roguemountsaddle_*"),
    "terongorefiend_mounted": ("terongorefiend3", "shoulder_robe_raidwarlockblue_e_01"),
    "warden": ("warden*", "warden*"),
    "dwarfbearmount": ("dwarfbearmount_*", "dwarfbearmountsaddle_*"),
    "caterpillarpet": ("caterpillarpet", "caterpillarpet_4209577"),
    "rexxar": ("rexxar", "rexxarhair", "rexxararmor"),
    "keeperofthegrove": ("keeperofthegroveskin", "keeperofthegroveskin2"),
    "titanfemale": ("titanfemaleskin_01", "titanfemaleskin_02"),
    "pitlord": ("pitlord_mat_a", "pitlord_mat_b"),
    "titanconstruct": ("titanconstruct1", "titanconstruct2"),
    "jadechinesedragon": ("jadechinesedragon", "jadechinesedragonwing"),
}


def role_options(stem, family, files, slots, glow):
    if family == "druidowlbear":
        tauren = "tauren" in stem
        prefix = family + ("ta" if tauren else "ne") + "skin"
        parts = [prefix + "1", prefix + "2"]
        if 13 in slots:
            parts.append(
                "druidformsepicarmor" + ("horde" if tauren else "alliance") + "owlbear"
            )
        yield from paired(files, parts)
    if family == "koboldchild":
        # The pick geoset has no matching variant column in the public rows.
        for name in sorted(files):
            if name.startswith(stem + "_body_"):
                yield from paired(files, (name[:-4], stem + "_pick_1"))
    if family in ROLE_NAMES and len(slots) == len(ROLE_NAMES[family]):
        yield from paired(files, ROLE_NAMES[family])
    if len(slots) == 2:
        if slots[1] in glow:
            yield from paired(files, (stem + "_*", stem + "_*_glow"))
            yield from paired(files, (stem + "_skin", stem + "_glow"))
        for role in ("saddle", "wing", "wings", "armor"):
            yield from paired(files, (stem + "_body_*", stem + "_" + role + "_*"))


def single_names(stem, family, files):
    for name, item in files.items():
        if not name.endswith(".blp"):
            continue
        base = name[:-4]
        if stem.endswith("_ghost") and base.endswith("_ghost"):
            yield item
        elif re.fullmatch(
            r"(?:[a-z]+)?" + re.escape(stem) + "skin(?:_?[a-z0-9]*)", base
        ) and not re.search("eye|glow|alpha|mask|specular", base):
            yield item
        elif base.endswith("skin_" + stem) or base == stem.replace("_", ""):
            yield item
        elif family == "druidbear" and base.startswith(
            "druidtaurenbearskin" if "tauren" in stem else "druidbearskin"
        ):
            yield item
        elif family == "druidcatworgen" and base.startswith("druidcatskinworgen"):
            yield item
        elif family == "kodobeast" and base.startswith("kotobeastskin"):
            yield item
        elif family == "humanmalewizard" and base.startswith("humanmalemerchant"):
            yield item
        elif family == "eyeofkilrog_pet" and base == "eyeball_green":
            yield item
        elif stem in ("voidwraith_gold", "crabsmall") and base.startswith(
            family + "skin"
        ):
            yield item


def candidates(db, fid, parts, types, defaults, glow):
    path = db.name(fid)
    slots = [s for s in SLOTS if s in types]
    if not slots and path.startswith("creature/") and types == {1, 7}:
        slots = [1, 7]
    if not slots:
        return []
    options = {}

    def add(values, source, display=None, model=None, evidence=""):
        keys = tuple(values.get(s) for s in slots)
        if keys in options or not all(k and available(k) for k in keys):
            return
        name = db.name(keys[0]).split("/")[-1].removesuffix(".blp")
        options[keys] = dict(
            name=name or str(keys[0]),
            source=source,
            display=display,
            model=model,
            textures=dict(zip(slots, keys)),
            evidence=evidence,
        )

    records = display_index().get(fid, {})
    # A flame texture can be mistaken for the body and the fixed feather
    # mask for a replacement wing (e.g. display 38370). Prefer evidence from
    # the current installation when it has a complete set of named textures.
    flame_sets = []
    if slots == [11, 12, 13] and path.startswith("creature/"):
        folder, _, filename = path.rpartition("/")
        stem = filename[:-3]
        family = stem.removesuffix("_noarmor")
        files = folders(db)[folder]
        flame_sets = list(
            paired(files, (stem + "*", family + "_bodyflame*", family + "_wingflame*"))
        )
        if len(flame_sets) < 2:
            flame_sets = []
    repairs = []
    for row, (display, model) in records.items():
        if not flame_sets and slots == [11, 12, 13]:
            replacement = FLAME_REPAIRS.get((fid, display, row[:3]))
            if replacement:
                repairs.append(replacement)
                continue
        if flame_sets and (row[0] in {r[1] for r in flame_sets} or row[0] == row[2]):
            continue
        add(dict(zip(SLOTS, row)), "DB2", display, model)
    direct = len(options)
    for values in flame_sets + repairs:
        add(dict(zip(slots, values)), "材质配对")
    add(defaults, "项目配置")
    preferred = tuple(defaults.get(s) for s in slots)
    if preferred not in options:
        preferred = next((k for k in options if k[0] == 123262), None)
    if direct <= 1 and path.startswith("creature/"):
        folder, _, filename = path.rpartition("/")
        stem = filename[:-3]
        family = folder.split("/")[-1]
        files = folders(db)[folder]
        if slots == [11]:
            for item in skin_names(files, stem):
                add({11: item}, "同名匹配")
                if len(options) >= 48:
                    break
        if not direct and not all(defaults.get(s) for s in slots):
            if len(slots) == 1:
                for tex in single_names(stem, family, files):
                    add({slots[0]: tex}, "同名匹配")
            else:
                for row in role_options(stem, family, files, slots, glow):
                    add(dict(zip(slots, row)), "材质配对")
            if not options:
                for score, donor, metric in uv_matches(db, path, fid, parts, slots):
                    evidence = f"{donor} · UV{metric} {score:.1%}"
                    donor_name = db.name(donor)
                    base, _, file = donor_name.rpartition("/")
                    for row in display_index().get(donor, {}):
                        mapped = dict(zip(SLOTS, row))
                        if metric == "共图":
                            mapped = dict.fromkeys(slots, row[0])
                        # Keep the target's own specified layers when the
                        # display table only omitted an accessory.
                        for slot, t in zip(SLOTS, next(iter(records), ())):
                            if t and available(t):
                                mapped[slot] = t
                        add(mapped, "同族 UV", evidence=evidence)
                    if slots == [11]:
                        for tex in skin_names(folders(db)[base], file[:-3]):
                            add({11: tex}, "同族 UV", evidence=evidence)
                        for key, tex in folders(db)[base].items():
                            if re.fullmatch(re.escape(file[:-3]) + r"\d\d\.blp", key):
                                add({11: tex}, "同族 UV", evidence=evidence)
                    if options:
                        break
            if "silver" in stem:
                preferred = next(
                    (k for k, v in options.items() if v["name"].endswith("skinivory")),
                    preferred,
                )
            if stem.endswith("_fel"):
                preferred = next(
                    (k for k, v in options.items() if v["name"].endswith("_fel")),
                    preferred,
                )
    return sorted(
        options.values(), key=lambda o: tuple(o["textures"].values()) != preferred
    )
