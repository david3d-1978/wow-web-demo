"""WDT discovery and bounded single-tile conversions for the resource browser."""

from functools import lru_cache
import json
import re
import struct
from threading import Lock

import numpy as np

from engine.inspection.asset_catalog import available
from engine.casc.archive import chunks, read
from engine.assets import prepare as p

# FileDataIDs also make the main continents usable without a name list.
MAIN = {
    775971: ("azeroth", "东部王国", 31, 49),
    782779: ("kalimdor", "卡利姆多", 40, 29),
    828395: ("expansion01", "外域", 22, 36),
    822688: ("northrend", "诺森德", 30, 21),
    842315: ("draenor", "德拉诺", 32, 32),
}


def directory(fid):
    for tag, data in chunks(read(fid)):
        if tag == "MAID" and len(data) == 4096 * 32:
            return np.frombuffer(data, "<u4").reshape(4096, 8)
    raise ValueError("这个 WDT 没有 ADT 地形目录，可从引用查看模型。")


@lru_cache(maxsize=6)
def entries(fid):
    return {
        i: tuple(map(int, entry))
        for i, entry in enumerate(directory(fid))
        if entry[0] and entry[3]
    }


class Maps:
    def __init__(self, catalog):
        self.catalog = catalog
        self.lock = Lock()
        self.maps = None

    def discover(self):
        with self.lock:
            if self.maps is None:
                self._index()
        return self.maps

    def _index(self):
        names = {fid: row[0] for fid, row in MAIN.items()}
        names.update(self.catalog.localized.directories)
        for fid, path in self.catalog.matches(".wdt"):
            if re.fullmatch(r"world/maps/([^/]+)/\1\.wdt", path):
                names[fid] = path.split("/")[2]
        maps = {}
        columns = []
        # Keep compact ADT -> WDT lookups, not a copy of each 128 KiB WDT.
        for fid, name in names.items():
            try:
                table = directory(fid)
            except (KeyError, ValueError, OSError, NotImplementedError, struct.error):
                continue
            rows = np.flatnonzero((table[:, 0] != 0) & (table[:, 3] != 0))
            if not len(rows):
                continue
            group = table[rows, :5]
            y, x = np.nonzero(group)
            columns.append(
                np.column_stack((group[y, x], np.full(len(y), fid), rows[y])).astype(
                    "<u4"
                )
            )
            label = self.catalog.entry(fid)["label"] or (
                MAIN[fid][1] if fid in MAIN else ""
            )
            maps[fid] = f"{label} · {name}" if label else name
        index = np.concatenate(columns) if columns else np.empty((0, 3), dtype="<u4")
        self.lookup = index[index[:, 0].argsort(kind="stable")]
        self.maps = maps

    def manifest(self, fid):
        maps = self.discover()
        focus = None
        if fid not in maps:
            i = self.lookup[:, 0].searchsorted(fid)
            if i < len(self.lookup) and self.lookup[i, 0] == fid:
                _, fid, focus = map(int, self.lookup[i])
            else:
                raise ValueError("没有找到带地形的 WDT，请检查文件名表或选择其他地图。")
        tiles = entries(fid)
        if not tiles:
            raise ValueError("地图没有带贴图的 ADT 地块")
        if focus is None:
            x, y = MAIN.get(fid, (None, None, 32, 32))[2:]
            nearby = sorted(tiles, key=lambda i: (i % 64 - x) ** 2 + (i // 64 - y) ** 2)
            focus = nearby[0]
            if fid not in MAIN:
                # Prefer populated tiles to an empty ocean at the center of a map.
                for i in nearby[:24]:
                    obj = tiles[i][1]
                    if obj and available(obj) and len(read(obj)) > 4096:
                        focus = i
                        break
        return dict(
            id=fid,
            name=maps.get(fid, str(fid)),
            focus=focus,
            maps=list(maps.items()),
            tiles=[[i % 64, i // 64, t[0], t[1], t[-1]] for i, t in tiles.items()],
        )

    def tile(self, fid, col, row):
        if fid not in self.discover() or not (0 <= col < 64 and 0 <= row < 64):
            raise ValueError("地图或地块坐标无效")
        slot = entries(fid)[row * 64 + col]
        with p.pack_lock:
            try:
                data = p.tile(col, row, slot)
                data["terrain"]["mapSize"] = 128
                data["source"] = slot[1]
                header = json.dumps(
                    data, separators=(",", ":"), allow_nan=False
                ).encode()
                header += b" " * (-len(header) % 4)
                return struct.pack("<I", len(header)) + header + p.blob
            finally:
                for store in (
                    p.blob,
                    p.images,
                    p.textures,
                    p.props,
                    p.prop_colors,
                    p.houses,
                    p.seen,
                ):
                    store.clear()


def texture_batch(keys, cached, image, size):
    """A length-prefixed WebP stream, one zero length per missing texture."""
    keys = keys.split(",")
    if len(keys) > 32 or any(
        k != "neutral" and not re.fullmatch(r"(?:(?:opaque|mask)-)?[0-9]{1,10}", k) for k in keys
    ):
        raise ValueError("贴图批次无效")
    out = bytearray()
    for key in keys:
        try:
            fid = int(key.split("-")[-1])
            if not available(fid):
                raise KeyError(fid)
            mode = key.rpartition("-")[0] or "normal"
            data = cached(("map-texture", size, key), lambda: image(fid, mode, size))
        except (KeyError, ValueError, OSError, NotImplementedError, struct.error):
            data = b""
        out.extend(struct.pack("<I", len(data)))
        out.extend(data)
    return out
