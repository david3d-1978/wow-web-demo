"""Audit the installed raid journal through the same converter as both apps."""

import csv
import json
import struct
from collections import Counter
from pathlib import Path

import numpy as np

from engine.assets import prepare as p, raid_sets as raid
from engine.casc import archive
from engine.formats.m2_layers import layout
from engine.inspection.creature_match import READ_ERRORS
from tools.audit_creatures import verify

LABELS = {
    "batches": "可见批次",
    "filtered": "排除变体批次",
    "layers": "多层批次",
    "masks": "反射遮罩",
    "atlas": "角色贴图批次",
    "uv": "UV变换",
    "rig": "骨骼动画模型",
    "loops": "独立材质时钟",
    "billboards": "朝向镜头骨骼",
    "emitters": "启用发射器",
    "pgd": "排除变体发射器",
    "inactive": "停用、零发射或折射",
    "twinkle": "闪烁发射器",
    "palette": "DB2改色发射器",
    "ribbons": "飘带",
}


def inspect(fid, slot, skins, body, options):
    source = dict(p.chunks(p.read(fid), False))
    model = raid.component(fid, slot, skins, body, options, source)
    stats, issues = validate(
        source, model, options["variants"], p.blob, body if slot == -1 else None
    )
    files = {int(str(k).split("-")[-1]) for k in p.textures}
    return stats, files, issues


def validate(source, model, variants, blob, body=None):
    """Cross-check packed equipment against source SKIN and M2 records."""
    m = source["MD21"]
    skin = p.read(p.u(source["SFID"]))
    stats = Counter()
    issues = set()
    gids = [
        struct.unpack_from("<H", skin, p.u(skin, 32) + i * 48)[0]
        for i in range(p.u(skin, 28))
    ]
    # Check the source batches independently. Base meshes can be shared
    # across difficulties even when a secondary layer is mythic-only.
    expected = []
    for i in range(p.u(skin, 36)):
        b = struct.unpack_from("<BB11H", skin, p.u(skin, 40) + i * 24)
        gid = gids[b[3]]
        group, choice = divmod(gid, 100)
        if group in variants and group * 100 + 2 in gids and choice != variants[group]:
            stats["filtered"] += 1
            continue
        count = struct.unpack_from("<H", skin, p.u(skin, 32) + 48 * b[3] + 10)[0]
        if count:
            expected.append((count, layout(b[2], b[8])))
    if len(expected) != len(model["parts"]):
        issues.add("batches")
    for (count, spec), (_, _, size, _, fx) in zip(expected, model["parts"]):
        stats["batches"] += 1
        if count != size or not spec or "missingLayer" in fx:
            issues.add("binding")
        if spec and len(spec[1]) > 1:
            stats["layers"] += 1
            if fx.get("pixel") != spec[0] or tuple(fx.get("coords", ())) != tuple(
                spec[1]
            ):
                issues.add("shader")
        if fx.get("secondUV") and "secondUV" not in model:
            issues.add("UV2")
        if any(i >= 0 and i not in model["uvAnimations"] for i in fx.get("uvRefs", [])):
            issues.add("UV")
        stats["atlas"] += int(fx.get("bodyAtlas", False))
        stats["masks"] += int("mask" in fx)
    stats["loops"] = int(model.get("animPeriod", 0) > 0)
    stats["uv"] = len(model["uvAnimations"])
    stats["rig"] = int(bool(model.get("clips", {}).get(0, [0, []])[1]))
    stats["billboards"] = len(model.get("billboards", []))
    n = model["v"][1] // 8
    if np.frombuffer(blob, "H", model["t"][1], model["t"][0]).max() >= n:
        issues.add("vertex")
    if not np.isfinite(np.frombuffer(blob, "f", model["v"][1], model["v"][0])).all():
        issues.add("nonfinite")
    if "skin" in model:
        bones = len(raid._body(body)[2]) if body is not None else len(model["bones"])
        weights = np.frombuffer(blob, "B", n * 8, model["skin"][0]).reshape(n, 8)
        if np.any(weights[:, 4:][weights[:, :4] > 0] >= bones):
            issues.add("skin")
    for duration, tracks in model.get("clips", {}).values():
        for bone, kind, times, values, _, period in tracks:
            if bone >= len(model["bones"]) or values[1] != times[1] * (
                4 if kind == 1 else 3
            ):
                issues.add("track")
            for offset, length in (times, values):
                if not np.isfinite(np.frombuffer(blob, "f", length, offset)).all():
                    issues.add("nonfinite")
    pgd = p.table(source["PGD1"], 0, "H") if "PGD1" in source else ()
    for i in range(p.u(m, 296)):
        if i < len(pgd):
            group, choice = divmod(int(pgd[i]), 100)
            if group in variants and variants[group] != choice:
                stats["pgd"] += 1
                continue
        flags = p.u(m, p.u(m, 300) + 492 * i + 4)
        if flags & 0x10100000 == 0x00100000:
            stats["refraction"] += 1
            stats["inactive"] += 1
    stats["emitters"] = len(model["emitters"])
    stats["ribbons"] = len(model["ribbons"])
    for e in model["emitters"]:
        stats["twinkle"] += int("twinkle" in e)
        stats["palette"] += int("colorSlot" in e)
    for reason in model["effectIssues"]:
        if reason.split("/")[-1] in ("disabled", "inactive"):
            stats["inactiveRibbons" if reason.startswith("R") else "inactive"] += 1
        else:
            issues.add(reason)
    if stats["emitters"] + stats["pgd"] + stats["inactive"] != p.u(m, 296) or stats[
        "ribbons"
    ] + stats["inactiveRibbons"] != p.u(m, 288):
        issues.add("effects")
    return stats, issues


def run():
    output = []
    # Keep metrics and file IDs only. No decoded pixels, models or vertices
    # survive a component check. Reuse results for identical attached pieces.
    cache = {}
    all_files = set()
    fits = set()
    totals = Counter()
    for i, (key, row) in enumerate(sorted(raid.sets().items()), 1):
        issues, fallback, files, models, seen = set(), set(), set(), set(), set()
        checked = 0
        metrics = Counter()
        for body in p.LOOKS:
            opts = {}
            pieces, parts, paint, _, cloak, missing = raid.resolve(key, body, opts)
            issues.update(missing)
            if not pieces:
                issues.add("empty")
            files.update(file for _, _, file in paint)
            if cloak:
                files.add(cloak)
            for item in pieces:
                for region, other, file in item.get("fallback", ()):
                    fallback.add(f"{item['id']}/{region}/{other}/{file}")
            for (fid, slot), skins in parts.items():
                models.add(fid)
                if slot == -1:
                    fits.add((body, fid))
                elif slot not in raid._body(body)[0]:
                    issues.add(f"{body}/socket{slot}")
                option = opts[fid, slot]
                signature = (
                    fid,
                    slot,
                    body if slot == -1 else "",
                    tuple(sorted(skins.items())),
                    tuple(sorted(option["variants"].items())),
                    option.get("particle_colors"),
                )
                if signature in seen:
                    continue
                seen.add(signature)
                if signature not in cache:
                    try:
                        cache[signature] = inspect(fid, slot, skins, body, option)
                    except READ_ERRORS as error:
                        cache[signature] = Counter(), set(), {str(error)[:72]}
                    finally:
                        p.textures.clear()
                        p.blob.clear()
                counts, ids, problems = cache[signature]
                metrics.update(counts)
                files.update(ids)
                issues.update(f"{fid}/{tag}" for tag in problems)
            checked += 1
        totals.update(metrics)
        all_files.update(files)
        output.append((row, checked, models, files, metrics, issues, fallback))
        if i % 100 == 0:
            print(i, len(cache), len(all_files), flush=True)
    errors = verify(all_files)
    result = Counter()
    path = Path(__file__).resolve().parents[1] / "docs" / "raid-audit.csv"
    with path.open("w", encoding="utf-8-sig", newline="") as fp:
        writer = csv.writer(fp, lineterminator="\n")
        writer.writerow(
            [
                "ID",
                "代",
                "职业",
                "套装",
                "版本",
                "体型",
                "M2",
                "BLP",
                *LABELS.values(),
                "状态",
                "检查项",
                "替代层(物品/区域/来源套装/文件)",
            ]
        )
        for row, checked, models, files, metrics, issues, fallback in output:
            issues.update(f"{fid}/{errors[fid]}" for fid in files & errors.keys())
            classes = "/".join(
                name for j, name in enumerate(raid.CLASSES) if row["mask"] & 1 << j
            )
            status = "复核" if issues else "替代" if fallback else "通过"
            result[status] += 1
            writer.writerow(
                [
                    row["id"],
                    row["tier"],
                    classes,
                    row["name"],
                    row["variant"],
                    checked,
                    len(models),
                    len(files),
                    *(metrics[k] for k in LABELS),
                    status,
                    " ".join(sorted(issues)),
                    " ".join(sorted(fallback)),
                ]
            )
    print(
        json.dumps(
            dict(
                version=archive._version,
                sets=len(output),
                bodies=len(p.LOOKS),
                fits=len(fits),
                models=len({key[0] for key in cache}),
                combinations=len(cache),
                textures=len(all_files),
                errors=len(errors),
                status=result,
                metrics=totals,
            ),
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    run()
