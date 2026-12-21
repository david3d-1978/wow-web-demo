"""Locate an installed retail client. Configuration stays outside the HTTP root."""

import argparse
import csv
import os
from pathlib import Path
import re
import subprocess
import sys

from engine import ROOT

SETTINGS = ROOT / "wow.local.txt"


def configured_home():
    override = os.environ.get("WOW_HOME", "").strip()
    if override:
        return override
    if SETTINGS.is_file():
        return SETTINGS.read_text(encoding="utf-8-sig").strip()
    return ""


def installation(value):
    if not value:
        raise ValueError("未设置游戏目录。请运行 Setup.cmd 或 npm run configure。")
    folder = Path(value.strip().strip('"')).expanduser().resolve()
    if folder.name.lower() == "_retail_":
        folder = folder.parent
    info = folder / ".build.info"
    if not info.is_file():
        raise ValueError(
            "找不到 .build.info。请选择含 Data 和 .build.info 的游戏安装根目录。"
        )
    with info.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, delimiter="|")
        names = [field.split("!", 1)[0] for field in next(rows, [])]
        records = [dict(zip(names, row)) for row in rows if row]
    retail = [
        row
        for row in records
        if row.get("Active") == "1" and row.get("Product", "wow") == "wow"
    ]
    if not retail:
        raise ValueError("未找到启用的 WoW 正式服。请检查客户端类型和安装状态。")
    preferred = os.getenv("WOW_LOCALE", "")

    def texts(record):
        tags = record.get("Tags", "")
        return tuple(
            k for k in ("zhCN", "enUS", "enGB") if re.search(rf"\b{k}\s+text\b", tags)
        )

    row = next((r for r in retail if preferred in texts(r)), None)
    if row is None:
        row = next(
            (r for r in retail if "zhCN" in texts(r)),
            next((r for r in retail if texts(r)), retail[0]),
        )
    build = row.get("Build Key", "")
    if not re.fullmatch("[a-fA-F0-9]{32}", build):
        raise ValueError(".build.info 中的正式服构建信息不完整。")
    data = folder / "Data" / "data"
    config = folder / "Data" / "config" / build[:2] / build[2:4] / build
    if (
        not config.is_file()
        or not any(data.glob("*.idx"))
        or not any(data.glob("data.[0-9][0-9][0-9]"))
    ):
        raise ValueError(
            "未找到完整的 CASC 配置、索引或数据卷。请等正式服安装或修复完成。"
        )
    return folder, build, row.get("Version", "未知"), texts(row), preferred


def locate(value):
    return installation(value)[:3]


def configure(value, validator):
    folder, _, version = locate(value)
    print(f"正式服 {version}。正在内存中检查本机资源…", flush=True)
    # Never replace a working setting after a bad path, incomplete patch or failed conversion.
    subprocess.run(
        [sys.executable, "-B", "-m", validator],
        cwd=ROOT,
        env={**os.environ, "WOW_HOME": str(folder)},
        check=True,
    )
    temp = SETTINGS.with_suffix(".txt.tmp")
    temp.write_text(str(folder) + "\n", encoding="utf-8")
    temp.replace(SETTINGS)
    print("已保存本机路径。运行 npm start 即可开始。")
    if os.environ.get("WOW_HOME"):
        print("注意：当前终端的 WOW_HOME 优先于保存的路径。")


def main(validator):
    parser = argparse.ArgumentParser(description="设置本机 WoW 正式服目录并验证资源")
    parser.add_argument("folder", nargs="?", help="安装根目录或 _retail_ 目录")
    args = parser.parse_args()
    try:
        value = args.folder
        if value is None:
            current = configured_home()
            if sys.stdin.isatty():
                hint = f"（回车使用 {current}）" if current else ""
                value = input("请输入 WoW 安装目录" + hint + " > ").strip() or current
            else:
                value = sys.stdin.readline().strip() or current
        configure(value, validator)
    except (ValueError, OSError, EOFError) as error:
        sys.exit(f"配置失败：{error}")
    except subprocess.CalledProcessError:
        sys.exit(
            "资源检查失败，原配置未变。请检查 Python 依赖、客户端版本和中英文文本资源。"
        )
