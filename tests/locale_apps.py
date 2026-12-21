"""Verify both applications against in-memory localized WDC5 rows and real shared assets.

Run each profile in a separate process so caches cannot leak between installations.
"""

from importlib import import_module
import json
import struct
import sys
from unittest.mock import patch

from engine.casc.archive import index
from engine.casc.locales import LocaleIndex
from engine.inspection import creature_skins, localized
from tests.test_locales import root


def table(layout, fields, strings, columns, external=None):
    """A single public WDC5 row. Integer columns are (storage mode, value)."""
    header = [0] * 17
    stride = fields * 4
    header[:3] = [1, fields, stride]
    header[5] = layout
    header[13] = fields * 24
    header[16] = 1
    meta = bytearray(fields * 4)
    record = bytearray(stride)
    palette, text = bytearray(), bytearray()
    for j in range(fields):
        mode, value = columns.get(j, (0, 0))
        if j in strings:
            value = stride + len(text) - j * 4
            text.extend(strings[j].encode() + b"\0")
        if mode == 3:
            palette.extend(struct.pack("<I", value))
            value = 0
        meta.extend(
            struct.pack("<HH5I", 32 * j, 32, 4 if mode == 3 else 0, mode, 0, 0, 0)
        )
        struct.pack_into("<I", record, j * 4, value)
    header[15] = len(palette)
    ids = b"" if external is None else struct.pack("<I", external)
    start = 244 + len(meta) + len(palette)
    return (
        b"WDC5"
        + bytes(132)
        + struct.pack("<17I", *header)
        + struct.pack("<Q8I", 0, start, 1, len(text), 0, len(ids), 0, 0, 0)
        + meta
        + palette
        + record
        + text
        + ids
    )


def fixtures(en):
    return {
        921760: table(
            0xE4B71B79,
            8,
            {0: "Corrupted Fire Hawk" if en else "堕落火鹰"},
            {3: (5, 417), 4: (1, 424), 7: (5, 97560)},
        ),
        1349477: table(
            0xD43AFAC3,
            22,
            {0: "Azeroth", 1: "Eastern Kingdoms" if en else "东部王国"},
            {21: (5, 775971)},
            0,
        ),
        1376213: table(
            0xC6875C71,
            7,
            {0: "Obsidian Armor" if en else "黑曜守护者战铠"},
            {1: (5, 939), 2: (5, 1), 4: (3, 256), 5: (5, 8), 6: (5, 13145)},
        ),
        1576116: table(
            0xEDA13DE2, 1, {0: "The Nighthold" if en else "暗夜要塞"}, {}, 8
        ),
    }


def run(profile, serve=False):
    browser = import_module("apps.asset-browser.__main__")
    from apps.game.asset_worker import Assets

    localized_data = {}
    blocks = []
    for lang, mask in (("cn", 0x40), ("en", 0x202)):
        tables = fixtures(lang == "en")
        keys = {fid: f"{lang}{fid}" for fid in tables}
        blocks.append((mask, 0, keys))
        if profile.startswith("dual") or profile == lang:
            localized_data.update({keys[fid]: data for fid, data in tables.items()})
    fake = LocaleIndex()

    def resolve(key):
        name = key.rstrip(b"\0").decode()
        if name not in localized_data:
            raise KeyError(name)
        return name

    fake.resolve = resolve
    fake.load_root(root(*blocks), preference="enGB" if profile == "dual-en" else "")
    real_locate = index.locate
    real_read = creature_skins.read_pos

    def locate(fid, *args, **kwargs):
        if fid in tables:
            return fake.locate(fid, *args, **kwargs)
        return real_locate(fid, *args, **kwargs)

    def read(pos, **kwargs):
        if isinstance(pos, str):
            return localized_data[pos]
        return real_read(pos, **kwargs)

    with (
        patch.object(index, "locale", fake.locale),
        patch.object(index, "locales", fake.locales),
        patch.object(index, "locate", locate),
        patch.object(creature_skins, "read_pos", read),
        patch.object(localized, "read_pos", read),
    ):
        if serve:
            browser.main()
            return
        app = browser.Browser(None, 64)
        assets = Assets(64 << 20)
        en = profile in ("en", "dual-en")
        label = "Corrupted Fire Hawk" if en else "堕落火鹰"
        query = "fIrE HaWK" if en else "堕落火鹰"
        status = app.api("/api/status", {})
        assert json.loads(assets.fetch("stats.json"))["locale"] == status["locale"]
        assert (
            status["locale"]
            == {"cn": "zhCN", "dual": "zhCN", "en": "enUS", "dual-en": "enGB"}[profile]
        )
        for kind in ("mount", "m2"):
            hits = app.api("/api/search", dict(type=kind, q=query))["results"]
            assert any(h["id"] == 514089 for h in hits), hits
        assert app.db.localized.maps["azeroth"] == (
            "Eastern Kingdoms" if en else "东部王国"
        )
        outfit = app.api("/api/raids", {})["sets"][0]
        assert outfit["id"] == 939 and outfit["name"] == (
            "Obsidian Armor" if en else "黑曜守护者战铠"
        )
        assert json.loads(assets.fetch("raids.json"))["sets"][0] == outfit
        ride = json.loads(assets.fetch("mounts.json"))[0]
        assert (
            ride["id"] == "ride-417-38046" and ride["label"] == label and ride["flying"]
        )
        if profile.startswith("dual"):
            other = "堕落火鹰" if en else "Corrupted Fire Hawk"
            assert (
                ride["alias"] == other
                and app.api("/api/locale", {})["names"][label] == other
            )
            hits = app.api(
                "/api/search",
                dict(
                    type="mount",
                    q="堕落" if en else "corrup",
                    lang="zh-CN" if en else "en",
                ),
            )
            assert hits["results"][0]["mountDisplay"] == 38046
        else:
            assert not ride["alias"]
        print("PASS", profile, status["locales"], ride["id"], outfit["id"])


if __name__ == "__main__":
    profile = sys.argv.pop(1)
    run(profile, "--port" in sys.argv)
