"""Fast packaging and import checks. No live client or network needed."""

import ast
import json
from pathlib import Path
import re
import unittest

from engine import ROOT
from tools.package import sources, TARGETS


class LayoutTests(unittest.TestCase):
    def test_imports(self):
        for name in TARGETS:
            files = set(sources(name))
            for path in files:
                if not path.endswith(".py"):
                    continue
                tree = ast.parse((ROOT / path).read_text(encoding="utf8"))
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        names = [item.name for item in node.names]
                    elif isinstance(node, ast.ImportFrom):
                        if node.level:
                            continue
                        names = [node.module]
                    else:
                        continue
                    for mod in names:
                        root = mod.split(".")[0]
                        self.assertNotIn(root, {"docs", "tools", "tests"}, (path, mod))
                        if path.startswith("engine/"):
                            self.assertNotEqual(root, "apps", (path, mod))
                        if path.startswith("engine/formats/"):
                            self.assertFalse(
                                mod.startswith("engine.assets"), (path, mod)
                            )
                        if root in {"apps", "engine"}:
                            dep = mod.replace(".", "/")
                            self.assertTrue(
                                dep + ".py" in files or dep + "/__init__.py" in files,
                                (name, path, mod),
                            )

    def test_web_modules(self):
        modules = json.loads((ROOT / "engine/modules.json").read_text())
        self.assertEqual(len(modules), len(set(modules)))
        for name in TARGETS:
            files = set(sources(name))
            public = ROOT / "apps" / name / "public"
            for path in files:
                if not path.endswith((".js", ".mjs")):
                    continue
                text = (ROOT / path).read_text(encoding="utf8")
                for specifier in re.findall(r"""from\s+['"]([^'"]+)['"]""", text):
                    if specifier.startswith("/three/") or not specifier.startswith(
                        ("/", ".")
                    ):
                        continue
                    dep = (
                        ROOT / specifier[1:]
                        if specifier.startswith("/")
                        else ROOT / Path(path).parent / specifier
                    ).resolve()
                    key = dep.relative_to(ROOT).as_posix()
                    self.assertIn(key, files, (name, path, specifier))
                    if path.startswith("engine/"):
                        self.assertIn(key, modules)
                    if (ROOT / path).parent == public:
                        self.assertTrue(dep.parent == public or key in modules)
            for key in modules:
                self.assertRegex(key, r"^engine/(animation|rendering)/[\w-]+\.js$")

    def test_entry_points(self):
        for name in TARGETS:
            source = ROOT / "apps" / name
            self.assertTrue((source / "public/index.html").is_file())
            self.assertTrue((source / "README.md").is_file())
            scripts = json.loads((source / "package.json").read_text())["scripts"]
            self.assertIn("start", scripts)
            self.assertIn("pack", scripts)
        for command in json.loads((ROOT / "package.json").read_text())[
            "scripts"
        ].values():
            for file in re.findall(r"node ([\w./-]+\.mjs)", command):
                self.assertTrue((ROOT / file).is_file(), file)
