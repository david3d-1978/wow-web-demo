"""Name lookup and direct references for the read-only CASC browser."""

from array import array
from bisect import bisect_right
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
import re
import struct
from threading import Lock

import numpy as np

from engine.casc.archive import EncryptedResource, chunks, index, read
from engine.inspection.creature_skins import display_index
from engine.inspection.mount_catalog import mount_mode
from engine.inspection.mount_customization import customization
from engine.inspection.listfile import rows
from engine.inspection.localized import HAN, Localized
from engine.inspection.mount_sources import by_display
from engine.inspection.wmo_names import WmoNames, PATHS as WMO_PATHS
from engine.casc.locales import BITS
from engine.formats.binary import pair, u

from engine import ROOT

# This small starter list also works without the optional community listfile.
FEATURED = {
    4665405: ("霍格", "creature/hogger/hogger.m2"),
    126487: ("森林狼", "creature/wolf/wolf.m2"),
    119940: ("人类男性", "character/human/male/humanmale.m2"),
    124494: ("暴风城卫兵", "creature/humanmaleguard/humanmaleguard.m2"),
    106851: ("闪金镇旅店", "world/wmo/azeroth/buildings/goldshireinn/goldshireinn.wmo"),
    106848: (
        "闪金镇铁匠铺",
        "world/wmo/azeroth/buildings/goldshireblacksmith/goldshireblacksmith.wmo",
    ),
    141050: (
        "力量头盔",
        "item/objectcomponents/head/helm_plate_raidwarrior_a_01_hum.m2",
    ),
    131152: (
        "种族图标",
        "interface/glues/charactercreate/ui-charactercreate-races.blp",
    ),
    126498: ("森林狼皮肤", "creature/wolf/wolfskintimber.blp"),
    53223: ("登录主题曲", "sound/music/gluescreenmusic/wow_main_theme.mp3"),
    567522: ("创建角色", "sound/interface/icreatecharactera.ogg"),
    567880: ("单手剑命中", "sound/item/weapons/sword1h/m1hswordhitflesh1a.ogg"),
    471109: ("人类动作 61", "character/human/male/humanmale0061-00.anim"),
    775971: ("东部王国", "world/maps/azeroth/azeroth.wdt"),
    777833: ("闪金镇地块", "world/maps/azeroth/azeroth_31_49_obj0.adt"),
    123090: ("野猪", "creature/boar/boar.m2"),
    124490: ("农夫", "creature/humanmalefarmer/humanmalefarmer.m2"),
    108483: ("死亡矿井", "world/wmo/dungeon/az_deadmines/az_deadmines_b.wmo"),
    127979: ("旅店地板", "dungeons/textures/floor/mm_strmwnd_int_floor_01.blp"),
    120191: ("人类肤色", "character/human/male/humanmaleskin00_00.blp"),
}
# Browser examples with established local names, including models without a
# Creature record. Keep these separate from the default featured list.
ALIASES = {
    122955: ("奥术泰坦", "m2"),
    123100: ("真银野猪", "m2"),
    123355: ("死亡骑士坐骑", "m2"),
    512303: ("火鹰", "m2"),
    514089: ("火鹰坐骑", "m2"),
    777627: ("暴风城地块", "adt"),
    778242: ("西部荒野地块", "adt"),
}
TYPES = {
    "all": (),
    "mount": (".m2",),
    "m2": (".m2",),
    "wmo": (".wmo",),
    "blp": (".blp",),
    "audio": (".mp3", ".ogg", ".wav", ".flac"),
    "anim": (".anim",),
    "map": (".adt", ".wdt", ".wdl"),
}


def locate(fid):
    if not 0 < fid < 2**32:
        raise ValueError("FileDataID 超出范围")
    return index.locate(fid)


def available(fid):
    try:
        locate(fid)
        return True
    except KeyError:
        return False


def uints(data):
    return [x for (x,) in struct.iter_unpack("<I", data) if x]


class NameIndex:
    """Many texture and mesh IDs share an identical group of display names."""

    def __init__(self, files):
        groups = {}
        self.ids = np.fromiter(files, dtype="u4", count=len(files))
        self.groups = np.fromiter(
            (groups.setdefault(names, len(groups)) for _, names in files.values()),
            dtype="u4",
            count=len(files),
        )
        self.originals = tuple(groups)
        self.primary = tuple("\n".join(group).casefold().encode() for group in groups)
        self.secondary = None

    def matches(self, terms, translations, large):
        if self.secondary is None and (translations or large):
            self.secondary = tuple(
                "\n".join(
                    filter(None, (translations.get(n) or large.get(n) for n in group))
                )
                .casefold()
                .encode()
                for group in self.originals
            )
        pools = [self.primary]
        if self.secondary and (translations or large):
            pools.append(self.secondary)
        hit = np.zeros(len(self.primary), dtype=bool)
        for term in terms:
            word = term.encode()
            for pool in pools:
                hit |= np.fromiter(
                    (word in text for text in pool), dtype=bool, count=len(pool)
                )
        return self.ids[hit[self.groups]].tolist()


class Catalog:
    def __init__(self, path=None):
        path = (
            Path(path)
            if path
            else next(
                (
                    p
                    for p in (
                        ROOT / ".cache/listfile.csv.gz",
                        ROOT / "community-listfile.csv",
                        ROOT / "listfile.csv.gz",
                    )
                    if p.is_file()
                ),
                None,
            )
        )
        self.has_list = bool(path)
        # One lowercase path buffer plus compact offsets. Keep only this build's IDs.
        local = np.zeros(int(index.ids[-1]) + 1, dtype=np.bool_)
        languages = sum(BITS[lang] for lang in index.locales)
        if languages & 6:
            languages |= 6  # Either English region can fall back to the other.
        local[index.ids[(index.masks & languages) != 0]] = True
        self.paths = bytearray()
        self.offsets = array("I")
        self.ids = array("I")
        if path:
            for fid, name in rows(path):
                if 0 < fid < len(local) and local[fid]:
                    self.offsets.append(len(self.paths))
                    self.ids.append(fid)
                    self.paths.extend(name.casefold().encode("utf8") + b"\n")
                    local[fid] = False
        self.offsets.append(len(self.paths))
        self.keys = np.frombuffer(self.ids, dtype="uint32")
        self.order = None
        if len(self.keys) and np.any(self.keys[1:] < self.keys[:-1]):
            self.order = self.keys.argsort()
            self.keys = self.keys[self.order]
        self.seen = OrderedDict()
        self.lock = Lock()
        self.alternate = None
        self._names = None
        self._wmos = None
        self._localized = None
        self._locale_lock = Lock()

    @property
    def localized(self):
        if self._localized is None:
            with self._locale_lock:
                if self._localized is None:
                    self._localized = Localized()
        return self._localized

    @property
    def wmos(self):
        if self._wmos is None:
            with self._locale_lock:
                if self._wmos is None:
                    self._wmos = WmoNames(self)
        return self._wmos

    def at(self, i):
        return self.paths[self.offsets[i] : self.offsets[i + 1] - 1].decode()

    @lru_cache(maxsize=4096)
    def name(self, fid):
        i = int(self.keys.searchsorted(np.uint32(fid)))
        if i < len(self.keys) and self.keys[i] == fid:
            return self.at(i if self.order is None else int(self.order[i]))
        return WMO_PATHS.get(fid) or FEATURED.get(fid, ("", ""))[1]

    def entry(self, fid):
        path = self.name(fid)
        alias, ext = ALIASES.get(fid, ("", ""))
        label = FEATURED.get(fid, ("",))[0] or alias
        kind, names = self.localized.files.get(fid, (ext, ()))
        if path.startswith("world/maps/") and path.endswith((".adt", ".wdl")):
            area = self.localized.maps.get(path.split("/", 3)[2])
            if area:
                names = (area,)
        if index.locale != "zhCN" and names:
            label = names[0]
        data = dict(id=fid, path=path, label=label or (names[0] if names else ""))
        if path.endswith(".wmo") and (entry := self.wmos.lookup(fid, path)):
            zh, en, source, names = entry
            data["wmoName"] = dict(zh=zh, en=en, source=source)
            label = (zh if index.locale == "zhCN" else en) or en or zh
            data["label"] = label
        if fid in self.localized.mounts:
            data["mount"] = True
            data["mountMode"] = mount_mode(fid)
        if index.encrypted(fid):
            data["encrypted"] = True
        if kind and not path:
            data["extension"] = kind
        if names:
            data["aliases"] = [n for n in names if n != data["label"]]
            data["associated"] = not label and kind != "wdt"
        return data

    def reference(self, target, tag, source=None):
        entry = self.entry(target)
        if (
            source
            and not entry["label"]
            and (tag in ("SFID", "SKID", "GFID") or "AFID" in tag)
        ):
            owner = self.entry(source)
            if owner["label"]:
                entry.update(label=owner["label"], associated=True)
                if tag == "GFID" and "wmoName" in owner:
                    entry["wmoName"] = owner["wmoName"]
        return dict(**entry, tag=tag)

    def matches(self, term):
        needle = term.encode()
        offset = 0
        while (pos := self.paths.find(needle, offset)) >= 0:
            i = bisect_right(self.offsets, pos) - 1
            yield self.ids[i], self.at(i)
            offset = self.offsets[i + 1]

    def search_mounts(self, terms, page, translations, source="", favorites=None):
        # A model may represent many distinct mounts. Keep display IDs for
        # navigation even if the ordinary palette list merges equal textures.
        hits = []
        start = 32 * page
        mounts = self.localized.mounts
        origins = by_display()
        related = []
        featured = (514089, 124298, 125614, 340846)
        for fid in sorted(
            mounts, key=lambda k: featured.index(k) if k in featured else len(featured)
        ):
            if favorites is not None and fid not in favorites:
                continue
            path = self.name(fid)
            base = f"{fid} {path} {ALIASES.get(fid, ('',))[0]}".casefold()
            for display, record in mounts[fid].items():
                choices = origins.get(display, {}).values()
                for name in record["names"]:
                    text = f"{base} {display} {name.casefold()} {translations.get(name, '').casefold()}"
                    matches = [
                        v
                        for v in choices
                        if v["name"] == name and (not source or source in v["types"])
                    ]
                    if source and not matches:
                        continue
                    direct = all(t in text for t in terms)
                    if not direct:
                        # Require all words to match a single mount's source,
                        # even for appearances shared by multiple Mount IDs.
                        descriptions = (
                            f"{text} {v['id']} {v['zh']} {v['en']}".casefold()
                            for v in matches
                        )
                        if not any(
                            all(t in desc for t in terms) for desc in descriptions
                        ):
                            continue
                    if path or available(fid):
                        (hits if direct else related).append((fid, display, name))
        hits.extend(related)
        results = [
            dict(**self.entry(fid), mountDisplay=display, match=name)
            for fid, display, name in hits[start : start + 32]
        ]
        return dict(results=results, more=len(hits) > start + 32, total=len(hits))

    @lru_cache(maxsize=64)
    def search(self, q, kind, page, alternate=False, source="", favorites=None):
        terms = q.casefold().replace("\\", "/").split()
        translations = (
            self.alternate(False) if alternate and terms and self.alternate else {}
        )
        if kind == "mount":
            return self.search_mounts(terms, page, translations, source, favorites)
        suffix = TYPES[kind]
        if q.isascii() and q.isdecimal():
            fid = int(q)
            if 0 < fid < 2**32 and available(fid):
                return dict(results=[self.entry(fid)], more=False)
            return dict(results=[], more=False)
        selected = []
        known = set()
        limit = 32
        end = (page + 1) * limit
        chinese = [w for w in terms if HAN.search(w)]

        large = self.alternate(True) if alternate and terms and self.alternate else {}

        def searchable(name):
            alias = translations.get(name) or large.get(name)
            return (name + " " + alias if alias else name).casefold()

        def add(fid, path, names=(), ext="", wmo=False):
            if fid in known or (suffix and not (path or "." + ext).endswith(suffix)):
                return
            match = next(
                (
                    n
                    for n in names
                    if all(w in searchable(n) or w in path for w in terms)
                ),
                None,
            )
            if not wmo and not match and not all(w in path for w in terms):
                return
            if (not path or fid in WMO_PATHS) and not available(fid):
                return
            known.add(fid)
            if not page * limit < len(known) <= end:
                return
            entry = self.entry(fid)
            if wmo:
                match = names[0] if names else None
            if match and match != entry["label"]:
                entry["match"] = match
            selected.append(entry)

        for fid, (label, path) in FEATURED.items():
            if not terms or not path.endswith(".wmo"):
                add(fid, path, (label,))
        if (kind == "wmo" or (kind == "all" and terms)) and len(known) <= end:
            for fid, path, alias in self.wmos.matches(terms):
                add(fid, path, (alias,) if alias else (), wmo=True)
                if len(known) > end:
                    break
        if (
            terms
            and kind != "wmo"
            and len(known) <= end
            and (
                chinese
                or (
                    (index.locale != "zhCN" or translations or large)
                    and "/" not in q
                    and "." not in q
                )
            )
        ):
            localized = self.localized
            for fid, (label, ext) in ALIASES.items():
                add(fid, self.name(fid), (label,), ext)
            with self._locale_lock:
                if self._names is None:
                    self._names = NameIndex(localized.files)
                candidates = self._names.matches(chinese or terms, translations, large)
            for fid in candidates:
                ext, names = localized.files[fid]
                if len(known) > end:
                    break
                if suffix and "." + ext not in suffix:
                    continue
                add(fid, self.name(fid), names, ext)
            if len(known) <= end and kind in ("all", "map"):
                areas = {
                    k: v
                    for k, v in localized.maps.items()
                    if all(w in searchable(v) for w in terms)
                }
                if areas:
                    for fid, path in self.matches("world/maps/"):
                        if path.startswith("world/maps/") and path.endswith(
                            (".adt", ".wdl")
                        ):
                            if area := areas.get(path.split("/", 3)[2]):
                                add(fid, path, (area,))
                                if len(known) > end:
                                    break
        if not chinese and (terms or suffix) and len(known) <= end:
            # For single-type browsing scan the extension, not every path in Python.
            needle = (
                max(terms, key=len)
                if terms
                else (suffix[0] if len(suffix) == 1 else ".")
            )
            for fid, name in self.matches(needle):
                add(fid, name)
                if len(known) > end:
                    break
        return dict(results=selected, more=len(known) > end)

    def sibling(self, name):
        for fid, (_, path) in FEATURED.items():
            if path == name:
                return fid
        return next((fid for fid, path in self.matches(name) if path == name), None)

    def parents(self, fid):
        with self.lock:
            return [
                (source, refs[fid])
                for source, refs in reversed(self.seen.items())
                if fid in refs
            ]

    def remember(self, fid, refs):
        with self.lock:
            self.seen[fid] = refs
            self.seen.move_to_end(fid)
            if len(self.seen) > 128:
                self.seen.popitem(last=False)

    def related_model(self, fid):
        for parent, tag in self.parents(fid):
            if tag in ("SFID", "SKID") or self.name(parent).endswith(".m2"):
                return parent
            if "AFID" in tag and read(parent)[:4] == b"MD21":
                return parent
        name = self.name(fid)
        base = re.sub(r"(?:\d{4}-\d{2}\.anim|\d{2}\.skin|\.skel)$", "", name)
        return self.sibling(base + ".m2") if base and base != name else None


def references(fid, buf):
    refs = {}

    def add(target, tag):
        if target and target != fid and target not in refs:
            refs[target] = tag

    if buf[:4] in (b"MD21", b"SKL1"):
        parts = dict(chunks(buf, False))
        for tag in ("SFID", "SKID", "TXID", "BFID"):
            for target in uints(parts.get(tag, b"")):
                add(target, tag)
        for action, variant, target in struct.iter_unpack(
            "<HHI", parts.get("AFID", b"")
        ):
            add(target, f"AFID · {action}/{variant}")
        if "SKID" in parts and u(parts["SKID"]):
            # Some clients put the animation table on the external skeleton.
            try:
                sk = dict(chunks(read(u(parts["SKID"])), False))
                for action, variant, target in struct.iter_unpack(
                    "<HHI", sk.get("AFID", b"")
                ):
                    add(target, f"SKEL → AFID · {action}/{variant}")
            except (KeyError, ValueError):
                pass
    elif buf[:4] == b"REVM":
        for tag, block in chunks(buf):
            if tag in ("GFID", "MODI", "MDID", "MHID"):
                for target in uints(block):
                    add(target, tag)
            elif tag == "MOMT":
                for i in range(0, len(block) - 63, 64):
                    shader = u(block, i + 4)
                    offsets = (12, 24, 36)
                    if shader == 23:
                        offsets += (40, 44, 48, 52, 56, 60)
                    elif shader == 22:
                        offsets += (40, 44, 48)
                    for offset in offsets:
                        add(u(block, i + offset), f"MOMT · {i // 64}")
            elif tag in ("MDDF", "MODF"):
                for i in range(0, len(block), 36 if tag == "MDDF" else 64):
                    add(u(block, i), tag)
            elif tag == "MAID":
                for i, record in enumerate(struct.iter_unpack("<8I", block)):
                    for target in record:
                        add(target, f"MAID · {i % 64},{i // 64}")
    return refs


def file_type(path, buf):
    head = bytes(buf[:4])
    if head == b"REVM":
        tag = bytes(buf[12:16])[::-1]
        if tag in (b"MOHD", b"MOGP"):
            return "wmo"
        return {b"MPHD": "wdt", b"MHDR": "adt"}.get(
            tag, Path(path).suffix.lower()[1:] or "map"
        )
    if (
        head.startswith(b"ID3")
        or head[:1] == b"\xff"
        and len(head) > 1
        and head[1] & 224 == 224
    ):
        return "mp3"
    if head == b"RIFF" and buf[8:12] == b"WAVE":
        return "wav"
    return {
        b"MD21": "m2",
        b"SKIN": "skin",
        b"SKL1": "skel",
        b"BLP2": "blp",
        b"OggS": "ogg",
        b"fLaC": "flac",
        b"AFM2": "anim",
    }.get(head, Path(path).suffix.lower()[1:] or "bin")


def inspect_file(catalog, fid):
    pos = locate(fid)
    loc = int.from_bytes(pos[:5], "big")
    data = catalog.entry(fid)
    data.update(
        stored=int.from_bytes(pos[5:], "little"),
        volume=f"data.{loc >> 30:03}",
        offset=loc & 0x3FFFFFFF,
    )
    if not data.get("encrypted"):
        try:
            buf = read(fid)
        except EncryptedResource:
            data["encrypted"] = True
    if data.get("encrypted"):
        # The archive metadata and public display records are still useful.
        # These links come from DB2, not a parsed M2.
        kind = data.get("extension") or Path(data["path"]).suffix.lower()[1:] or "bin"
        refs = {}
        if kind == "m2":
            variants = display_index().get(fid, {})
            if len(variants) == 1:
                data["displayId"], data["modelId"] = next(iter(variants.values()))
            for textures, (display, _) in variants.items():
                for tex in textures:
                    if tex:
                        refs.setdefault(tex, f"DB2 · 展示 {display}")
        catalog.remember(fid, refs)
        return dict(**data, type=kind, size=None, count=len(refs))
    kind = file_type(data["path"], buf)
    refs = references(fid, buf)
    if kind == "m2" and data.get("mount"):
        for display, record in catalog.localized.mounts[fid].items():
            if custom := customization(record["extra"]):
                for slot, file in custom["textures"].items():
                    refs.setdefault(file, f"DB2 定制 · {display} · 类型 {slot}")
    if kind == "blp":
        w, h = pair(buf, 12)
        data.update(width=w, height=h, alpha=buf[9])
    if kind in ("anim", "skin", "skel"):
        data["model"] = catalog.related_model(fid)
    if kind == "wmo" and buf[12:16] == b"PGOM":
        name = data["path"]
        root = re.sub(r"_\d{3,}(?:_lod\d+)?\.wmo$", ".wmo", name)
        data["root"] = next(
            (p for p, tag in catalog.parents(fid) if tag == "GFID"), None
        ) or (catalog.sibling(root) if root != name else None)
        data["group"] = True
    owner = data.get("model") or data.get("root")
    if owner:
        data["owner"] = catalog.entry(owner)
        if not data["label"] and data["owner"]["label"]:
            data.update(label=data["owner"]["label"], associated=True)
            if "wmoName" in data["owner"]:
                data["wmoName"] = data["owner"]["wmoName"]
    catalog.remember(fid, refs)
    return dict(
        **data,
        type=kind,
        size=len(buf),
        signature=bytes(buf[:4]).decode("ascii", "replace"),
        count=len(refs),
    )
