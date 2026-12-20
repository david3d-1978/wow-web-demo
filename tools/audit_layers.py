"""Compare actual browser material bindings to the first SKIN of each local creature."""

import csv
import struct
from collections import Counter
from engine.assets import prepare as p
from engine.inspection.asset_catalog import Catalog, ROOT, available, locate
from engine.inspection.asset_preview import model_data
from tools.audit_creatures import verify
from engine.casc.archive import EncryptedResource, read, chunks
from engine.inspection.creature_match import READ_ERRORS, folders
from engine.inspection.creature_skins import display_index
from engine.formats.m2_layers import BASE_MASK, layout

COLUMNS = {
    "batches": "网格批次",
    "multi": "多层",
    "fixed": "固定次层",
    "repeat": "重复纹理",
    "old": "旧版遗漏次层",
    "bound": "多层已绑定",
    "masks": "次层透明度",
    "baseMask": "主体Alpha遮罩",
    "uv2": "第二UV",
    "edge": "边缘渐隐",
    "uv": "变换批次",
    "oldUV": "旧版遗漏变换",
    "later": "后续层变换",
    "rot": "旋转",
    "scale": "缩放",
    "anim": "已绑定变换",
    "tails": "拖尾记录",
    "only": "仅拖尾",
    "both": "头尾并存",
    "zero": "零长度",
    "own": "独立尾帧",
    "fallback": "无尾帧有头帧",
    "live": "接入拖尾",
    "filtered": "过滤批次",
    "unused": "组合器未采样的层",
    "curves": "去重UV轨道",
}


def legacy(shader, slots):
    """b6b44a3 rules, for a like-for-like count on the same local build."""
    if len(slots) == 3:
        return shader in (32771, 32777, 32785)
    if shader in (32768, 32769, 32770, 14, 15):
        return True
    return (slots[1] == 0 and shader in (16404, 16406)) or (
        slots[1] in (5, 11, 12, 13) and slots[1] != slots[0]
    )


def inspect(db, fid, parts, result, row, files, issues):
    m = parts["MD21"]
    skin = read(p.u(parts["SFID"]))
    lookup = p.table(m, 128, "H")
    transforms = p.table(m, 152, "H")
    obj = result["actor"]
    bound = obj["parts"]
    registered = list(p.textures)

    def check(index, batch):
        key = registered[index]
        if p.textures[key] != index or str(key).endswith("neutral"):
            issues.add(f"B{batch}/neutral")
            return
        files.add(int(str(key).split("-")[-1]))

    cursor = 0
    for i in range(p.u(skin, 36)):
        b = struct.unpack_from("<BB11H", skin, p.u(skin, 40) + 24 * i)
        gid, level, _, _, start, n = struct.unpack_from(
            "<6H", skin, p.u(skin, 32) + 48 * b[3]
        )
        if not n or start + (level << 16) + n > p.u(skin, 12):
            continue
        shader, count = b[2], b[8]
        ids = lookup[b[9] : b[9] + count].tolist()
        slots = [p.u(m, p.u(m, 84) + 16 * j) for j in ids]
        blend = struct.unpack_from("<H", m, p.u(m, 116) + 4 * b[6] + 2)[0]
        if cursor >= len(bound) or (
            bound[cursor][2],
            bound[cursor][3],
            bound[cursor][4]["geoset"],
            bound[cursor][4]["textureType"],
        ) != (n, blend, gid, slots[0]):
            row["filtered"] += 1
            continue
        tex, _, _, _, fx = bound[cursor]
        cursor += 1
        row["batches"] += 1
        spec = layout(shader, count)
        if not spec:
            issues.add(f"B{i}/shader{shader}")
            continue
        pixel, coords, edge = spec
        row["unused"] += max(0, count - len(coords))
        row["edge"] += edge
        row["uv2"] += "2" in coords
        if "2" in coords and not (fx.get("secondUV") and obj.get("secondUV")):
            issues.add(f"B{i}/uv2")
        check(tex, i)
        if count > 1:
            row["multi"] += 1
            row["fixed"] += 0 in slots[1:]
            row["repeat"] += len(set(ids)) < len(ids)
            row["old"] += not legacy(shader, slots)
            row["masks"] += pixel in (2, 3, 6, 7, 8, 17, 21, 26, 36)
            ok = fx.get("pixel") == pixel and fx.get("coords") == coords
            for j, coord in enumerate(coords[1:], 1):
                name = "glow" if j == 2 else "env" if coord == "E" else "overlay"
                if name not in fx or fx.get(name + "Type") != slots[j]:
                    ok = False
                else:
                    check(fx[name], i)
            row["bound"] += ok
            if not ok:
                issues.add(f"B{i}/layer")
        if pixel in BASE_MASK and blend in (0, 3, 5, 6):
            row["baseMask"] += 1
            if "mask" not in fx:
                issues.add(f"B{i}/mask")
            else:
                check(fx["mask"], i)
        active = {}
        for j, coord in enumerate(coords):
            k = b[12] + j
            if coord == "E" or k >= len(transforms):
                continue
            ref = int(transforms[k])
            if ref >= p.u(m, 96):
                continue
            a = p.u(m, 100) + ref * 60
            kinds = {
                key
                for off, key in ((0, "translation"), (20, "rotation"), (40, "scale"))
                if p.u(m, a + off + 4) and p.u(m, a + off + 12)
            }
            if kinds:
                active[j] = (ref, kinds)
        if active:
            row["uv"] += 1
            row["later"] += any(j > 0 for j in active)
            row["rot"] += any("rotation" in ks for ref, ks in active.values())
            row["scale"] += any("scale" in ks for ref, ks in active.values())
            row["oldUV"] += not (
                count == 2
                and legacy(shader, slots)
                and shader in (16385, 16401, 16404, 16406, 16407, 32789, 32803)
                and list(active) == [0]
                and active[0][1] == {"translation"}
            )
            refs = fx.get("uvRefs", [])
            ok = True
            for j, (ref, kinds) in active.items():
                if j >= len(refs) or refs[j] != ref:
                    issues.add(f"B{i}/uvRef")
                    ok = False
                elif not kinds.issubset(obj["uvAnimations"].get(ref, {})):
                    issues.add(f"B{i}/emptyKeys")
                    ok = False
            row["anim"] += ok
    if cursor != len(bound):
        issues.add("batchOrder")
    row["curves"] = len(obj["uvAnimations"])
    for i in range(p.u(m, 296)):
        a = p.u(m, 300) + 492 * i
        flags = p.u(m, a + 4)
        if not flags & 0x40000:
            continue
        row["tails"] += 1
        row["both" if flags & 0x20000 else "only"] += 1
        row["zero"] += struct.unpack_from("<f", m, a + 348)[0] == 0
        row["own"] += bool(p.u(m, a + 332))
        row["fallback"] += not p.u(m, a + 332) and bool(p.u(m, a + 316))
    for e in obj["emitters"]:
        if not e.get("trail"):
            continue
        row["live"] += 1
        for layer in [e, *e.get("layers", [])]:
            check(layer["texture"], "trail")
    if row["live"] < row["tails"]:
        issues.add("inactiveTrail")
    issues.update(
        x
        for x in obj["effectIssues"]
        if not x.endswith(("/inactive", "/disabled", "/limited"))
    )


def run():
    db = Catalog()
    if not db.has_list or not display_index():
        raise ValueError("需要本机 listfile 和 DB2 展示索引")
    folders(db)
    names = {
        fid: name
        for fid, name in db.matches("creature/")
        if name.startswith("creature/") and name.endswith(".m2")
    }
    if not names:
        raise ValueError("没有模型")
    rows = []
    for i, fid in enumerate(
        sorted(names, key=lambda f: bytes(locate(f)[:5]) if available(f) else b"")
    ):
        row, files, issues = Counter(), set(), set()
        status = "通过"
        try:
            parts = dict(chunks(read(fid), False))
            with p.pack_lock:
                try:
                    result = model_data(db, fid, parts, {}, 0)
                    inspect(db, fid, parts, result, row, files, issues)
                    del result
                finally:
                    p.blob.clear()
                    p.textures.clear()
        except READ_ERRORS as e:
            status = (
                "加密"
                if isinstance(e, EncryptedResource)
                else "空模型"
                if "没有可绘制" in str(e)
                else type(e).__name__
            )
            if status not in ("加密", "空模型"):
                print(fid, str(e)[:100], flush=True)
        rows.append((names[fid], fid, status, row, files, issues))
        if (i + 1) % 500 == 0:
            print(i + 1, flush=True)
    errors = verify(set().union(*(r[4] for r in rows)))
    with (ROOT / "docs/creature-layers.csv").open(
        "w", encoding="utf-8-sig", newline=""
    ) as fp:
        out = csv.writer(fp, lineterminator="\n")
        out.writerow(["FileDataID", "虚拟路径", "状态", *COLUMNS.values(), "检查项"])
        for path, fid, status, row, files, issues in sorted(rows):
            issues.update(f"{k}/{errors[k]}" for k in files & errors.keys())
            if issues and status == "通过":
                status = "复核"
            out.writerow(
                [
                    fid,
                    path,
                    status,
                    *(row[k] for k in COLUMNS),
                    " ".join(sorted(issues)),
                ]
            )
    print(Counter(issue.split("/")[-1] for *_, issues in rows for issue in issues))


if __name__ == "__main__":
    run()
