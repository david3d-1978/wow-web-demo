"""Wearable templates for the demo. Item IDs and CASC FileDataIDs are separate."""

SLOTS = ("head", "shoulder", "chest", "wrist", "hands", "waist", "legs", "feet")
# role, prefix, material, names, icons, visible helm and shoulders
OUTFITS = [
    (
        "mage",
        "cloth",
        "布甲",
        "学徒兜帽 学徒衬肩 学徒外衣 学徒护腕 学徒手套 学徒束带 学徒长裤 学徒软鞋",
        (133069, 135032, 132642, 132606, 132939, 132493, 134586, 132539),
        (137584, 137597, 143594, 143295, 144095),
    ),
    (
        "mage",
        "silk",
        "布甲",
        "咒术师头巾 咒术师护肩 咒术师外衣 咒术师护腕 咒术师手套 咒术师束带 咒术师长裤 咒术师便鞋",
        (133070, 135033, 132643, 132607, 132940, 132494, 134587, 132540),
        (137584, 137617, 143594, 143295, 144100),
    ),
    (
        "archer",
        "leather",
        "皮甲",
        "斥候皮帽 斥候护肩 斥候皮衣 斥候护腕 斥候手套 斥候腰带 斥候护腿 斥候皮靴",
        (133069, 135033, 132716, 132608, 132944, 132504, 134590, 132543),
        (138148, 138159, 143436, 143132, 143651),
    ),
    (
        "archer",
        "ranger",
        "皮甲",
        "游侠皮帽 游侠护肩 游侠皮衣 游侠护腕 游侠手套 游侠腰带 游侠护腿 游侠长靴",
        (133070, 135034, 132717, 132609, 132945, 132505, 134591, 132544),
        (138148, 138160, 143436, 143132, 143652),
    ),
    (
        "mage",
        "arcanist",
        "布甲",
        "奥术师头冠 奥术师衬肩 奥术师长袍 奥术师护腕 奥术师手套 奥术师腰带 奥术师护腿 奥术师便鞋",
        (133115, 135033, 132667, 132609, 132940, 132504, 134589, 132539),
        (141959, 141973, 143625, 143326, 144235),
    ),
    (
        "archer",
        "giant",
        "锁甲",
        "巨人追猎者头盔 巨人追猎者肩饰 巨人追猎者胸甲 巨人追猎者护腕 巨人追猎者手套 巨人追猎者腰带 巨人追猎者护腿 巨人追猎者长靴",
        (133070, 135036, 132625, 132606, 132944, 132498, 134664, 132590),
        (139630, 139620, 143516, 143213, 143901),
    ),
]
SETS = {
    "arcanist": (201, (16795, 16797, 16798, 16799, 16801, 16802, 16796, 16800)),
    "giant": (206, (16846, 16848, 16845, 16850, 16852, 16851, 16847, 16849)),
}
# key, title, type, quality, weapon power, primary stat, spell power, model, texture
WEAPONS = [
    ("sparkWand", "星火魔杖", "wand", 2, 10, 3, 3, 148695, 148697),
    ("emberStaff", "赤焰法杖", "staff", 3, 13, 5, 5, 147538, 147541),
    ("frostStaff", "寒霜之杖", "staff", 4, 19, 7, 9, 147534, 147536),
    ("cookieWand", "曲奇的搅汤棒", "wand", 3, 18, 7, 8, 148699, 148704),
    ("corsairStaff", "海盗法师之杖", "staff", 3, 22, 9, 11, 147538, 147539),
    ("defiasWand", "暗影魔杖", "wand", 4, 23, 10, 13, 148706, 148705),
    ("hunterBow", "林地长弓", "bow", 2, 14, 5, 0, 145097, 145099),
    ("lightCrossbow", "精制轻弩", "crossbow", 3, 17, 6, 0, 145170, 145171),
    ("frostBow", "寒霜之弓", "bow", 4, 23, 9, 0, 145101, 145102),
    ("deckBow", "水手强弓", "bow", 3, 24, 9, 0, 145101, 145103),
    ("smiteCrossbow", "重拳的手弩", "crossbow", 3, 25, 10, 0, 145173, 145174),
    ("defiasCrossbow", "兄弟会重弩", "crossbow", 4, 29, 12, 0, 145183, 145182),
]
ICONS = {"wand": 135463, "staff": 135139, "crossbow": 135530, "bow": 135495}


def mounts():
    for _, prefix, _, _, _, (helm, skin, right, left, tex) in OUTFITS:
        yield (11, helm, skin, 1, prefix + "Head")
        yield (5, right, tex, 1, prefix + "Shoulder")
        yield (6, left, tex, 1, prefix + "Shoulder")
    for key, _, kind, _, _, _, _, model, tex in WEAPONS:
        yield (2 if kind == "bow" else 1, model, tex, 1, key)


def add_items(items):
    for key, title, kind, quality, attack, primary, power, _, _ in WEAPONS:
        mage = kind in ("staff", "wand")
        items[key] = dict(
            title=title,
            slot="main",
            weapon=kind,
            hands=1 if kind == "wand" else 2,
            role="mage" if mage else "archer",
            icon=ICONS[kind] + (quality == 4),
            quality=quality,
            attack=attack,
            armor=0,
            hp=0,
            intellect=primary if mage else 0,
            agility=0 if mage else primary,
            spellPower=power,
        )
    items["cookieWand"]["itemId"] = 5198
    items["apprenticeStaff"].update(role="mage", intellect=1, spellPower=1)
    items["shortBow"].update(role="archer", agility=1)
    sets = {}
    for role, prefix, material, titles, icons, _ in OUTFITS:
        mage = role == "mage"
        tier = 3 if prefix in SETS else 2 if prefix in ("silk", "ranger") else 1
        for i, (slot, title, icon) in enumerate(
            zip(SLOTS, titles.split(), icons, strict=True)
        ):
            key = prefix + slot.title()
            item = items[key] = dict(
                title=title,
                slot=slot,
                icon=icon,
                role=role,
                material=material,
                quality=(1, 3, 4)[tier - 1],
                attack=0,
                armor=round(
                    (4, 3, 7, 2, 3, 2, 6, 3)[i] * tier * (0.65 if mage else 1.15)
                ),
                hp=(1, 2, 4)[tier - 1] * (3 if i in (2, 6) else 2),
                intellect=tier if mage else 0,
                agility=0 if mage else tier,
                spellPower=tier - 1 if mage else 0,
            )
            if prefix in SETS:
                set_id, ids = SETS[prefix]
                item.update(itemId=ids[i], setId=set_id)
                sets.setdefault(role, []).append(key)
    return sets


# Upper arm, torso, abdomen, forearm, hand, thigh, calf, belt, boot, foot, wrist.
# Pairs have separate male and female cuts.
LAYERS = {
    "cloth": [
        151151,
        (162709, 162708),
        (160058, 160057),
        148743,
        153760,
        157365,
        154747,
        157371,
        (154744, 154743),
        (152649, 152648),
        148743,
    ],
    "silk": [
        151165,
        (162723, 162722),
        (160072, 160071),
        148747,
        153763,
        157377,
        154765,
        157371,
        (154763, 154762),
        (152657, 152656),
        148747,
    ],
    "leather": [
        151404,
        163137,
        160471,
        149010,
        153857,
        157637,
        155031,
        157635,
        155030,
        152770,
        149010,
    ],
    "ranger": [
        151413,
        (163151, 163150),
        (160485, 160484),
        149019,
        153866,
        157669,
        155058,
        157666,
        155055,
        152779,
        149019,
    ],
    "arcanist": [
        152572,
        (165138, 165137),
        (162445, 162444),
        150951,
        154665,
        159833,
        157156,
        159832,
        157155,
        153688,
        150950,
    ],
    "giant": [
        151915,
        (163969, 163968),
        (161290, 161289),
        149950,
        154277,
        158569,
        155983,
        158568,
        155982,
        153219,
        149949,
    ],
}


def add_layers(layers, texture):
    for prefix, files in LAYERS.items():
        for (slot, _, _, _, variants), fid in zip(
            layers, files[:3] + files[-1:] + files[3:-1], strict=True
        ):
            variants[prefix + slot.title()] = (
                [texture(f) for f in fid] if isinstance(fid, tuple) else texture(fid)
            )
    # The robe covers the leg textures when the long-skirt geoset is enabled.
    for y, fid in ((192, 159834), (320, 157157)):
        layers.append(["chest", 256, y, 128, {"arcanistChest": texture(fid)}])
