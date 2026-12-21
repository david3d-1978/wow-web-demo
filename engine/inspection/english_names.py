"""Optional alternate public names for the browser, matched by table and row ID."""

from functools import lru_cache
import json
import re
from threading import Lock

from engine import ROOT
from engine.casc.archive import index
from .creature_skins import rows
from .localized import ERRORS, item_names
from engine.casc.locales import valid_name

# FileDataID, WDC5 layout, inline primary key (otherwise external), name column.
TABLES = {
    "Mount": (921760, 0xE4B71B79, 3, 0),
    "TransmogSet": (1376213, 0xC6875C71, 1, 0),
    "TransmogSetGroup": (1576116, 0xEDA13DE2, None, 0),
    "Map": (1349477, 0xD43AFAC3, None, 1),
    "JournalEncounter": (1301155, 0x81A3C769, 2, 0),
    "Creature": (841631, 0x6E14C900, None, 0),
    "ItemSparse": (1572924, None, None, None),
}
LARGE = {"Creature", "ItemSparse"}
_lock = Lock()


def records(table, position=None):
    fid, layout, primary, text = TABLES[table]
    if table == "ItemSparse":
        return item_names(position)
    columns = {} if primary is None else {primary: (5, 0)}
    return rows(fid, layout, columns, strings=(text,), position=position)


def supplement(version):
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)*", version):
        return {}
    file = ROOT / "locales" / f"enUS-{version}.json"
    try:
        if file.stat().st_size <= 16 << 20:
            data = json.loads(file.read_text(encoding="utf-8-sig"))
            if isinstance(data, dict):
                return data
    except (OSError, ValueError, RecursionError):
        pass
    return {}


def pairs(table, extra):
    names = {}
    if isinstance(extra, dict):
        for key, value in extra.items():
            if (
                key.isdecimal()
                and len(key) <= 10
                and isinstance(value, str)
                and 0 < len(value) <= 160
                and value.isprintable()
                and "|" not in value
            ):
                names[int(key)] = value.strip()
    try:
        fid = TABLES[table][0]
        pos = index.locate(
            fid, "enUS" if index.locale == "zhCN" else "zhCN", fallback=False
        )
        if pos == index.locate(fid):
            return
        names.update(
            (i, name.strip()) for i, name in records(table, pos) if name.strip()
        )
    except ERRORS:
        pass
    if names:
        for i, name in records(table):
            if names.get(i) and valid_name(name) and name.strip() != names[i]:
                yield name.strip(), names[i]


@lru_cache(maxsize=2)
def _labels(version, large, db):
    extra = supplement(version) if index.locale == "zhCN" else {}
    labels = {}
    for table in TABLES:
        if (table in LARGE) != large:
            continue
        try:
            for original, translated in pairs(table, extra.get(table)):
                # A display string shared by distinct entries may be ambiguous.
                if labels.setdefault(original, translated) != translated:
                    labels[original] = None
        except ERRORS:
            continue
    if db is not None and labels:
        return {
            n: labels[n]
            for _, group in db.localized.files.values()
            for n in group
            if labels.get(n)
        }
    return {k: v for k, v in labels.items() if v}


def labels(version, large=False, db=None):
    with _lock:
        return _labels(version, large, db)
