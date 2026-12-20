"""Read-only examples for asset-lookup.md. Run with python -B docs/asset_lookup.py."""

import argparse
import gzip
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def rows(path):
    opener = gzip.open if path.suffix.lower() == ".gz" else open
    with opener(path, "rt", encoding="utf-8-sig") as stream:
        for line in stream:
            fid, _, name = line.strip().partition(";")
            if fid.isdecimal() and name:
                yield int(fid), name.replace("\\", "/")


def find(path, words, limit):
    terms = [w.replace("\\", "/").casefold() for w in words]
    count = 0
    for fid, name in rows(path):
        if all(term in name.casefold() for term in terms):
            print(fid, name)
            count += 1
            if count == limit:
                break
    if not count:
        print("No matching path in this listfile.")


def u32(buf, offset=0):
    return struct.unpack_from("<I", buf, offset)[0]


def describe(fid):
    from casc import chunks, index, read, read_pos

    pos = index.locate(fid)
    loc = int.from_bytes(pos[:5], "big")
    size = int.from_bytes(pos[5:], "little")
    print(f"  Data/data/data.{loc >> 30:03} offset={loc & 0x3FFFFFFF} stored={size}")
    buf = read_pos(pos)
    print(f"  header={bytes(buf[:4])!r} decoded={len(buf)}")
    if buf[:4] == b"MD21":
        parts = dict(chunks(buf, False))
        model = parts["MD21"]
        for tag in ("SFID", "SKID"):
            if parts.get(tag):
                print(f"  {tag}[0]={u32(parts[tag])}")
        for animation, variant, file_id in struct.iter_unpack(
            "<HHI", parts.get("AFID", b"")
        ):
            if animation in (60, 61, 74) and not variant and file_id:
                print(f"  AFID animation={animation} variant=0 file={file_id}")
        for i in range(u32(model, 80)):
            kind = u32(model, u32(model, 84) + 16 * i)
            if "TXID" in parts:
                print(f"  texture[{i}] type={kind} TXID={u32(parts['TXID'], 4 * i)}")
    elif buf[:4] == b"REVM":
        group = materials = None
        for tag, block in chunks(buf):
            if tag == "GFID" and block:
                group = u32(block)
                print(f"  GFID[0]={group}")
            if tag == "MOMT":
                materials = block
            if tag == "MAID":
                print(f"  MAID records={len(block) // 32}")
            if tag in ("MDDF", "MODF"):
                print(f"  {tag} records={len(block) // (36 if tag == 'MDDF' else 64)}")
        if group and materials:
            mogp = dict(chunks(read(group)))["MOGP"]
            batches = dict(chunks(mogp[68:])).get("MOBA")
            if batches:
                large, flags, legacy = struct.unpack_from("<10xH10xBB", batches)
                mat = large if flags & 2 else legacy
                shader, blend, tex = struct.unpack_from("<3I", materials, 64 * mat + 4)
                print(
                    f"  MOBA[0] material={mat} shader={shader} blend={blend} texture={tex}"
                )


def tile(col, row):
    from casc import chunks, read
    from prepare import catalog

    entry = catalog().get((col, row))
    if not entry:
        raise ValueError("Tile missing from the current Azeroth catalog")
    for i, field in enumerate(
        ("root", "obj0", "obj1", "tex0", "lod", "map", "map_n", "mini")
    ):
        print(f"  [{i}] {field}={entry[i]}")
    if entry[1]:
        for tag, data in chunks(read(entry[1])):
            if tag in ("MDDF", "MODF"):
                stride = 36 if tag == "MDDF" else 64
                print(f"  {tag} records={len(data) // stride}")
                if tag == "MODF":
                    for offset in range(0, len(data), stride):
                        mid, uid = struct.unpack_from("<II", data, offset)
                        print(f"    WMO={mid} uid={uid}")
    # Keep repeated MCNK records. A dict would retain only the final one.
    tex = list(chunks(read(entry[3])))
    ids = next(block for tag, block in tex if tag == "MDID")
    first = next(block for tag, block in tex if tag == "MCNK")
    layers = dict(chunks(first)).get("MCLY", b"")
    for idx, flags, offset, _ in struct.iter_unpack("<4I", layers):
        print(
            f"  MCNK[0] MDID[{idx}]={u32(ids, 4 * idx)} flags={flags} MCAL offset={offset}"
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--listfile", type=Path, default=ROOT / ".cache/listfile.csv.gz"
    )
    sub = parser.add_subparsers(dest="command", required=True)
    search = sub.add_parser("find", help="match all literal terms in a virtual path")
    search.add_argument("terms", nargs="+")
    search.add_argument("--limit", type=int, default=20)
    sub.add_parser("id", help="inspect local FileDataIDs").add_argument(
        "ids", type=int, nargs="+"
    )
    sub.add_parser("tile", help="inspect an Azeroth tile").add_argument(
        "xy", type=int, nargs=2
    )
    args = parser.parse_args()
    if args.command == "find":
        if args.limit < 1:
            parser.error("--limit must be positive")
        find(args.listfile, args.terms, args.limit)
        return

    from casc import build, game

    print(game, build)
    if args.command == "tile":
        tile(*args.xy)
        return
    if any(not 0 < fid < 2**32 for fid in args.ids):
        parser.error("FileDataID must be a positive uint32")
    names = {}
    if args.listfile.is_file():
        wanted = set(args.ids)
        for fid, path in rows(args.listfile):
            if fid in wanted:
                names[fid] = path
                if len(names) == len(wanted):
                    break
    failed = False
    for fid in args.ids:
        print(fid, names.get(fid, "(no listfile entry)"))
        try:
            describe(fid)
        except (KeyError, OSError, ValueError, struct.error) as error:
            print("  ERROR", error, file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyError, OSError, ValueError, struct.error, StopIteration) as error:
        sys.exit(f"Lookup failed: {error!s}")
