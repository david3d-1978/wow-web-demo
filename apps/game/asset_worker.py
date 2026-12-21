"""Local CASC worker. Node sends [request_id, filename] lines on stdin.
Responses are big-endian (id, HTTP status, length) followed by raw bytes.
The worker has no public port or path-based file serving.
"""

import json
import os
import re
import struct
import sys
import traceback
from engine.casc.cache import ByteLRU
from concurrent.futures import ThreadPoolExecutor
from threading import Lock

from engine.formats.atlas import atlas_image, assemble
from engine.casc.archive import index, read
from apps.game.content import AMBIENCE, MUSIC, bundle
from apps.game import rides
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
        self.lock = Lock()

    def pack(self, coords):
        files, keys = bundle(coords)
        # Only service texture IDs already declared by a scene, not any
        # arbitrary file in the installed client. Retain names, never pixels.
        with self.lock:
            self.materials.update(keys)
        return files

    def fetch(self, name):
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
        elif name == "mounts.json":

            def journal():
                fields = ("id", "label", "alias", "flying", "display", "locked", "mode")
                entries = [
                    {k: row[k] for k in fields} for row in rides.mounts().values()
                ]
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
