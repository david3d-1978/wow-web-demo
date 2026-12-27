"""Check terrain packets without loading all the objects in Silvermoon."""

import struct
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

from engine.assets import prepare as p


def chunk(tag, payload):
    return struct.pack("<4sI", tag[::-1], len(payload)) + payload


def terrain(counts):
    root = bytearray()
    tex = bytearray(chunk(b"MDID", struct.pack("<8I", *range(101, 109))))
    for i, count in enumerate(counts):
        head = bytearray(128)
        struct.pack_into("<II", head, 4, i % 16, i // 16)
        root.extend(chunk(b"MCNK", head + chunk(b"MCVT", bytes(145 * 4))))
        layers = bytearray()
        masks = bytearray()
        for k in range(count):
            layers.extend(struct.pack("<4I", k, 256 if k else 0, len(masks), 0))
            if k:
                masks.extend(bytes([(i + k) % 256]) * 4096)
        tex.extend(chunk(b"MCNK", chunk(b"MCLY", layers) + chunk(b"MCAL", masks)))
    with (
        patch.object(p, "blob", bytearray()) as buf,
        patch.object(p, "read", {1: root, 2: tex}.__getitem__),
        patch.object(p, "blp", return_value=Image.new("RGBA", (1, 1))),
    ):
        return p.terrain(0, 0, (1, 0, 0, 2, 0, 0, 0, 0), None), buf


class TerrainLayers(unittest.TestCase):
    def test_legacy(self):
        data, _ = terrain([4, 3, 2, 1])
        self.assertNotIn("overlays", data)
        self.assertEqual(data["layers"][1], 16 * 16 * 4)
        self.assertEqual(data["alpha"][1], 1024 * 1024 * 4)

    def test_sparse_and_full(self):
        for counts in ([4, 5, 3, 6, 7, 8], [8] * 256):
            data, buf = terrain(counts)
            (info, _), (offset, size) = data["overlays"][0]
            table = np.frombuffer(buf, "B", 2048, info).reshape(2, 256, 4)
            masks = np.frombuffer(buf, "B", size, offset).reshape(-1, 64, 64, 4)
            self.assertEqual(len(masks), sum(n > 4 for n in counts))
            for i, n in enumerate(counts):
                slot, channels = table[1, i, :2]
                self.assertEqual(channels, max(0, n - 4))
                for k in range(channels):
                    self.assertEqual(table[0, i, k], k + 4)
                    self.assertTrue(np.all(masks[slot, :, :, k] == (i + k + 4) % 256))
