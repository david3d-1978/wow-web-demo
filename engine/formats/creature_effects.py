"""Bounded M2 effect conversion for game packs, browser and offline inventory."""

import json
import math
import struct

import numpy as np
from engine.formats import binary
from engine.casc.archive import read, chunks, index as casc_index

PARTICLE_LIMIT = 4096
EDGE_LIMIT = 2048
PARAMS = {
    "speed": 52,
    "variation": 72,
    "spread": 92,
    "azimuth": 112,
    "life": 152,
    "rate": 176,
    "width": 200,
    "depth": 220,
    "zSource": 240,
}


def tracks(parts, chosen):
    """Track arrays use sequence indices. Browser actions use animation IDs."""
    m = parts["MD21"]
    seq, base, loops = m, binary.u(m, 32), binary.table(m, 20, "I")
    if parts.get("SKID"):
        seq = (
            parts.get("SKS1")
            or dict(chunks(read(binary.u(parts["SKID"])), False))["SKS1"]
        )
        base, loops = binary.u(seq, 12), binary.table(seq, 0, "I")
    clips = {}
    for i, external in chosen.items():
        sid, variant, _, _, flags = struct.unpack_from("<HHIfI", seq, base + 64 * i)
        clips[i] = (
            f"{sid}.{variant}" if variant else sid,
            0 if flags & 32 else external,
        )

    # Most game clips only carry skeletal animation. Avoid reading their
    # external files again unless an effect actually has keys in that clip.
    payloads = {0: m}

    def track(off, fmt="f"):
        interp, gl, nt, ot, nv, ov = struct.unpack_from("<HhIIII", m, off)
        count = min(nt, nv)
        if not count:
            return None
        shared = gl >= 0 or count == 1
        curves = {}
        for i, (sid, external) in ({0: (0, 0)} if shared else clips).items():
            if i >= count:
                continue
            n, t = binary.pair(m, ot + i * 8)
            k, v = binary.pair(m, ov + i * 8)
            if not n or n != k:
                continue
            if external not in payloads:
                payload = read(external)
                if payload[:4] == b"AFM2":
                    payload = dict(chunks(payload, False))["AFM2"]
                payloads[external] = payload
            data = payloads[external]
            keys = []
            code = "<" + fmt.lstrip("-")
            size = struct.calcsize(code)
            if n > 8192:
                # Long cinematics can bake an unchanged opacity at 30 Hz
                # for ten minutes. Collapse a constant run before allocating.
                if v + n * size > len(data):
                    raise ValueError("keys")
                raw = memoryview(data)[v : v + n * size]
                if all(
                    raw[j : j + size] == raw[:size] for j in range(size, len(raw), size)
                ):
                    n = 1
                else:
                    raise ValueError("keys")
            for j in range(n):
                val = struct.unpack_from(code, data, v + j * size)
                if fmt == "h":
                    val = (val[0] / 32767,)
                elif fmt == "bbh":
                    x, y, z = val
                    x, y, g = x / 128, y / 128, z * 0.04238648
                    val = (
                        x * abs(g),
                        y * abs(g),
                        g * math.sqrt(max(0, 1 - x * x - y * y)),
                    )
                elif fmt == "-f":
                    val = (0, 0, -val[0])
                keys.append([binary.u(data, t + j * 4) / 1000, *val])
            curves[sid] = keys
        if not curves:
            return None
        result = {"step": not interp or fmt in ("B", "H")}
        if shared or (
            len(curves) == len(clips)
            and all(v == next(iter(curves.values())) for v in curves.values())
        ):
            result["keys"] = next(iter(curves.values()))
        else:
            result["by"] = curves
        if 0 <= gl < len(loops):
            result["period"] = int(loops[gl]) / 1000
        return result

    return track


def values(t):
    if t:
        for keys in [t["keys"]] if "keys" in t else t["by"].values():
            yield from (k[1] for k in keys)


def refraction_only(flags):
    # WebWowViewerCpp ParticleEmitter type 3. Type 2 (multi-texture)
    # takes precedence even if both bits are set. Refraction maps encode
    # distortion, not visible RGB. The forward color pass discards them.
    return flags & 0x10100000 == 0x00100000


def particle_indices(m, at):
    idx = struct.unpack_from("<H", m, at + 22)[0]
    if binary.u(m, at + 4) & 0x10000000:
        return [(idx >> j) & 31 for j in (0, 5, 10)]
    return [idx]


def effect_slots(m):
    """A DB2 display may use a replacement slot only for an emitter."""
    indices = set()
    n, start = binary.pair(m, 296)
    for i in range(min(n, 128)):
        at = start + 492 * i
        if not refraction_only(binary.u(m, at + 4)):
            indices.update(particle_indices(m, at))
    n, start = binary.pair(m, 288)
    for i in range(min(n, 128)):
        table = binary.table(m, start + 176 * i + 20, "H")
        if len(table):
            indices.add(int(table[0]))
    n, start = binary.pair(m, 80)
    return {binary.u(m, start + 16 * i) for i in indices if i < n}


def emitter(m, p):
    # Fixed M2Particle fields. The particle() function binds animation tracks.
    def floats(off, n=1):
        return struct.unpack_from("<" + "f" * n, m, p + off)

    def curve(off, fmt, width, divisor):
        times = binary.table(m, p + off, "H") / 32767
        count, at = binary.pair(m, p + off + 8)
        items = np.frombuffer(m, fmt, count * width, at).reshape(-1, width) / divisor
        return np.column_stack([times, items]).tolist()

    bone = struct.unpack_from("<H", m, p + 20)[0]
    flags = binary.u(m, p + 4)
    return dict(
        local=bool(flags & 0x10),
        follow=floats(432, 4) if flags & 0x4000 else None,
        position=floats(8, 3),
        bone=bone,
        shape=m[p + 41],
        tail=floats(348)[0] if binary.u(m, p + 4) & 0x40000 else 0,
        blend=m[p + 40],
        grid=struct.unpack_from("<HH", m, p + 48),
        speed=0,
        variation=0,
        spread=0,
        azimuth=0,
        life=0,
        lifeVar=floats(172)[0],
        rate=0,
        rateVar=floats(196)[0],
        width=0,
        depth=0,
        color=curve(260, "f", 3, 255),
        alpha=curve(276, "h", 1, 32767),
        scale=curve(292, "f", 2, 1),
        scaleVar=floats(308, 2),
        cells=curve(316, "H", 1, 1),
        **({"tailCells": curve(332, "H", 1, 1)} if flags & 0x40000 else {}),
        drag=floats(372)[0],
        spin=floats(376, 4),
        wind=floats(416, 3),
    )


def particle(m, at, track, exp, i):
    e = emitter(m, at)
    # M2ParticleOld stores these four floats between tailLength and
    # burstMultiplier. Omit the identity case from streamed packets.
    speed, percent, low, high = struct.unpack_from("<4f", m, at + 352)
    if (percent, low, high) != (1, 1, 1) and (speed or percent or low or high):
        e["twinkle"] = [speed, percent, low, high]
    flags = binary.u(m, at + 4)
    controls = {name: track(at + offset) for name, offset in PARAMS.items()}
    controls["gravity"] = track(at + 132, "bbh" if flags & 0x800000 else "-f")
    controls["enabled"] = track(at + 456, "B")
    e["tracks"] = {}
    e["gravity"] = [0, 0, 0]
    e["zSource"] = 0
    for name, t in controls.items():
        if not t:
            continue
        if name != "enabled" and "keys" in t and len(t["keys"]) == 1:
            e[name] = t["keys"][0][1:] if name == "gravity" else t["keys"][0][1]
        else:
            e["tracks"][name] = t
    indices = particle_indices(m, at)
    if flags & 0x10000000:
        e["uvScale"] = [x / 32 for x in m[at + 44 : at + 46]]
        e["uvSpeed"] = [
            (x & 32767) / 512 * (-1 if x & 32768 else 1)
            for x in struct.unpack_from("<8H", m, at + 476)
        ]
        e["thirdRGB"] = bool(flags & 0x40000000)
    if exp and i < binary.u(exp):
        record = binary.u(exp, 4) + 28 * i
        z, rgb, alpha = struct.unpack_from("<3f", exp, record)
        e["zSource"] = z
        e["mult"] = [rgb, alpha]
        threshold = binary.table(exp, record + 20, "h")
        if threshold.any():
            times = binary.table(exp, record + 12, "H")
            e["cutoff"] = [
                [int(t) / 32767, int(v) / 32767] for t, v in zip(times, threshold)
            ]
    # ParticleEmitter::buildVertex1. Orientation flags affect the head only.
    if flags & 0x4:
        e["alignVelocity"] = True
    if flags & 0x1000:
        e["plane"] = True
    if flags & 0x200 and any(e["spin"]):
        e["randomSpin"] = True
    if flags & 0x80 and e["shape"] == 2:
        e["stopAtCenter"] = True
    if flags & 0x80000:
        e["independentScale"] = True
    if e["grid"][0] * e["grid"][1] > 1:
        if flags & 0x8000:
            e["randomStart"] = True
        elif flags & 0x10000:
            e["randomCell"] = True
    if e["shape"] == 3:
        n, start = binary.pair(m, at + 448)
        if not 1 < n <= 1024:
            raise ValueError("spline")
        e["spline"] = [struct.unpack_from("<3f", m, start + j * 12) for j in range(n)]
    e["up"] = bool(flags & 256)
    if flags & 0x40000:
        e["trail"] = True
        if flags & 0x400:
            e["growTail"] = True
    e["head"] = bool(flags & 0x20000) or not flags & 0x40000
    e["priority"] = struct.unpack_from("<h", m, at + 46)[0]
    e["grid"] = [max(1, k) for k in e["grid"]]
    return e, indices


def ribbon(m, at, track):
    rate, life, gravity, rows, cols = struct.unpack_from("<3fHH", m, at + 116)
    idx = int(binary.table(m, at + 28, "H")[0])
    flags, blend = struct.unpack_from("<HH", m, binary.u(m, 116) + 4 * idx)
    controls = {
        key: track(at + off, fmt)
        for key, off, fmt in (
            ("color", 36, "3f"),
            ("alpha", 56, "h"),
            ("above", 76, "f"),
            ("below", 96, "f"),
            ("slot", 132, "H"),
            ("enabled", 152, "B"),
        )
    }
    if binary.u(m, 16) & 0x20000:
        lookup = struct.unpack_from("<b", m, at + 175)[0]
        if 0 <= lookup < binary.u(m, 152):
            transform = int(binary.table(m, 152, "H")[lookup])
            if transform < binary.u(m, 96):
                controls["scroll"] = track(binary.u(m, 100) + 60 * transform, "3f")
    e = dict(
        bone=binary.u(m, at + 4),
        position=struct.unpack_from("<3f", m, at + 8),
        rate=math.ceil(rate),
        life=max(0.25, life),
        gravity=gravity,
        grid=[max(rows, 1), max(cols, 1)],
        flags=flags,
        blend=blend,
        priority=struct.unpack_from("<h", m, at + 172)[0],
        tracks={k: v for k, v in controls.items() if v},
    )
    return e, binary.table(m, at + 20, "H").tolist()


def extract(
    parts,
    bones,
    skins,
    chosen,
    draws,
    uv_animations,
    variants=None,
    particle_colors=None,
):
    """Keep file IDs here. Only the interactive packer should mutate prepare.textures."""
    m, tx = parts["MD21"], parts.get("TXID", b"")
    particles, ribbons, issues = [], [], []
    if not (
        binary.u(m, 296)
        or binary.u(m, 288)
        or any("uvRefs" in part[4] or "effectIndices" in part[4] for part in draws)
    ):
        return particles, ribbons, issues
    track = tracks(parts, chosen)
    pgd = ()
    if variants and len(parts.get("PGD1", b"")) >= 8:
        count, start = binary.pair(parts["PGD1"], 0)
        if start + count * 2 <= len(parts["PGD1"]):
            pgd = binary.table(parts["PGD1"], 0, "H")
    # A flash or summoning circle can be a transparent mesh gated by the
    # same animation. Drawing it permanently also overwhelms particle bloom.
    weight_lookup = binary.table(m, 144, "H")
    for index, (*_, fx) in enumerate(draws):
        if "effectIndices" not in fx and "uvRefs" not in fx:
            continue
        ci, wi, n, apply_weight = fx.pop("effectIndices", (65535, 65535, 0, False))
        curves = {}
        try:
            for ref in fx.get("uvRefs", []):
                if ref < 0 or ref in uv_animations:
                    continue
                offset = binary.u(m, 100) + 60 * ref
                # UV rotation is a float quaternion, unlike packed bone rotation.
                uv_animations[ref] = {
                    name: t
                    for j, (name, fmt) in enumerate(
                        (("translation", "3f"), ("rotation", "4f"), ("scale", "3f"))
                    )
                    if (t := track(offset + j * 20, fmt))
                }
            if ci < binary.u(m, 72):
                offset = binary.u(m, 76) + 40 * ci
                curves["color"] = track(offset, "3f")
                curves["alpha"] = track(offset + 20, "h")
            for j, key in enumerate(("weight", "weight2", "weight3")[:n]):
                if j == 0 and not apply_weight:
                    continue
                if j == 1 and fx.get("pixel") not in (20, 23, 26):
                    continue
                if j == 2 and fx.get("pixel") not in (15, 25, 26):
                    continue
                if wi + j < len(weight_lookup) and weight_lookup[wi + j] < binary.u(
                    m, 88
                ):
                    t = track(binary.u(m, 92) + 20 * int(weight_lookup[wi + j]), "h")
                    if t and t.get("keys") != [[0, 1]]:
                        curves[key] = t
        except (ValueError, struct.error):
            issues.append(f"M{index}/track")
        if any(curves.values()):
            fx["effectTracks"] = {k: v for k, v in curves.items() if v}

    def texture(idx):
        kind = binary.u(m, binary.u(m, 84) + 16 * idx)
        fid = skins.get(kind, binary.u(tx, 4 * idx))
        if not isinstance(fid, int) or not fid:
            raise ValueError("texture")
        try:
            casc_index.locate(fid)
        except KeyError as exc:
            raise ValueError("texture") from exc
        return dict(texture=fid, textureType=kind)

    for off, stride, out, budget, label in (
        (296, 492, particles, PARTICLE_LIMIT, "P"),
        (288, 176, ribbons, EDGE_LIMIT, "R"),
    ):
        count, base = binary.pair(m, off)
        requests = []
        for i in range(min(count, 128)):
            at = base + stride * i
            try:
                if label == "P":
                    if i < len(pgd):
                        group, choice = divmod(int(pgd[i]), 100)
                        if group in variants and variants[group] != choice:
                            continue
                    # Skip before binding textures or reserving particle slots.
                    if refraction_only(binary.u(m, at + 4)):
                        continue
                    e, indices = particle(m, at, track, parts.get("EXP2"), i)
                    # ParticleColor stores three channels for each of start,
                    # middle and end. Preserve the M2's actual key times.
                    channel = struct.unpack_from("<H", m, at + 42)[0] - 11
                    if particle_colors and 0 <= channel < 3 and len(e["color"]) == 3:
                        for j, key in enumerate(e["color"]):
                            rgb = particle_colors[3 * j + channel]
                            key[1:] = [
                                (rgb >> shift & 255) / 255 for shift in (16, 8, 0)
                            ]
                        e["colorSlot"] = 11 + channel
                else:
                    e, indices = ribbon(m, at, track)
                if e["bone"] >= bones:
                    raise ValueError("bone")
                e.update(texture(indices[0]))
                if label == "P" and len(indices) > 1:
                    e["layers"] = [texture(idx) for idx in indices[1:]]
                json.dumps(e, allow_nan=False)
                enabled = e["tracks"].get("enabled")
                if enabled and "keys" in enabled and not any(values(enabled)):
                    raise ValueError("disabled")
                peak = max(e["rate"], *list(values(e["tracks"].get("rate"))), 0) + abs(
                    e.get("rateVar", 0)
                )
                life = max(e["life"], *list(values(e["tracks"].get("life"))), 0) + abs(
                    e.get("lifeVar", 0)
                )
                if peak <= 0 or life <= 0:
                    raise ValueError("inactive")
                cost = math.ceil(min(peak, 1500) * min(life, 60)) + 3
                if label == "P" and e["head"] and e.get("trail"):
                    cost *= 2
                requests.append((cost, i, e, peak > 1500 or life > 60))
                out.append(e)
            except (
                KeyError,
                IndexError,
                OverflowError,
                struct.error,
                ValueError,
            ) as exc:
                reason = str(exc)
                issues.append(
                    f"{label}{i}/"
                    + (
                        reason
                        if reason
                        in {
                            "bone",
                            "texture",
                            "disabled",
                            "inactive",
                            "spline",
                            "keys",
                        }
                        else "invalid"
                    )
                )
        # Fulfil small requests first, then divide the remainder among the
        # busiest emitters. Preserve file order for transparent rendering.
        remaining = len(requests)
        for cost, i, e, limited in sorted(requests):
            e["capacity"] = min(cost, budget // remaining)
            if cost > e["capacity"] or limited:
                issues.append(f"{label}{i}/limited")
            budget -= e["capacity"]
            remaining -= 1
        if count > 128:
            issues.append(f"{label}128+/budget")
    return particles, ribbons, issues
