"""Synthetic regressions for the WMO converter and light selection."""

import struct
import unittest
from unittest.mock import patch

import numpy as np

from engine.assets.prepare import daylight_rooms, fix_wmo_light
from engine.formats.blp import decode_blp
from engine.inspection import atmosphere


class WmoLighting(unittest.TestCase):
    def test_daylight_uses_only_outside_doors(self):
        # An exterior doorway, a door between rooms, a floor opening and
        # a truncated portal. The input polygon faces outwards.
        refs = b"".join(
            struct.pack("<HHhH", i, room, side, 0)
            for i, pair in enumerate([(0, 1), (1, 2), (0, 1), (0, 1)])
            for room, side in zip(pair, [1, -1])
        )
        planes = b"".join(
            struct.pack("<HH4f", first, 4, x, 0, z, 0)
            for first, x, z in ((0, 1, 0), (0, 1, 0), (0, 0, 1), (8, 1, 0))
        )
        source = dict(
            MOHD=bytes(64),
            MOGI=bytes(96),
            MOPR=refs,
            MOPT=planes,
            MOPV=struct.pack("<12f", 0, 0, 0, 0, 0, 3, 0, 2, 3, 0, 2, 0),
        )
        groups = {i: dict(indoor=i != 0, parts=[], t=(0, 6)) for i in range(3)}
        daylight_rooms(source, groups)
        self.assertNotIn("daylight", groups[0])
        self.assertEqual(groups[2]["daylight"]["doors"], [])
        (door,) = groups[1]["daylight"]["doors"]
        a, b, c, _ = np.array(door)
        self.assertGreater(np.cross(b - a, c - a)[0], 0)
        self.assertEqual(len(door), 4)

    def test_bgra_mips(self):
        data = bytearray(148)
        data[:4] = b"BLP2"
        struct.pack_into("<I4B4I", data, 4, 1, 3, 8, 8, 1, 8, 8, 148, 404)
        struct.pack_into("<II", data, 84, 256, 64)
        data.extend(bytes([9, 10, 11, 0]) * 64 + bytes([4, 5, 6, 7]) * 16)
        self.assertEqual(decode_blp(data).getpixel((0, 0)), (11, 10, 9, 0))
        small = decode_blp(data, 4)
        self.assertEqual(small.size, (4, 4))
        self.assertEqual(small.getpixel((0, 0)), (6, 5, 4, 7))
        with self.assertRaises(ValueError):
            decode_blp(data[:-1], 4)

    def test_indoor_and_portal(self):
        header = bytearray(64)
        header[28:31] = bytes([20, 40, 60])
        original = np.array([[40, 60, 90, 255], [90, 50, 8, 64]], dtype="B")
        for flags, expected in [
            (0, [60, 30, 0, 0]),
            (2, [90, 50, 8, 0]),
            (8, [90, 50, 8, 0]),
        ]:
            header[60] = flags
            colors = original.copy()
            fix_wmo_light(colors, header, 1, False)
            self.assertEqual(colors[1].tolist(), expected)
            self.assertEqual(
                colors[0].tolist(), [40, 60, 90, 255] if flags == 8 else [0, 0, 0, 255]
            )
        fix_wmo_light(colors, header, 1, True)
        self.assertEqual(colors[1, 3], 255)

    def test_background_allowlist(self):
        with patch.object(atmosphere, "resources", return_value={"grade": {42}}):
            for kind, fid in [("grade", 22), ("skybox", 42), ("unexpected", 42)]:
                with self.assertRaises(FileNotFoundError):
                    atmosphere.asset(kind, fid)

    def test_local_light(self):
        polygon = [(0, 0, 0), (1, 10, 0), (2, 10, 10), (3, 0, 10)]
        zones = {7: [(0, 10, 3, (0, 0, 10, 10), 0, 20, polygon)]}
        lights = {
            1: (7, (0, 0, 0), 0, 0, 1, 0),
            2: (7, (1, 1, 5), 2, 6, 1, 0),
            3: (7, (0, 0, 40), 0, 0, 1, 0),
        }
        data = ({100: 7}, lights, zones, {1: [[0]]}, {})
        with patch.object(atmosphere, "catalog", return_value=data):
            sample = atmosphere.sample(100, (5, 1, 5))
            self.assertEqual(sample["main"]["id"], 3)
            self.assertEqual(sample["local"]["id"], 2)
            self.assertEqual(sample["weight"], 0.5)
            above = atmosphere.sample(100, (5, 1, 25))
            self.assertEqual(above["main"]["id"], 1)
            self.assertIsNone(above["local"])
            with self.assertRaises(ValueError):
                atmosphere.sample(100, (float("nan"), 0, 0))
