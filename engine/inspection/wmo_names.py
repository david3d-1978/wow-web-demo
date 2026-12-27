"""Search WMO roots by model names and associated locations without opening every WMO."""

from collections import defaultdict
import re

from engine.casc.archive import index
from engine.casc.locales import valid_name
from .creature_skins import rows
from .localized import HAN, optional

# Also works for common buildings in installations without a community listfile.
# Each entry is a display alias, independent of the particular room or map spawn.
STARTERS = {
    106679: (
        "azeroth/buildings/altarofstorms/altarofstorms",
        "风暴祭坛",
        "Altar of Storms",
    ),
    106681: ("azeroth/buildings/big_keep/big_keep", "大型要塞", "Big Keep"),
    106685: ("azeroth/buildings/castle/castle01", "城堡 01", "Castle 01"),
    106688: ("azeroth/buildings/castle/castle02", "城堡 02", "Castle 02"),
    106690: ("azeroth/buildings/castle/castle03", "城堡 03", "Castle 03"),
    106692: ("azeroth/buildings/chapel/chapel", "礼拜堂", "Chapel"),
    106747: (
        "azeroth/buildings/duskwood_inn/duskwood_inn",
        "暮色森林旅店",
        "Duskwood Inn",
    ),
    106848: (
        "azeroth/buildings/goldshireblacksmith/goldshireblacksmith",
        "闪金镇铁匠铺",
        "Goldshire Blacksmith",
    ),
    106851: (
        "azeroth/buildings/goldshireinn/goldshireinn",
        "闪金镇旅店",
        "Goldshire Inn",
    ),
    106869: ("azeroth/buildings/guardtower/guardtower", "警戒塔", "Guard Tower"),
    106907: (
        "azeroth/buildings/human_barracks/human_barracks",
        "人类兵营",
        "Human Barracks",
    ),
    107037: ("azeroth/buildings/magetower/magetower", "法师塔", "Mage Tower"),
    107043: (
        "azeroth/buildings/moonbrook_blacksmith/moonbrook_blacksmith",
        "月溪镇铁匠铺",
        "Moonbrook Blacksmith",
    ),
    107056: (
        "azeroth/buildings/moonbrook_inn/moonbrook_inn",
        "月溪镇旅店",
        "Moonbrook Inn",
    ),
    107074: ("azeroth/buildings/nsabbey/nsabbey", "北郡修道院", "Northshire Abbey"),
    107218: (
        "azeroth/buildings/scarlet_monestary/scarlet_monestary",
        "血色修道院",
        "Scarlet Monastery",
    ),
    107243: ("azeroth/buildings/stormwind/stormwind", "暴风城", "Stormwind City"),
    107550: (
        "azeroth/buildings/stormwind/stormwindharbor",
        "暴风城港口",
        "Stormwind Harbor",
    ),
    107857: (
        "azeroth/buildings/stranglethorn_bootybay/bootybay",
        "藏宝海湾",
        "Booty Bay",
    ),
    107967: ("azeroth/buildings/townhall/townhall", "市政厅", "Town Hall"),
    107979: (
        "azeroth/buildings/westfall_barn/westfall_barn",
        "西部荒野谷仓",
        "Westfall Barn",
    ),
    108013: (
        "azeroth/buildings/westfall_guardtower/westfall_guardtower",
        "西部荒野警戒塔",
        "Westfall Guard Tower",
    ),
    108031: (
        "azeroth/buildings/westfall_inn/westfall_inn",
        "西部荒野旅店",
        "Westfall Inn",
    ),
    108483: ("dungeon/az_deadmines/az_deadmines_b", "死亡矿井", "The Deadmines"),
    108546: ("dungeon/az_karazahn/kharazan", "卡拉赞", "Karazhan"),
    108559: (
        "dungeon/az_karazahn/kharazan_instance",
        "卡拉赞副本",
        "Karazhan Instance",
    ),
    108631: ("dungeon/az_stormwindprisons/stormwindjail", "暴风城监狱", "The Stockade"),
    108713: ("dungeon/blacktemple/blacktemple", "黑暗神殿", "Black Temple"),
    109550: ("dungeon/kl_wailing/wailingcaverns", "哀嚎洞穴外洞", "Wailing Caverns"),
    109567: (
        "dungeon/kl_wailing/wailingcaverns_instance",
        "哀嚎洞穴副本",
        "Wailing Caverns Instance",
    ),
    109862: (
        "dungeon/ld_scarletmonestary/monestary_cathedral",
        "血色修道院大教堂",
        "Scarlet Monastery Cathedral",
    ),
    109887: (
        "dungeon/ld_scarletmonestary/monestary_cemetery",
        "血色修道院墓地",
        "Scarlet Monastery Graveyard",
    ),
    109912: (
        "dungeon/ld_scarletmonestary/monestary_library",
        "血色修道院图书馆",
        "Scarlet Monastery Library",
    ),
    109939: (
        "dungeon/ld_scarletmonestary/monestary_war",
        "血色修道院军械库",
        "Scarlet Monastery Armory",
    ),
    109960: ("dungeon/ld_shadowfang/ld_shadowfang", "影牙城堡", "Shadowfang Keep"),
    110060: ("dungeon/ld_stratholme/stratholme", "斯坦索姆", "Stratholme"),
    113359: ("kalimdor/darnassis/darnassis", "达纳苏斯", "Darnassus"),
    113576: ("kalimdor/ogrimmar/ogrimmar", "奥格瑞玛", "Orgrimmar"),
    113992: ("khazmodan/cities/ironforge/ironforge", "铁炉堡", "Ironforge"),
    114297: (
        "lorderon/buildings/silvermoon/silvermoon_city_01",
        "银月城",
        "Silvermoon City",
    ),
    114612: ("lorderon/undercity/undercity", "幽暗城", "Undercity"),
    115404: ("northrend/dalaran/nd_dalaran", "达拉然", "Dalaran"),
    115767: ("outland/darkportal/darkportal", "黑暗之门", "The Dark Portal"),
    116071: ("outland/terokkar/shattrathcity", "沙塔斯城", "Shattrath City"),
    315864: ("azeroth/buildings/stormwind/stormwind2", "暴风城", "Stormwind City"),
    323174: ("kalimdor/ogrimmar/orgrimmar2", "奥格瑞玛", "Orgrimmar"),
    331158: ("azeroth/buildings/stormwind/sw_keep", "暴风要塞", "Stormwind Keep"),
    1120838: ("brokenisles/dalaran2", "达拉然", "Dalaran"),
    2186814: ("dungeon/az_karazahn/karazhan", "卡拉赞", "Karazhan"),
}
PATHS = {fid: "world/wmo/" + stem + ".wmo" for fid, (stem, _, _) in STARTERS.items()}
EXTRA = {
    106681: ("大要塞", "大型城堡", "大城堡"),
    106851: ("狮王之傲旅店", "Lion's Pride Inn"),
    106907: (
        "西泉要塞",
        "Westbrook Garrison",
        "米奈希尔城堡",
        "Menethil Keep",
        "塞拉摩堡垒",
        "Theramore Keep",
    ),
    107243: ("Stormwind",),
    108546: ("dungeon/az_karazahn/kharazan", "卡拉赞", "Karazhan"),
    108559: (
        "dungeon/az_karazahn/kharazan_instance",
        "卡拉赞副本",
        "Karazhan Instance",
    ),
    108631: ("Stormwind Stockade",),
    331158: ("暴风城要塞",),
}
GROUP = re.compile(r"_\d{3,}(?:_lod\d+)?\.wmo$")
MINIMAP = re.compile(r"_\d{3,}_\d+_\d+\.blp$")
# Descriptions for common path components, not asserted in-game place names.
WORDS = dict(
    pair.split("=")
    for pair in """
human=人类 orc=兽人 dwarf=矮人 dwarven=矮人 gnome=侏儒 nightelf=暗夜精灵 bloodelf=血精灵
undead=亡灵 forsaken=被遗忘者 draenei=德莱尼 goblin=地精 troll=巨魔 tauren=牛头人 worgen=狼人
pandaren=熊猫人 earthen=土灵 vrykul=维库人 zandalari=赞达拉 naga=纳迦 ogre=食人魔
dragon=巨龙 titan=泰坦 scourge=天灾 legion=燃烧军团 alliance=联盟 horde=部落
stormwind=暴风城 sw=暴风城 goldshire=闪金镇 westfall=西部荒野 moonbrook=月溪镇 duskwood=暮色森林
redridge=赤脊山 hillsbrad=希尔斯布莱德 andorhal=安多哈尔 orgrimmar=奥格瑞玛 ogrimmar=奥格瑞玛
undercity=幽暗城 ironforge=铁炉堡 dalaran=达拉然 silvermoon=银月城 shattrath=沙塔斯
darnassus=达纳苏斯 exodar=埃索达 thunderbluff=雷霆崖 northrend=诺森德 outland=外域
stratholme=斯坦索姆 deadmines=死亡矿井 karazhan=卡拉赞 karazahn=卡拉赞 gnomeragon=诺莫瑞根
blackrock=黑石 icecrown=冰冠 naxxramas=纳克萨玛斯 gilneas=吉尔尼斯 arathi=阿拉希
torghast=托加斯特 nazjatar=纳沙塔尔 highmaul=悬槌堡 kultiras=库尔提拉斯 bootybay=藏宝海湾
keep=要塞 castle=城堡 fortress=堡垒 inn=旅店 tavern=酒馆 blacksmith=铁匠铺 townhall=市政厅
mage=法师 guard=守卫 tower=塔 guardtower=警戒塔 magetower=法师塔 church=教堂 chapel=礼拜堂
cathedral=大教堂 abbey=修道院 monastery=修道院 monestary=修道院 scarlet=血色 altar=祭坛
barn=谷仓 stable=马厩 stables=马厩 farm=农场 mill=磨坊 lumbermill=伐木场 silo=筒仓
barracks=兵营 garrison=要塞 armory=军械库 forge=熔炉 prison=监狱 jail=监狱 vault=宝库
prisonhq=监狱总部 oubliette=地牢 oil=石油 graveyard=墓地 cemetery=墓地
shadowfang=影牙城堡 kharazan=卡拉赞 keepwall=要塞城墙
bank=银行 shop=商店 guild=公会 house=房屋 hut=小屋 lodge=小屋 tent=帐篷 hall=大厅
room=房间 library=图书馆 shrine=神殿 temple=神庙 palace=宫殿 arena=竞技场 dungeon=地下城
cave=洞穴 cavern=洞窟 mine=矿洞 tunnel=隧道 entrance=入口 gate=大门 bridge=桥
wall=墙 pillar=石柱 stairs=楼梯 roof=屋顶 ceiling=天花板 platform=平台 floor=地板
ship=船 boat=小船 zeppelin=飞艇 harbor=港口 dock=码头 docks=码头 port=港口
transport=运输工具 city=城市 village=村落 camp=营地 outpost=前哨站 market=市场
tree=树 forest=森林 rock=岩石 mountain=山 river=河流 lake=湖 water=水 lava=岩浆
snow=积雪 stone=石质 wood=木质 iron=铁 dark=黑暗 fire=火焰 ice=冰霜 shadow=暗影
crystal=水晶 void=虚空 light=光明 ruins=废墟 ruined=废弃 abandoned=废弃 destroyed=摧毁
large=大型 small=小型 medium=中型 big=大型 long=长 short=短 high=高 low=低
upper=上层 lower=下层 interior=内部 exterior=外部 main=主楼 north=北 south=南 east=东 west=西
closed=封闭 damaged=受损 intact=完整 construction=施工中 collision=碰撞体
test=测试 blockout=原型 modular=模块 piece=部件 section=区段
twostory=双层房屋 burnt=烧毁 burned=烧毁 purple=紫色 nowall=无墙
griffon=狮鹫 gryphon=狮鹫 aviary=兽栏 terrace=露台 post=哨所 walls=城墙 ruin=废墟
zulgurub=祖尔格拉布 zulkunda=祖昆达 chasm=峡谷 hq=总部 nowater=无水
maldraxxus=玛卓克萨斯 suramar=苏拉玛 arathor=阿拉索 ardenweald=炽蓝仙野
emeralddream=翡翠梦境 zuldrak=祖达克 zangar=赞加 uldum=奥丹姆 ulduar=奥杜尔
argus=阿古斯 firelands=火焰之地 deepholm=深岩之洲 tombofsargeras=萨格拉斯之墓
progenitor=初诞者 valkyr=瓦格里 amani=阿曼尼 vampire=吸血鬼 tolvir=托维尔
nerubian=蛛魔 mogu=魔古 arakkoa=鸦人 tuskarr=海象人 druid=德鲁伊
wildelves=荒野精灵 azrclassicalelfruin=古精灵遗迹 twilightshammer=暮光之锤
moonguard=月亮守卫 eversong=永歌 jade=翡翠 sargeras=萨格拉斯
arch=拱门 archway=拱道 doorway=门洞 door=门 gazebo=凉亭
greatwall=长城 road=道路 walkway=步道 path=小路 ramp=斜坡 balcony=阳台 hallways=走廊
facade=立面 structure=建筑 building=建筑 citadel=堡垒 burrow=地穴 buildings=建筑群
bridgehouse=桥楼 fort=堡垒 chamber=大厅 zone=区域 raid=团队副本 instance=副本
black=黑色 white=白色 red=红色 green=绿色 blue=蓝色 gold=金色 blood=鲜血
winter=冬季 lavafall=熔岩瀑布 giant=巨型 great=大型 floating=浮空 micro=微型
mushroom=蘑菇 root=树根 roots=树根 bone=骨骼 fel=邪能 nightmare=梦魇 burning=燃烧
volcano=火山 totem=图腾 rubble=碎石 core=核心 island=岛屿 dead=枯萎
rugged=粗犷 cosmetic=装饰 generic=通用 option=选项 tier=层级 single=单体
group=分组 cap=顶部 base=基座 hub=枢纽 interioronly=仅室内 exterioronly=仅室外
""".split()
)
ENGLISH = {
    "prisonhq": "Prison HQ",
    "kharazan": "Karazhan",
    "sw": "Stormwind",
    "twostory": "Two-Story House",
    "nowall": "No Wall",
    "emeralddream": "Emerald Dream",
    "tombofsargeras": "Tomb of Sargeras",
    "greatwall": "Great Wall",
    "zulgurub": "Zul'Gurub",
    "zuldrak": "Zul'Drak",
    "twilightshammer": "Twilight's Hammer",
    "azrclassicalelfruin": "Ancient Elven Ruins",
    "wildelves": "Wild Elves",
    "moonguard": "Moon Guard",
    "pvp": "PvP",
    "townhall": "Town Hall",
    "guardtower": "Guard Tower",
    "magetower": "Mage Tower",
    "lumbermill": "Lumber Mill",
    "nightelf": "Night Elf",
    "bloodelf": "Blood Elf",
    "kultiras": "Kul Tiras",
    "bootybay": "Booty Bay",
    "thunderbluff": "Thunder Bluff",
    "gnomeragon": "Gnomeregan",
    "monestary": "Monastery",
    "ogrimmar": "Orgrimmar",
    "karazahn": "Karazhan",
    "lod": "LOD",
}

# Split joined names only when all components are known. Avoid substring
# guesses such as "inn" inside "spinning".
JOINED = re.compile(
    "|".join(sorted((k for k in WORDS if len(k) >= 3), key=len, reverse=True))
)


def area_keys():
    # Internal names are hints, not localized names. Avoid ambiguous matches.
    for pos in positions(1353545):
        for _, key, name in rows(1353545, 0x9995B797, {}, strings=(0, 1), position=pos):
            if (
                HAN.search(name)
                and valid_name(name)
                and re.fullmatch("[A-Za-z]{5,}", key)
            ):
                title = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", key)
                yield key.casefold(), (name, title)


def describe(path, places):
    stem = path.rsplit("/", 1)[-1][:-4]
    stem = re.sub(r"^\d+[a-z]{2,4}_", "", stem)
    tokens = []
    for word in re.findall("[a-z]+|[0-9]+", stem):
        if word in places and word not in WORDS:
            tokens.append(word)
            continue
        parts = JOINED.findall(word) if word not in WORDS else []
        if (
            len(word) > 4
            and word.endswith(("a", "b", "c", "d"))
            and "".join(parts) == word[:-1]
        ):
            parts.append(word[-1])
        tokens.extend(parts if "".join(parts) == word else [word])
    en = " ".join(
        ENGLISH.get(w)
        or (places[w][1] if w in places and w not in WORDS else w.capitalize())
        for w in tokens
    )
    if not any(w in WORDS or w in places for w in tokens):
        return "", en
    zh = " ".join(
        WORDS.get(w)
        or (
            places[w][0] if w in places else w.upper() if len(w) < 4 else w.capitalize()
        )
        for w in tokens
    )
    zh = re.sub(r"(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])", "", zh)
    return zh, en


def locations():
    """WMOAreaTable.RootID is a WMO ID, never a FileDataID."""
    fid = 1355528
    fields = {1: (5, 0), 2: (1, 0), 3: (1, 0), 4: (5, 0)}
    for position in positions(fid):
        for _, root, instance, group, name in rows(
            fid, 0xC5A7B977, fields, strings=(0,), position=position
        ):
            if valid_name(name) and "hackathon" not in name.casefold():
                yield root, instance == 0 and group == 0x3FFFF, name.strip()


def positions(fid):
    pos = index.locate(fid)
    yield pos
    try:
        other = index.locate(
            fid, "enUS" if index.locale == "zhCN" else "zhCN", fallback=False
        )
    except KeyError:
        return
    if other != pos:
        yield other


def object_names():
    display = dict(rows(1266277, 0x16D1DD61, {1: (5, 0)}))
    for pos in positions(841620):
        for _, key, name in rows(
            841620, 0x44BD453C, {3: (5, 0), 5: (5, 0)}, strings=(0,), position=pos
        ):
            if key in display and valid_name(name):
                yield display[key], name.strip()


def wmo_links(catalog, roots, wanted):
    # WMOMinimapTexture's relationship points to the WMO ID. A minimap tile
    # shares the full virtual path stem of its root, even across expansions.
    known = set()
    for _, tile, root in rows(1323241, 0x01230A50, {3: (5, 0)}, parent=True):
        if root in known or root not in wanted:
            continue
        path = catalog.name(tile)
        if not path.startswith("world/minimaps/wmo/"):
            continue
        key = MINIMAP.sub(".wmo", path.replace("world/minimaps/", "world/", 1))
        if key in roots:
            known.add(root)
            yield root, roots[key]


class WmoNames:
    def __init__(self, catalog):
        self.roots = {
            path: fid for fid, path in PATHS.items() if catalog.name(fid) == path
        }
        for fid, path in catalog.matches(".wmo"):
            if path.endswith(".wmo") and not GROUP.search(path):
                self.roots[path] = fid
        by_id = defaultdict(dict)
        for root, primary, name in optional(locations):
            by_id[root][name] = primary or by_id[root].get(name, False)
        links = {52: 106848, 53: 106851, 139: 106907, 500: 108483, 5813: 331158}
        if catalog.has_list:
            links.update(optional(lambda: wmo_links(catalog, self.roots, by_id)))
        areas = defaultdict(dict)
        for root, fid in links.items():
            areas[fid].update(by_id.get(root, {}))
        for fid, name in optional(object_names):
            areas[fid].setdefault(name, False)
        keys = {}
        for key, pair in optional(area_keys):
            if keys.setdefault(key, pair) != pair:
                keys[key] = None
        places = {k: v for k, v in keys.items() if v}
        self.names = {}
        self.search = []
        for path, fid in self.roots.items():
            zh, en = describe(path, places)
            aliases = areas.get(fid, {})
            source = "path"
            if fid in STARTERS and path == PATHS[fid]:
                _, zh, en = STARTERS[fid]
                source = "alias"
            else:
                for name, primary in aliases.items():
                    if primary:
                        if HAN.search(name):
                            zh = name
                        else:
                            en = name
                        source = "area"
            names = tuple(
                dict.fromkeys(s for s in (zh, en, *EXTRA.get(fid, ()), *aliases) if s)
            )
            if not names:
                continue
            self.names[fid] = (zh, en, source, names)
            self.search.append(
                (fid, path, (" ".join(names) + " " + path).casefold().replace("’", "'"))
            )

    def lookup(self, fid, path):
        if fid in self.names:
            return self.names[fid]
        root = self.roots.get(GROUP.sub(".wmo", path))
        return self.names.get(root)

    def matches(self, terms):
        words = [t.replace("’", "'") for t in terms]
        if not words:
            for fid, path, _ in self.search:
                yield fid, path, None
            return
        # A city can contain many named rooms. Rank a building's own name
        # ahead of sites that mention it only in their list of subareas.
        query = " ".join(words)
        ranked = ([], [], [])
        for fid, path, text in self.search:
            if not all(w in text for w in words):
                continue
            zh, en, _, names = self.names[fid]
            title = (zh + " " + en).casefold().replace("’", "'")
            if query in (zh.casefold(), en.casefold(), path.rsplit("/", 1)[-1]):
                ranked[0].append((fid, path, None))
            elif all(w in title or w in path for w in words):
                ranked[1].append((fid, path, None))
            else:
                alias = next(
                    (
                        n
                        for n in names
                        if all(
                            w in n.casefold().replace("’", "'") or w in path
                            for w in words
                        )
                    ),
                    None,
                )
                ranked[2].append((fid, path, alias))
        for group in ranked:
            yield from group
