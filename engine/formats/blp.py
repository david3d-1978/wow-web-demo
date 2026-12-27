"""Batch-decode 4x4 BLP2 blocks without per-pixel Python loops."""

import struct
from io import BytesIO

import numpy as np
from PIL import Image

from engine.casc.archive import read


def dxt(raw, width, height, encoding, has_alpha):
    size = 8 if encoding == 0 else 16
    blocks = np.frombuffer(raw, "B").reshape(-1, size)
    # Expand RGB565 with the same integer rounding as the original BLP path.
    endpoints = blocks[:, -8:-4].view("<u2")
    rgb = np.stack(
        [(endpoints >> 8) & 248, (endpoints >> 3) & 252, (endpoints << 3) & 248], axis=2
    )
    a, b = rgb[:, 0], rgb[:, 1]
    colors = np.full((len(blocks), 4, 4), 255, dtype="B")
    colors[:, :2, :3] = rgb
    colors[:, 2, :3] = (2 * a + b) // 3
    colors[:, 3, :3] = (a + 2 * b) // 3
    if encoding == 0:
        transparent = endpoints[:, 0] <= endpoints[:, 1]
        colors[transparent, 2, :3] = (a[transparent] + b[transparent]) // 2
        colors[transparent, 3, :3] = 0
        if has_alpha:
            colors[transparent, 3, 3] = 0
    offsets = np.arange(16, dtype=np.uint32)
    codes = blocks[:, -4:].view("<u4") >> (2 * offsets) & 3
    rows = np.arange(len(blocks))[:, None]
    pixels = colors[rows, codes]
    if encoding == 1:
        pixels[:, :, 3] = (blocks[:, :8].view("<u8") >> (4 * offsets) & 15) * 17
    elif encoding == 7:
        lo, hi = blocks[:, 0:1].astype("i2"), blocks[:, 1:2].astype("i2")
        ramp = np.empty((len(blocks), 8), dtype="B")
        ramp[:, :2] = blocks[:, :2]
        k = np.arange(1, 7, dtype="i2")
        ramp[:, 2:] = ((7 - k) * lo + k * hi) // 7
        short = (lo <= hi).ravel()
        k = k[:4]
        ramp[short, 2:6] = ((5 - k) * lo[short] + k * hi[short]) // 5
        ramp[short, 6:] = [0, 255]
        codes = blocks[:, :8].view("<u8") >> (16 + 3 * offsets) & 7
        pixels[:, :, 3] = ramp[rows, codes]
    rgba = pixels.reshape(height // 4, width // 4, 4, 4, 4).transpose(0, 2, 1, 3, 4)
    return Image.fromarray(rgba.reshape(height, width, 4))


def blp(fid, limit=None):
    return decode_blp(read(fid), limit)


def decode_blp(data, limit=None):
    width, height = struct.unpack_from("<II", data, 12)
    kind, depth, encoding = data[8:11]
    raw_bgra = kind == 3 and encoding in (2, 8)
    if data[:4] == b"BLP2" and (raw_bgra or (kind == 2 and encoding in (0, 1, 7))):
        # For the dense-city texture tier, select a native mip before decoding.
        level = 0
        while (
            limit
            and max(width, height) > limit
            and min(width, height) >= 8
            and level < 15
        ):
            if not struct.unpack_from("<I", data, 24 + 4 * level)[0]:
                break
            level += 1
            width //= 2
            height //= 2
        offset = struct.unpack_from("<I", data, 20 + 4 * level)[0]
        length = struct.unpack_from("<I", data, 84 + 4 * level)[0]
        if raw_bgra:
            if length != width * height * 4 or offset + length > len(data):
                raise ValueError("Invalid BGRA mip size")
            return Image.frombytes(
                "RGBA", (width, height), bytes(data[offset : offset + length]), "raw", "BGRA"
            )
        if width % 4 == height % 4 == 0 and length == width * height // (
            2 if not encoding else 1
        ):
            return dxt(
                memoryview(data)[offset : offset + length],
                width,
                height,
                encoding,
                depth,
            )
    if data[:4] == b"BLP2" and kind == 1:
        # The alpha plane follows the palette indexes.
        n = width * height
        offset = struct.unpack_from("<I", data, 20)[0]
        palette = np.frombuffer(data, "B", 1024, 148).reshape(-1, 4)[:, [2, 1, 0, 3]]
        pixels = palette[np.frombuffer(data, "B", n, offset)]
        if depth:
            alpha = np.frombuffer(data, "B", (n * depth + 7) // 8, offset + n)
            if depth < 8:
                mask = (1 << depth) - 1
                alpha = ((alpha[:, None] >> np.arange(0, 8, depth)) & mask).ravel()[
                    :n
                ] * (255 // mask)
            pixels[:, 3] = alpha
        else:
            pixels[:, 3] = 255
        return Image.fromarray(pixels.reshape(height, width, 4))
    return Image.open(BytesIO(data)).convert("RGBA")
