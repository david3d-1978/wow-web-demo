"""Inventory creature M2 particles and ribbons, without exporting game assets."""

import csv
import json
import subprocess
import struct
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from engine.inspection.asset_catalog import Catalog, ROOT, available, locate
from engine.inspection.asset_preview import preview
from tools.audit_creatures import verify
from engine.casc.archive import EncryptedResource, read, chunks
from engine.inspection.creature_match import folders, READ_ERRORS
from engine.inspection.creature_skins import display_index
from engine.formats.binary import u


def inventory(db, runtime):
    if not db.has_list:
        raise ValueError("缺少本机 listfile")
    names = {
        fid: path
        for fid, path in db.matches("creature/")
        if path.startswith("creature/") and path.endswith(".m2")
    }
    if not names or not display_index():
        raise ValueError("缺少名称列表或 DB2 展示索引")
    folders(db)

    def header(fid):
        r = dict(
            fid=fid,
            path=names[fid],
            status="无记录",
            p=0,
            r=0,
            particles=0,
            ribbons=0,
            issues=[],
            files=set(),
            multi=0,
            spline=0,
            bone=0,
            combined=0,
            animated=0,
            only=0,
            slots=0,
            edges=0,
            header=0,
            refraction=0,
            samples=[0, 0, 0, 0],
        )
        try:
            m = dict(chunks(read(fid), False))["MD21"]
            r.update(p=u(m, 296), r=u(m, 288))
            for i in range(r["p"]):
                at = u(m, 300) + 492 * i
                flags = u(m, at + 4)
                r["multi"] += bool(flags & 0x10000000)
                r["refraction"] += flags & 0x10100000 == 0x100000
                r["spline"] += m[at + 41] == 3
                r["bone"] += m[at + 41] == 4
                r["combined"] += flags & 0x60000 == 0x60000
                r["animated"] += u(m, at + 180) > 1 or u(m, at + 460) > 1
        except READ_ERRORS as err:
            r["status"] = (
                "加密" if isinstance(err, EncryptedResource) else type(err).__name__
            )
        return r

    order = sorted(names, key=lambda f: bytes(locate(f)[:5]) if available(f) else b"")
    with ThreadPoolExecutor(4) as workers:
        rows = list(workers.map(header, order))
    print(len(rows), "models", flush=True)
    # Real preview packing has shared buffers. Never pack in parallel.
    for i, r in enumerate(rows):
        if not r["p"] + r["r"]:
            continue
        try:
            data = preview(db, r["fid"])
            size = u(data)
            result = json.loads(data[4 : 4 + size])
            runtime.stdin.write(struct.pack("<I", len(data)))
            runtime.stdin.write(data)
            runtime.stdin.flush()
            samples = json.loads(runtime.stdout.readline())
            del data
            obj = result["actor"]
            emit, rib = obj["emitters"], obj["ribbons"]
            if isinstance(samples, str):
                print(r["fid"], samples, flush=True)
                obj["effectIssues"].append("JS/runtime")
            else:
                r["samples"] = samples
            r.update(
                particles=len(emit),
                ribbons=len(rib),
                issues=obj["effectIssues"],
                only=int(not obj["parts"]),
                status="已转换",
                header=size,
                slots=sum(x["capacity"] for x in emit),
                edges=sum(x["capacity"] for x in rib),
            )
            for e in emit + rib:
                for layer in [e, *e.get("layers", [])]:
                    fid = result["textures"][layer["texture"]]
                    if isinstance(fid, int):
                        r["files"].add(fid)
                    else:
                        r["issues"].append("binding/neutral")
        except READ_ERRORS as exc:
            r["status"] = type(exc).__name__
            print(r["fid"], str(exc)[:80], flush=True)
        if i % 100 == 0:
            print(i, flush=True)
    return sorted(rows, key=lambda r: r["path"])


def publish(rows, errors, out):
    for r in rows:
        for fid in sorted(r["files"] & errors.keys()):
            r["issues"].append(f"{fid}/{errors[fid]}")
    with (out / "creature-effects.csv").open(
        "w", encoding="utf-8-sig", newline=""
    ) as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(
            "FileDataID 虚拟路径 状态 粒子记录 接入粒子 飘带记录 接入飘带 多贴图 样条 骨骼型 头尾并存 多序列开关或发射率 折射标记 纯特效 粒子面片预算 飘带边预算 预览头字节 抽样动作数 抽样最大面片 抽样最大带段 特效批次数 特效BLP 检查项".split()
        )
        for r in rows:
            w.writerow(
                [
                    *(
                        r[k]
                        for k in "fid path status p particles r ribbons multi spline bone combined animated refraction only slots edges header".split()
                    ),
                    *r["samples"],
                    " ".join(map(str, sorted(r["files"]))),
                    " ".join(r["issues"]),
                ]
            )
    print(Counter(r["status"] for r in rows))
    print(Counter(i.split("/")[-1] for r in rows for i in r["issues"]))


if __name__ == "__main__":
    with subprocess.Popen(
        ["node", ROOT / "tools/audit-effect-runtime.mjs"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as runtime:
        rows = inventory(Catalog(), runtime)
        runtime.stdin.write(bytes(4))
        runtime.stdin.flush()
        runtime.wait()
        if runtime.returncode:
            raise RuntimeError("前端模拟进程异常退出")
    errors = verify({f for r in rows for f in r["files"]})
    publish(rows, errors, ROOT / "docs")
