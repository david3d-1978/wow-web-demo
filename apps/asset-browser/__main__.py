"""Local resource workbench. Run python -B asset_browser.py and open the printed URL."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import re
import struct
from threading import BoundedSemaphore
from urllib.parse import urlsplit, parse_qs

from engine import ROOT
from engine.inspection.english_names import labels
from engine.inspection.atmosphere import sample as sample_sky, asset as sky_asset
from engine.inspection.world_population import placement as sky_placement
from engine.inspection.world_population import (
    population,
    actor_packet,
    outdoor_map,
    outdoor_cell,
)
from engine.inspection.world_index import INDEX as WORLD_INDEX
from engine.inspection.residents import LOOKS as RESIDENTS, resident_packet
from engine.inspection.asset_catalog import Catalog, TYPES, inspect_file, locate
from engine.inspection.mount_sources import browser_sources, LABELS as MOUNT_SOURCES
from engine.inspection.asset_preview import (
    preview,
    body_image,
    ARMORY,
    weapon,
    doodad_packet,
)
from .asset_maps import Maps, texture_batch
from engine.casc.cache import ByteLRU
from engine.casc.archive import build, game, read, index
from engine.formats.blp import decode_blp
from engine.assets.prepare import webp
from engine.assets import raid_sets
from engine.inspection import weapons
from engine.inspection import rides, mount_audio, wmo_audio, scene_audio
from engine.formats.binary import u
from engine.casc.client import locate as client_info

FILES = {
    "/language.js": "apps/asset-browser/public/language.js",
    "/english.js": "apps/asset-browser/public/english.js",
    "/language.css": "apps/asset-browser/public/language.css",
    "/": "apps/asset-browser/public/home.html",
    "/home.css": "apps/asset-browser/public/home.css",
    "/home.js": "apps/asset-browser/public/home.js",
    "/section.css": "apps/asset-browser/public/section.css",
    "/collections": "apps/asset-browser/public/index.html",
    "/resources": "apps/asset-browser/public/index.html",
    "/maps": "apps/asset-browser/public/index.html",
    "/style.css": "apps/asset-browser/public/style.css",
    "/app.js": "apps/asset-browser/public/app.js",
    "/sets.html": "apps/asset-browser/public/sets.html",
    "/weapons": "apps/asset-browser/public/weapons.html",
    "/weapons.js": "apps/asset-browser/public/weapons.js",
    "/weapons.css": "apps/asset-browser/public/weapons.css",
    "/studio.js": "apps/asset-browser/public/studio.js",
    "/sets.js": "apps/asset-browser/public/sets.js",
    "/sets.css": "apps/asset-browser/public/sets.css",
    "/gear-controls.js": "apps/asset-browser/public/gear-controls.js",
    "/tour-audio.js": "apps/asset-browser/public/tour-audio.js",
    "/population.js": "apps/asset-browser/public/population.js",
    "/residents.js": "apps/asset-browser/public/residents.js",
    "/interior.js": "apps/asset-browser/public/interior.js",
    "/scene-textures.js": "apps/asset-browser/public/scene-textures.js",
    "/waypoints.js": "apps/asset-browser/public/waypoints.js",
    "/atmosphere.js": "apps/asset-browser/public/atmosphere.js",
    "/tour-map.js": "apps/asset-browser/public/tour-map.js",
    "/travel.js": "apps/asset-browser/public/travel.js",
    "/travel.css": "apps/asset-browser/public/travel.css",
    "/map-walk.js": "apps/asset-browser/public/map-walk.js",
    "/walk.js": "apps/asset-browser/public/walk.js",
    "/fitting.js": "apps/asset-browser/public/fitting.js",
    "/model-data.js": "apps/asset-browser/public/model-data.js",
    "/viewer.js": "apps/asset-browser/public/viewer.js",
    "/map.js": "apps/asset-browser/public/map.js",
    "/map.css": "apps/asset-browser/public/map.css",
    "/icons.js": "apps/asset-browser/public/icons.js",
    "/three/three.module.js": "node_modules/three/build/three.module.js",
    "/three/three.core.js": "node_modules/three/build/three.core.js",
    "/three/OrbitControls.js": "node_modules/three/examples/jsm/controls/OrbitControls.js",
}
for module in json.loads((ROOT / "engine/modules.json").read_text(encoding="utf8")):
    FILES["/" + module] = module


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def audio_type(data):
    if data[:4] == b"OggS":
        return "audio/ogg"
    if data[:4] == b"fLaC":
        return "audio/flac"
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "audio/wav"
    if data[:3] == b"ID3" or (
        len(data) > 1 and data[0] == 255 and data[1] & 224 == 224
    ):
        return "audio/mpeg"
    raise ValueError("未识别音频格式")


def image(fid, mode, limit=None):
    if mode == "body":
        return body_image(fid)
    raw = read(fid)
    if raw[:4] != b"BLP2" or u(raw, 12) * u(raw, 16) > 4096**2:
        raise ValueError("仅预览不超过 1600 万像素的 BLP2 贴图")
    limit = limit or {
        "thumb": 96,
        "cover": 2048,
        "full": 4096,
        "rgb": 4096,
        "alpha": 4096,
    }.get(mode, 1024)
    im = decode_blp(raw, limit)
    if mode in ("opaque", "rgb"):
        im = im.convert("RGB")
    if mode in ("mask", "alpha"):
        im = im.convert("RGBA").getchannel("A")
    im.thumbnail((limit, limit))
    if mode == "cover":
        return webp(im, quality=92)
    return webp(im, lossless=True, exact=True)


class Browser:
    def __init__(self, path, budget):
        self.db = Catalog(path)
        self.db.alternate = self.translations
        self.maps = Maps(self.db)
        self.cache = ByteLRU(budget * 1024**2)
        self.workers = BoundedSemaphore(5)
        self.version = client_info(str(game))[2]

    def translations(self, large):
        return labels(self.version, large, self.db if large else None)

    def cached(self, key, create):
        def work():
            with self.workers:
                return {"data": create()}

        return self.cache.get(key, work)["data"]

    def api(self, path, args):
        db = self.db
        if path == "/api/atmosphere":
            point = tuple(float(args[axis]) for axis in "xyz") if "x" in args else None
            if args.get("local") == "1":
                result = sample_sky(
                    int(args["id"]), placement=lambda fid: sky_placement(fid, point)
                )
                if point and result["originHeight"]:
                    result["originHeight"] -= point[2]
                return result
            return sample_sky(int(args["id"]), point, placement=sky_placement)
        if path in ("/api/grade", "/api/skybox"):
            kind, fid = path[5:], int(args["id"])
            return "application/octet-stream", self.cached(
                (kind, fid), lambda: sky_asset(kind, fid)
            )
        if path == "/api/status":
            return dict(
                version=self.version,
                locale=index.locale,
                locales=index.locales,
                build=build,
                names=len(db.ids),
                hasList=db.has_list,
                cache=self.cache.stats(),
            )
        page = int(args.get("page", "0"))
        if not 0 <= page <= 10000:
            raise ValueError("页码无效")
        if path == "/api/locale":
            large = args.get("assets") == "1"
            return dict(names=self.translations(large))
        if path == "/api/raids":
            return dict(raid_sets.journal(), weapons=list(ARMORY.values()))
        if path == "/api/weapons":
            return weapons.journal(db).search(args, page)
        if path == "/api/weapon":
            key = args.get("key", "")
            if key not in ARMORY:
                book = weapons.journal(db)
                item = book.detail(key)
                if not item["file"]:
                    raise ValueError("当前外观缺少可用模型")
                d = book.displays[item["display"]]
                return "application/octet-stream", self.cached(
                    ("weapon-display", item["display"]),
                    lambda: weapon(key, d, book),
                )
            return "application/octet-stream", self.cached(
                ("weapon", key), lambda: weapon(key)
            )
        if path == "/api/mount-source":
            return dict(records=browser_sources(int(args["display"])))
        if path == "/api/search":
            kind = args.get("type", "all")
            query = args.get("q", "").strip()
            if kind not in TYPES or len(query) > 180:
                raise ValueError("搜索条件无效")
            alternate = args.get("lang") == (
                "en" if index.locale == "zhCN" else "zh-CN"
            )
            if kind == "mount":
                source = args.get("source", "")
                if (
                    source
                    and source not in MOUNT_SOURCES
                    and source not in ("unknown", "other")
                ):
                    raise ValueError("搜索条件无效")
                favorites = None
                if "pins" in args:
                    favorites = frozenset(
                        int(i) for i in args["pins"].split(",") if i.isdecimal()
                    )
                return db.search(query, kind, page, alternate, source, favorites)
            return db.search(query, kind, page, alternate)
        if path == "/api/outdoor":
            mid = outdoor_map(int(args["wdt"]))
            if mid is None:
                return []
            i, j = int(args["i"]), int(args["j"])
            return "application/json", self.cached(
                ("outdoor", WORLD_INDEX.stat().st_mtime_ns, mid, i, j),
                lambda: json_bytes(outdoor_cell(i, j, map_id=mid)),
            )
        if path == "/api/population":
            return population(int(args["id"]))
        if path == "/api/resident":
            kind = args.get("kind")
            if kind and kind.startswith("db."):
                return "application/octet-stream", self.cached(
                    ("world-actor", WORLD_INDEX.stat().st_mtime_ns, kind),
                    lambda: actor_packet(kind),
                )
            if kind not in RESIDENTS:
                raise ValueError("无效的场景角色")
            return "application/octet-stream", self.cached(
                ("resident", kind), lambda: resident_packet(db, kind)
            )
        if path == "/api/doodads":
            keys = args["ids"].split(",")
            if len(keys) > 64 or any(not re.fullmatch(r"[0-9]{1,10}", k) for k in keys):
                raise ValueError("摆件批次无效")
            ids = tuple(sorted({int(k) for k in keys}))
            return "application/octet-stream", self.cached(
                ("doodads", ids), lambda: doodad_packet(ids)
            )
        if path == "/api/voices":
            return scene_audio.profiles(args["keys"])
        if path == "/api/sites":
            return scene_audio.sites(
                int(args["wdt"]), int(args["col"]), int(args["row"])
            )
        if path == "/api/ride-sound":
            return mount_audio.profile(int(args["display"]), int(args.get("mount", 0)))
        if path == "/api/zone-music":
            return wmo_audio.playlist(
                int(args["area"]),
                int(args["root"]),
                int(args["group"]),
                args["inn"] == "1",
            )
        if path == "/api/travel":
            return dict(
                entries=[
                    {
                        k: row[k]
                        for k in (
                            "id",
                            "display",
                            "file",
                            "label",
                            "alias",
                            "flying",
                            "mode",
                        )
                    }
                    for row in rides.travel_mounts().values()
                    if not row["locked"]
                ]
            )
        if path in ("/api/travel-mount", "/api/travel-icon"):
            key = args.get("key", "")
            row = rides.travel_mounts().get(key)
            if not row or row["locked"]:
                raise ValueError("当前坐骑资源不可用")
            if path == "/api/travel-icon":
                return "image/webp", self.cached(
                    ("travel-icon", key), lambda: rides.icon(row)
                )
            return "application/octet-stream", self.cached(
                ("travel-mount", key), lambda: rides.packet(row)
            )
        if path == "/api/map-textures":
            size = 128 if args.get("dense") == "1" else 256
            return "application/octet-stream", texture_batch(
                args["keys"], self.cached, image, size
            )
        fid = int(args["id"])
        locate(fid)
        if path == "/api/map":
            manifest = self.maps.manifest(fid)
            manifest["populationMap"] = outdoor_map(manifest["id"])
            return manifest
        if path == "/api/tile":
            col, row = int(args["col"]), int(args["row"])
            return "application/octet-stream", self.cached(
                ("tile", fid, col, row), lambda: self.maps.tile(fid, col, row)
            )
        if path == "/api/info":
            with self.workers:
                return inspect_file(db, fid)
        if path == "/api/refs":
            reverse = args.get("reverse") == "1"
            if reverse:
                links = db.parents(fid)
            else:
                with db.lock:
                    refs = db.seen.get(fid)
                if refs is None:
                    with self.workers:
                        inspect_file(db, fid)
                    with db.lock:
                        refs = db.seen.get(fid, {})
                links = list(refs.items())
            return dict(
                count=len(links),
                items=[
                    db.reference(target, tag, None if reverse else fid)
                    for target, tag in links[page * 32 : page * 32 + 32]
                ],
            )
        if path == "/api/model":
            group = int(args.get("group", 0))
            anim = int(args.get("anim", 0))
            override = tuple(
                sorted(
                    (int(k[4:]), int(v))
                    for k, v in args.items()
                    if k.startswith("slot")
                )
            )
            for kind, texture in override:
                if not 0 < kind < 256:
                    raise ValueError("纹理类型无效")
                locate(texture)
            rider = args.get("rider") == "1"
            display = int(args.get("mount", 0))
            raid = int(args.get("raid", 0))
            walking = args.get("walk") == "1"
            key = ("model", fid, group, anim, override, rider, display, raid, walking)
            return "application/octet-stream", self.cached(
                key,
                lambda: preview(
                    db,
                    fid,
                    group,
                    anim,
                    override,
                    rider=rider,
                    walking=walking,
                    display=display,
                    raid=raid,
                ),
            )
        if path == "/api/texture":
            mode = args.get("mode", "full")
            if mode not in (
                "full",
                "thumb",
                "cover",
                "body",
                "rgb",
                "alpha",
                "opaque",
                "mask",
                "normal",
            ):
                raise ValueError("纹理模式无效")
            return "image/webp", self.cached(
                ("image", fid, mode), lambda: image(fid, mode)
            )
        if path == "/api/audio":

            def get():
                data = read(fid)
                audio_type(data)
                return data

            data = self.cached(("audio", fid), get)
            return audio_type(data), data
        raise FileNotFoundError()


class Handler(BaseHTTPRequestHandler):
    # Browsing a city while switching kits and mounts can involve hundreds
    # of short texture requests. Reuse loopback sockets and expire idle ones.
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    timeout = 15

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            # Switching maps can discard idle keep-alive sockets on Windows.
            self.close_connection = True

    def log_message(self, *args):
        pass

    def send_data(self, code, content, data):
        start, end = 0, len(data) - 1
        media = content.startswith("audio/")
        if media and "Range" in self.headers:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers["Range"])
            if match and any(match.groups()):
                a, b = match.groups()
                start = int(a) if a else max(0, len(data) - int(b))
                if a and b:
                    end = min(int(b), end)
                code = 206 if start <= end else 416
        self.send_response(code)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Type", content)
        if media:
            self.send_header("Accept-Ranges", "bytes")
            if code == 416:
                self.send_header("Content-Range", f"bytes */{len(data)}")
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}")
        self.send_header("Content-Length", str(max(0, end - start + 1)))
        self.end_headers()
        if self.command != "HEAD" and code != 416:
            self.wfile.write(memoryview(data)[start : end + 1])

    def do_GET(self):
        try:
            try:
                url = urlsplit(self.path)
                if self.headers.get("Host", "").split(":")[0] not in (
                    "localhost",
                    "127.0.0.1",
                ):
                    return self.send_data(403, "text/plain", b"Local requests only")
                if url.path in FILES:
                    file = ROOT / FILES[url.path]
                    mime = (
                        "text/javascript"
                        if file.suffix == ".js"
                        else mimetypes.guess_type(file)[0]
                    )
                    body = file.read_bytes()
                    if file.suffix == ".html":
                        tag = f'<html data-client="{index.locale}" data-bilingual="{int(len(index.locales) > 1)}" '
                        body = body.replace(b"<html ", tag.encode("ascii"), 1)
                    return self.send_data(200, mime + "; charset=utf-8", body)
                if not url.path.startswith("/api/"):
                    raise FileNotFoundError()
                query = {
                    k: v[0] for k, v in parse_qs(url.query, max_num_fields=40).items()
                }
                result = self.server.browser.api(url.path, query)
                if isinstance(result, tuple):
                    return self.send_data(200, *result)
                return self.send_data(200, "application/json", json_bytes(result))
            except (KeyError, FileNotFoundError):
                error, code = "当前构建或本机数据中缺少这个文件或它的依赖。", 404
            except (
                ValueError,
                TypeError,
                ArithmeticError,
                StopIteration,
                IndexError,
                struct.error,
                NotImplementedError,
                OSError,
            ) as e:
                error, code = str(e)[:160] or "暂不支持此资源的格式", 422
            self.send_data(code, "application/json", json_bytes(dict(error=error)))
        except (ConnectionError, TimeoutError):
            pass

    do_HEAD = do_GET


class BrowserServer(ThreadingHTTPServer):
    # Static ES modules, reference thumbnails and map batches share this listener.
    request_queue_size = 64


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5189)
    parser.add_argument("--listfile", type=Path)
    parser.add_argument(
        "--open", action="store_true", help="Open the local web interface"
    )
    parser.add_argument("--cache-mb", type=int, default=192)
    args = parser.parse_args()
    if args.cache_mb < 1:
        parser.error("cache-mb must be positive")
    with BrowserServer(("127.0.0.1", args.port), Handler) as server:
        server.browser = Browser(args.listfile, args.cache_mb)
        print(
            f"CASC browser http://127.0.0.1:{server.server_port}/ ({len(server.browser.db.ids)} names)",
            flush=True,
        )
        if args.open:
            import webbrowser

            webbrowser.open(f"http://127.0.0.1:{server.server_port}/")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
