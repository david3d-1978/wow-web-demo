"""Mount journal records shared by the game and the resource browser."""

import struct

from engine.casc.archive import index
from engine.casc.locales import valid_name
from engine.inspection.creature_skins import rows


def mount_pose(fid):
    # Model FileDataIDs, independent of localized display names and recolors.
    if fid in (
        648719,
        234619,
        1542896,
        1499599,
        1499600,
        1499601,
        5490376,
        7084178,
        7320490,
    ):
        return 0
    if fid in (234727, 431580, 431572, 1093427, 5370365):
        return 806
    return 91


def mount_mode(fid):
    # Mount also lists transformations and player abilities. Limit the
    # exceptions to known assets so broken saddle data still fails validation.
    if fid == 3947971:  # two whelp displays without a rider
        return "form"
    if fid == 124640:  # InvisibleStalker, used by Soar
        return "ability"
    return "ride"


def alternate_mount_names():
    """Optional second language, keyed by Mount ID instead of display label."""
    try:
        lang = "enUS" if index.locale == "zhCN" else "zhCN"
        pos = index.locate(921760, lang, fallback=False)
        if pos != index.locate(921760):
            return {
                i: name
                for i, name in rows(
                    921760, 0xE4B71B79, {3: (5, 0)}, strings=(0,), position=pos
                )
                if valid_name(name)
            }
    except (
        KeyError,
        ValueError,
        IndexError,
        OSError,
        struct.error,
        NotImplementedError,
    ):
        pass
    return {}


def mount_records(*, include_unlinked=False):
    # Keep both IDs. One mount can have several appearances, and multiple
    # mounts can use the same display while having different capabilities.
    mounts = {
        key: (name, kind, spell)
        for key, kind, spell, name in rows(
            921760, 0xE4B71B79, {3: (5, 0), 4: (1, 0), 7: (5, 0)}, strings=(0,)
        )
    }
    linked = set()
    for _, display, key in rows(1576117, 0xC05B05EF, {0: (5, 0)}, parent=True):
        if key in mounts and display:
            linked.add(key)
            yield key, display, *mounts[key]
    if include_unlinked:
        for key, details in mounts.items():
            if key not in linked:
                yield key, 0, *details


def flight_types():
    # MountTypeXCapability -> MountCapability.Flags. Flight clips also
    # exist on ground-only horses and cannot determine eligibility.
    # Aquatic mounts with a special underwater movement requirement
    # (303016) cannot use that capability in the demo's outdoor zones.
    air = {
        cap
        for cap, flags, requirement in rows(1114709, 0xA0297DBC, {0: (5, 0), 3: (1, 0)})
        if flags & 0x02 and requirement != 303016
    }
    return {
        kind
        for _, kind, cap in rows(1114715, 0x218BBE7F, {0: (1, 0), 1: (1, 0)})
        if cap in air
    }
