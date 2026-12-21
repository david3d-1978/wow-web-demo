"""Language resolution tests independent of the locally installed client."""

import struct
import unittest

from engine.casc.locales import LocaleIndex, valid_name


def root(*blocks):
    data = bytearray(b"TSFM\x0c\0\0\0\x02\0\0\0")
    for mask, flags, rows in blocks:
        data.extend(struct.pack("<4IB", len(rows), mask, flags, 0x10000000, 0))
        prev = -1
        for fid in sorted(rows):
            data.extend(struct.pack("<I", fid - prev - 1))
            prev = fid
        for fid in sorted(rows):
            data.extend(rows[fid].encode().ljust(16, b"\0"))
    return bytes(data)


class Installation(LocaleIndex):
    def __init__(self, files, declared=(), preference=""):
        self.files = set(files) | {"shared"}
        self.load_root(
            root(
                (0x242, 0, {12: "shared"}),
                (0x40, 0, {921760: "cn", 1349477: "mapcn"}),
                (0x202, 0, {921760: "en", 1349477: "mapen"}),
                (0x2, 0, {999: "us"}),
                (0x200, 0, {999: "gb"}),
                (0x202, 0x80, {921760: "excluded"}),
            ),
            declared,
            preference,
        )

    def resolve(self, key):
        name = key.rstrip(b"\0").decode()
        if name not in self.files:
            raise KeyError(name)
        return name


class LocaleTests(unittest.TestCase):
    def test_single_language_ignores_absent_records(self):
        for tag, text in (("zhCN", "cn"), ("enUS", "en"), ("enGB", "en")):
            with self.subTest(tag=tag):
                backend = Installation([text], (tag,))
                self.assertEqual(backend.locales, (tag,))
                self.assertEqual(backend.locate(921760), text)
                self.assertEqual(backend.locate(12), "shared")
                self.assertEqual(len(backend.ids), 7)
                self.assertEqual(backend.masks.nbytes, len(backend.ids))
                other = "enGB" if text == "cn" else "zhCN"
                self.assertEqual(backend.locate(921760, other), text)
                with self.assertRaises(KeyError):
                    backend.locate(921760, other, fallback=False)

    def test_dual_preferences_partial_download_and_cache(self):
        for lang, expected in (("zhCN", "cn"), ("enUS", "en"), ("enGB", "en")):
            backend = Installation(
                ["cn", "en", "mapcn", "us", "gb"], ("zhCN", "enGB"), lang
            )
            self.assertEqual(backend.locale, lang)
            self.assertEqual(backend.locate(921760), expected)
            self.assertEqual(backend.locate(921760, "enUS"), "en")
            self.assertEqual(backend.locate(921760, "zhCN"), "cn")
            self.assertEqual(backend.locate(1349477, "enGB"), "mapcn")
            self.assertEqual(backend.locate(999, "enGB"), "gb")
            self.assertEqual(backend.locate(999, "enUS"), "us")
            self.assertEqual(backend.locate(921760), expected)

    def test_region_and_name_fallback(self):
        backend = Installation(["en", "gb"], ("zhCN",), "zhCN")
        self.assertEqual(backend.locale, "enUS")
        self.assertEqual(backend.locate(999, "enUS", fallback=False), "gb")
        for text in ("暴风城", "Corrupted Fire Hawk", "Wrynn's Battlegear"):
            self.assertTrue(valid_name(text))
        for text in ("", "[PH] Horse", "bad|value", "line\nbreak"):
            self.assertFalse(valid_name(text))
