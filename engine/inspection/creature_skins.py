"""Read the public WDC5 display and model rows from the installed client."""

from functools import lru_cache
import struct
import sys

from engine.casc.archive import index, read_pos


def rows(
    fid, layout, columns, *, strings=(), parent=False, parent_ids=None, position=None
):
    """Decode selected fields of fixed-size public records, including optional text.

    Each field is (column index, storage mode, array length). Check the layout
    before using column numbers. Keep copy IDs because displays can refer to
    CreatureModelData copies as well as primary rows.
    """
    data = read_pos(
        position if position is not None else index.locate(fid), public_prefix=True
    )
    header = struct.unpack_from("<17I", data, 136)
    stride, sections = header[2], header[16]
    if data[:4] != b"WDC5" or header[5] != layout or header[9] & 1 or not sections:
        raise ValueError(f"Unsupported WDC5 layout for {fid}")
    meta = 204 + sections * 40 + 4 * header[1]
    palette = meta + header[13]
    common = palette + header[15]
    fields = []
    text_offsets = {}
    for j in range(header[13] // 24):
        bit, width, size, mode, default, _, length = struct.unpack_from(
            "<HH5I", data, meta + 24 * j
        )
        if j in strings:
            if mode or width != 32 or bit % 8 or bit + width > stride * 8:
                raise ValueError(f"Unexpected string {fid}:{j}")
            text_offsets[j] = bit // 8
        if j in columns:
            if (
                (mode, length) != columns[j]
                or (not width and mode != 2)
                or bit + width > stride * 8
            ):
                raise ValueError(f"Unexpected field {fid}:{j}")
            values = None
            if mode == 2:
                # Common data stores sparse overrides keyed by record ID.
                if width or common + size > len(data) or size % 8:
                    raise ValueError(f"Invalid common field {fid}:{j}")
                values = dict(
                    struct.iter_unpack("<II", memoryview(data)[common : common + size])
                )
                bit = default
            elif mode in (3, 4):
                fmt = "<%dI" % (length or 1)
                values = list(struct.iter_unpack(fmt, data[palette : palette + size]))
            fields.append((bit, (1 << width) - 1, values))
        if mode in (3, 4):
            palette += size
        if mode == 2:
            common += size
    if len(fields) != len(columns) or palette != meta + header[13] + header[15]:
        raise ValueError("Incomplete DB2 metadata")
    if len(strings) != len(text_offsets):
        raise ValueError("Missing DB2 string fields")
    uses_common = any(mode == 2 for mode, _ in columns.values())
    originals = {}
    copies = []
    # String offsets refer to all record blocks followed by all string blocks,
    # even when a later encrypted section is absent from the public prefix.
    remaining = header[0] * stride
    previous_strings = 0
    for section in range(sections):
        key, start, count, size, _, id_size, rel_size, _, ncopy = struct.unpack_from(
            "<Q8I", data, 204 + 40 * section
        )
        remaining -= count * stride
        adjustment = remaining + previous_strings
        previous_strings += size
        if key:
            continue
        pool = start + stride * count
        ids = pool + size
        end = ids + id_size + 8 * ncopy
        if end > len(data) or id_size not in (0, count * 4):
            raise ValueError("Incomplete public DB2 section")
        if uses_common and (ncopy or (not id_size and header[9] >> 16 != min(columns))):
            raise ValueError("Common fields require a leading ID and direct rows")
        if parent_ids is not None and (not parent or ncopy):
            raise ValueError("Parent subset requires a direct relationship table")
        if parent:
            if rel_size < 12 or end + rel_size > len(data):
                raise ValueError("Missing DB2 relationships")
            n = struct.unpack_from("<I", data, end)[0]
            if 12 + n * 8 != rel_size:
                raise ValueError("Invalid DB2 relationship count")
            parents = {
                i: p
                for p, i in struct.iter_unpack(
                    "<II", memoryview(data)[end + 12 : end + rel_size]
                )
                if parent_ids is None or p in parent_ids
            }
        for i in range(count) if parent_ids is None else parents:
            if i >= count:
                raise ValueError("Invalid DB2 relationship index")
            offset = start + i * stride
            word = int.from_bytes(data[offset : offset + stride], "little")
            row = []
            if id_size:
                row.append(struct.unpack_from("<I", data, ids + i * 4)[0])
            for bit, mask, values in fields:
                if not mask:
                    row.append(values.get(row[0], bit))
                    continue
                v = (word >> bit) & mask
                if values is None:
                    row.append(v)
                else:
                    row.extend(values[v])
            for j in strings:
                field = offset + text_offsets[j]
                relative = struct.unpack_from("<I", data, field)[0]
                pos = field + relative - adjustment
                stop = (
                    data.find(b"\0", pos, ids) if relative and pool <= pos < ids else -1
                )
                row.append(data[pos:stop].decode("utf8") if stop > pos else "")
            if parent:
                row.append(parents.get(i))
            if ncopy:
                originals[row[0]] = row[1:]
            yield row
        copies.extend(struct.iter_unpack("<II", data[ids + id_size : end]))
    for new, old in copies:
        yield [new, *originals[old]]


def models():
    # CreatureModelData.ID -> FileDataID
    return rows(1365368, 0x0F5449F8, {2: (3, 0)})


def displays(*, scale=False, extra=False):
    # CreatureDisplayInfo.ID, ModelID, TextureVariationFileDataID[4]
    fields = {0: (5, 0), 1: (1, 0), 27: (4, 4)}
    if scale:
        fields[4] = (3, 0)
    if extra:
        fields[7] = (5, 0)
    return rows(1108759, 0x7275F5F6, fields)


@lru_cache(maxsize=1)
def display_index():
    """Collapse displays with the same texture tuple before caching."""
    result = {}
    try:
        files = dict(models())
        for display, model, *textures in displays():
            fid = files.get(model)
            if fid and any(textures):
                result.setdefault(fid, {}).setdefault(tuple(textures), (display, model))
    except (
        KeyError,
        ValueError,
        IndexError,
        OSError,
        struct.error,
        NotImplementedError,
    ) as e:
        print("Creature DB2 unavailable:", e, file=sys.stderr)
        return {}
    return result
