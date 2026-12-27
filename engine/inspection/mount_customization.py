"""Resolve the default ChrModel choices of customizable mount displays."""

from collections import defaultdict
from functools import lru_cache
import struct
import sys
from threading import Lock

from engine.inspection.creature_skins import rows
from engine.inspection.mount_catalog import mount_records


def _resolve():
    # A single M2 can be used by displays with different option sets. Only
    # retain mount records, never the full NPC appearance or texture tables.
    wanted = {display for _, display, *_ in mount_records()}
    extras = {
        extra
        for display, extra in rows(1108759, 0x7275F5F6, {0: (5, 0), 7: (5, 0)})
        if extra and display in wanted
    }
    return resolve_extras(extras)


def resolve_extras(extras):
    """Resolve display-specific geometry and material slots from public DB2 rows."""
    options = defaultdict(dict)
    for _, option, choice, extra in rows(
        3692043, 0x2F331C33, {0: (3, 0), 1: (3, 0)}, parent=True, parent_ids=extras
    ):
        options[extra][option] = choice

    # ChrCustomizationOption -> ChrModel -> texture layout. Secondary
    # displays need not be referenced directly from the ChrModel table.
    models = dict(rows(3384247, 0xDCC2A86E, {1: (5, 0), 4: (5, 0)}))
    layouts = dict(rows(3384313, 0x03FAB755, {2: (5, 0), 5: (5, 0)}))
    slots = defaultdict(dict)
    for _, slot, t1, t2, layout in rows(
        3548976, 0xD0583FB4, {0: (3, 0), 7: (4, 2)}, parent=True
    ):
        for target in (t1, t2):
            if target:
                slots[layout][target] = slot

    # Resolve related choices against this display only, e.g. the glow
    # color of a particular drake skin or the matching shoulder shape.
    choices = {c for opts in options.values() for c in opts.values()}
    elements = defaultdict(list)
    for _, choice, required, geo, mat in rows(
        3512765, 0x6483C37E, {0: (5, 0), 1: (5, 0), 2: (5, 0), 4: (5, 0)}
    ):
        if choice in choices:
            elements[choice].append((required, geo, mat))
    geosets = {
        i: group * 100 + variation
        for i, group, variation in rows(3456171, 0xBF55F2FB, {0: (3, 0), 1: (3, 0)})
    }
    used = {mat for entries in elements.values() for _, _, mat in entries if mat}
    materials = {
        i: (target, res)
        for i, target, res in rows(3459652, 0xBE9767E9, {0: (3, 0), 1: (5, 0)})
        if i in used
    }
    resources = {r for _, r in materials.values()}
    textures = {
        resource: fid
        for fid, usage, resource in rows(
            982459,
            0xBD7C74C2,
            {0: (5, 0), 1: (1, 0)},
            parent=True,
            parent_ids=resources,
        )
        if not usage
    }

    result = {}
    for extra, opts in options.items():
        selected = set(opts.values())
        groups = {0}
        skins = {}
        for option, choice in opts.items():
            layout = layouts.get(models.get(option))
            for required, geo, mat in elements[choice]:
                if required and required not in selected:
                    continue
                if geo in geosets:
                    groups.add(geosets[geo])
                if mat in materials:
                    target, res = materials[mat]
                    slot = slots[layout].get(target)
                    if slot and res in textures:
                        skins[slot] = textures[res]
        if skins:
            result[extra] = dict(
                extra=extra,
                choices=len(selected),
                textures=skins,
                geosets=sorted(groups) if len(groups) > 1 else None,
            )
    return result


_lock = Lock()


@lru_cache(maxsize=1)
def _index():
    try:
        return _resolve()
    except (
        ValueError,
        KeyError,
        IndexError,
        OSError,
        struct.error,
        NotImplementedError,
    ) as exc:
        print("Mount customization unavailable:", exc, file=sys.stderr)
        return {}


def customization(extra):
    if not extra:
        return None
    with _lock:
        return _index().get(extra)
