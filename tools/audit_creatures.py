"""Generate the local creature material inventory without exporting game files."""

import argparse
import csv
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from engine.casc import archive as casc
from engine.assets import prepare
from engine.inspection.asset_catalog import Catalog, ROOT, available, locate
from engine.inspection.asset_preview import colors
from engine.inspection.creature_match import mesh_info, folders, READ_ERRORS
from engine.inspection.creature_skins import models, displays, display_index

from engine.formats.blp import decode_blp
from engine.casc.archive import EncryptedResource, read


def check_bindings(fid, skins, secondary):
    """Verify the converter actually exports the requested extra samplers."""
    with prepare.pack_lock:
        try:
            for key in ("neutral", "opaque-neutral", "mask-neutral"):
                prepare.textures[key] = len(prepare.textures)
            actor = prepare.model(fid, skins, preview={})
            bound = {
                part[4].get(key)
                for part in actor["parts"]
                for key in ("textureType", "envType", "glowType", "overlayType")
            }
            absent = secondary - bound
            return "未绑定 " + files(absent) if absent else "通过"
        except READ_ERRORS as e:
            return type(e).__name__
        finally:
            prepare.textures.clear()
            prepare.blob.clear()


def check_blp(fid):
    try:
        raw = read(fid)
        if raw[:4] != b"BLP2":
            return "notBLP2"
        w = int.from_bytes(raw[12:16], "little")
        h = int.from_bytes(raw[16:20], "little")
        if not 0 < w * h <= 4096**2:
            return "size"
        im = decode_blp(raw, 64)
        im.load()
        return ""
    except KeyError:
        return "absent"
    except READ_ERRORS as e:
        return "encrypted" if isinstance(e, EncryptedResource) else type(e).__name__


def verify(ids):
    ids = sorted(ids, key=lambda f: bytes(locate(f)[:5]) if available(f) else b"")
    print(len(ids), "textures", flush=True)
    errors = {}
    with ThreadPoolExecutor(4) as pool:
        for i, (fid, err) in enumerate(zip(ids, pool.map(check_blp, ids)), 1):
            if err:
                errors[fid] = err
            if i % 5000 == 0:
                print(i, "textures checked", len(errors), "issues", flush=True)
    return errors


def inventory(db):
    if not db.has_list:
        raise ValueError("全量扫描需要本机 listfile，参见 docs/asset-browser.md")
    files = dict(models())
    model_ids = set(files.values())
    displays_per_file = Counter(files.get(row[1]) for row in displays())
    index = display_index()
    if not index:
        raise ValueError("没有可用的生物展示记录，停止生成报告")
    folders(db)
    names = {
        fid: path
        for fid, path in db.matches("creature/")
        if path.startswith("creature/") and path.endswith(".m2")
    }
    if not names:
        raise ValueError("文件名表没有可扫描的 creature/*.m2")

    def inspect(fid):
        records = displays_per_file[fid]
        entries = index.get(fid, {})
        item = dict(
            fid=fid,
            path=names[fid],
            model=fid in model_ids,
            records=records,
            sets=len(entries),
            source="",
            evidence="",
            display="",
            fixed=set(),
            slots={},
            options=0,
            variants={f for row in entries for f in row if f},
            error="",
            binding="",
        )
        try:
            parts = dict(casc.chunks(read(fid), False))
            secondary = set()
            mesh = mesh_info(parts, secondary=secondary)
            item["fixed"] = mesh[1]
            skins, slots, palettes = colors(db, fid, parts, {}, mesh)
            if secondary:
                item["binding"] = check_bindings(fid, skins, secondary)
            item["slots"] = {x["slot"]: x["id"] for x in slots}
            item["variants"].update(
                t for option in palettes for t in option["textures"].values()
            )
            item["options"] = len(palettes)
            if palettes:
                top = palettes[0]
                item.update(
                    evidence=top.get("evidence", ""), display=top["display"] or ""
                )
            item["source"] = "/".join(sorted(set(x["source"] for x in slots))) or (
                "固定" if item["fixed"] else "无贴图批次"
            )
        except READ_ERRORS as e:
            item["error"] = (
                "加密块" if isinstance(e, EncryptedResource) else type(e).__name__
            )
            item["source"] = "无法读取"
        return item

    order = sorted(names, key=lambda f: bytes(locate(f)[:5]) if available(f) else b"")
    with ThreadPoolExecutor(4) as pool:
        result = []
        for i, r in enumerate(pool.map(inspect, order), 1):
            result.append(r)
            if i % 1000 == 0:
                print(i, "models checked", flush=True)
    return sorted(result, key=lambda r: r["fid"])


def resources(r):
    ids = r["fixed"] | r["variants"] | {f for f in r["slots"].values() if f}
    if 120792 in r["fixed"] and not available(120792):
        ids.add(120591)
    return ids


def run(db):
    rows = inventory(db)
    ids = set().union(*(resources(r) for r in rows))
    errors = verify(ids)
    print(
        "models", len(rows), "sources", Counter(r["source"] for r in rows), flush=True
    )
    print("BLP problems", errors, flush=True)
    return rows, ids, errors


def missing(row):
    return [str(k) for k, v in row["slots"].items() if not v]


def db_state(r):
    if not r["model"]:
        return "无模型记录"
    if not r["records"]:
        return "无展示记录"
    return "有贴图记录" if r["sets"] else "展示无替换图"


def result(r):
    if r["error"]:
        return "不可读"
    if missing(r):
        return "缺槽"
    if r["source"] == "无贴图批次":
        return "无贴图批次"
    return r["source"]


def files(ids):
    return " ".join(map(str, sorted(ids)))


def mapping(r):
    return " ".join(f"{k}={v or '?'}" for k, v in r["slots"].items())


def link(r):
    return f"[{r['path'].split('/')[-1]}](http://127.0.0.1:5189/#{r['fid']})"


def publish(rows, ids, errors, out):
    out.mkdir(parents=True, exist_ok=True)
    with (out / "creature-audit.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(
            [
                "FileDataID",
                "虚拟路径",
                "DB2状态",
                "展示行数",
                "DB2非空组合数",
                "结果",
                "默认槽位与BLP",
                "缺少槽位",
                "候选组数",
                "默认展示ID",
                "匹配依据",
                "固定BLP",
                "异常BLP",
                "非首层替换槽导出",
                "读取错误",
                "本地预览",
            ]
        )
        for r in rows:
            writer.writerow(
                [
                    r["fid"],
                    r["path"],
                    db_state(r),
                    r["records"],
                    r["sets"],
                    result(r),
                    mapping(r),
                    " ".join(missing(r)),
                    r["options"],
                    r["display"],
                    r["evidence"],
                    files(r["fixed"]),
                    files(resources(r) & errors.keys()),
                    r["binding"],
                    r["error"],
                    f"http://127.0.0.1:5189/#{r['fid']}",
                ]
            )
    states = Counter(map(db_state, rows))
    kinds = Counter(map(result, rows))
    no_display = [r for r in rows if not r["records"]]
    fallback = ["同族 UV", "材质配对", "同名匹配", "项目配置"]
    bindings = Counter(r["binding"] for r in rows if r["binding"])

    def num(n):
        return f"{n:,}"

    notes = {
        "固定": "批次直接引用 TXID，无需指定替换皮肤",
        "DB2": "默认选择来自本模型的完整展示组合",
        "项目配置": "沿用已有外观，可能还有 DB2 备选",
        "同族 UV": "参考另一模型的可用皮肤，需核对原版配色",
        "材质配对": "按材质用途和配色命名拼组，需核对",
        "同名匹配": "按名称找到的候选，需核对",
        "缺槽": "至少一个使用中的纹理类型仍未指定",
        "无贴图批次": "首个 SKIN 没有可检查的贴图批次，包含部分隐形或特效模型",
        "不可读": "未将无法读取的资源计入匹配成功",
    }
    lines = [
        "# Creature 模型贴图检查报告",
        "",
        f"客户端 {casc._version} · 构建键 `{casc.build}` · [全部 {num(len(rows))} 个模型的逐项清单](creature-audit.csv)",
        "",
        f"本机构建与文件名表交集内共有 **{num(len(rows))}** 个 `creature/**/*.m2`（含直属文件）。"
        f"其中 **{num(len(no_display))}** 个没有可读的 DB2 展示行，**{kinds['缺槽']}** 个可读模型仍有空槽，"
        f"**{kinds['不可读']}** 个无法解析。按模型去重，三项可能重叠。",
        "",
        f"无展示行的模型中，{states['无模型记录']} 个未出现在 CreatureModelData，{states['无展示记录']} 个有模型记录但没有公开的 CreatureDisplayInfo 行。"
        f"其中 {sum(result(r) == '固定' for r in no_display)} 个直接用了固定贴图。"
        f"另有 {states['展示无替换图']} 个模型有展示行但没有非零的替换组合。",
        "",
        f"有 {sum(bindings.values())} 个可读模型在第二或后续材质层使用替换槽。抽取转换器的材质绑定逐个核对，"
        f"{bindings['通过']} 个在导出材质中保留了这些槽位。此项不验证最终像素或完整动画。",
        "",
        "[本次修正与代表案例](asset-browser.md#全量检查与匹配修正) · 在 CSV 里按「DB2状态」「结果」「异常BLP」筛选具体文件。",
        "",
        "## 按默认外观分类",
        "",
        "| 结果 | 模型数 | 说明 |",
        "| --- | ---: | --- |",
        *[
            f"| {kind} | {num(kinds[kind])} | {notes.get(kind, '详见逐项清单')} |"
            for kind in dict.fromkeys([*notes, *kinds])
        ],
        "",
        "## 仍需处理",
        "",
        "以下链接需要先在本机执行 `npm run browser`。空槽编号是 M2 的纹理类型。未分配的附加发光层在已有主体时省略，避免灰色覆盖。未找到主体贴图时仍可手动输入 BLP 编号。",
        "",
        "| 模型 | FileDataID | DB2 状态 | 已选贴图与空槽 |",
        "| --- | ---: | --- | --- |",
        *[
            f"| {link(r)} | {r['fid']} | {db_state(r)} | `{mapping(r)}` |"
            for r in rows
            if missing(r)
        ],
        "",
        "### 无法读取的模型或首个 SKIN",
        "",
        *[f"- {link(r)} · {r['fid']} · {r['error']}" for r in rows if r["error"]],
        "",
        "### 缺失或不可解码的贴图",
        "",
        f"对 {num(len(ids))} 个不同的非零贴图 ID 进行 CASC 读取与 BLP 小尺寸解码检查，{num(len(ids) - len(errors))} 个通过。范围含固定材质、相关 DB2 非空组合和浏览器候选。备选组合的文件缺失可能不影响当前显示。",
        "",
        "| 模型 | 异常 BLP | 位置 | 结果 |",
        "| --- | ---: | --- | --- |",
    ]
    for r in rows:
        for file in sorted(resources(r) & errors.keys()):
            origin = (
                "固定"
                if file in r["fixed"]
                else "默认配色"
                if file in r["slots"].values()
                else "备选或未用槽"
            )
            status = {"absent": "本机缺失", "encrypted": "加密区段"}.get(
                errors[file], errors[file]
            )
            if file == 120792 and available(120591):
                status += "，预览沿用眼部发光贴图 120591"
            lines.append(f"| {link(r)} | {file} | {origin} | {status} |")
    lines.extend(
        [
            "",
            "## 建议人工复核的候选",
            "",
            "这些条目有可加载的贴图，颜色或材质用途仍有推断成分。表中列出默认组合，CSV 同时保留默认展示 ID、贴图槽、引用和候选组数。UV 列的编号是参考模型的 FileDataID，百分比取各槽覆盖率的最小值。",
            "",
            "| 模型 | 编号 | 来源 | 参考模型与覆盖率 | 默认槽位与 BLP |",
            "| --- | ---: | --- | --- | --- |",
        ]
    )
    for kind in fallback:
        for r in rows:
            if result(r) == kind:
                lines.append(
                    f"| {link(r)} | {r['fid']} | {kind} | {r['evidence'] or '—'} | `{mapping(r)}` |"
                )
    lines.extend(
        [
            "",
            "## 范围与复查",
            "",
            "- 本次检查按虚拟路径与 FileDataID 筛选。没有名称的条目、其他目录以及未安装的构建不在统计范围内。读取公开 DB2 区段，跳过加密部分。无展示记录不等价于缺贴图。",
            "- 解析 M2 和首个 SKIN 的非空绘制批次。检查实际引用的固定 TXID 与替换槽、候选分组和 BLP2 解码。针对含 mip 的贴图优先测试约 64 像素级别。未逐帧渲染全部动作、其他 LOD、粒子或每一组外观，结构检查不能证明视觉效果完全正确。",
            "- CSV 中按 DB2 状态筛选两类无记录的条目，按结果筛选缺槽、不可读以及推测来源。多条展示记录共用一套贴图时按组合去重。候选组数为材质筛选阶段的数量，渲染时还会合并等效组合。",
            "- 重新生成请在项目目录运行 `python -B -m tools.audit_creatures`，可追加 `--listfile 路径` 或 `--out 目录`。仅写入 Markdown 与 CSV 报告。详见[匹配说明](asset-browser.md#生物皮肤与配色)。",
            "",
        ]
    )
    (out / "creature-audit.md").write_text(
        "\n".join(lines), encoding="utf-8", newline="\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "docs")
    parser.add_argument("--listfile", type=Path)
    args = parser.parse_args()
    publish(*run(Catalog(args.listfile)), args.out)
