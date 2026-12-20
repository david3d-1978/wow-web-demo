"""Exercise both standalone archives in isolated directories and an old save layout."""

import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile

from engine import ROOT
from engine.casc.client import configured_home
from tools.package import build, TARGETS


def check_save(folder, env):
    # A pre-refactor profile with the original schema, not the user's own data.
    path = Path(env["LOCALAPPDATA"]) / "GoldshireDemo/characters.sqlite"
    path.parent.mkdir()
    old = dict(
        state=dict(
            level=14, gear={"main": "frostmourne"}, bag=[None] * 16, kills={}, money=135
        ),
        position=dict(x=460, y=425, z=42, facing=1, angle=1, tilt=0.21, distance=8.5),
        vitals=dict(hp=92, power=21),
    )
    db = sqlite3.connect(path)
    try:
        db.execute("""CREATE TABLE heroes(
          id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          role TEXT NOT NULL, data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
          writer TEXT, seq INTEGER, selected INTEGER NOT NULL DEFAULT 0)""")
        db.execute(
            "INSERT INTO heroes VALUES('legacy','战士','warrior',?,7,NULL,NULL,123)",
            (json.dumps(old),),
        )
        db.commit()
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                """
              import {characterStore} from './apps/game/character-store.mjs';
              import assert from 'node:assert/strict';
              const store = characterStore();
              assert.equal(store.list().last, 'legacy');
              const {id,revision,data} = store.list().entries[0];
              assert.equal(data.state.level,14);
              assert.equal(data.position.x,460);
              data.state.money++;
              store.change({op:'save',id,revision,data,writer:crypto.randomUUID(),seq:1});
              store.close();
            """,
            ],
            cwd=folder,
            env=env,
            check=True,
        )
        revision, raw = db.execute("SELECT revision,data FROM heroes").fetchone()
        assert revision == 8
        assert json.loads(db.execute("SELECT data FROM previous").fetchone()[0]) == old
        old["state"]["money"] += 1
        assert json.loads(raw) == old
    finally:
        db.close()


def exercise(name, folder, env):
    game = name == "game"
    package = json.loads((folder / "package.json").read_text())
    assert list(package["dependencies"]) == ["three"]
    if "--install" in sys.argv:
        subprocess.run(
            [
                shutil.which("npm.cmd" if os.name == "nt" else "npm"),
                "ci",
                "--ignore-scripts",
                "--no-fund",
                "--no-audit",
                "--fetch-retries=1",
                "--fetch-timeout=20000",
            ],
            cwd=folder,
            check=True,
        )
    else:
        # Standard regression runs are offline and use the installed lock version.
        three = ROOT / "node_modules/three"
        lock = json.loads((folder / "package-lock.json").read_text())
        assert (
            json.loads((three / "package.json").read_text())["version"]
            == lock["packages"]["node_modules/three"]["version"]
        )
        for file in (
            "build/three.module.js",
            "build/three.core.js",
            "examples/jsm/controls/OrbitControls.js",
        ):
            dest = folder / "node_modules/three" / file
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(three / file, dest)
    if game:
        check_save(folder, env)
    # Run the same validation as Setup.cmd, with settings confined to this ZIP.
    home = env.pop("WOW_HOME")
    subprocess.run(
        [sys.executable, "-B", "wow_client.py", home],
        cwd=folder,
        env=env,
        check=True,
        timeout=120,
    )
    assert (folder / "wow.local.txt").is_file()
    # Directly run the archive's start command, avoiding an extra npm process.
    cmd = package["scripts"]["start"].split()
    if not game:
        assert cmd[:2] == ["node", "python.mjs"]
        cmd = [sys.executable, "-B", *cmd[2:], "--port", "0"]
    with subprocess.Popen(cmd, cwd=folder, env=env, stdout=subprocess.PIPE) as service:
        try:
            line = service.stdout.readline()
            url = re.search(rb"http://127\.0\.0\.1:\d+", line)
            assert url, line
            base = url.group().decode() + "/"

            def get(path):
                with urlopen(base + path, timeout=90) as response:
                    return response.read()

            assert b"<html" in get("")
            assert get("three/three.module.js")
            for module in json.loads((folder / "engine/modules.json").read_text()):
                assert get(module) == (folder / module).read_bytes()
            if game:
                assert "actors" in json.loads(get("data/world.json"))
                assert get("game.js")
            else:
                status = json.loads(get("api/status"))
                assert not status["hasList"] and status["cache"]["limit"] > 0
                # A fresh installation has no optional community listfile.
                search = urlencode({"q": "魔能火鹰", "type": "m2"})
                results = json.loads(get("api/search?" + search))["results"]
                assert any(
                    r["id"] == 514089 and r["match"] == "魔能火鹰" for r in results
                )
                for fid, body in ((512303, 512367), (512819, 513946)):
                    raw = get(f"api/model?id={fid}")
                    assert len(raw) > 4096
                    header = json.loads(raw[4 : 4 + int.from_bytes(raw[:4], "little")])
                    purple = header["palettes"][2]
                    assert purple["source"] == "材质配对"
                    assert purple["textures"] == {
                        "11": body,
                        "12": 512370,
                        "13": 512373,
                    }
                assert get("app.js") and get("three/OrbitControls.js")
                assert not (Path(env["LOCALAPPDATA"]) / "GoldshireDemo").exists()
        finally:
            service.terminate()
            service.wait(timeout=20)


def main():
    with TemporaryDirectory(prefix="wow-layout-") as temp:
        root = Path(temp)
        for name in TARGETS:
            archive = build(name, root)
            first = archive.read_bytes()
            assert build(name, root).read_bytes() == first
            folder = root / (name + " 独立包")
            with ZipFile(archive) as z:
                assert z.testzip() is None
                for key in z.namelist():
                    assert not key.startswith(
                        ("node_modules/", ".cache/", "tests/", "tools/")
                    )
                    assert not any(
                        key.startswith(f"apps/{other}/")
                        for other in TARGETS
                        if other != name
                    )
                    assert key != "wow.local.txt" and Path(key).suffix not in (
                        ".sqlite",
                        ".blp",
                        ".webp",
                        ".bin",
                    )
                z.extractall(folder)
            saves = root / (name + "-local")
            saves.mkdir()
            env = dict(
                os.environ,
                WOW_HOME=configured_home(),
                PORT="0",
                LOCALAPPDATA=str(saves),
                PYTHONPATH="",
                NODE_PATH="",
            )
            env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env["PATH"]
            exercise(name, folder, env)
            print(
                "PASS", name, "isolated ZIP, shared modules and live CASC", flush=True
            )


if __name__ == "__main__":
    main()
