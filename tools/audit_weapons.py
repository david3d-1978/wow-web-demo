"""Scan DB2 and game equipment, one in-memory conversion at a time."""

from collections import Counter
import csv
import json
import struct
import subprocess
import time

from engine import ROOT
from engine.assets import prepare as p
from engine.inspection.asset_catalog import Catalog
from engine.inspection.asset_preview import ARMORY, weapon, preview
from engine.inspection.weapons import journal, component_files, component_default
from tools.audit_creatures import verify
from tools.audit_sets import validate


def scan(runtime, key, display, book, catalog, fid):
    loose = key.startswith("m2-")
    if loose:
        packet = preview(catalog, fid)
        display, _ = component_default(catalog, fid)
    else:
        packet = weapon(key, display, book)
    size = p.u(packet)
    data = json.loads(packet[4 : 4 + size])
    model = data["actor" if loose else "weapon"]
    model["uvAnimations"] = {int(k): v for k, v in model["uvAnimations"].items()}
    model["clips"] = {
        int(k) if k.isdecimal() else k: v for k, v in model.get("clips", {}).items()
    }
    variants = {52: display.override + 1} if display else {}
    source = dict(p.chunks(p.read(fid), False))
    stats, issues = validate(
        source,
        model,
        variants,
        memoryview(packet)[4 + size :],
    )
    # Raw previews reserve normal, opaque and mask placeholders even
    # when no draw uses them. Report unbound slots separately below.
    files = {
        int(str(k).split("-")[-1])
        for k in data["textures"]
        if str(k).split("-")[-1] != "neutral"
    }
    stats["bones"] = int(bool(model.get("bones")))
    stats["draw"] = int(160 in model["clips"])
    stats["fire"] = int(161 in model["clips"])
    stats["fallback"] = len(data.get("fallback", ()))
    if loose and any(not s["id"] for s in data["slots"]):
        issues.add("unassigned")
    if loose and any(s.get("source") == "同名匹配" for s in data["slots"]):
        stats["fallback"] += 1
    if fid in (462667, 462668) and "binding" in issues:
        issues.difference_update(("binding", "shader"))
        issues.add("guildEmblem")
    for e in model["emitters"]:
        for field in (
            "alignVelocity",
            "plane",
            "randomSpin",
            "stopAtCenter",
            "trail",
            "local",
            "layers",
        ):
            if e.get(field):
                stats["multi" if field == "layers" else field] += 1
        if (
            not e["local"]
            and not e["speed"]
            and e["gravity"][2] < 0
            and not {"speed", "gravity"}.intersection(e["tracks"])
        ):
            stats["fall"] += 1
        if "gravity" in e["tracks"]:
            stats["gravityTrack"] += 1
    runtime.stdin.write(struct.pack("<I", len(packet)))
    runtime.stdin.write(packet)
    runtime.stdin.flush()
    result = json.loads(runtime.stdout.readline())
    if isinstance(result, str):
        issues.add("JS/" + result)
    else:
        if stats["emitters"] and not result["quads"]:
            stats["quiet"] += 1
        if stats["ribbons"] and not result["edges"]:
            stats["quiet"] += 1
    return stats, files, issues


def main():
    catalog = Catalog()
    start = time.perf_counter()
    book = journal(catalog)
    print(book.stats, round(time.perf_counter() - start, 2), "s to index", flush=True)
    unique = {}
    missing = []
    for key in book.keys:
        row = book.items[key]
        if row.display in book.displays:
            unique.setdefault(row.display, key)
        else:
            missing.append((row.item, row.modified, row.display))
    print(
        "No model",
        len(missing),
        "unknown quality",
        sum(q < 0 for _, _, q in book.names.values()),
        flush=True,
    )
    jobs = [(key, d, book.displays[d]) for d, key in sorted(unique.items())]
    jobs.extend((key, 0, None) for key in ARMORY)
    extras = (
        component_files(catalog)
        - set(book.by_model)
        - {v["file"] for v in ARMORY.values()}
    )
    jobs.extend((f"m2-{f}", 0, None) for f in sorted(extras))
    print(len(extras), "loose models", flush=True)
    report = []
    files = set()
    with subprocess.Popen(
        ["node", str(ROOT / "tools" / "audit-effect-runtime.mjs"), "--weapons"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as runtime:
        for i, (key, d, display) in enumerate(jobs, 1):
            fid = (
                display.file
                if display
                else ARMORY[key]["file"]
                if key in ARMORY
                else int(key[3:])
            )
            try:
                stats, used, issues = scan(runtime, key, display, book, catalog, fid)
            except (
                KeyError,
                ValueError,
                IndexError,
                struct.error,
                NotImplementedError,
            ) as exc:
                print("Conversion", key, str(exc)[:100], flush=True)
                stats, used, issues = Counter(), set(), {"conversion"}
            report.append((key, d, fid, stats, used, issues))
            files.update(used)
            if i % 2000 == 0:
                print(i, len(files), round(time.perf_counter() - start, 1), flush=True)
        runtime.stdin.write(bytes(4))
        runtime.stdin.flush()
        if runtime.wait():
            raise RuntimeError("runtime audit failed")
    errors = verify(files)
    totals = Counter()
    problems = Counter()
    models = {}
    failed = 0
    fields = "emitters ribbons alignVelocity plane randomSpin stopAtCenter trail fall multi refraction uv rig draw fire layers masks palette fallback quiet".split()
    path = ROOT / "docs" / "weapon-audit.csv"
    with path.open("w", encoding="utf-8-sig", newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["key", "display", "M2", *fields, "issues"])
        for key, d, fid, stats, used, issues in report:
            issues.update(f"BLP/{f}" for f in used & errors.keys())
            problems.update(issues)
            expected = {"guildEmblem"}
            if key.startswith("m2-") and "unassigned" in issues:
                expected.update(("unassigned", "binding", "shader", "batches"))
            failed += bool(issues - expected)
            if d:
                totals.update(stats)
                for k, v in stats.items():
                    if v:
                        models.setdefault(k, set()).add(fid)
            writer.writerow(
                [key, d, fid, *(stats[k] for k in fields), " ".join(sorted(issues))]
            )
        for item, modified, d in missing:
            writer.writerow(
                [f"w{item}-{modified}", d, 0, *([0] * len(fields)), "noModel"]
            )
    print("DB2 occurrences", dict(totals))
    print("DB2 models", {k: len(v) for k, v in models.items()})
    print(
        "game",
        len(ARMORY),
        "issues",
        problems.most_common(20),
        "BLP errors",
        len(errors),
        "seconds",
        round(time.perf_counter() - start, 1),
    )
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
