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
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Lock

from atlas import atlas_image, assemble
from casc import index, read
from prepare import AMBIENCE, LOOKS, MUSIC, skin_image
from prepare import blp, bundle, catalog, encode_texture, horizon, tile_version, webp
from tier_sets import PACKS as TIER_PACKS

MIB = 1024**2
AUDIO_FILES = {
    **{f"amb-{key}.ogg": fid for key, fid in AMBIENCE.items()},
    **{f"music-{fid}.mp3": fid for tracks in MUSIC.values() for fid in tracks},
    "lobby.mp3": 53223,
    "select.ogg": 567437,
    "create.ogg": 567522,
    "switch.ogg": 567422,
}


class ByteLRU:
    """Account payload bytes, coalesce cold loads, never wait with the lock held."""

    def __init__(self, limit):
        self.limit = limit
        self.items = OrderedDict()
        self.pending = {}
        self.lock = Lock()
        self.used = self.peak = self.hits = self.misses = 0
        self.evictions = self.coalesced = self.bypassed = 0

    def get(self, key, create):
        with self.lock:
            if key in self.items:
                self.items.move_to_end(key)
                self.hits += 1
                return self.items[key][0]
            future = self.pending.get(key)
            leader = future is None
            if leader:
                future = self.pending[key] = Future()
                self.misses += 1
            else:
                self.coalesced += 1
        if not leader:
            return future.result()
        try:
            data = create()
            size = sum(map(len, data.values()))
            with self.lock:
                if size <= self.limit:
                    while self.used + size > self.limit:
                        _, (_, cost) = self.items.popitem(last=False)
                        self.used -= cost
                        self.evictions += 1
                    self.items[key] = (data, size)
                    self.used += size
                    self.peak = max(self.peak, self.used)
                else:
                    self.bypassed += 1
            future.set_result(data)
            return data
        except Exception as error:
            future.set_exception(error)
            raise
        finally:
            with self.lock:
                del self.pending[key]

    def stats(self):
        with self.lock:
            return dict(
                limit=self.limit,
                used=self.used,
                peak=self.peak,
                entries=len(self.items),
                pending=len(self.pending),
                hits=self.hits,
                misses=self.misses,
                evictions=self.evictions,
                coalesced=self.coalesced,
                bypassed=self.bypassed,
            )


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
                dict(**self.cache.stats(), indexBytes=index.size, pid=os.getpid())
            ).encode()
        stem, _, ext = name.rpartition(".")
        if name in AUDIO_FILES:
            files = self.cache.get(name, lambda: {name: read(AUDIO_FILES[name])})
        elif stem in TIER_PACKS and ext in ("json", "bin"):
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
