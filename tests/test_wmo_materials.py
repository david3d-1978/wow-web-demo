"""WMO texture roles and ambient records, independent of the selected client locale."""

import struct
import unittest
from unittest.mock import patch

from engine.assets import prepare as p
from engine.inspection.asset_catalog import references


class WmoMaterialTests(unittest.TestCase):
    def test_df_texture_roles(self):
        record = [0, 23, 0, 101, 0, 0, 102, 0, 0, 103, 104, 105, 106, 107, 108, 109]
        raw = struct.pack("<4sII4sI16I", b"REVM", 4, 17, b"TMOM", 64, *record)
        self.assertEqual(set(references(1, raw)), set(range(101, 110)))
        with patch.object(p, "textures", {}), patch.object(p.casc_index, "locate"):
            primary, fx = p.wmo_material(record)
            keys = list(p.textures)
            self.assertEqual(keys[primary], 102)
            self.assertEqual(keys[fx["reflection"]], "opaque-101")
            self.assertEqual([keys[i] for i in fx["surfaces"]], [102, 103, 104, 105])
            self.assertEqual([keys[i] for i in fx["heights"]], [106, 107, 108, 109])
            record[3] = 0
            self.assertEqual(p.wmo_material(record)[0], primary)
            self.assertIsNone(p.wmo_material(record)[1]["reflection"])

    def test_ambient_set_and_fallback(self):
        def ambient(layout, gradient):
            return struct.pack("<20x4IH10x", 0xFF0000, 0x00FF00, 0x0000FF, gradient, layout)

        parts = {"MOHD": bytes(64), "MAVD": ambient(0, 0)}
        self.assertEqual(p.wmo_ambient(parts, 2), [1, 0, 0])
        parts["MAVG"] = ambient(1, 0) + ambient(2, 1)
        self.assertEqual(p.wmo_ambient(parts, 2), [1, 0, 0, 0, 1, 0, 0, 0, 1])
        self.assertEqual(p.wmo_ambient(parts, 1), [1, 0, 0])
