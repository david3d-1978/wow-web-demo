"""Assemble localized map art from the same CASC build as the 3D scene."""

import struct
from collections import defaultdict
from PIL import Image

from engine.casc.archive import read

MAP_ART = {13: 14, 37: 41, 52: 57, 84: 89}


def records(fid, columns):
    """Read the fixed, single-section WDC5 tables used by the atlas.

    Only decode requested columns. Relationship entries map row indexes to
    parent records, including UiMapArt and WorldMapOverlay tile owners.
    """
    data = read(fid)
    header = struct.unpack_from("<17I", data, 136)
    if data[:4] != b"WDC5" or header[16] != 1 or header[9] & 1:
        raise ValueError(f"Unsupported map DB2 layout for {fid}")
    _, start, count, strings, _, ids, rel, _, _ = struct.unpack_from("<Q8I", data, 204)
    stride = header[2]
    pos = start + stride * count + strings + ids
    parents = {
        idx: parent
        for parent, idx in struct.iter_unpack("<II", data[pos + 12 : pos + rel])
    }
    info = 244 + header[1] * 4
    palette = info + header[13]
    fields = {}
    for j in range(header[13] // 24):
        bit, width, size, mode, *_ = struct.unpack_from("<HH5I", data, info + 24 * j)
        if j in columns:
            if mode not in (0, 1, 3, 5):
                raise ValueError(f"Unsupported map column {fid}:{j}")
            fields[j] = (bit, width, mode, palette)
        if mode in (3, 4):
            palette += size
    for i in range(count):
        offset = start + stride * i
        word = int.from_bytes(data[offset : offset + stride], "little")
        values = []
        for j in columns:
            bit, width, mode, base = fields[j]
            value = (word >> bit) & ((1 << width) - 1)
            if mode == 3:
                value = struct.unpack_from("<I", data, base + 4 * value)[0]
            elif mode == 5 and value >= (1 << (width - 1)):
                value -= 1 << width
            elif mode == 0:
                if width > 32:
                    value = struct.unpack_from(
                        f"<{width // 32}f", data, offset + bit // 8
                    )
                elif width == 32 and strings > 2:
                    at = offset + bit // 8 + value
                    value = (
                        data[at : data.index(b"\0", at)].decode("utf-8")
                        if value
                        else ""
                    )
            values.append(value)
        row_id = struct.unpack_from("<I", data, pos - ids + 4 * i)[0] if ids else None
        yield row_id, parents.get(i), values


def assemble(blp, size, tiles):
    image = Image.new("RGBA", size)
    for row, col, fid in tiles:
        image.paste(blp(fid), (col * 256, row * 256))
    return image


def atlas_metadata():
    maps = {}
    for _, parent, (bounds, order, continent) in records(1957219, [2, 5, 6]):
        if parent in MAP_ART and not order and not continent:
            south, east, _, north, west, _ = bounds
            maps[parent] = [north, west, south, east]
    if maps.keys() != MAP_ART.keys():
        raise ValueError("Missing surface map bounds")
    # AreaTable records are keyed by MCNK.areaid, independently of UiMap bounds.
    areas = {
        i: [name, parent]
        for i, _, (name, continent, parent) in records(1353545, [1, 2, 3])
        if not continent and name
    }
    # Use the actual TaxiNodes coordinates as map landmarks. These do
    # not grant new scheduled routes or require an ADT to be loaded.
    locations = {4: 108, 584: 109, 583: 20}
    landmarks = {
        node: dict(
            id=locations[node],
            label=areas[locations[node]][0],
            position=[x + 9460, y - 60, z - 55],
        )
        for _, _, ((x, y, z), node) in records(1068100, [1, 4])
        if node in locations
    }
    return dict(
        maps=maps,
        areas=areas,
        westfall=[landmarks[n] for n in locations if n in landmarks],
    )


def atlas_image(name, blp):
    """Assemble only the requested map or UI component."""
    icons = {"arrow": 803894, "globe": 137176, "target": 308483, "boss": 308479}
    if name in icons:
        return blp(icons[name])
    if name == "frame":
        return assemble(
            blp,
            (1024, 768),
            [(r, c, 137185 - 4 * r + c) for r in range(3) for c in range(4)],
        )
    map_id = int(name)
    art_id = MAP_ART[map_id]
    tiles = [t for _, parent, t in records(1957210, [0, 1, 3]) if parent == art_id]
    if map_id in (37, 52):
        overlays = defaultdict(list)
        for _, parent, tile in records(1957212, [0, 1, 3]):
            overlays[parent].append(tile)
        regions = [
            r for _, parent, r in records(1134579, [0, 2, 3, 4, 5]) if parent == art_id
        ]
    size = (3840, 2560) if map_id == 13 else (1002, 668)
    if len(tiles) != (150 if map_id == 13 else 12):
        raise ValueError(f"Incomplete map art {art_id}")
    image = assemble(blp, size, tiles)
    if map_id in (37, 52):
        # Zone bases are parchment. Overlay chunks are irregular,
        # with padded edges and client-localized place names.
        for ident, w, h, x, y in regions:
            if w and h:
                image.alpha_composite(assemble(blp, (w, h), overlays[ident]), (x, y))
    return image.convert("RGB")
