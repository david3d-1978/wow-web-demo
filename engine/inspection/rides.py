"""Lazy, display-specific mounts. Never serve arbitrary file IDs from game URLs."""

from functools import lru_cache
from threading import Lock
import struct

from engine.assets import prepare as p
from engine.casc.locales import valid_name
from engine.casc.archive import chunks, index, read
from engine.inspection.creature_skins import displays, models, rows
from engine.inspection.mount_customization import customization
from engine.inspection.mount_catalog import (
    mount_records,
    flight_types,
    mount_mode,
    mount_pose,
    alternate_mount_names,
)
from engine.inspection.mount_preview import resolve_actions, saddle

MOUNT_SOUNDS = {
    "gryphon": 551343,
    "takeoff": 551348,
    "flap1": 564176,
    "flap2": 564177,
    "whinny": 552091,
    "hoof1": 552087,
    "hoof2": 552071,
}

GAME_ACTIONS = {
    "summon": (1496,),  # MountSummon, distinct from the idle special (94)
    "jumpStart": (37,),
    "jump": (38,),
    "jumpEnd": (39,),
    "walk": (4, 5),
    "back": (13, 4, 5),
    "left": (552, 321, 1520),
    "right": (554, 322, 1522),
}

ERRORS = (KeyError, ValueError, OSError, IndexError, struct.error, NotImplementedError)


@lru_cache(maxsize=1)
def mounts():
    records = list(mount_records(include_unlinked=True))
    alternate = alternate_mount_names()
    wanted = {d for _, d, *_ in records}
    files = dict(models())
    looks = {}
    for display, model, raw, extra, *textures in displays(scale=True, extra=True):
        if display in wanted and model in files:
            scale = struct.unpack("<f", struct.pack("<I", raw))[0]
            looks[display] = (
                files[model],
                textures,
                extra,
                scale if 0.05 <= scale <= 10 else 1,
            )
    air = flight_types()
    result = {}
    seen = set()
    for key, display, name, kind, spell in records:
        if (display, key) in seen:
            continue
        seen.add((display, key))
        # Preserve test and placeholder records as well as missing assets.
        # The journal can still show their original name and spell icon.
        fid, textures, extra, scale = looks.get(display, (0, (), 0, 1))
        ident = f"ride-{key}-{display}"
        try:
            if fid:
                index.locate(fid)
            locked = not fid or index.encrypted(fid)
        except KeyError:
            locked = True
        mode = mount_mode(fid)
        result[ident] = dict(
            id=ident,
            mount=key,
            label=name or alternate.get(key) or f"Mount #{key}",
            placeholder=not valid_name(name),
            alias=alternate.get(key),
            flying=kind in air,
            display=display,
            locked=locked or mode == "ability",
            mode=mode,
            file=fid,
            textures=textures,
            extra=extra,
            scale=scale,
            spell=spell,
        )
    return result


@lru_cache(maxsize=1)
def travel_mounts():
    # The demo's quest horse uses a creature display outside MountXDisplay.
    # Keep this extra entry out of the game's ownership catalog.
    fid, skins = p.actor_skins()["swiftHorse"]
    horse = dict(
        id="swiftHorse",
        label="千金马",
        alias="Swift Horse",
        display=85069,
        file=fid,
        textures=[skins[11], skins[12]],
        flying=False,
        mode="ride",
        extra=0,
        scale=1,
        locked=False,
        icon=852890,
    )
    return {"swiftHorse": horse, **mounts()}


@lru_cache(maxsize=1)
def icons():
    # SpellMisc's relationship section points to the summoning spell.
    spells = {row["spell"] for row in mounts().values()}
    try:
        return {
            spell: icon
            for _, icon, spell in rows(
                1003144, 0x434B3607, {10: (5, 0)}, parent=True, parent_ids=spells
            )
            if spell in spells and icon
        }
    except ERRORS:
        return {}


# Multiple visible icons can miss the cache simultaneously.
icon_lock = Lock()


def icon(row):
    try:
        with icon_lock:
            fid = row.get("icon") or icons()[row["spell"]]
        image = p.blp(fid).copy()
    except ERRORS:
        image = p.blp(132239 if row["flying"] else 132261).copy()
    image.thumbnail((64, 64))
    return p.webp(image, lossless=True)


def actor(row):
    """Convert only locomotion tracks and the requested display's texture slots."""
    fid = row["file"]
    parts = dict(chunks(read(fid), False))
    m = parts["MD21"]
    skel = dict(chunks(read(p.u(parts["SKID"])), False)) if parts.get("SKID") else None
    data = skel["SKS1"] if skel else m
    count, start = p.pair(data, 8 if skel else 28)
    actions = resolve_actions(data, start, count, GAME_ACTIONS)
    if skel and "SKPD" in skel and "run" not in actions:
        # Some appearance variants only define local idle sequences. Use
        # the declared parent animation bank if the bone hierarchy matches.
        parent_id = p.u(skel["SKPD"], 8)
        parent = dict(chunks(read(parent_id), False))

        def hierarchy(s):
            block = s["SKB1"]
            n, base = p.pair(block, 0)
            return [
                struct.unpack_from("<h", block, base + 88 * i + 8)[0] for i in range(n)
            ]

        if hierarchy(skel) == hierarchy(parent):
            parts["SKID"] = struct.pack("<I", parent_id)
            skel = parent
            data = skel["SKS1"]
            count, start = p.pair(data, 8)
            actions = resolve_actions(data, start, count, GAME_ACTIONS)
    if "stand" not in actions and "hover" in actions:
        actions["stand"] = actions["hover"]
    if not row["flying"]:
        for action in ("fly", "hover", "left", "right", "takeoff", "land"):
            actions.pop(action, None)
    if "stand" not in actions or "run" not in actions:
        raise ValueError("Missing mount locomotion")
    needed = set(actions.values())
    selected = {}
    for i in range(count):
        sid, variant = struct.unpack_from("<HH", data, start + 64 * i)
        if not variant and sid in needed:
            selected[i] = 0
            needed.remove(sid)
    # Some mounts (e.g. display 140847) alias MountSpecial
    # to a non-primary idle variation. Keep it separate from ordinary Stand.
    special_variant = None
    if "special" not in actions:
        for i in range(count):
            offset = start + 64 * i
            if p.u(data, offset) != 94 or not p.u(data, offset + 12) & 64:
                continue
            target = struct.unpack_from("<H", data, offset + 62)[0]
            if target >= count:
                break
            ref = start + 64 * target
            sid, variant, duration, _, flags = struct.unpack_from("<HHIfI", data, ref)
            if variant and duration and flags & 32 and not flags & 64:
                selected[target] = 0
                special_variant = f"{sid}.{variant}"
            break
    skins = {-1: 1}
    skins.update(
        {slot: tex for slot, tex in zip((11, 12, 13, 5), row["textures"]) if tex}
    )
    custom = customization(row["extra"])
    if custom:
        skins.update(custom["textures"])
    obj = p.model(
        fid,
        skins,
        preview=selected,
        skeleton_override=skel,
        geosets=custom and custom["geosets"],
    )
    if special_variant in obj["clips"]:
        obj["clips"][94] = obj["clips"].pop(special_variant)
        actions["special"] = 94
    seat = saddle(m, skel, obj["bones"])
    if (not seat and row["mode"] != "form") or not obj["parts"]:
        raise ValueError("Missing mount saddle or geometry")
    p.bind_effects(obj, parts, skins, selected)
    if seat:
        obj["seat"] = seat["bone"]
    obj["mountInfo"] = dict(
        actions=actions, seat=seat, scale=row["scale"], pose=mount_pose(fid)
    )
    return obj


def packet(row):
    with p.pack_lock:
        try:
            return p.model_packet(dict(actor=actor(row)))
        finally:
            p.blob.clear()
            p.textures.clear()
