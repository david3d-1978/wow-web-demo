"""Audit WMO root files and all their primary GFIDs without exporting game data."""

import argparse
import csv
import json
import struct
import time
from collections import Counter
from functools import lru_cache
from pathlib import Path

import numpy as np

from engine import ROOT
from engine.casc.archive import read, chunks, build, index, EncryptedResource
from engine.inspection.asset_catalog import available
from engine.inspection.listfile import rows
from engine.inspection.wmo_names import GROUP
from engine.formats.binary import u

ERRORS = (OSError, KeyError, IndexError, ValueError, NotImplementedError, struct.error)
LEGACY = {0, 3, 4, 5, 6, 7, 9, 12, 13, 15, 16, 21, 23}
COLUMNS = "fid name status groups loaded batches triangles shaders legacyFallback df noEnv uvMotion baked legacyLight secondary moc2 gradient missingTexture missingGroup notes".split()


def names(path):
    files = {
        name.lower(): fid for fid, name in rows(path) if name.lower().endswith(".wmo")
    }

    present = np.zeros(int(index.ids[-1]) + 1, dtype=bool)
    present[index.ids] = True
    return {
        fid: name
        for name, fid in files.items()
        if fid < len(present)
        and present[fid]
        and (not GROUP.search(name) or GROUP.sub(".wmo", name) not in files)
    }


@lru_cache(maxsize=65536)
def exists(fid):
    return available(fid)


def audit(fid, name, totals, examples):
    row = dict.fromkeys(COLUMNS, 0)
    row.update(fid=fid, name=name, status="ok")
    counts = Counter()
    notes, missing, lost = set(), set(), set()
    try:
        root = dict(chunks(read(fid)))
        if "MOHD" not in root:
            row["status"] = "group" if "MOGP" in root else "other"
            return row
        n = u(root["MOHD"], 4)
        row["groups"] = n
        materials = list(struct.iter_unpack("<16I", root.get("MOMT", b"")))
        uv = root.get("MOUV", b"")
        for tag in ("MAVG", "MAVD", "MOMX", "MOLT", "MOUV"):
            if root.get(tag):
                totals[tag] += 1
        if root.get("MAVG") and len(root["MAVG"]) >= 48:
            row["gradient"] = int(bool(u(root["MAVG"], 32) & 1))
        for i, gid in enumerate(struct.unpack_from("<%dI" % n, root.get("GFID", b""))):
            try:
                if not gid:
                    notes.add("empty-gfid")
                    continue
                group = dict(chunks(read(gid)))["MOGP"]
                flags = u(group, 8)
                blocks = list(chunks(group[68:]))
                sub = dict(blocks)
                row["loaded"] += 1
                if not sub.get("MOBA"):
                    continue
                num = len(sub["MOVT"]) // 12
                coords = [len(d) for k, d in blocks if k == "MOTV"]
                colors = [len(d) for k, d in blocks if k == "MOCV"]
                if not coords or any(x != 8 * num for x in coords):
                    notes.add("uv-size")
                if any(x != 4 * num for x in colors):
                    notes.add("color-size")
                baked = bool(flags & 4 and colors)
                secondary = len(colors) > int(baked)
                row["baked"] += int(baked)
                row["legacyLight"] += int(baked and not (u(root["MOHD"], 60) & 8))
                row["secondary"] += int(secondary)
                row["moc2"] += int(bool(sub.get("MOC2")))
                for large, start, count, first, last, mode, old in struct.iter_unpack(
                    "<10xHI3HBB", sub["MOBA"]
                ):
                    mat = large if mode & 2 else old
                    m = materials[mat]
                    shader = m[1]
                    counts[shader] += 1
                    row["batches"] += 1
                    row["triangles"] += count // 3
                    if (start + count) * 2 > len(sub["MOVI"]) or last >= num:
                        notes.add("batch-bounds")
                    if shader not in LEGACY:
                        row["legacyFallback"] += 1
                    if len(uv) >= 16 * (mat + 1) and any(
                        struct.unpack_from("<4f", uv, mat * 16)
                    ):
                        row["uvMotion"] += 1
                        totals["moving"][shader] += 1
                    if shader == 23:
                        row["df"] += 1
                        row["noEnv"] += int(not m[3])
                        if len(sub.get("MOC2", b"")) != num * 4:
                            notes.add("df-weights")
                        if not any([m[6], *m[9:12]]):
                            notes.add("df-no-base")
                    elif not m[3]:
                        notes.add("no-base")
                    required = (
                        4
                        if shader == 23
                        else 3
                        if shader in (18, 20, 22)
                        else 2
                        if shader in (6, 7, 8, 9, 11, 12, 13, 15, 17, 19)
                        else 1
                    )
                    if len(coords) < required:
                        totals["uvFallback"][shader] += 1
                    if (
                        shader in (6, 7, 8, 9, 11, 12, 13, 15, 17, 18, 19)
                        and not secondary
                    ):
                        totals["weightFallback"][shader] += 1
                    textures = (
                        m[3],
                        m[6],
                        *m[9 : (16 if shader == 23 else 13 if shader == 22 else 10)],
                    )
                    missing.update(x for x in textures if x and not exists(x))
                    totals["triangles"][shader] += count // 3
                    totals["formats"][
                        f"{shader}/{len(coords)}/{int(secondary)}/{m[2]}"
                    ] += 1
            except ERRORS as error:
                lost.add(gid)
                notes.add("group-" + type(error).__name__)
        row["status"] = "partial" if lost else "ok" if counts else "no-batches"
    except ERRORS as error:
        row["status"] = (
            "locked" if isinstance(error, EncryptedResource) else type(error).__name__
        )
    for shader, count in counts.items():
        totals["models"][shader] += 1
        totals["batches"][shader] += count
        ex = examples.setdefault(shader, [])
        if len(ex) < 8:
            ex.append([fid, name, count])
    row["shaders"] = " ".join(f"{k}:{v}" for k, v in sorted(counts.items()))
    row["notes"] = " ".join(sorted(notes))
    row["missingTexture"] = " ".join(map(str, sorted(missing)))
    row["missingGroup"] = " ".join(map(str, sorted(lost)))
    return row


def verify(out, include_textures):
    """Convert one root at a time; keep only failure IDs and counters."""
    from engine.assets import prepare as p
    from engine.formats.blp import decode_blp

    start = time.perf_counter()
    counts, failed, probed = Counter(), {}, {}
    with out.with_suffix(".csv").open(encoding="utf-8-sig") as f:
        for j, row in enumerate(csv.DictReader(f), 1):
            if row["status"] != "ok":
                continue
            fid = int(row["fid"])
            try:
                result = p.wmo(
                    dict(chunks(read(fid))),
                    [[0, 0, 0, 0, 0, 0, 1, 0]],
                    collision=True,
                    doodads=[],
                )
                n = moving = 0
                shaders = Counter()
                for group in result["groups"]:
                    for tex, _, _, _, *options in group["parts"]:
                        n += 1
                        fx = options[0] if options else {}
                        moving += int("wmoScroll" in fx)
                        shader = fx.get("wmo")
                        shaders[shader] += 1
                        if shader == 23:
                            if (
                                tex not in fx["surfaces"]
                                or tex == fx["reflection"]
                                or not group.get("surfaceWeights")
                            ):
                                raise ValueError("surface binding")
                        if shader in p.WMO_THIRD_UV and not group.get("surfaceUV"):
                            raise ValueError("third UV")
                if n != int(row["batches"]) or moving != int(row["uvMotion"]):
                    raise ValueError(f"bound {n}, animated {moving}")
                for pair in row["shaders"].split():
                    k, num = map(int, pair.split(":"))
                    if k in (p.WMO_DETAIL | {1, 2, 3, 5, 23}) and shaders[k] != num:
                        raise ValueError(f"shader {k}")
                for key in p.textures:
                    file = int(str(key).split("-")[-1])
                    if file not in probed and include_textures:
                        try:
                            decode_blp(read(file), 128).close()
                            probed[file] = ""
                        except ERRORS as err:
                            probed[file] = type(err).__name__
                counts["models"] += 1
                counts["bindings"] += n
                counts["animated"] += moving
                counts["peakBlob"] = max(counts["peakBlob"], len(p.blob))
            except ERRORS as err:
                failed[fid] = str(err)[:100]
            finally:
                for obj in (
                    p.blob,
                    p.textures,
                    p.props,
                    p.prop_colors,
                    p.houses,
                    p.seen,
                ):
                    obj.clear()
            if j % 1000 == 0:
                print(
                    j,
                    round(time.perf_counter() - start, 1),
                    len(failed),
                    len(probed),
                    flush=True,
                )
    summary = dict(
        build=build,
        elapsed=round(time.perf_counter() - start, 2),
        **counts,
        failures=failed,
        textureCount=len(probed),
        textureErrors={k: v for k, v in probed.items() if v},
    )
    out.with_suffix(".verify.json").write_text(
        json.dumps(summary, indent=2), encoding="utf8"
    )
    print(counts, len(failed), len(probed))
    if failed or summary["textureErrors"]:
        raise SystemExit(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--listfile", type=Path, default=ROOT / ".cache/listfile.csv.gz"
    )
    parser.add_argument("--out", type=Path, default=ROOT / ".cache/wmo-audit")
    parser.add_argument(
        "--verify",
        action="store_true",
        help="replay the CSV through the shared converter",
    )
    parser.add_argument(
        "--textures",
        action="store_true",
        help="also decode each referenced texture once at 128px",
    )
    args = parser.parse_args()
    if args.verify:
        return verify(args.out, args.textures)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    start = time.perf_counter()
    candidates = names(args.listfile)
    print("Candidates", len(candidates), flush=True)
    totals = {
        k: Counter()
        for k in (
            "models",
            "batches",
            "triangles",
            "formats",
            "status",
            "uvFallback",
            "weightFallback",
            "moving",
        )
    }
    totals.update(dict.fromkeys(("MAVG", "MAVD", "MOMX", "MOLT", "MOUV"), 0))
    examples = {}
    with args.out.with_suffix(".csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, COLUMNS, lineterminator="\n")
        writer.writeheader()
        for j, (fid, name) in enumerate(sorted(candidates.items()), 1):
            row = audit(fid, name, totals, examples)
            writer.writerow(row)
            totals["status"][row["status"]] += 1
            if j % 1000 == 0:
                f.flush()
                print(
                    j,
                    round(time.perf_counter() - start, 1),
                    str(totals["status"]),
                    flush=True,
                )
    totals.update(
        build=build, elapsed=round(time.perf_counter() - start, 2), examples=examples
    )
    args.out.with_suffix(".json").write_text(
        json.dumps(totals, indent=2), encoding="utf8"
    )
    print(totals["status"], totals["elapsed"])


if __name__ == "__main__":
    main()
