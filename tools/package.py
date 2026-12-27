"""Build deterministic, independent source ZIPs without copying local state."""

import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from engine import ROOT

TARGETS = {
    "game": ("Play.cmd", "server.mjs", "prepare.py"),
    "asset-browser": ("Browse.cmd", "asset_browser.py"),
}
COMMON = (
    "LICENSE",
    "Setup.cmd",
    "requirements.txt",
    "python.mjs",
    "wow_client.py",
    "apps/__init__.py",
    "engine/__init__.py",
    "engine/modules.json",
    "engine/assets/appearances.json",
)


def sources(name):
    """Include only runtime code from known directories, never recursive exports."""
    yield from COMMON
    yield from TARGETS[name]
    yield from json.loads((ROOT / "engine/modules.json").read_text(encoding="utf8"))
    folders = ["engine/assets", "engine/formats", "engine/casc", f"apps/{name}"]
    if name == "asset-browser":
        folders.append("engine/inspection")
    else:
        for module in (
            "__init__",
            "creature_skins",
            "atmosphere",
            "world_population",
            "world_data",
            "world_index",
            "localized",
            "mount_catalog",
            "mount_sources",
            "rides",
            "mount_audio",
            "scene_audio",
            "wmo_audio",
            "mount_preview",
            "mount_customization",
        ):
            yield f"engine/inspection/{module}.py"
    for folder in folders:
        for file in (ROOT / folder).iterdir():
            if (
                file.suffix in (".py", ".mjs")
                and file.stem.replace("-", "_").isidentifier()
            ):
                yield file.relative_to(ROOT).as_posix()
    for file in (ROOT / "apps" / name / "public").iterdir():
        if (
            file.suffix in (".js", ".css", ".html")
            and file.stem.replace("-", "_").isidentifier()
        ):
            yield file.relative_to(ROOT).as_posix()


def manifest(name):
    """Keep Three.js pinned to the repository lock. Playwright is test-only."""
    package = json.loads((ROOT / "package.json").read_text(encoding="utf8"))
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))
    key = "game" if name == "game" else "browser"
    scripts = package["scripts"]
    package["scripts"] = {
        "start": scripts[key],
        key: scripts[key],
        "configure": scripts["configure"],
    }
    if name == "game":
        package["scripts"]["assets"] = scripts["assets"]
    package["name"] = lock["name"] = "wow-" + name
    package["dependencies"] = {"three": package["dependencies"]["three"]}
    lock["packages"] = {
        "": {k: package[k] for k in ("name", "license", "engines", "dependencies")},
        "node_modules/three": lock["packages"]["node_modules/three"],
    }
    for filename, data in (("package.json", package), ("package-lock.json", lock)):
        yield filename, (json.dumps(data, indent=2) + "\n").encode()


def build(name, output):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"wow-{name}.zip"
    files = dict(manifest(name))
    files["README.md"] = (ROOT / "apps" / name / "README.md").read_bytes()
    for key in sources(name):
        path = ROOT / key
        if not path.is_file() or path.resolve() != path or key in files:
            raise ValueError(f"Unexpected package input: {key}")
        data = path.read_bytes()
        if key.endswith(".cmd"):
            data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        files[key] = data
    temp = target.with_suffix(".zip.tmp")
    try:
        with ZipFile(temp, "w") as archive:
            for key in sorted(files):
                info = ZipInfo(key)
                info.external_attr = 0o100644 << 16
                archive.writestr(
                    info, files[key], compress_type=ZIP_DEFLATED, compresslevel=9
                )
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    return target


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("app", choices=(*TARGETS, "all"))
    selected = cli.parse_args().app
    for app in TARGETS if selected == "all" else [selected]:
        result = build(app, ROOT / "dist")
        print(result.name, result.stat().st_size, "bytes")
