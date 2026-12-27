"""Resolve walkable WMO music and ambience from local client tables."""

from collections import defaultdict
from functools import lru_cache
import struct

from engine.casc.archive import index, read_pos
from engine.inspection.world_population import available
from engine.inspection.creature_skins import rows
from engine.inspection.localized import optional


def _buildings(groups=False):
    # Record ID first for sparse WDC5 fields. Group -1 is the building
    # default. A room override (e.g. a haunted cellar) is not a whole inn.
    fields = {
        1: (5, 0),
        2: (1, 0),
        3: (1, 0),
        4: (5, 0),
        7: (2, 0),
        9: (1, 0),
        13: (2, 0),
    }
    for _, root, nameset, group, ambient, music, area in rows(
        1355528, 0xC5A7B977, fields
    ):
        if not groups and group == 0x3FFFF and root and (ambient or music or area):
            yield (root, nameset), (music, ambient, area)
        elif groups and not nameset and group != 0x3FFFF and root and (music or area):
            yield (root, group), (music, ambient, area)


def _areas():
    for area, parent, ambient, music in rows(
        1353545, 0x9995B797, {3: (1, 0), 7: (3, 0), 9: (1, 0)}
    ):
        yield area, (music, ambient, parent)


@lru_cache(maxsize=1)
def _locations():
    return dict(optional(_buildings)), dict(optional(_areas))


def _music():
    for zone, day, night in rows(1310254, 0x72572D05, {3: (4, 2)}):
        yield zone, (day, night)


def _ambience():
    for zone, day, night in rows(1310628, 0x6E25D515, {3: (4, 2)}):
        yield zone, (day, night)


def entry_blocks():
    # SoundKitEntry has over a million records. Stream just KitID and
    # FileDataID from its fixed 8-byte rows, without expanding the ID,
    # relationship and copy tables into Python objects.
    data = read_pos(index.locate(1237435), public_prefix=True)
    h = struct.unpack_from("<17I", data, 136)
    if data[:4] != b"WDC5" or h[5] != 0x8F82FF7D or h[2] != 8 or h[9] & 1:
        raise ValueError("Unsupported SoundKitEntry layout")
    meta = 204 + 40 * h[16] + 4 * h[1]
    if struct.unpack_from("<HHII", data, meta) != (0, 19, 0, 1) or struct.unpack_from(
        "<HHII", data, meta + 24
    ) != (19, 25, 0, 5):
        raise ValueError("Unexpected SoundKitEntry fields")
    for i in range(h[16]):
        key, start, count = struct.unpack_from("<QII", data, 204 + i * 40)
        if key:
            continue
        end = start + count * 8
        if end > len(data):
            raise ValueError("Incomplete SoundKitEntry section")
        yield memoryview(data)[start:end]


def _entries():
    for block in entry_blocks():
        yield from struct.iter_unpack("<Q", block)


@lru_cache(maxsize=1)
def _tracks():
    music = dict(optional(_music))
    ambient = dict(optional(_ambience))
    wanted = {
        k for table in (music, ambient) for pair in table.values() for k in pair if k
    }
    files = defaultdict(dict)
    for (word,) in optional(_entries):
        kit = word & 0x7FFFF
        if kit in wanted:
            fid = (word >> 19) & 0x1FFFFFF
            if available(fid):
                files[kit][fid] = None
    return music, ambient, {k: list(ids) for k, ids in files.items()}


def soundtrack(root, nameset=0):
    buildings, areas = _locations()
    music = ambient = 0
    for variant in dict.fromkeys((nameset, 0)):
        song, room, area = buildings.get((root, variant), (0, 0, 0))
        music = music or song
        ambient = ambient or room
        seen = set()
        while area and area not in seen and not (music and ambient):
            seen.add(area)
            song, room, area = areas.get(area, (0, 0, 0))
            music = music or song
            ambient = ambient or room
    if not (music or ambient):
        return None
    zones, sounds, files = _tracks()

    def pair(table, key):
        day, night = table.get(key, (0, 0))
        return files.get(day, []), files.get(night, [])

    day, night = pair(zones, music)
    room, evening = pair(sounds, ambient)
    if not (day or night or room or evening):
        return None
    return dict(
        music=day or night,
        nightMusic=night if night != day else [],
        ambient=next(iter(room or evening), 0),
        nightAmbient=next(iter(evening), 0),
    )


@lru_cache(maxsize=1)
def _rooms():
    return dict(optional(lambda: _buildings(True)))


@lru_cache(maxsize=256)
def playlist(area, root=0, group=0, inn=False):
    buildings, areas = _locations()
    zones, ambience, files = _tracks()
    music = ambient = 0
    family = area
    if root:
        song, room, subarea = _rooms().get((root, group), (0, 0, 0))
        default, building, parent = buildings.get((root, 0), (0, 0, 0))
        music = song or default
        ambient = room or building
        area = subarea or parent or area
    if inn:
        # The city WMO has its own tavern groups under a single city root.
        # Use the human inn's ZoneMusic rather than replay the city fanfare.
        if not music or music == 13:
            music = buildings.get((53, 0), (156, 0, 0))[0]
    seen = set()
    while area and area not in seen:
        seen.add(area)
        family = area
        song, bed, area = areas.get(area, (0, 0, 0))
        music = music or song
        ambient = ambient or bed
    day, night = zones.get(music, (0, 0))
    daytime = files.get(day) or files.get(night, [])
    evening = files.get(night) or daytime
    # This client uses the same kit around Goldshire at all hours.
    # Keep the demo's classic forest night set when it is installed.
    if music == 1 and daytime == evening:
        evening = [fid for fid in range(53495, 53499) if available(fid)] or daytime
    morning, evening_bed = ambience.get(170 if inn else ambient, (0, 0))
    return dict(
        zone=music,
        family=family,
        day=daytime,
        night=evening,
        ambience=next(iter(files.get(morning, [])), 0),
        nightAmbience=next(iter(files.get(evening_bed, [])), 0),
    )
