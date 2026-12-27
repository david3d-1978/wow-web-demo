"""Read locale-independent resource relationships from the installed client's public DB2 data."""

from collections import defaultdict
import re
import struct
import sys

from engine.casc.locales import valid_name
from engine.casc.archive import index, read_pos
from engine.inspection.creature_skins import displays, models, rows
from engine.inspection.mount_catalog import mount_records

HAN = re.compile(r"[\u3400-\u9fff]")
ERRORS = (OSError, KeyError, IndexError, ValueError, struct.error, NotImplementedError)


def optional(source):
    """One missing table or changed layout must not disable other sources."""
    try:
        yield from source()
    except ERRORS as exc:
        print(f"Skipping localized {source.__name__}: {exc}", file=sys.stderr)


def maps():
    for _, wdt, directory, name in rows(
        1349477, 0xD43AFAC3, {21: (5, 0)}, strings=(0, 1)
    ):
        if wdt and valid_name(name):
            yield wdt, directory.casefold(), name


def mounts():
    for _, display, name, _, _ in mount_records():
        yield display, name, 0


def bosses():
    for display, portrait, name in rows(
        1301155, 0x81A3C769, {4: (1, 0), 5: (3, 0)}, strings=(0,)
    ):
        yield display, name, portrait


def creatures():
    for _, *variants, name in rows(841631, 0x6E14C900, {8: (4, 4)}, strings=(0,)):
        for display in variants:
            if display:
                yield display, name, 0


def races():
    names = dict(rows(1305311, 0x4F44C796, {}, strings=(2,)))
    variants = dict(rows(3384313, 0x3FAB755, {2: (5, 0), 4: (5, 0)}))
    for _, race, model, sex in rows(
        3490304, 0xA203BC29, {0: (5, 0), 1: (5, 0), 2: (5, 0)}
    ):
        if race in names and model in variants and sex in (0, 1):
            yield (
                variants[model],
                names[race]
                + (
                    ("男性", "女性")
                    if HAN.search(names[race])
                    else (" Male", " Female")
                )[sex],
                0,
            )


def item_names(position=None, *, wanted=None, quality=False):
    # ItemSparse uses variable-length records. The first five fields are
    # null-terminated strings (description, three variants, display name).
    data = read_pos(
        position if position is not None else index.locate(1572924), public_prefix=True
    )
    h = struct.unpack_from("<17I", data, 136)
    if data[:4] != b"WDC5" or h[5] != 0x6FCC3191 or not h[9] & 1:
        raise ValueError("Unsupported ItemSparse layout")
    for section in range(h[16]):
        key, start, count, _, ids, size, _, n, copy = struct.unpack_from(
            "<Q8I", data, 204 + 40 * section
        )
        if key:
            continue
        offsets = ids + size + copy * 8
        if size != count * 4 or n != count or offsets + n * 6 > len(data):
            raise ValueError("Invalid ItemSparse section")
        originals = {}
        copies = struct.iter_unpack("<II", memoryview(data)[ids + size : offsets])
        if wanted is not None:
            copies = [(new, old) for new, old in copies if new in wanted]
            needed = wanted.union(old for _, old in copies)
        for i in range(count):
            item = struct.unpack_from("<I", data, ids + 4 * i)[0]
            if wanted is not None and item not in needed:
                continue
            pos, length = struct.unpack_from("<IH", data, offsets + 6 * i)
            if not start <= pos < pos + length <= ids:
                continue
            parts = data[pos : pos + length].split(b"\0", 5)
            if len(parts) == 6:
                name = parts[4].decode("utf8").strip()
                # WDC5 layout 6FCC3191: five variable strings replace 20
                # bytes of offsets. OverallQualityID is at bit 2560 in
                # the fixed layout. Record padding makes negative offsets unsafe.
                if quality or valid_name(name):
                    if quality:
                        tail = parts[5]
                        value = (
                            name if valid_name(name) else "",
                            tail[300] if len(tail) > 300 else -1,
                        )
                    else:
                        value = name
                    originals[item] = value
                    if wanted is None or item in wanted:
                        yield item, value
        for new, old in copies:
            if old in originals:
                yield new, originals[old]


def equipment():
    # Join through the appearance, never by similar filenames or item ID == FileDataID.
    items = dict(item_names())
    if not items:
        return
    appearances = defaultdict(dict)
    for _, item, appearance in rows(
        982457, 0x03A6C979, {0: (5, 0), 1: (5, 0), 3: (5, 0)}
    ):
        if appearance and item in items:
            appearances[appearance][items[item]] = None
    del items
    display_names = defaultdict(dict)
    icons = defaultdict(dict)
    for appearance, display, icon in rows(982462, 0x481C4281, {1: (5, 0), 2: (5, 0)}):
        if names := appearances.get(appearance):
            if display:
                display_names[display].update(names)
            if icon:
                icons[icon].update(names)
    del appearances
    for fid, names in icons.items():
        yield fid, "blp", tuple(names)
    del icons
    meshes, textures = defaultdict(dict), defaultdict(dict)
    for display, m1, m2, t1, t2 in rows(1266429, 0x9F3AB8A9, {10: (4, 2), 11: (4, 2)}):
        if names := display_names.get(display):
            for resource in (m1, m2):
                if resource:
                    meshes[resource].update(names)
            for resource in (t1, t2):
                if resource:
                    textures[resource].update(names)
    del display_names
    for table, layout, fields, kind, links in (
        (1337833, 0x2AE4E788, {1: (5, 0), 4: (1, 0)}, "m2", meshes),
        (982459, 0xBD7C74C2, {0: (5, 0), 2: (5, 0)}, "blp", textures),
    ):
        # Many race and sex variants share one model resource.
        groups = {key: tuple(names) for key, names in links.items()}
        links.clear()
        for fid, resource in rows(table, layout, fields):
            if resource in groups:
                yield fid, kind, groups[resource]


class Localized:
    def __init__(self):
        self.files = {}
        self.maps = {}
        self.directories = {}
        self.displays = {}
        self.mounts = {}
        for wdt, directory, name in optional(maps):
            self.files[wdt] = ("wdt", (name,))
            self.maps[directory] = name
            self.directories[wdt] = directory
        for fid, kind, names in optional(self.actors):
            self.files[fid] = (kind, names)
        for fid, kind, names in optional(equipment):
            self.files.setdefault(fid, (kind, names))

    def actors(self):
        labels = defaultdict(dict)
        portraits = defaultdict(dict)
        mount_names = defaultdict(dict)
        for source in (races, mounts, bosses, creatures):
            for display, name, portrait in optional(source):
                if valid_name(name):
                    if display:
                        labels[display][name] = None
                        if source is mounts:
                            mount_names[display][name] = None
                    if portrait:
                        portraits[portrait][name] = None
        files = dict(models())
        meshes = defaultdict(dict)
        for display, model, raw_scale, extra, *textures in displays(
            scale=True, extra=True
        ):
            if names := labels.get(display):
                self.displays[display] = next(iter(names))
                if fid := files.get(model):
                    meshes[fid].update(names)
                    if display in mount_names:
                        scale = struct.unpack("<f", struct.pack("<I", raw_scale))[0]
                        self.mounts.setdefault(fid, {})[display] = dict(
                            names=list(mount_names[display]),
                            extra=extra,
                            textures=textures,
                            scale=scale if 0.05 <= scale <= 10 else 1,
                        )
                for texture in textures:
                    if texture:
                        portraits[texture].update(names)
        for kind, source in (("m2", meshes), ("blp", portraits)):
            for fid, names in source.items():
                yield fid, kind, tuple(names)
