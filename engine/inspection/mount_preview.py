"""Mounted model preview using the public M2/SKEL animation and attachment tables."""

import math
import struct

from engine.formats.binary import u

# MountFlight aliases on older gryphons and birds lead to FlyRun, ToFly,
# Settle or even swim clips. Play the referenced track, including its effects.
ACTIONS = {
    "stand": (0,),
    "run": (5, 143, 4),
    "takeoff": (564, 458, 192, 421),
    "fly": (556, 234, 135, 558, 1532),
    "hover": (548, 229, 193),
    "land": (572, 464, 200, 429, 574, 416),
    "special": (94,),
}


def resolve_actions(data, offset, count, extra=None):
    aliases = {}
    for i in range(count):
        sid, variant = struct.unpack_from("<HH", data, offset + 64 * i)
        if not variant:
            aliases[sid] = i

    def resolve(sid):
        i = aliases.get(sid)
        visited = set()
        while i is not None and i < count and i not in visited:
            visited.add(i)
            pos = offset + 64 * i
            action, variant, duration, _, flags = struct.unpack_from(
                "<HHIfI", data, pos
            )
            if not flags & 64:
                if flags & 32 and duration and not variant:
                    return action
                break
            i = struct.unpack_from("<H", data, pos + 62)[0]
        return None

    result = {}
    for name, candidates in (ACTIONS | (extra or {})).items():
        for sid in candidates:
            actual = resolve(sid)
            if actual is not None:
                result[name] = actual
                break
    if "fly" in result or "hover" in result:
        for state, jump in (("takeoff", 37), ("land", 39)):
            if state not in result and (actual := resolve(jump)) is not None:
                result[state] = actual
    return result


def saddle(m, skel, bones):
    # The bind-space attachment need not coincide with its bone pivot.
    sources = [(m, 240)]
    if skel and "SKA1" in skel:
        sources.insert(0, (skel["SKA1"], 0))
    for data, offset in sources:
        count, start = u(data, offset), u(data, offset + 4)
        if start + count * 40 > len(data):
            continue
        for i in range(count):
            key, bone, *pos = struct.unpack_from("<IH2x3f", data, start + i * 40)
            if key == 0 and bone < len(bones) and all(math.isfinite(v) for v in pos):
                pivot = bones[bone][1:]
                return dict(
                    bone=bone, offset=[a - b for a, b in zip(pos, pivot)], height=pos[2]
                )
    return None
