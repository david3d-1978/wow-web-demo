"""Match retail mount sounds to display overrides, model defaults and M2 markers."""

from collections import defaultdict
from functools import lru_cache
import struct
from threading import Lock

from engine.casc.archive import chunks, index, read
from engine.formats.binary import pair, u
from engine.inspection.creature_skins import rows
from engine.inspection.localized import optional, ERRORS
from engine.inspection.rides import travel_mounts, MOUNT_SOUNDS
from engine.inspection.wmo_audio import _entries, available

# TerrainSoundID is stored as a signed packed value. Only the low byte is the surface.
SURFACES = {1: "dirt", 3: "stone", 5: "wood", 6: "grass"}
_lock = Lock()


def spell_effects():
    """Join the mount spell's cast-complete event to SoundKit effects.

    Filter each relationship section before decoding the next table. The
    display alone cannot distinguish spells sharing a mount recolor.
    """
    spells, specials = {}, {}
    for mount, spell, special in rows(
        921760, 0xE4B71B79, {3: (5, 0), 7: (5, 0), 12: (2, 0)}
    ):
        if spell:
            spells[mount] = spell
        if special:
            specials[mount] = special
    visuals = defaultdict(list)
    for _, visual, spell in rows(
        1101657,
        0x7994A890,
        {0: (5, 0), 2: (1, 0)},
        parent=True,
        parent_ids=set(spells.values()),
    ):
        if visual:
            visuals[spell].append(visual)
    events = defaultdict(list)
    for _, event, delay, kit, visual in rows(
        1685317,
        0x865F512E,
        {0: (3, 0), 2: (3, 0), 7: (5, 0)},
        parent=True,
        parent_ids={i for v in visuals.values() for i in v},
    ):
        if event == 3 and kit and delay <= 1500:
            events[visual].append((delay, kit))
    kits = {k for entries in events.values() for _, k in entries} | set(
        specials.values()
    )
    sounds = defaultdict(list)
    for _, kind, kit, visual_kit in rows(
        1140480, 0xE3206CA2, {0: (0, 0), 1: (0, 0)}, parent=True, parent_ids=kits
    ):
        if kind == 5 and kit:
            sounds[visual_kit].append(kit)
    for mount, spell in spells.items():
        calls = sorted(
            {
                (delay, s)
                for visual in visuals[spell]
                for delay, k in events[visual]
                for s in sounds[k]
            }
        )
        yield mount, (calls[:4], sounds.get(specials.get(mount), []))


@lru_cache(maxsize=1)
def catalog():
    wanted = {
        r["display"]: r["file"] for r in travel_mounts().values() if not r["locked"]
    }
    defaults = dict(rows(1365368, 0x0F5449F8, {13: (1, 0)}))
    displays = {
        display: (override or defaults.get(model), bool(override))
        for display, model, override in rows(
            1108759, 0x7275F5F6, {0: (5, 0), 1: (1, 0), 2: (1, 0)}
        )
        if display in wanted
    }
    ids = {sid for sid, _ in displays.values() if sid}
    steps = defaultdict(dict)
    for _, foot, surface, kit in optional(
        lambda: rows(1267647, 0x747D783F, {0: (1, 0), 1: (3, 0), 2: (1, 0)})
    ):
        if kit and surface & 255 in SURFACES:
            steps[foot][SURFACES[surface & 255]] = kit
    fidgets = defaultdict(dict)
    for _, kit, slot, sid in optional(
        lambda: rows(
            4178576, 0x9BDF9BD7, {0: (5, 0), 1: (3, 0)}, parent=True, parent_ids=ids
        )
    ):
        if kit and slot < 32:
            fidgets[sid]["fd" + str(slot + 1)] = kit
    kits = {}
    for sid, stand, foot, aggro, wings, start, end, birth, *idle in rows(
        1344466,
        0xE5EE765B,
        {
            0: (5, 0),
            8: (2, 0),
            9: (3, 0),
            10: (1, 0),
            11: (2, 0),
            14: (2, 0),
            15: (2, 0),
            20: (2, 0),
            37: (4, 5),
        },
    ):
        if sid not in ids:
            continue
        fx = fidgets[sid] or {"fd" + str(j + 1): k for j, k in enumerate(idle) if k}
        kits[sid] = {
            k: v
            for k, v in dict(
                stand=stand,
                birth=birth,
                call=aggro,
                wing=wings,
                jump=start,
                land=end,
                **steps[foot],
                **fx,
            ).items()
            if v
        }
    # Retain only relevant kits. Don't materialize 1.3M SoundKitEntry rows.
    children = defaultdict(list)
    for _, child, parent in optional(
        lambda: rows(1307289, 0x2927CB50, {0: (1, 0), 1: (1, 0)})
    ):
        children[parent].append(child)
    fallback = {
        k: v
        for _, k, v in optional(
            lambda: rows(1307288, 0x6EE7A367, {0: (1, 0), 1: (1, 0)})
        )
    }

    def walk(k, seen):
        if not k or k in seen or len(seen) >= 48:
            return
        seen.add(k)
        yield k
        for child in children.get(k, ()):
            yield from walk(child, seen)
        yield from walk(fallback.get(k), seen)

    spells = dict(optional(spell_effects))
    targets = {k for group in kits.values() for k in group.values()}
    for calls, special in spells.values():
        targets.update(k for _, k in calls)
        targets.update(special)
    links = {k: list(walk(k, set())) for k in targets}
    relevant = {k for group in links.values() for k in group}
    files = defaultdict(list)
    for (word,) in _entries():
        k = word & 0x7FFFF
        if k in relevant and len(files[k]) < 6:
            fid = (word >> 19) & 0x1FFFFFF
            if (
                fid
                and fid not in files[k]
                and available(fid)
                and not index.encrypted(fid)
            ):
                files[k].append(fid)
    choices = {
        k: next((files[n] for n in group if files.get(n)), [])
        for k, group in links.items()
    }
    sounds = {
        sid: {name: choices[k] for name, k in keys.items() if choices[k]}
        for sid, keys in kits.items()
    }
    catalog = {}
    for row in travel_mounts().values():
        if row["locked"]:
            continue
        d = row["display"]
        mid = row.get("mount", 0)
        sid, override = displays.get(d, (0, False))
        cues = sounds.get(sid, {}).copy()
        calls, special = spells.get(mid, ([], []))
        cast = []
        for delay, k in calls:
            if choices[k]:
                name = "summon" + str(len(cast))
                cast.append([delay, name])
                cues[name] = choices[k]
        for k in special:
            if choices[k]:
                cues["special"] = choices[k]
                break
        catalog[d, mid] = dict(
            file=wanted[d], sound=sid or 0, override=override, cues=cues, cast=cast
        )
    return catalog


@lru_cache(maxsize=32)
def markers(fid):
    """Keep timestamps for embedded, primary animation sequences only."""
    c = dict(chunks(read(fid), False))
    m = c["MD21"]
    s = dict(chunks(read(u(c["SKID"])), False))["SKS1"] if c.get("SKID") else m
    n, base = pair(s, 8 if s is not m else 28)
    count, start = pair(m, 256)
    if (
        count > 1024
        or start + count * 36 > len(m)
        or n > 4096
        or base + 64 * n > len(s)
    ):
        return {}
    out = defaultdict(list)
    for i in range(count):
        offset = start + 36 * i
        tag = bytes(m[offset : offset + 4])
        name = {b"$FSD": "step", b"$WNG": "wing", b"$BTH": "birth"}.get(tag)
        if tag.startswith(b"$FD") and tag[-1:].isdigit():
            name = "fd" + chr(tag[-1])
        if not name:
            continue
        tracks, pos = pair(m, offset + 28)
        if tracks > n or pos + tracks * 8 > len(m):
            continue
        for j in range(tracks):
            points, offset = pair(m, pos + 8 * j)
            if not 0 < points <= 64 or offset + points * 4 > len(m):
                continue
            action, variant, duration, _, flags = struct.unpack_from(
                "<HHIfI", s, base + 64 * j
            )
            if (
                variant
                or not flags & 32
                or (flags & 64 and action != 94)
                or not duration
            ):
                continue
            for (ms,) in struct.iter_unpack("<I", m[offset : offset + points * 4]):
                if ms <= duration and len(out[action]) < 64:
                    out[action].append([ms / 1000, name])
    return {k: sorted(v) for k, v in out.items()}


def profile(display, mount=0):
    try:
        with _lock:
            data = catalog().get((display, mount))
            if not mount and not data:
                data = next(
                    (row for (d, _), row in catalog().items() if d == display), None
                )
        if not data:
            return {}
        try:
            events = markers(data["file"])
        except ERRORS:
            events = {}
        return dict(**data, events=events, fallback=MOUNT_SOUNDS)
    except ERRORS:
        return dict(cues={}, events={}, fallback=MOUNT_SOUNDS)
