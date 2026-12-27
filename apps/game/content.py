"""Assemble the game world, actors, equipment and zone-specific packs."""

from collections import defaultdict
from functools import lru_cache
import json
import struct
import sys
import numpy as np
from PIL import Image

from engine.assets import prepare as conversion
from engine.inspection.world_population import game_index_ready
from engine.assets.prepare import (
    AVATARS,
    LOOKS,
    actor_skins,
    catalog,
    houses,
    model,
    objects,
    origin,
    outfit,
    pack,
    pack_lock,
    prop_colors,
    prop_models,
    props,
    save_image,
    seen,
    table,
    terrain,
    texture,
    textures,
    tile,
    tile_version,
    u,
    webp,
    wmo,
)
from engine.formats.blp import blp
from engine.assets.equipment import MOUNTS, SOUNDS, inventory_assets
from engine.formats.atlas import assemble, atlas_metadata, records
from engine.casc.archive import read, chunks, build
from apps.game import tier_sets
from engine.inspection import rides
from engine.assets import raid_sets

# CASC FileDataIDs only. The browser requests one track at a time.
MUSIC = {
    "forestDay": [53492, 53493, 53494],
    "forestNight": [53495, 53496, 53497, 53498],
    "stormwind": [53211, 53205, 53206, 53207, 53208],
    "inn": [53737, 53738, 53748, 53749, 53750, 53751],
    "westfallDay": [441848, 441849, 53680],
    "westfallNight": [441849, 441848, 53682],
    "tunnel": [53231, 53232],
    "deadmines": [53240, 53243, 53244, 53245, 53246],
}
AMBIENCE = {
    "forestDay": 539131,
    "forestNight": 539108,
    "cityDay": 537411,
    "cityNight": 537413,
    "westfallDay": 539006,
    "westfallNight": 539121,
    "inn": 537422,
    "cave": 537385,
    "deadmines": 539071,
    "rain": 538981,
    "storm": 538982,
    "thunder1": 656081,
    "thunder2": 656083,
    "thunder3": 656085,
}


def mine_surroundings():
    # Map 36's two central ADTs surround the ship. Bring their placement
    # into the interior WMO's coordinate frame instead of duplicating the hull.
    land = []
    for row, base in [(31, 780701), (32, 780706)]:
        land.append(terrain(33, row, [base, 0, 0, base + 3, 0], "mine"))
        objects(base + 1, 33, row)
    pivot = houses.pop(108483)[0]
    angle = np.deg2rad(-pivot[4])
    c, s = np.cos(angle), np.sin(angle)

    def local(loc):
        x, y, z = np.subtract(loc[:3], pivot[:3])
        return [
            5000 + c * x - s * y,
            5000 + s * x + c * y,
            z,
            loc[3],
            loc[4] - pivot[4],
            *loc[5:],
        ]

    # Outdoor torch, lantern and stalactite placements. Skip the distant
    # backdrop objects outside the playable rooms.
    for fid, locations in props.items():
        props[fid] = [local(p) for p in locations if abs(p[2] - pivot[2]) < 85]
    structures = {
        str(fid): wmo(dict(chunks(read(fid))), [local(p) for p in locations])
        for fid, locations in houses.items()
        if fid in (108538, 114107, 114109)
    }
    plans = []
    order = sorted(range(1, 13), key=str)
    for zone, first in [(291, 449591), (292, 449603)]:
        bounds = next(
            bounds
            for _, parent, (bounds, priority, map_id) in records(1957219, [2, 5, 6])
            if parent == zone and map_id == 36 and not priority
        )
        art = assemble(
            blp,
            (1002, 668),
            [(i // 4, i % 4, first + order.index(i + 1)) for i in range(12)],
        )
        plans.append([bounds, pack(np.frombuffer(webp(art, quality=91), "B"), "B")])
    return structures, dict(land=land, pivot=pivot, plans=plans)


def equip_player_items(actor, fid, only=None):
    """Trainers use the same M2 attachments and weapons as the player."""
    m = dict(chunks(read(fid), False))["MD21"]
    actor["gear"] = [
        [
            struct.unpack_from("<H", m, u(m, 244) + 40 * slot + 4)[0],
            model(mid, {2: skin}, True),
            scale,
            slot,
            item,
        ]
        for slot, mid, skin, scale, item in MOUNTS
        if only is None or item == only
    ]


def population(region):
    # Independent packs shared across the ADTs of each populated region.
    residents = [
        ("guard", 124494, 124493),
        ("citizen", 124468, 124470),
        ("noble", 124506, 124505),
        ("worker", 124490, 124492),
        ("mage", 124448, 124449),
        ("ranger", 124544, 124545),
        ("priest", 124485, 124488),
        ("smith", 124482, 124484),
        ("host", 124467, 124466),
        ("officer", 124540, 124542),
        ("warrior", 124547, 124549),
    ]
    if region == "westfall":
        residents = [
            r
            for r in residents
            if r[0]
            in ("guard", "officer", "warrior", "smith", "host", "worker", "noble")
        ]
    if region in ("deadmines", "kobolds"):
        residents = []
    actors = {
        name: model(fid, {11: skin}, citizen=True) for name, fid, skin in residents
    }

    def equip(name, fid, pieces):
        m = dict(chunks(read(fid), False))["MD21"]
        sockets = actors[name].pop("sockets", None) or dict(
            struct.unpack_from("<IH", m, u(m, 244) + 40 * i) for i in range(u(m, 240))
        )
        actors[name]["gear"] = [
            [sockets[slot], model(mid, {2: tex}, equipment=True), scale, slot, item]
            for slot, mid, tex, scale, item in pieces
            if slot in sockets
        ]

    for name, fid, _ in residents:
        if name in ("ranger", "mage"):
            equip_player_items(
                actors[name], fid, "shortBow" if name == "ranger" else "apprenticeStaff"
            )
        if name in ("guard", "officer", "warrior"):
            equip(
                name,
                fid,
                [
                    (0, 2180614, 2182668, 1.12, "kite"),
                    (1, 2180605, 2182691, 0.9, "sword"),
                ],
            )
    sounds = {}
    if region == "kobolds":
        # M2 attachment 1 follows the pick hand during work and attack.
        for name, skin in (("miner", 124693), ("foreman", 124692)):
            actors[name] = model(124691, {11: skin})
            equip(
                name,
                124691,
                [(1, 144607, 144609, 0.84 if name == "miner" else 1.0, "pick")],
            )
        for key, fid in dict(
            koboldAggro=553311,
            koboldWound=553313,
            koboldSwing=553319,
            koboldDeath=553318,
            koboldPick=569801,
            koboldPickB=569811,
        ).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
    if region in ("westfall", "deadmines"):
        actors["miner"] = model(124490, {11: 124491})
        equip("miner", 124490, [(1, 144607, 144609, 1.12, "pick")])
    if region == "westfall":
        for key, fid in dict(pickA=569801, pickB=569811, portal=597068).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
        actors["defias"] = model(124553, {11: 124556})
        equip(
            "defias",
            124553,
            [(slot, 146068, 146071, 1.12, "dagger") for slot in (1, 2)],
        )
        actors["harvest"] = model(124235, {11: 124240, 12: 124237})
        actors["riverpaw"] = model(124173, {11: 124174})
        equip("riverpaw", 124173, [(1, 146643, 146644, 1.05, "mace")])
        for kind, ids in {
            "defias": (540727, 540723, 540722),
            "harvest": (551618, 551629, 551623),
            "riverpaw": (550341, 550333, 550348),
        }.items():
            for event, fid in zip(("Aggro", "Swing", "Death"), ids):
                sounds[kind + event] = pack(np.frombuffer(read(fid), "B"), "B")
    if region == "deadmines":
        # This is the interior WMO. The Moonbrook hideout belongs to the
        # outdoor ADT. Translate the interior to an isolated coordinate space.
        structures, maps = mine_surroundings()
        root = dict(chunks(read(108483)))
        mine = wmo(root, [[5000, 5000, 0, 0, 0, 0, 1, 0]], collision=True)
        # Interactive doors are normally placed and advanced by the server.
        for fid in (197803, 197804):
            props.pop(fid, None)
        scenery = prop_models()
        # Game objects use the same packed bone clips as creatures. Placement,
        # collision and animation state belong to the current instance.
        for key, fid in dict(
            gate=197804, ironGate=197803, cannon=198082, powder=198173, chest=196976
        ).items():
            actors[key] = model(fid, {99: 0})
        actors["goblin"] = model(124224, {11: 124223})
        equip(
            "goblin",
            124224,
            [
                (1, 144416, 144417, 1, "axe"),
                (1, 147339, 147342, 0.77, "harpoon"),
                (1, 146643, 146644, 1.1, "maul"),
            ],
        )
        actors["parrot"] = model(125395, {11: 125403})
        actors["golem"] = model(124243, {99: 0})
        actors["cookie"] = model(125024, {11: 125038})
        equip("cookie", 125024, [(1, 146645, 146647, 1, "tenderizer")])
        actors["smite"] = model(968705, {1: 974717, 8: 976670, 6: 976670, 19: 976670})
        equip(
            "smite",
            968705,
            [
                (1, 144416, 144419, 1.55, "axe"),
                (2, 144416, 144418, 1.55, "second"),
                (1, 146737, 146736, 1.12, "hammer"),
            ],
        )
        actors["shredder"] = model(124225, {12: 124228, 13: 124231})
        actors["ogre"] = model(125263, {11: 125281})
        equip("ogre", 125263, [(1, 146643, 146644, 1.6, "maul")])
        for kind, skin in (
            ("pirate", 124557),
            ("blackguard", 124555),
            ("edwin", 124556),
        ):
            actors[kind] = model(124553, {11: skin})
            gear = [(1, 148120, 148124 if kind == "edwin" else 148122, 1.12, "cutlass")]
            if kind == "edwin":
                gear.append((2, 148120, 148123, 1.06, "saber"))
            elif kind == "blackguard":
                gear.append((2, 146068, 146071, 1.12, "knife"))
            equip(kind, 124553, gear)
        for kind, ids in {
            "parrot": (558085, 558088, 558091),
            "golem": (551618, 551629, 551623),
            "goblin": (550748, 550752, 550762),
            "cookie": (555997, 556003, 555995),
            "smite": (542892, 542889, 542895),
            "rogue": (540727, 540723, 540722),
            "shredder": (550823, 550821, 550829),
            "ogre": (557656, 557659, 557653),
        }.items():
            for event, fid in zip(("Aggro", "Swing", "Death"), ids):
                sounds[kind + event] = pack(np.frombuffer(read(fid), "B"), "B")
        for key, fid in dict(
            edwinAggro=547946,
            edwin75=547945,
            edwin50=547944,
            edwin25=547947,
            edwinSlay=547943,
            mineDoor=566593,
            gateOpen=565718,
            gateBlast=566475,
            cannonFire=566101,
            alarm=555866,
            alarm2=555865,
            axes=555864,
            hammer=555867,
            ogreCall=559125,
            whistle=566431,
        ).items():
            sounds[key] = pack(np.frombuffer(read(fid), "B"), "B")
        return dict(
            actors=actors,
            sounds=sounds,
            buildings={"mine": mine, **structures},
            props=scenery,
            interior=maps,
            spells={
                name: model(fid, spell=True)
                for name, fid in dict(
                    blast=165744, acid=165533, slag=165537, chill=165535, venom=166643
                ).items()
            },
            bridge=texture(127283, opaque=True),
            textures=list(textures),
        )
    return dict(actors=actors, textures=list(textures), sounds=sounds)


@lru_cache(maxsize=1)
def airways():
    # TaxiNodes, TaxiPath and TaxiPathNode from this build. Return flights
    # have their own curves and DB2 rows need not be in sequence order.
    nodes = {
        key: dict(name=name, position=(np.array(pos) - origin).tolist())
        for _, _, (name, pos, key) in records(1068100, [0, 1, 4])
        if key in (582, 2, 4)
    }
    paths = {
        key: (start, end, price)
        for _, _, (key, start, end, price) in records(1067802, [0, 1, 2, 3])
        if {start, end} in ({582, 2}, {2, 4})
    }
    samples = defaultdict(list)
    for _, key, (pos, order) in records(1000437, [0, 3]):
        if key in paths:
            samples[key].append((order, (np.array(pos) - origin).tolist()))
    for key, (start, end, price) in paths.items():
        if len(samples[key]) < 2:
            raise ValueError("Incomplete gryphon route")
        route = dict(
            path=key,
            to=end,
            price=price or 10000,
            points=[p for _, p in sorted(samples[key])],
        )
        if start == 2 and end == 4:
            nodes[start]["westfall"] = route
        else:
            nodes[start].update(route)
    return nodes


def dress_avatar(hero, fid, helms=None):
    human = dict(chunks(read(fid), False))["MD21"]
    sockets = hero.get("sockets") or dict(
        struct.unpack_from("<IH", human, u(human, 244) + 40 * i)
        for i in range(u(human, 240))
    )
    hero["sockets"] = {
        slot: sockets[slot] for slot in (0, 1, 2, 5, 6, 11, 12, 53) if slot in sockets
    }
    hero["leftHand"] = sockets[2]
    # Only helmets have race-specific geometry. Share weapons and shoulders in the browser.
    if helms:
        hero["helms"] = {
            item: model(helms[str(mid)], {2: skin}, True)
            for slot, mid, skin, _, item in MOUNTS
            if slot == 11
        }
    elif fid == 119940:
        equip_player_items(hero, fid)
    else:
        hero["helms"] = {}
        for slot, mid, skin, _, item in MOUNTS:
            if slot != 11:
                continue
            offset = (
                1 if fid == 119563 else (8 if mid == 139630 else 10) + (fid == 1839709)
            )
            hero["helms"][item] = model(mid - offset, {2: skin}, True)
    # Ignore missing key bones. -1 is also every root's parent.
    keys = hero.pop("fingerKeys", None)
    fingers = {int(i) for i in (keys or table(human, 52, "h")[8:18]) if i >= 0}
    for i, bone in enumerate(hero["bones"]):
        if bone[0] in fingers:
            fingers.add(i)
    grip = [track for track in hero["clips"][15][1] if track[0] in fingers]
    for clip in hero["clips"].values():
        clip[1] = [track for track in clip[1] if track[0] not in fingers] + grip


def appearance_pack(key):
    spec = LOOKS[key]
    fid = spec["model"]
    hero = model(fid, {1: spec["skin"][0], 2: 137367, 6: spec["hair"][0]}, custom=True)
    hero.update(female=key.endswith("Female"), custom=key)
    dress_avatar(hero, fid, spec["helm"])
    hair = [texture(f) for f in spec["hair"]]
    return dict(actor=hero, textures=list(textures), hair=hair)


def shared():
    for key, fid in {
        "races": 131152,
        "dice": 131147,
        "sex": 131149,
        "factions": 131148,
        "rotate": 131156,
    }.items():
        save_image(blp(fid), key + ".webp", lossless=True)
    for key in AVATARS:
        outfit(key)
    actors = {k: model(*v) for k, v in actor_skins().items()}
    actors["billy"] = model(124495, {11: 124499}, citizen=True)
    actors["bernice"] = model(124452, {11: 124454}, citizen=True)
    equip_player_items(actors["mageCoach"], 124448, "apprenticeStaff")
    equip_player_items(actors["ranger"], 124544, "shortBow")
    frame = assemble(
        blp,
        (350, 440),
        [(0, 0, 137041), (0, 1, 137042), (1, 0, 137039), (1, 1, 137040)],
    )
    save_image(frame, "flight-frame.webp", lossless=True)
    save_image(blp(236409), "ui236409.webp", lossless=True)
    for name, fid in (("here", 137037), ("there", 137033), ("ring", 137034)):
        save_image(blp(fid), "flight-" + name + ".webp", lossless=True)
    for key, fid in [("offer", 130731), ("progress", 130735), ("turnin", 130738)]:
        actors[key] = model(fid, spell=True)
    frame = Image.new("RGBA", (384, 456))
    for i, fid in enumerate([136789, 136790, 136784, 136786]):
        frame.paste(blp(fid), (256 * (i % 2), 256 * (i // 2)))
    save_image(frame, "quest-frame.webp", lossless=True)
    for name, parts in (
        ("trainer", [130970, 130971, 130962, 130963]),
        ("spellbook", [136839, 136840, 136836, 136837]),
    ):
        frame = Image.new("RGBA", (384, 512))
        for i, fid in enumerate(parts):
            frame.paste(blp(fid), (256 * (i % 2), 256 * (i // 2)))
        save_image(frame, f"{name}.webp", lossless=True)
    for tree, first in (
        ("arms", 136981),
        ("fury", 136985),
        ("protection", 136989),
        ("sorcery", 136900),
        ("flame", 136904),
        ("frost", 136908),
        ("beasts", 136888),
        ("marks", 136892),
        ("survival", 136896),
    ):
        panel = Image.new("RGBA", (300, 331))
        for i, offset in enumerate((2, 3, 0, 1)):
            panel.paste(blp(first + offset), (256 * (i % 2), 256 * (i // 2)))
        save_image(panel, f"tree-{tree}.webp", lossless=True)
    save_image(blp(130813).crop((3, 27, 29, 59)), "talent.webp", lossless=True)
    save_image(blp(530420).crop((0, 0, 300, 336)), "parchment.webp", lossless=True)
    save_image(blp(130828).crop((1, 1, 79, 22)), "quest-button.webp", lossless=True)
    for fid in (
        132048,
        132049,
        365195,
        136783,
        136797,
        386851,
        386852,
        133288,
        133750,
        133848,
        133952,
    ):
        save_image(blp(fid), f"ui{fid}.webp", lossless=True)
    equipment = inventory_assets(blp, texture, save_image)
    equipment["raidSets"] = tier_sets.SETS
    save_image(blp(136514), "ui136514.webp", lossless=True)
    for key, (fid, _, _, _, hair, style) in AVATARS.items():
        hero = actors[key] = model(fid, {1: key, 2: 137367, 6: hair})
        hero.update(bodyKey=key, style=style, female=key.endswith("Female"))
        dress_avatar(hero, fid)
    spells = {
        name: model(fid, spell=True)
        for name, fid in {
            "emberBolt": 166128,
            "iceBolt": 166214,
            "arcaneBurst": 165578,
            "arrowShot": 198642,
            "arrowLeft": 198642,
            "arrowRight": 198642,
            "preFire": 166121,
            "preIce": 166379,
            "evocation": 166734,
            "fireBlast": 166131,
            "frostNova": 166210,
            "explosion": 165576,
            "arcanePower": 165589,
            "pyroblast": 166674,
            "iceBarrier": 166388,
            "serpent": 166648,
            "arcaneShot": 165592,
            "callWolf": 165668,
            "chimera": 165791,
            "chimeraHit": 165790,
            "explosive": 240890,
            "explosiveHit": 240889,
            "iceHit": 166389,
            "charge": 1109884,
            "impact": 1109883,
            "strike": 166986,
            "sunder": 166996,
            "thunder": 167120,
            "block": 1336619,
            "level": 166464,
            "learn": 166457,
            "execute": 1274645,
            "rend": 1373313,
            "overpower": 1373322,
            "shout": 1138011,
            "mortal": 1139033,
            "bloodthirst": 1275311,
            "shieldSlam": 1257351,
        }.items()
    }
    for icon, fid in {
        "mendPet": 132179,
        "bayHorse": 132261,
        "gryphon": 132239,
        "firehawk_mount": 526578,
        "swiftHorse": 852890,
        "mage": 626001,
        "warrior": 626008,
        "archer": 626000,
        "fireball": 135808,
        "missile": 135731,
        "autoShot": 132208,
        "fireBlast": 135807,
        "frostNova": 135848,
        "explosion": 136116,
        "evocation": 136075,
        "mind": 135932,
        "clarity": 136170,
        "resonance": 136096,
        "meditation": 135738,
        "arcanePower": 136048,
        "kindling": 135812,
        "ignite": 135818,
        "scorch": 135810,
        "molten": 135820,
        "pyroblast": 135826,
        "shards": 135855,
        "permafrost": 135837,
        "coldSnap": 135865,
        "iceArmor": 135843,
        "iceBarrier": 135850,
        "serpent": 132272,
        "multiShot": 132330,
        "arcaneShot": 132218,
        "callWolf": 132161,
        "bond": 132203,
        "endurance": 132165,
        "frenzy": 132158,
        "pack": 132164,
        "wrath": 132166,
        "lethal": 132169,
        "hawk": 132222,
        "barrage": 132205,
        "quiver": 132204,
        "chimera": 236176,
        "venom": 132211,
        "instinct": 132214,
        "trap": 132159,
        "survivor": 132160,
        "explosive": 236178,
        "frostbolt": 135846,
        "arcane": 135735,
        "aimed": 132157,
        "quick": 132204,
        "pin": 132213,
        "attack": 135274,
        "arrows": 136961,
        "talentRank": 136960,
        "mortal": 132355,
        "bloodthirst": 136012,
        "shieldSlam": 132357,
        "mastery": 132367,
        "rush": 132337,
        "impale": 132282,
        "wounds": 132364,
        "cruelty": 132352,
        "anger": 132344,
        "flurry": 132347,
        "finisher": 135358,
        "toughness": 132341,
        "vitality": 236313,
        "bulwark": 132360,
        "storm": 136105,
        "book": 136830,
        "execute": 135358,
        "rend": 132155,
        "overpower": 132223,
        "shout": 132333,
        "charge": 132337,
        "strike": 132282,
        "sunder": 132363,
        "thunder": 136105,
        "block": 132110,
    }.items():
        save_image(blp(fid), f"{icon}.webp", lossless=True)
    sounds = {}
    sound_ids = {}
    for name, fid in {
        **rides.MOUNT_SOUNDS,
        "falconer": 552149,
        "guard": 552219,
        "guardAlt": 552229,
        "townswoman": 552141,
        "townsman": 552210,
        "billy": 552170,
        "baker": 552204,
        "stable": 552211,
        "greatsword": 567899,
        "greataxe": 567661,
        "maul": 567833,
        "polearm": 567895,
        "axe": 567621,
        "mace": 567776,
        "staff": 567788,
        "parry1": 567843,
        "parry2": 567849,
        "bow": 567674,
        "fireball": 568461,
        "preFire": 568462,
        "preIce": 568220,
        "fireBlast": 569449,
        "frostNova": 569378,
        "explosion": 568678,
        "evocation": 568713,
        "arcanePower": 568844,
        "pyroblast": 568461,
        "iceBarrier": 569310,
        "serpent": 568950,
        "arcaneShot": 569631,
        "callWolf": 569105,
        "wrath": 569109,
        "chimera": 568867,
        "explosive": 568782,
        "explosiveHit": 568651,
        "frostbolt": 568421,
        "arcane": 568471,
        "sword": 567880,
        "talentsOpen": 567412,
        "talentsClose": 567424,
        "talentPick": 1489468,
        "respec": 598283,
        "mortal": 1093783,
        "bloodthirst": 1276021,
        "shieldSlam": 1318269,
        "charge": 1093773,
        "impact": 1093778,
        "strike": 569694,
        "block": 567863,
        "thunder": 569222,
        "merchant": 552133,
        "farmer": 552187,
        "captain": 552211,
        "trainer": 552213,
        "warden": 552119,
        "learn": 1133996,
        "bookOpen": 567440,
        "bookClose": 567496,
        "pickupSkill": 567489,
        "placeSkill": 567524,
        "execute": 567983,
        "rend": 568003,
        "overpower": 568664,
        "shout": 568028,
        "roar": 1343322,
        "accept": 567400,
        "objective": 567516,
        "complete": 567439,
        "level": 567431,
        "journalOpen": 567504,
        "journalClose": 567508,
        **SOUNDS,
    }.items():
        ogg = read(fid)
        assert ogg.startswith(b"OggS")
        sounds[name] = pack(np.frombuffer(ogg, "B"), "B")
        sound_ids[name] = fid
    info = dict(
        airways=airways(),
        worldIndex=game_index_ready(),
        soundIDs=sound_ids,
        ambientIDs=AMBIENCE,
        equipment=equipment,
        spells=spells,
        sounds=sounds,
        build=build,
        tileVersion=tile_version,
        atlas=atlas_metadata(),
        palettes={key: spec["swatches"] for key, spec in LOOKS.items()},
        tiles=list(catalog()),
        music=MUSIC,
        actors=actors,
        textures=list(textures),
    )
    return info


def bundle(coords=None):
    """Serialize one complete generation; never split a JSON/bin pair across builds."""
    with pack_lock:
        try:
            if coords is None:
                name = "world"
                info = shared()
            elif isinstance(coords, str) and coords in LOOKS:
                name = "avatar-" + coords
                info = appearance_pack(coords)
            elif isinstance(coords, str) and coords.startswith("ride-"):
                name = coords
                item = rides.actor(rides.mounts()[name])
                info = dict(actors={name: item}, sounds={}, textures=list(textures))
            elif coords == "firehawk_mount":
                name = coords
                bird = model(514089, {11: 512368, 12: 512371, 13: 512374})
                info = dict(actors={name: bird}, sounds={}, textures=list(textures))
            elif isinstance(coords, str) and coords.startswith("raid-"):
                name = coords
                _, key, body = name.split("-")
                info = raid_sets.outfit(int(key), body)
                info["textures"] = list(textures)
            elif coords in tier_sets.PACKS:
                name = coords
                info = tier_sets.outfit(name, model, texture)
                info["textures"] = list(textures)
            elif coords in ("stormwind", "westfall", "deadmines", "kobolds"):
                name = coords
                info = population(coords)
            else:
                name = f"tile-{tile_version}-{coords[0]}-{coords[1]}"
                info = tile(*coords)
            conversion.images[name + ".json"] = json.dumps(
                info, separators=(",", ":"), allow_nan=False
            ).encode()
            conversion.images[name + ".bin"] = conversion.blob
            return conversion.images, tuple(
                str(t) for t in textures if t not in AVATARS
            )
        finally:
            # No back-references from the converter to an evicted pack.
            conversion.blob = bytearray()
            conversion.images = {}
            for store in (textures, props, houses, prop_colors, seen):
                store.clear()


def main():
    samples = [None, (31, 49), (32, 49)] if len(sys.argv) == 1 else []
    if len(sys.argv) == 4 and sys.argv[1] == "--tile":
        samples = [(int(sys.argv[2]), int(sys.argv[3]))]
    if not samples:
        raise SystemExit("usage: python prepare.py [--tile COL ROW]")
    for coords in samples:
        files, keys = bundle(coords)
        print(
            coords or "world",
            sum(map(len, files.values())),
            "bytes in memory,",
            len(keys),
            "textures",
        )
        del files


if __name__ == "__main__":
    main()
