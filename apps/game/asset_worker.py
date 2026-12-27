"""Local CASC worker. Node sends [request_id, filename] lines on stdin.
Responses are big-endian (id, HTTP status, length) followed by raw bytes.
The worker has no public port or path-based file serving.
"""

import json
import os
import re
import sqlite3
import struct
import sys
import traceback
from engine.casc.cache import ByteLRU
from engine.inspection import atmosphere, world_population, scene_audio
from concurrent.futures import ThreadPoolExecutor
from threading import Lock

from engine.formats.atlas import atlas_image, assemble
from engine.casc.archive import index, read
from apps.game.content import AMBIENCE, MUSIC, bundle
from engine.inspection import mount_sources, rides, mount_audio, wmo_audio
from engine.assets import raid_sets
from engine.assets.prepare import LOOKS, skin_image
from engine.assets.prepare import (
    blp,
    catalog,
    encode_texture,
    horizon,
    tile_version,
    webp,
)
from apps.game.tier_sets import PACKS as TIER_PACKS

MIB = 1024**2
AUDIO_FILES = {
    **{f"amb-{key}.ogg": fid for key, fid in AMBIENCE.items()},
    **{f"music-{fid}.mp3": fid for tracks in MUSIC.values() for fid in tracks},
    "lobby.mp3": 53223,
    "select.ogg": 567437,
    "create.ogg": 567522,
    "switch.ogg": 567422,
}


class Assets:
    def __init__(self, limit):
        self.cache = ByteLRU(limit)
        self.tiles = {f"tile-{tile_version}-{x}-{y}": (x, y) for x, y in catalog()}
        self.materials = set()
        self.media = {f"sfx-{i}.ogg" for i in scene_audio.LOCAL_SOUNDS}
        self.lock = Lock()

    def pack(self, coords):
        files, keys = bundle(coords)
        # Only service texture IDs already declared by a scene, not any
        # arbitrary file in the installed client. Retain names, never pixels.
        with self.lock:
            self.materials.update(keys)
        return files

    def resident(self, name, kind, combat):
        try:
            keys = set()
            packet = world_population.actor_packet(
                kind, combat=combat, texture_keys=keys
            )
        except (
            sqlite3.Error,
            KeyError,
            ValueError,
            OSError,
            IndexError,
            NotImplementedError,
            struct.error,
        ):
            # An unsupported display should not break a tile or a scripted NPC.
            return {name: b""}
        with self.lock:
            self.materials.update(keys)
        return {name: packet}

    def fetch(self, name):
        if match := re.fullmatch(r"voices-([dmv_0-9]{2,88})[.]json", name):
            group = scene_audio.profiles(match[1])
            with self.lock:
                self.media.update(
                    f"sfx-{i}.ogg"
                    for profile in group.values()
                    for samples in profile.values()
                    for i in samples
                )
            return json.dumps(group, separators=(",", ":")).encode()
        if match := re.fullmatch(r"sites-(\d{1,2})-(\d{1,2})[.]json", name):
            points = scene_audio.sites(775971, int(match[1]), int(match[2]))
            with self.lock:
                self.media.update(f"sfx-{point[0]}.ogg" for point in points)
            return json.dumps(points, separators=(",", ":")).encode()
        if match := re.fullmatch(r"ride-sound-(\d{1,9})-(\d{1,9})[.]json", name):
            profile = mount_audio.profile(int(match[1]), int(match[2]))
            with self.lock:
                self.media.update(
                    f"sfx-{fid}.ogg"
                    for ids in profile.get("cues", {}).values()
                    for fid in ids
                )
                self.media.update(
                    f"sfx-{fid}.ogg" for fid in profile.get("fallback", {}).values()
                )
            return json.dumps(profile, separators=(",", ":")).encode()
        if match := re.fullmatch(
            r"zone-music-(\d{1,9})-(\d{1,9})-(\d{1,9})-([01])[.]json", name
        ):
            profile = wmo_audio.playlist(*map(int, match.groups()))
            with self.lock:
                self.media.update(
                    f"music-{fid}.mp3" for fid in profile["day"] + profile["night"]
                )
                self.media.update(
                    f"amb-{fid}.ogg"
                    for fid in (profile["ambience"], profile["nightAmbience"])
                    if fid
                )
            return json.dumps(profile, separators=(",", ":")).encode()
        if name in self.media:
            fid = int(name.split("-")[1].split(".")[0])
            return self.cache.get(name, lambda: {name: read(fid)})[name]
        if match := re.fullmatch(r"population-(-?\d{1,2})-(-?\d{1,2})[.]json", name):
            i, j = map(int, match.groups())
            return self.cache.get(
                name,
                lambda: {
                    name: json.dumps(
                        world_population.outdoor_cell(i, j),
                        separators=(",", ":"),
                        ensure_ascii=False,
                    ).encode()
                },
            )[name]
        if match := re.fullmatch(
            r"(?:resident|creature)-(\d{1,9})-(\d{1,9})-(\d{1,4})[.]bin", name
        ):
            kind = "db." + ".".join(match.groups())
            return self.cache.get(
                name, lambda: self.resident(name, kind, name.startswith("creature-"))
            )[name]
        if name == "stats.json":
            return json.dumps(
                dict(
                    **self.cache.stats(),
                    indexBytes=index.size,
                    pid=os.getpid(),
                    locale=index.locale,
                    locales=index.locales,
                )
            ).encode()
        stem, _, ext = name.rpartition(".")
        if match := re.fullmatch(
            r"light-(-?\d{1,6})-(-?\d{1,6})-(-?\d{1,6})\.json", name
        ):
            return json.dumps(
                atmosphere.sample(775971, tuple(map(int, match.groups()))),
                separators=(",", ":"),
            ).encode()
        if match := re.fullmatch(r"(grade|skybox)-(\d{1,9})\.bin", name):
            kind, fid = match.groups()
            return self.cache.get(
                name, lambda: {name: atmosphere.asset(kind, int(fid))}
            )[name]
        if ext == "webp" and re.fullmatch(r"raidicon-\d+", stem):
            icon = int(stem.split("-")[1])
            if icon not in raid_sets.icons():
                raise FileNotFoundError(name)

            def raid_icon():
                art = blp(icon).copy()
                art.thumbnail((64, 64))
                return {name: webp(art, lossless=True)}

            files = self.cache.get(name, raid_icon)
        elif name == "raids.json":
            files = self.cache.get(
                name,
                lambda: {
                    name: json.dumps(raid_sets.journal(), ensure_ascii=False).encode()
                },
            )
        elif re.fullmatch(r"raid-\d+-[a-zA-Z]+", stem) and ext in ("json", "bin"):
            _, key, body = stem.split("-")
            if int(key) not in raid_sets.sets() or body not in LOOKS:
                raise FileNotFoundError(name)
            files = self.cache.get(stem, lambda: self.pack(stem))
        elif name == "mount-items.json":
            return self.cache.get(
                name,
                lambda: {
                    name: json.dumps(
                        mount_sources.price_items(), ensure_ascii=False
                    ).encode()
                },
            )[name]
        elif name == "mounts.json":

            def journal():
                fields = (
                    "id",
                    "label",
                    "alias",
                    "flying",
                    "display",
                    "locked",
                    "mode",
                    "placeholder",
                )
                sources = mount_sources.sources()
                entries = []
                for row in rides.mounts().values():
                    entry = {k: row[k] for k in fields}
                    entry["acquisition"] = sources.get(row["mount"])
                    entries.append(entry)
                return {
                    name: json.dumps(
                        entries, ensure_ascii=False, separators=(",", ":")
                    ).encode()
                }

            files = self.cache.get(name, journal)
        elif re.fullmatch(r"ride-\d+-\d+", stem) and ext in ("json", "bin", "webp"):
            row = rides.mounts().get(stem)
            if not row or (row["locked"] and ext != "webp"):
                raise FileNotFoundError(name)
            if ext == "webp":
                files = self.cache.get(name, lambda: {name: rides.icon(row)})
            else:
                files = self.cache.get(stem, lambda: self.pack(stem))
        elif name in AUDIO_FILES:
            files = self.cache.get(name, lambda: {name: read(AUDIO_FILES[name])})
        elif (stem in TIER_PACKS or stem == "firehawk_mount") and ext in (
            "json",
            "bin",
        ):
            files = self.cache.get(stem, lambda: self.pack(stem))
        elif (
            stem.startswith("avatar-") and stem[7:] in LOOKS and ext in ("json", "bin")
        ):
            files = self.cache.get(stem, lambda: self.pack(stem[7:]))
        elif match := re.fullmatch(
            r"skin-([a-zA-Z]+)-([0-4])-([0-4])-([0-5])-([0-3])\.webp", name
        ):
            key, *traits = match.groups()
            if key not in LOOKS:
                raise FileNotFoundError(name)
            files = self.cache.get(
                name, lambda: {name: skin_image(key, *map(int, traits))}
            )
        elif name == "hideout-map.webp":

            def hideout_art():
                order = sorted(range(1, 13), key=str)
                art = assemble(
                    blp,
                    (1002, 668),
                    [(i // 4, i % 4, 646940 + order.index(i + 1)) for i in range(12)],
                )
                return {name: webp(art, quality=91)}

            files = self.cache.get(name, hideout_art)
        elif name == "mine-loading.webp":
            files = self.cache.get(name, lambda: {name: webp(blp(131833), quality=89)})
        elif stem.startswith("tile-"):
            if stem not in self.tiles or ext not in ("json", "bin", "webp"):
                raise FileNotFoundError(name)
            files = self.cache.get(stem, lambda: self.pack(self.tiles[stem]))
        elif match := re.fullmatch(r"horizon-(\d{1,2})-(\d{1,2})\.bin", name):
            coords = tuple(map(int, match.groups()))
            if coords not in catalog():
                raise FileNotFoundError(name)
            files = self.cache.get(name, lambda: {name: horizon(*coords)})
        elif re.fullmatch(
            r"atlas-(13|37|52|84|arrow|globe|frame|target|boss)\.webp", name
        ):

            def art():
                part = stem[6:]
                image = atlas_image(part, blp)
                return {
                    name: webp(
                        image,
                        quality=94,
                        lossless=not part.isdigit() and part != "frame",
                    )
                }

            files = self.cache.get(name, art)
        elif ext == "webp" and re.fullmatch(r"(small-)?(opaque-|mask-)?[0-9]+", stem):
            key = stem.removeprefix("small-")
            with self.lock:
                if key not in self.materials:
                    raise FileNotFoundError(name)
            files = self.cache.get(
                name, lambda: {name: encode_texture(key, compact=key != stem)}
            )
        elif stem in ("stormwind", "westfall", "deadmines", "kobolds") and ext in (
            "bin",
            "json",
        ):
            files = self.cache.get(stem, lambda: self.pack(stem))
        elif name in ("world.bin", "world.json") or ext == "webp":
            files = self.cache.get("world", lambda: self.pack(None))
        else:
            raise FileNotFoundError(name)
        if name not in files:
            raise FileNotFoundError(name)
        return files[name]


def serve():
    output = sys.stdout.buffer
    # Keep incidental diagnostics away from the binary protocol.
    protocol = sys.stdout
    sys.stdout = sys.stderr
    limit = int(os.environ.get("WOW_CACHE_MB", "320"))
    if not 1 <= limit <= 4096:
        raise ValueError("WOW_CACHE_MB must be between 1 and 4096 MiB")
    assets = Assets(limit * MIB)
    write_lock = Lock()

    def handle(ticket, name):
        try:
            data = assets.fetch(name)
            status = 200
        except FileNotFoundError:
            status, data = 404, b"Unknown asset"
        except Exception:
            traceback.print_exc()
            status, data = 503, b"CASC asset unavailable"
        with write_lock:
            output.write(struct.pack(">III", ticket, status, len(data)))
            output.write(data)
            output.flush()

    with ThreadPoolExecutor(max_workers=6) as pool:
        for line in sys.stdin.buffer:
            ticket, name = json.loads(line)
            pool.submit(handle, ticket, name)
    protocol.flush()


if __name__ == "__main__":
    serve()
