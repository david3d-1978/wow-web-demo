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

from engine.casc.archive import chunks, index, read
from engine.inspection.listfile import rows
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
TYPES = {
    "all": (),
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
        local[index.ids] = True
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

    def at(self, i):
        return self.paths[self.offsets[i] : self.offsets[i + 1] - 1].decode()

    @lru_cache(maxsize=4096)
    def name(self, fid):
        i = int(self.keys.searchsorted(np.uint32(fid)))
        if i < len(self.keys) and self.keys[i] == fid:
            return self.at(i if self.order is None else int(self.order[i]))
        return FEATURED.get(fid, ("", ""))[1]

    def entry(self, fid):
        return dict(id=fid, path=self.name(fid), label=FEATURED.get(fid, ("",))[0])

    def matches(self, term):
        needle = term.encode()
        offset = 0
        while (pos := self.paths.find(needle, offset)) >= 0:
            i = bisect_right(self.offsets, pos) - 1
            yield self.ids[i], self.at(i)
            offset = self.offsets[i + 1]

    @lru_cache(maxsize=64)
    def search(self, q, kind, page):
        terms = q.casefold().replace("\\", "/").split()
        suffix = TYPES[kind]
        if q.isascii() and q.isdecimal():
            fid = int(q)
            if 0 < fid < 2**32 and available(fid):
                return dict(results=[self.entry(fid)], more=False)
            return dict(results=[], more=False)
        selected = []
        known = set()

        def add(fid, name):
            if (suffix and not name.endswith(suffix)) or fid in known:
                return
            if all(w in name or w in FEATURED.get(fid, ("",))[0] for w in terms):
                known.add(fid)
                selected.append(fid)

        for fid, (_, path) in FEATURED.items():
            add(fid, path)
        limit = 32
        end = (page + 1) * limit
        if terms or suffix:
            # For single-type browsing scan the extension, not every path in Python.
            needle = (
                max(terms, key=len)
                if terms
                else (suffix[0] if len(suffix) == 1 else ".")
            )
            for fid, name in self.matches(needle):
                add(fid, name)
                if len(selected) > end:
                    break
        return dict(
            results=[self.entry(fid) for fid in selected[page * limit : end]],
            more=len(selected) > end,
        )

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
                    for offset in (12, 24, 36):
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
    buf = read(fid)
    data = catalog.entry(fid)
    kind = file_type(data["path"], buf)
    refs = references(fid, buf)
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
    catalog.remember(fid, refs)
    return dict(
        **data,
        type=kind,
        size=len(buf),
        stored=int.from_bytes(pos[5:], "little"),
        volume=f"data.{loc >> 30:03}",
        offset=loc & 0x3FFFFFFF,
        signature=bytes(buf[:4]).decode("ascii", "replace"),
        count=len(refs),
    )
