"""Check in-memory M2 textures against the client base images and alpha masks."""

from collections import Counter
import json
import numpy as np
from PIL import Image
from io import BytesIO
from engine.assets.prepare import AVATARS, blp, encode_texture, tile_version
from apps.game.content import bundle
from engine.formats.m2_layers import BASE_MASK
from engine.casc.archive import read


def verify(coords):
    files, _ = bundle(coords)
    name = f"tile-{tile_version}-{coords[0]}-{coords[1]}" if coords else "world"
    data = json.loads(files[name + ".json"])
    textures = data["textures"]
    groups = {
        "scenery": data.get("props", {}).values(),
        "characters": data.get("actors", {}).values(),
        "equipment": [
            g[1] for g in data.get("actors", {}).get("human", {}).get("gear", [])
        ],
        "spells": data.get("spells", {}).values(),
    }
    uses = Counter()
    for name, models in groups.items():
        for obj in models:
            for idx, _, _, mode, fx in obj["parts"]:
                key = textures[idx]
                if key not in AVATARS:
                    assert str(key).startswith("opaque-") == (mode in (0, 3, 5, 6)), (
                        name,
                        key,
                        mode,
                    )
                # Opaque bases need a separate mask only for combiners that
                # read the original alpha. Translucent maps retain it inline.
                masked = fx.get("pixel") in BASE_MASK and str(key).startswith("opaque-")
                assert ("mask" in fx) == masked, (name, key, fx.get("pixel"))
                if masked:
                    assert textures[fx["mask"]] == "mask-" + key.removeprefix("opaque-")
                if fx.get("secondUV"):
                    assert obj["secondUV"][1] * 4 == obj["v"][1]
                for i in fx.get("uvRefs", []):
                    assert i < 0 or str(i) in obj["uvAnimations"]
                uses[name] += 1
    print("M2 batches", dict(uses))
    checks = Counter()
    for key in textures:
        image = Image.open(
            BytesIO(
                files[key + ".webp"] if key in AVATARS else encode_texture(str(key))
            )
        )
        if key in AVATARS:
            assert image.mode == "RGB"
            continue
        fid = int(str(key).split("-")[-1])
        source = blp(fid)
        original = read(fid)
        reference = Image.open(BytesIO(original)).convert("RGBA")
        if original[8] == 1 and original[9]:
            n = reference.width * reference.height
            offset = int.from_bytes(original[20:24], "little") + n
            bits = original[9]
            alpha = np.frombuffer(original, "B", (n * bits + 7) // 8, offset)
            if bits < 8:
                alpha = (
                    (alpha[:, None] >> np.arange(0, 8, bits)) & ((1 << bits) - 1)
                ).ravel()[:n] * (255 // ((1 << bits) - 1))
            reference.putalpha(
                Image.fromarray(
                    alpha.astype("B").reshape(reference.height, reference.width)
                )
            )
        assert np.array_equal(np.asarray(source), np.asarray(reference)), ("BLP", key)
        if str(key).startswith("mask-"):
            expected = source.getchannel("A")
            actual = image.getchannel("R")
            checks["reflection masks"] += 1
        elif str(key).startswith("opaque-"):
            expected = source.convert("RGB")
            actual = image.convert("RGB")
            assert image.mode == "RGB"
            checks["opaque RGB"] += 1
            checks["zero-alpha pixels with color"] += int(
                np.count_nonzero(
                    (np.asarray(source)[:, :, 3] == 0)
                    & np.any(np.asarray(source)[:, :, :3] != 0, axis=2)
                )
            )
        else:
            expected = source
            actual = image.convert("RGBA")
            checks["color and alpha"] += 1
        expected.thumbnail((1024, 1024))
        assert np.array_equal(np.asarray(expected), np.asarray(actual)), key
    print("PASS", dict(checks))


if __name__ == "__main__":
    for coords in [None, (31, 49), (32, 49)]:
        verify(coords)
