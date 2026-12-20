"""M2 SKIN shader selection. Coordinates 1/2 are UV sets, E is reflection."""

# Pixel combiner and coordinate sources in WebWowViewerCpp M2ShaderTable order.
SHADERS = (
    (12, "1E"),
    (13, "1E"),
    (14, "1E"),
    (15, "1E1"),
    (16, "1E"),
    (13, "11"),
    (16, "11"),
    (17, "1E"),
    (18, "1E"),
    (19, "1E1"),
    (20, "11"),
    (21, "1E"),
    (22, "1E"),
    (23, "1E"),
    (23, "11"),
    (20, "12"),
    (24, "1E"),
    (25, "1E1"),
    (26, "111"),
    (33, "1"),
    (27, "1E2"),
    (6, "12"),
    (28, "1112"),
    (29, "11"),
    (25, "1E2"),
    (33, "E"),
    (30, "121"),
    (31, "12"),
    (32, "121"),
    (34, "11"),
    (35, "121"),
    (35, "121"),
    (0, "1"),
    (7, "12"),
    (1, "1"),
    (36, "12"),
)
EDGE = {19, 21, 25, 33, 34, 35}
BASE_MASK = {12, 14, 15, 17, 18, 21, 22, 24, 25, 27}


def layout(shader, count):
    if shader & 0x8000:
        code = shader & 0x7FFF
        if code >= len(SHADERS):
            return None
        pixel, coords = SHADERS[code]
        return pixel, coords, code in EDGE
    mod = bool(shader & 0x70)
    first = "E" if shader & 128 else "1"
    if count == 1:
        return int(mod), "2" if first == "1" and shader & 0x4000 else first, False
    if count not in (2, 3):
        return None
    second = "E" if shader & 8 else ("2" if shader & 0x4000 and first == "1" else "1")
    # Classic two-sampler combiners occasionally have a third SKIN entry.
    # The low three bits select the operation, not another texture lookup.
    pixel = ((11, 6, 6, 8, 7, 6, 9, 10) if mod else (5, 2, 2, 13, 3, 2, 4, 13))[
        shader & 7
    ]
    return pixel, first + second, False
