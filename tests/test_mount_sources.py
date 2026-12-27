import unittest
from unittest.mock import patch

from engine.inspection.mount_sources import parse_source, sources


class MountSourceTests(unittest.TestCase):
    def test_detailed_text_wins_over_legacy_type(self):
        for text in ("绝版", "No longer available"):
            self.assertEqual(
                parse_source(2, f"|cFFFFD200{text}|r", {})["types"], ["retired"]
            )
        self.assertEqual(parse_source(2, "", {}), {"types": ["unknown"], "text": ""})
        self.assertEqual(parse_source(2, "Zone: North", {})["types"], ["vendor"])

    def test_multiple_methods_and_costs(self):
        data = parse_source(
            6,
            (
                "|cFFFFD200World Event:|r Festival|nVendor: A|n"
                "Cost: 25|TInterface/MONEYFRAME/UI-GoldIcon.blp:0|t"
                "2|Hcurrency:42|h|Ticon:0|t|h"
                "30|Hitem:99|h|Ticon:0|t|h|n|nVendor: B|n"
                "Cost: 10|Hcurrency:57|h|Ticon:0|t|h"
            ),
            {42: "Tokens"},
        )
        self.assertEqual(data["types"], ["event", "vendor"])
        self.assertIn("25 金 + 2 Tokens + 30 物品 #99\n\nVendor: B", data["text"])
        self.assertIn("10 货币 #57", data["text"])
        self.assertNotIn("|", data["text"])

    def test_localized_methods(self):
        for heading, expected in [
            ("任务", "quest"),
            ("掉落", "drop"),
            ("成就", "achievement"),
            ("Vendor", "vendor"),
            ("Drop", "drop"),
            ("Quest", "quest"),
        ]:
            self.assertEqual(
                parse_source(-1, f"{heading}：ABC", {})["types"], [expected]
            )
        self.assertEqual(
            parse_source(11, "商栈/游戏商城", {})["types"], ["trading", "shop"]
        )

    def test_optional_tables(self):
        with patch(
            "engine.inspection.mount_sources.rows",
            side_effect=[KeyError(), [[42, 1, "Quest: A"]]],
        ):
            self.assertEqual(sources()[42]["text"], "Quest: A")
        with patch("engine.inspection.mount_sources.rows", side_effect=ValueError()):
            self.assertEqual(sources(), {})
