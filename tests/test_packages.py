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
            profile = json.loads(
                get(
                    "data/light--9460-60-55.json"
                    if game
                    else "api/atmosphere?id=775971&x=-9460&y=60&z=55"
                )
            )
            assert profile["main"]["clear"]
            if game:
                assert "actors" in json.loads(get("data/world.json"))
                assert get("game.js")
                journal = json.loads(get("data/raids.json"))
                assert len(journal["classes"]) == 13
                suit = json.loads(get("data/raid-5886-humanMale.json"))
                assert len(suit["pieces"]) == 9 and not suit["missing"]
                assert (
                    get(f"data/raidicon-{suit['pieces'][0]['icon']}.webp")[:4]
                    == b"RIFF"
                )
                assert get("engine/rendering/raid-sets.js")
                # Each affected family used to attach a second copy of an entire
                # fitted mesh at the waist. Keep distinct rigid buckles.
                for key, buckle in (
                    (939, 1368861),
                    (1337, None),
                    (1504, None),
                    (1516, 1561247),
                    (1814, None),
                ):
                    parts = json.loads(get(f"data/raid-{key}-humanMale.json"))["parts"]
                    assert sum(slot == -1 for slot, _ in parts) == 1
                    assert [m["file"] for slot, m in parts if slot == 53] == (
                        [buckle] if buckle else []
                    )
                # Knee and forearm helper bones share pivots with their moving
                # counterparts. Verify the indices used by weighted vertices.
                orc = json.loads(get("data/raid-939-orcMale.json"))
                fitted = next(m for slot, m in orc["parts"] if slot == -1)
                offset, size = fitted["skin"]
                skin = get("data/raid-939-orcMale.bin")[offset : offset + size]
                assert {
                    bone
                    for i in range(0, size, 8)
                    for weight, bone in zip(skin[i : i + 4], skin[i + 4 : i + 8])
                    if weight
                } == {14, 18, 19, 33, 36}
                assert not json.loads(get("data/raid-5138-bloodElfMale.json"))[
                    "missing"
                ]
                rides = json.loads(get("data/mounts.json"))
                assert any(r["id"] == "ride-8-2410" and not r["flying"] for r in rides)
                assert any(r["id"] == "ride-417-38046" and r["flying"] for r in rides)
                bird = json.loads(get("data/ride-417-38046.json"))["actors"][
                    "ride-417-38046"
                ]
                assert (
                    bird["seat"] == 149 and bird["mountInfo"]["actions"]["fly"] == 556
                )
                for key, seat, groups, skin in (
                    ("ride-1744-112642", 210, {0, 4, 101, 401, 501, 902}, 5143554),
                    (
                        "ride-2922-140847",
                        128,
                        {0, 201, 301, 401, 501, 601, 701, 801, 901, 1001},
                        7550678,
                    ),
                ):
                    pack = json.loads(get(f"data/{key}.json"))
                    actor = pack["actors"][key]
                    assert actor["seat"] == seat
                    assert f"opaque-{skin}" in pack["textures"]
                    assert {p[4]["geoset"] for p in actor["parts"]} == groups
                assert get("data/ride-417-38046.webp")[:4] == b"RIFF"
            else:
                status = json.loads(get("api/status"))
                assert not status["hasList"] and status["cache"]["limit"] > 0
                assert get("language.js") and get("language.css") and get("english.js")
                english = status["locale"] in ("enUS", "enGB")
                if not english:
                    version = status["version"]
                    # Only the isolated test installation receives this tiny supplement.
                    folder.joinpath("locales").mkdir()
                    folder.joinpath("locales", f"enUS-{version}.json").write_text(
                        json.dumps(
                            {
                                "Mount": {"417": "Corrupted Fire Hawk"},
                                "Map": {"0": "Eastern Kingdoms"},
                            }
                        ),
                        encoding="utf-8",
                    )
                    names = json.loads(get("api/locale"))["names"]
                    assert names["堕落火鹰"] == "Corrupted Fire Hawk"
                    assert names["东部王国"] == "Eastern Kingdoms"
                # A fresh installation has no optional community listfile.
                hawk = "Felfire Hawk" if english else "魔能火鹰"
                search = urlencode({"q": hawk, "type": "m2"})
                results = json.loads(get("api/search?" + search))["results"]
                assert any(
                    r["id"] == 514089 and (r.get("match") or r["label"]) == hawk
                    for r in results
                )
                search = urlencode(
                    {
                        "q": "Corrupted Fire Hawk" if english else "堕落火鹰",
                        "type": "mount",
                    }
                )
                results = json.loads(get("api/search?" + search))["results"]
                assert any(
                    r["id"] == 514089 and r["mountDisplay"] == 38046 for r in results
                )

                def model(query):
                    raw = get("api/model?" + query)
                    return json.loads(raw[4 : 4 + int.from_bytes(raw[:4], "little")])

                for fid, display, extra, skin in (
                    (5143343, 112642, 154007, 5143554),
                    (7320486, 140847, 164983, 7550678),
                ):
                    custom = model(f"id={fid}&mount={display}")
                    selection = custom["ride"]["customization"]
                    assert selection["extra"] == extra and selection["choices"] == 12
                    assert selection["textures"]["1"] == skin
                    assert all(s["source"] == "DB2 定制" for s in custom["slots"])
                    assert "fly" in custom["ride"]["actions"]
                assert get("sets.html") and get("sets.js") and get("sets.css")
                assert (
                    get("model-data.js")
                    and get("fitting.js")
                    and get("gear-controls.js")
                )
                raw = get("api/weapon?key=frostmourne")
                blade = json.loads(raw[4 : 4 + int.from_bytes(raw[:4], "little")])
                assert blade["weapon"]["file"] == 148362 and blade["weapon"]["emitters"]
                geared = model("id=1838385&rider=1&raid=939")
                assert (
                    "91" in geared["actor"]["clips"]
                    and len(geared["actor"]["clips"]) <= 4
                )
                assert (
                    geared["actor"]["grip"]
                    and {"0", "1", "2"} <= geared["actor"]["sockets"].keys()
                )
                assert not geared["outfit"]["missing"]
                assert get("home.js") and get("home.css") and get("section.css")
                for path in ("maps", "resources", "collections"):
                    assert f'href="/{path}"'.encode() in get("")
                    assert b"/app.js" in get(path)
                assert get("api/texture?id=5899485&mode=cover")[:4] == b"RIFF"
                raids = json.loads(get("api/raids"))
                assert {s["tier"] for s in raids["sets"]} == set(range(1, 37))
                assert len([s for s in raids["sets"] if s["tier"] == 36]) == 52
                fitting = model(f"id={raids['bodies']['humanMale']}&raid=5886")
                assert 2002 in {part[4]["geoset"] for part in fitting["actor"]["parts"]}
                suit = fitting["outfit"]
                assert {slot: model["file"] for slot, model in suit["parts"]} == {
                    11: 7321940,
                    6: 7321965,
                    5: 7321966,
                    53: 7321967,
                    -1: 7321901,
                }
                assert not suit["missing"]
                # Boots and gloves both refer to the same fitted T33 model.
                shared = model(f"id={raids['bodies']['humanMale']}&raid=4295")["outfit"]
                assert not shared["missing"]
                assert [s for s, _ in shared["parts"]].count(-1) == 1
                bird = model("id=514089&mount=38046")
                assert bird["ride"]["seat"]["bone"] == 149
                assert bird["ride"]["actions"]["fly"] == 556
                assert {slot["id"] for slot in bird["slots"]} >= {
                    512367,
                    512370,
                    512373,
                }
                rider = model(f"id={bird['ride']['riders']['humanFemale']}&rider=1")
                assert rider["body"] and "91" in rider["actor"]["clips"]
                assert len(rider["actor"]["clips"]) <= 4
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
