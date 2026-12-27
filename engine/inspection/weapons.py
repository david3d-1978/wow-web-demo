"""Lazy, process-local DB2 weapon and shield index for the collection studio."""

from collections import defaultdict
from threading import Lock
from typing import NamedTuple

from engine.casc import archive
from engine.casc.locales import valid_name
from engine.inspection.creature_skins import rows
from engine.inspection.english_names import supplement
from engine.inspection.localized import ERRORS, item_names

# Item.ClassID 2 subclasses. Shields belong to Armor, subclass 6.
KINDS = {
    0: ("axe", "单手斧", "One-handed axe"),
    1: ("greataxe", "双手斧", "Two-handed axe"),
    2: ("bow", "弓", "Bow"),
    3: ("gun", "枪械", "Gun"),
    4: ("mace", "单手锤", "One-handed mace"),
    5: ("maul", "双手锤", "Two-handed mace"),
    6: ("polearm", "长柄武器", "Polearm"),
    7: ("sword", "单手剑", "One-handed sword"),
    8: ("greatsword", "双手剑", "Two-handed sword"),
    9: ("glaive", "战刃", "Warglaive"),
    10: ("staff", "法杖", "Staff"),
    11: ("exotic", "特殊武器", "Exotic"),
    12: ("exotic2", "特殊双手武器", "Exotic two-handed"),
    13: ("fist", "拳套", "Fist weapon"),
    14: ("misc", "其他武器", "Miscellaneous"),
    15: ("dagger", "匕首", "Dagger"),
    16: ("thrown", "投掷武器", "Thrown"),
    17: ("spear", "矛", "Spear"),
    18: ("crossbow", "弩", "Crossbow"),
    19: ("wand", "魔杖", "Wand"),
    20: ("fishing", "鱼竿", "Fishing pole"),
    -1: ("shield", "盾牌", "Shield"),
}
QUALITIES = [
    ("粗糙", "Poor"),
    ("普通", "Common"),
    ("优秀", "Uncommon"),
    ("精良", "Rare"),
    ("史诗", "Epic"),
    ("传说", "Legendary"),
    ("神器", "Artifact"),
    ("传家宝", "Heirloom"),
    ("时光徽章", "Token"),
    ("未知", "Unknown"),
]
# A few useful search aliases for single-locale installations. Installed
# names and explicit locale supplements always win.
ALIASES = {
    19019: (
        "雷霆之怒，逐风者的祝福之剑",
        "Thunderfury, Blessed Blade of the Windseeker",
        "风剑",
    ),
    17182: ("萨弗拉斯，炎魔拉格纳罗斯之手", "Sulfuras, Hand of Ragnaros", "橙锤"),
    49623: ("影之哀伤", "Shadowmourne", "橙斧"),
    22691: ("堕落之灰烬使者", "Corrupted Ashbringer", ""),
    120978: ("灰烬使者", "Ashbringer", ""),
    33475: ("霜之哀伤", "Frostmourne", ""),
    36942: ("霜之哀伤", "Frostmourne", ""),
    32837: ("埃辛诺斯战刃", "Warglaive of Azzinoth", "蛋刀"),
    32838: ("埃辛诺斯战刃", "Warglaive of Azzinoth", "蛋刀"),
    19364: ("阿什坎迪，兄弟会之剑", "Ashkandi, Greatsword of the Brotherhood", "AL"),
    1168: ("骨火", "Skullflame Shield", ""),
    18535: ("米利的盾牌", "Milli's Shield", ""),
    128289: ("大地守护者之鳞", "Scale of the Earth-Warder", ""),
    40400: ("恐惧之墙", "Wall of Terror", ""),
    18825: ("大元帅的庇护之盾", "Grand Marshal's Aegis", ""),
    25: ("破损的短剑", "Worn Shortsword", ""),
    35: ("弯曲的法杖", "Bent Staff", ""),
}
PAGE = 36


class Display(NamedTuple):
    file: int
    skins: dict
    color: int
    override: int
    path: str


class Row(NamedTuple):
    item: int
    modified: int
    modifier: int
    appearance: int
    display: int
    icon: int


def names(wanted):
    try:
        primary = dict(item_names(wanted=wanted, quality=True))
    except ERRORS:
        primary = {}
    other = {}
    chinese = archive.index.locale == "zhCN"
    extra = supplement(archive._version).get("ItemSparse") if chinese else None
    if isinstance(extra, dict):
        for key, value in extra.items():
            if (
                key.isdecimal()
                and len(key) <= 10
                and int(key) in wanted
                and isinstance(value, str)
                and valid_name(value)
            ):
                other[int(key)] = value
    try:
        alt = archive.index.locate(
            1572924, "enUS" if chinese else "zhCN", fallback=False
        )
        if alt != archive.index.locate(1572924):
            other.update(item_names(alt, wanted=wanted))
    except ERRORS:
        pass
    for item in wanted:
        name, quality = primary.get(item, ("", -1))
        alt = other.get(item, "")
        zh, en = (name, alt) if chinese else (alt, name)
        a, b, _ = ALIASES.get(item, ("", "", ""))
        yield item, (zh or a, en or b, quality if 0 <= quality <= 8 else -1)


def component_files(catalog):
    return {
        f
        for root in ("item/objectcomponents/weapon/", "item/objectcomponents/shield/")
        for f, path in catalog.matches(root)
        if path.startswith(root) and path.endswith(".m2")
    }


def model_files():
    return rows(1337833, 0x2AE4E788, {1: (5, 0), 4: (1, 0)})


def displays(wanted, catalog, models=None):
    # Collect replacement layers by texture type, including emissive and
    # mask slots. The second model of a sheathed pair isn't a held blade.
    raw = {}
    resources = set()
    for d, override, color, m1, m2, t1, t2 in rows(
        1266429, 0x9F3AB8A9, {0: (3, 0), 2: (3, 0), 10: (4, 2), 11: (4, 2)}
    ):
        if models is None:
            if d not in wanted or not m1:
                continue
        elif m1 not in models and m2 not in models:
            continue
        if models is None or m1 in models:
            raw[d] = (m1, {2: t1} if t1 else {}, color, override)
            resources.add(m1)
        if models is not None and m2 in models:
            # Secondary components (quivers, sheaths, etc.) have independent
            # slots. Negative keys only exist inside the loose model index.
            raw[-d] = (m2, {2: t2} if t2 else {}, color, override)
    for _, res, kind, side, d in rows(
        4050937,
        0x52510D63,
        {0: (5, 0), 1: (3, 0), 2: (5, 0)},
        parent=True,
        parent_ids={abs(k) for k in raw},
    ):
        key = -d if side else d
        if key in raw and kind and res:
            raw[key][1][kind] = res
    textures = {r for _, layers, _, _ in raw.values() for r in layers.values()}
    tex = {
        res: f
        for f, usage, res in rows(
            982459, 0xBD7C74C2, {0: (5, 0), 1: (1, 0)}, parent=True, parent_ids=textures
        )
        if not usage
    }
    if models is None:
        models = {res: f for f, res in model_files() if res in resources}
    colors = {c for _, _, c, _ in raw.values() if c}
    try:
        palettes = {
            key: tuple(rgb)
            for key, *rgb in rows(
                1284820, 0xD58506F1, {0: (4, 3), 1: (4, 3), 2: (4, 3)}
            )
            if key in colors
        }
    except ERRORS:
        palettes = {}
    paths = {f: catalog.name(f).rsplit("/", 1)[-1] for f in models.values()}
    return {
        d: Display(
            models[m],
            {t: tex[r] for t, r in layers.items() if r in tex},
            c,
            o,
            paths[models[m]],
        )
        for d, (m, layers, c, o) in raw.items()
        if m in models
    }, palettes


def component_default(catalog, fid):
    # A raw M2 link has no ItemID. Cache one coherent display per file
    # without loading ItemSparse or keeping all appearance permutations.
    with _lock:
        if not hasattr(catalog, "weapon_defaults"):
            defaults = {}
            try:
                files = component_files(catalog)
                models = {res: f for f, res in model_files() if f in files}
                records, palettes = displays(None, catalog, models)
                for d in records.values():
                    current = defaults.get(d.file)
                    if current and len(current[0].skins) >= len(d.skins):
                        continue
                    defaults[d.file] = (d, palettes.get(d.color))
            except ERRORS:
                pass
            catalog.weapon_defaults = defaults
        return catalog.weapon_defaults.get(fid, (None, None))


class Journal:
    def __init__(self, catalog):
        self.types = {}
        icons = {}
        for item, cat, sub, inv, icon in rows(
            841626, 0x9A2A4834, {0: (3, 0), 1: (3, 0), 3: (3, 0), 7: (5, 0)}
        ):
            if cat == 2 or cat == 4 and (sub == 6 or inv == 14):
                self.types[item] = (-1 if cat == 4 else sub, inv)
                icons[item] = icon
        self.names = dict(names(set(self.types)))
        self.search_names = {
            i: " ".join((zh, en, ALIASES.get(i, ("", "", ""))[2])).casefold()
            for i, (zh, en, _) in self.names.items()
        }
        variants = defaultdict(list)
        wanted = set()
        for modified, item, code, appearance in rows(
            982457, 0x03A6C979, {0: (5, 0), 1: (5, 0), 2: (3, 0), 3: (5, 0)}
        ):
            if item in self.types:
                variants[item].append((modified, code, appearance))
                wanted.add(appearance)
        looks = {
            a: (d, i)
            for a, d, i in rows(982462, 0x481C4281, {1: (5, 0), 2: (5, 0)})
            if a in wanted
        }
        self.displays, self.palettes = displays({d for d, _ in looks.values()}, catalog)
        self.by_model = defaultdict(list)
        for d in self.displays.values():
            self.by_model[d.file].append(d.skins)
        self.items = {}
        for item in self.types:
            for modified, code, a in variants.get(item) or [(0, 0, 0)]:
                d, icon = looks.get(a, (0, 0))
                self.items[f"w{item}-{modified}"] = Row(
                    item, modified, code, a, d, icon or icons[item]
                )
        # Stable order keeps named, viewable items first and base appearances
        # ahead of alternate modifiers. No model or texture bytes are read here.
        featured = {
            v: j
            for j, v in enumerate(
                (19019, 1168, 49623, 32837, 17182, 22691, 128289, 19364, 33475)
            )
        }

        def order(key):
            r = self.items[key]
            zh, en, q = self.names[r.item]
            return (
                r.display not in self.displays,
                featured.get(r.item, 99),
                not (zh or en),
                q < 0,
                -q,
                -r.item,
                r.modifier,
                r.modified,
            )

        self.keys = sorted(self.items, key=order)
        self.stats = dict(
            items=len(self.types),
            rows=len(self.keys),
            models=len({d.file for d in self.displays.values()}),
            views=len(self.displays),
            named=sum(bool(z or e) for z, e, _ in self.names.values()),
        )

    def resolve_skins(self, d, slots):
        # Fixed TXID textures never need substitution. Use another display
        # only for the same M2. Extra layers must share the adjacent color map.
        skins = d.skins.copy()
        for slot in sorted(slots.intersection((2, 3, 4, 24)) - skins.keys()):
            choices = self.by_model[d.file]
            if slot == 2 and 3 in skins and 3 not in slots:
                skins[2] = skins[3]
            elif slot == 2:
                if first := next((v[2] for v in choices if v.get(2)), None):
                    skins[2] = first
            else:
                files = {
                    v[slot]
                    for v in choices
                    if v.get(slot) and any(v.get(k) == fid for k, fid in skins.items())
                }
                if len(files) == 1:
                    skins[slot] = files.pop()
        return skins

    def detail(self, key):
        if key not in self.items:
            raise ValueError("无效的武器或盾牌")
        r = self.items[key]
        d = self.displays.get(r.display)
        sub, inv = self.types[r.item]
        kind = KINDS.get(sub, KINDS[14])[0]
        zh, en, q = self.names[r.item]
        slot = 0 if sub == -1 else 2 if sub == 2 or inv in (22, 23) else 1
        two = inv == 17 or sub in (1, 2, 3, 5, 6, 8, 10, 12, 18, 20)
        return dict(
            r._asdict(),
            id=key,
            kind=kind,
            quality=q,
            zh=zh,
            en=en,
            name=zh or en or f"#{r.item}",
            slot=slot,
            twoHand=two,
            canMain=sub != -1 and inv not in (22, 23),
            canOff=not two and inv != 21 and sub != 19,
            file=d.file if d else 0,
            skins=d.skins if d else {},
            path=d.path if d else "",
            scale=1,
        )

    def search(self, args, page):
        if "keys" in args:
            keys = args["keys"].split(",")
            if len(keys) > 2:
                raise ValueError("最多同时查询两件装备")
            return dict(items=[self.detail(k) for k in keys if k in self.items])
        query = args.get("q", "").strip().casefold()
        kind = args.get("kind", "")
        quality = args.get("quality", "")
        if (
            len(query) > 120
            or kind
            and kind not in {v[0] for v in KINDS.values()}
            or quality
            and not -1 <= int(quality) <= 8
        ):
            raise ValueError("搜索条件无效")
        q = int(quality) if quality else None
        number = (
            int(query.lstrip("#"))
            if query.lstrip("#").isdecimal() and len(query) < 12
            else None
        )
        types = {k for k, (name, zh, en) in KINDS.items() if (not kind or kind == name)}
        by_type = {k for k in types if query in " ".join(KINDS[k]).casefold()}
        by_quality = {
            n if n != 9 else -1
            for n, v in enumerate(QUALITIES)
            if query in (v[0], v[1].casefold())
        }
        # A normal page turn and a shared appearance link need no full scan.
        if not kind and q is None and not query:
            return self.page(self.keys, page)
        if not kind and q is None and query in self.items:
            return self.page([query], page)
        matches = []
        direct = []
        for key in self.keys:
            r = self.items[key]
            sub = self.types[r.item][0]
            rank = self.names[r.item][2]
            if sub not in types or q is not None and q != rank:
                continue
            if query:
                if r.item == number or query == key:
                    direct.append(key)
                    continue
                d = self.displays.get(r.display)
                if number is not None:
                    if number not in (r.appearance, r.display, r.modified) and not (
                        d and (number == d.file or number in d.skins.values())
                    ):
                        continue
                elif (
                    query not in self.search_names[r.item]
                    and sub not in by_type
                    and rank not in by_quality
                    and not (d and query in d.path.casefold())
                ):
                    continue
            matches.append(key)
        return self.page(direct + matches, page)

    def page(self, keys, page):
        start = page * PAGE
        selected = keys[start : start + PAGE]
        return dict(
            total=len(keys),
            size=PAGE,
            items=[self.detail(k) for k in selected],
            stats=self.stats,
            kinds=list(KINDS.values()),
            qualities=QUALITIES,
        )


_lock = Lock()


def journal(catalog):
    with _lock:
        if not hasattr(catalog, "weapons"):
            catalog.weapons = Journal(catalog)
        return catalog.weapons
