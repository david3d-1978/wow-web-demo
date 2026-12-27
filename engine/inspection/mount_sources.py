"""Localized Mount.SourceText. These are client hints, not live loot tables."""

from functools import lru_cache
import re

from engine.casc.archive import index
from engine.inspection.creature_skins import rows
from engine.inspection.mount_catalog import mount_records
from engine.inspection.localized import ERRORS, item_names

# SourceTypeEnum can still say vendor for a discontinued mount. Prefer
# explicit labels and keep secondary methods (e.g. event + vendor).
TYPES = {
    0: "drop",
    1: "quest",
    2: "vendor",
    3: "profession",
    5: "achievement",
    6: "event",
    8: "vendor",
    9: "shop",
    11: "trading",
}
LABELS = {
    "vendor": ("商人出售", "vendor"),
    "quest": ("任务", "世界任务", "要塞任务", "quest", "world quest", "mission"),
    "drop": ("掉落", "宝箱", "宝藏", "drop", "treasure", "chest"),
    "achievement": ("成就", "achievement"),
    "profession": ("专业技能", "profession"),
    "event": (
        "节日",
        "世界事件",
        "特殊事件",
        "事件",
        "公共事件",
        "event",
        "world event",
        "holiday",
    ),
    "pvp": ("pvp",),
    "shop": ("游戏商城", "in-game shop", "shop", "blizzard shop"),
    "trading": ("商栈", "trading post"),
    "retired": ("绝版", "no longer available", "unavailable"),
}
FIELDS = {label: code for code, labels in LABELS.items() for label in labels}
LINK = re.compile(r"\|H(item|currency):(\d+)[^|]*\|h(.*?)\|h", re.S)
ICON = re.compile(r"\|T([^|:]+)[^|]*\|t")
MONEY = {"ui-goldicon": "金", "ui-silvericon": "银", "ui-coppericon": "铜"}
# Older tooltips use only an icon, with no item/currency hyperlink.
TOKENS = {
    "achievement_bg_kill_on_mount": 103533,
    "achievement_noblegarden_chocolate_egg": 44791,
}


def parse_source(kind, source, currencies):
    def link(match):
        category, key, label = match.groups()
        if label and not ICON.search(label):
            return f" {label} "
        if category == "item":
            return f" 物品 #{key} "
        return " " + currencies.get(int(key), f"货币 #{key}") + " "

    def icon(match):
        file = re.split(r"[/\\]", match[1])[-1].lower().removesuffix(".blp")
        if file in MONEY:
            return " " + MONEY[file] + " "
        if file in TOKENS:
            return f" 物品 #{TOKENS[file]} "
        if file.startswith("pvpcurrency-honor-"):
            return " 荣誉 "
        return " 代币 "

    # Some records concatenate labels or prices without separators.
    source = re.sub(r"(\|h|\|t)[ \t]*(?=\d+[ \t]*\|[HT])", r"\1 + ", source)
    text = ICON.sub(icon, LINK.sub(link, source))
    text = re.sub(r"(?<!\|n)\|c[0-9A-Fa-f]{8}", "\n", text)
    text = re.sub(r"\|c[0-9A-Fa-f]{8}|\|r", "", text).replace("|n", "\n")
    text = "\n".join(
        re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()
    ).strip()
    text = re.sub(r"\n{3,}", "\n\n", text)
    types = []
    for line in text.splitlines():
        heading = re.split("[:：]", line, 1)[0]
        for label in heading.split("/"):
            code = FIELDS.get(label.strip().casefold())
            if code and code not in types:
                types.append(code)
    if not types:
        types.append(TYPES.get(kind, "other") if text else "unknown")
    return {"types": types, "text": text}


def sources(locale=None):
    def position(fid):
        return index.locate(fid, locale, fallback=False) if locale else None

    try:
        currencies = dict(
            rows(1095531, 0xEBEAF439, {}, strings=(0,), position=position(1095531))
        )
    except ERRORS:
        currencies = {}
    try:
        return {
            key: parse_source(kind, source, currencies)
            for key, kind, source in rows(
                921760,
                0xE4B71B79,
                {3: (5, 0), 6: (3, 0)},
                strings=(1,),
                position=position(921760),
            )
        }
    except ERRORS:
        # Source metadata must not block preview or use of a saved mount.
        return {}


@lru_cache(maxsize=1)
def price_items():
    # Defer the large ItemSparse table until the first barter price is viewed.
    wanted = {
        int(i)
        for info in sources().values()
        for i in re.findall(r"物品 #(\d+)", info["text"])
    }
    try:
        return dict(item_names(wanted=wanted)) if wanted else {}
    except ERRORS:
        return {}


@lru_cache(maxsize=1)
def by_display():
    """Keep every Mount ID even when a skin has several distinct sources."""
    primary = sources()
    second = next(
        (
            lang
            for lang in index.locales
            if lang.startswith("en") != index.locale.startswith("en")
        ),
        None,
    )
    alternate = sources(second) if second else {}
    result = {}
    for key, display, name, *_ in mount_records():
        info = primary.get(key, {"types": ["unknown"], "text": ""})
        other = alternate.get(key, {}).get("text", "")
        zh, en = (
            (info["text"], other) if index.locale == "zhCN" else (other, info["text"])
        )
        result.setdefault(display, {})[key] = dict(
            id=key, name=name, types=info["types"], zh=zh, en=en
        )
    return result


def browser_sources(display):
    def expand(text):
        return re.sub(
            r"物品 #(\d+)", lambda m: price_items().get(int(m[1]), m[0]), text
        )

    return [
        dict(record, zh=expand(record["zh"]), en=expand(record["en"]))
        for record in by_display().get(display, {}).values()
    ]
