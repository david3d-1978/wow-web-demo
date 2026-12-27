"""Check all sky and color assets referenced by the installed public Light tables."""

import json
import struct
import time

from engine.inspection.atmosphere import asset, resources


def inspect_box(packet):
    size = struct.unpack_from("<I", packet)[0]
    meta = json.loads(packet[4 : 4 + size])
    if size % 4 or 4 + size + meta["length"] + sum(meta["sizes"]) != len(packet):
        raise ValueError("Invalid packet length")
    for slot, _, _, _, fx in meta["model"]["parts"]:
        if fx.get("pixel") == 28 and "coverage" not in fx:
            raise ValueError("Missing crossfade mask")
        for index in [
            slot,
            *(fx[k] for k in ("coverage", "overlay", "env", "mask", "glow") if k in fx),
        ]:
            if not 0 <= index < len(meta["sizes"]):
                raise ValueError(f"Invalid sky texture slot {index}")
    return meta["length"]


def main():
    start = time.perf_counter()
    errors = 0
    for kind in ("grade", "skybox"):
        ids = resources()[kind]
        if not ids:
            raise SystemExit(f"No supported {kind} data")
        peak = geometry = passed = 0
        for fid in sorted(ids):
            try:
                packet = asset(kind, fid)
                if kind == "skybox":
                    geometry = max(geometry, inspect_box(packet))
                elif len(packet) not in (4**4, 32**3 * 4):
                    raise ValueError("Invalid color cube size")
                passed += 1
                peak = max(peak, len(packet))
                del packet
            except (
                OSError,
                ValueError,
                KeyError,
                IndexError,
                struct.error,
                NotImplementedError,
            ) as exc:
                print(kind, fid, exc)
                errors += 1
        print(
            f"{kind} {passed}/{len(ids)}, peak packet {peak:,} B, geometry {geometry:,} B",
            flush=True,
        )
    print(f"Elapsed {time.perf_counter() - start:.2f}s")
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
