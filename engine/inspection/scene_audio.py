"""Spatial voices and localized sound emitters from the installed public DB2 records."""

from collections import Counter, defaultdict
from functools import lru_cache
from threading import RLock
import math
import re
import struct

import numpy as np

from engine.assets.prepare import origin, owner
from engine.casc.archive import index
from engine.inspection.creature_skins import rows
from engine.inspection.localized import optional, ERRORS
from engine.inspection.wmo_audio import entry_blocks, available

# Compact lookup, shared by all tiles and actor batches. Avoid 1.3M Python rows.
_lock = RLock()


@lru_cache(maxsize=1)
def _sounds():
    blocks = list(entry_blocks())
    words = np.empty(sum(len(b) // 8 for b in blocks), dtype="<u8")
    start = 0
    for block in blocks:
        raw = np.frombuffer(block, dtype="<u8")
        # Keep only the public SoundKit / FileDataID pair, with the kit first.
        for i in range(0, len(raw), 32768):
            part = raw[i : i + 32768]
            words[start : start + len(part)] = ((part & 0x7FFFF) << 25) | (
                (part >> 19) & 0x1FFFFFF
            )
            start += len(part)
    words.sort()
    children = defaultdict(list)
    for _, child, parent in optional(
        lambda: rows(1307289, 0x2927CB50, {0: (1, 0), 1: (1, 0)})
    ):
        children[parent].append(child)
    return words, children


@lru_cache(maxsize=2048)
def samples(kit):
    if not kit:
        return []
    words, children = _sounds()
    found = []
    todo = [kit]
    seen = set()
    while todo and len(seen) < 24:
        key = todo.pop()
        if key in seen:
            continue
        seen.add(key)
        a, b = words.searchsorted(
            np.array([key << 25, (key + 1) << 25], dtype=words.dtype)
        )
        for word in words[a:b]:
            fid = int(word) & 0x1FFFFFF
            if fid and fid not in found and available(fid) and not index.encrypted(fid):
                found.append(fid)
                if len(found) >= 3:
                    return found
        todo.extend(children.get(key, ()))
    return found


@lru_cache(maxsize=1)
def _actors():
    # Primary keys are external in CreatureModelData and NPCSounds.
    models = {
        mid: (fid, sid)
        for mid, fid, sid in rows(1365368, 0x0F5449F8, {2: (3, 0), 13: (1, 0)})
    }
    npcs = {
        n: (hello, bye)
        for n, hello, bye, _, _ in optional(
            lambda: rows(1282621, 0x020BE1ED, {0: (4, 4)})
        )
    }
    defaults = {f: (s, 0) for f, s in models.values() if f and s}
    voices = defaultdict(Counter)

    # Store just two small identifiers per display. Packed NPCSoundID has
    # sign-extension bits above its declared uint16 width on this client.
    def pairs():
        for d, m, s, n in rows(
            1108759, 0x7275F5F6, {0: (5, 0), 1: (1, 0), 2: (1, 0), 8: (3, 0)}
        ):
            f, base = models.get(m, (0, 0))
            if f and n & 65535 in npcs:
                voices[f][(s or base, n & 65535)] += 1
            yield (d << 32) | ((s or base) << 16) | (n & 65535)

    packed = np.fromiter(pairs(), dtype="<u8")
    packed.sort()
    for f, counts in voices.items():
        defaults[f] = counts.most_common(1)[0][0]
    creatures = {
        sid: (attack, injury, death, stand, foot, aggro, alert, npc, rest)
        for sid, attack, injury, death, stand, foot, aggro, alert, npc, *rest in rows(
            1344466,
            0xE5EE765B,
            {
                0: (5, 0),
                1: (1, 0),
                3: (1, 0),
                6: (1, 0),
                8: (2, 0),
                9: (3, 0),
                10: (1, 0),
                13: (1, 0),
                35: (2, 0),
                37: (4, 5),
            },
        )
    }
    steps = defaultdict(dict)
    for _, foot, surface, kit in optional(
        lambda: rows(1267647, 0x747D783F, {0: (1, 0), 1: (3, 0), 2: (1, 0)})
    ):
        name = {1: "dirt", 3: "stone", 5: "wood"}.get(surface & 255)
        if name and kit:
            steps[foot][name] = kit
    return packed, defaults, creatures, npcs, steps


@lru_cache(maxsize=1)
def _speaker():
    # Older hand-authored quests store a line, not a CreatureDisplayInfo ID.
    # Recover the matching NPCSounds group from its greeting and pair the
    # farewell from the same record. Never accept arbitrary file IDs.
    npcs = _actors()[3]
    words, _ = _sounds()
    result = {}
    for hello, bye in npcs.values():
        if not hello or not bye:
            continue
        a, b = words.searchsorted(
            np.array([hello << 25, (hello + 1) << 25], dtype=words.dtype)
        )
        for word in words[a:b]:
            result.setdefault(int(word) & 0x1FFFFFF, (hello, bye))
    return result


@lru_cache(maxsize=1024)
def voice(code):
    display, models, creatures, npcs, steps = _actors()
    key = int(code[1:])
    if code.startswith("v"):
        hello, bye = _speaker().get(key, (0, 0))
        return {"greet": samples(hello), "bye": samples(bye)} if hello else {}
    if code.startswith("d"):
        i = display.searchsorted(np.uint64(key << 32))
        if i >= len(display) or int(display[i]) >> 32 != key:
            return {}
        word = int(display[i])
        sid, nid = (word >> 16) & 65535, word & 65535
    else:
        sid, nid = models.get(key, (0, 0))
    attack, hurt, death, idle, foot, aggro, alert, npc, fidgets = creatures.get(
        sid, (0, 0, 0, 0, 0, 0, 0, 0, [])
    )
    hello, bye = npcs.get(nid or npc, (0, 0))
    # Fidgets on humanoid NPCs can be combat or spell effects. Only use
    # explicit stand cues there, never a death/attack kit for idle animals.
    if not hello and not idle:
        idle = next(
            (v for v in fidgets if v and v not in (attack, hurt, death, aggro, alert)),
            0,
        )
    kits = dict(
        greet=hello,
        bye=bye,
        attack=attack,
        hurt=hurt,
        death=death,
        idle=idle,
        aggro=aggro or alert,
        **steps.get(foot, {}),
    )
    return {name: v for name, k in kits.items() if k and (v := samples(k))}


def profiles(keys):
    if not re.fullmatch(r"[dmv][1-9][0-9]{0,8}(?:_[dmv][1-9][0-9]{0,8}){0,7}", keys):
        raise ValueError("Invalid actor sound request")
    with _lock:
        try:
            return {k: voice(k) for k in keys.split("_")}
        except ERRORS:
            return {}


@lru_cache(maxsize=1)
def _sites():
    wdts = {mid: wdt for mid, wdt in rows(1349477, 0xD43AFAC3, {21: (5, 0)}) if wdt}
    # Filter conditional records before reading wide vector fields.
    active = {
        id
        for id, state, phase, group in rows(
            1092316, 0xECA3CBB9, {3: (5, 0), 5: (2, 0), 7: (2, 0), 8: (2, 0)}
        )
        if not (state or phase or group)
    }
    points = defaultdict(list)
    for vec, id, kit, kind, name, mid in rows(
        1092316,
        0xECA3CBB9,
        {1: (0, 0), 3: (5, 0), 4: (3, 0), 6: (1, 0)},
        strings=(0,),
        parent=True,
    ):
        if not kit or id not in active or kind or mid not in wdts:
            continue
        if re.search(
            "holiday|event|test|quest|cutscene|music|conversation|battle|spell",
            name,
            re.I,
        ):
            continue
        match = re.search(
            "water|stream|river|fountain|creek|campfire|bonfire|brazier|wind |crowd|market|town|walla|bird",
            name,
            re.I,
        )
        if not match:
            continue
        x, y, z = struct.unpack("<3f", vec.to_bytes(12, "little"))
        if not all(math.isfinite(v) for v in (x, y, z)):
            continue
        x, y, z = x - float(origin[0]), y - float(origin[1]), z - float(origin[2])
        key = (wdts[mid], *owner(x, y))
        points[key].append((kit, x, y, z))
    needed = {r[0] for chunk in points.values() for r in chunk}

    def real(w):
        return struct.unpack("<f", struct.pack("<I", w))[0]

    settings = {
        k: (real(v), real(d), real(limit))
        for k, kind, v, d, limit in rows(
            1237434, 0xA7FB0451, {0: (3, 0), 1: (3, 0), 3: (3, 0), 4: (3, 0)}
        )
        if k in needed and kind == 52
    }
    return points, settings


@lru_cache(maxsize=24)
def sites(wdt, col, row):
    with _lock:
        result = []
        try:
            points, settings = _sites()
            for kit, x, y, z in points.get((wdt, col, row), ())[:128]:
                if kit not in settings or not (files := samples(kit)):
                    continue
                vol, d, limit = settings[kit]
                result.append(
                    [
                        files[0],
                        round(x, 2),
                        round(y, 2),
                        round(z, 2),
                        round(min(0.55, max(0.08, vol)), 2),
                        max(1, min(16, d)),
                        max(18, min(70, limit)),
                    ]
                )
        except ERRORS:
            pass
        return result


# No permanent audio export. Match common fire and water M2 placements and
# use the area bed for non-directional background, even without a world index.
LOCAL_SOUNDS = {
    565519,
    566129,
    538974,
    538973,
    538980,
    537423,
    2843062,
    1067029,
    1067030,
    1067031,
}
