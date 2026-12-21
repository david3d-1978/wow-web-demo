"""Configuration tests use synthetic directories and never open a game archive."""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from engine.casc import client as client


class ClientTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.home = self.root / "魔兽 World of Warcraft"
        self.build = "ab" * 16
        self.idx = self.home / "Data/data/01.idx"
        self.idx.parent.mkdir(parents=True)
        self.idx.touch()
        self.idx.with_name("data.000").touch()
        conf = self.home / "Data/config/ab/ab" / self.build
        conf.parent.mkdir(parents=True)
        conf.touch()
        self.info = self.home / ".build.info"
        self.info.write_text(
            "Product!STRING:0|Active!DEC:1|Build Key!HEX:16|Version!STRING:0|Tags!STRING:0\n"
            "wow_classic|1|ignored|classic|zhCN\n"
            "wow|0|ignored|old|zhCN\n"
            f"wow|1|{self.build}|12.1.7|zhCN text\n",
            encoding="utf8",
        )
        config = patch.object(client, "SETTINGS", self.root / "wow.local.txt")
        config.start()
        self.addCleanup(config.stop)
        env = patch.dict(os.environ, {"WOW_HOME": ""})
        env.start()
        self.addCleanup(env.stop)

    def test_retail_product_and_path(self):
        for path in (self.home, self.home / "_retail_"):
            self.assertEqual(
                client.locate(f'"{path}"'), (self.home, self.build, "12.1.7")
            )

    def test_text_tags_are_independent_of_speech(self):
        for tags, expected in (
            ("zhCN speech enGB text", ("enGB",)),
            ("enUS text zhCN text", ("zhCN", "enUS")),
            ("enUS speech", ()),
        ):
            with self.subTest(tags=tags):
                head = self.info.read_text(encoding="utf8").splitlines()[0]
                self.info.write_text(
                    f"{head}\nwow|1|{self.build}|12.1.7|{tags}\n", encoding="utf8"
                )
                self.assertEqual(client.installation(str(self.home))[3], expected)

    def test_incomplete_installation(self):
        for value in ("", str(self.root)):
            with self.assertRaises(ValueError):
                client.locate(value)
        self.idx.unlink()
        with self.assertRaisesRegex(ValueError, "CASC"):
            client.locate(str(self.home))
        self.info.write_text("Active|Product|Build Key\n1|wow_classic|ignored\n")
        with self.assertRaisesRegex(ValueError, "正式服"):
            client.locate(str(self.home))

    @patch("builtins.print")
    @patch("engine.casc.client.subprocess.run")
    def test_save_after_conversion_only(self, run, _print):
        self.assertEqual(client.configured_home(), "")
        client.SETTINGS.write_text("old")
        run.side_effect = subprocess.CalledProcessError(1, "prepare.py")
        with self.assertRaises(subprocess.CalledProcessError):
            client.configure(str(self.home), "apps.game.content")
        self.assertEqual(client.configured_home(), "old")
        run.side_effect = None
        client.configure(str(self.home), "apps.game.content")
        self.assertEqual(run.call_args.kwargs["env"]["WOW_HOME"], str(self.home))
        self.assertEqual(client.configured_home(), str(self.home))
        os.environ["WOW_HOME"] = "override"
        self.assertEqual(client.configured_home(), "override")


if __name__ == "__main__":
    unittest.main()
