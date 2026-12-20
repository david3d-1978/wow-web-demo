"""Local demo item definitions. Values and drop tables are tuned for Elwynn."""

# id, title, slot, icon FileDataID, item quality, attack, armor, health
ITEMS = [
    ("frostmourne", "霜之哀伤", "main", 343637, 4, 26, 0, 15),
    ("ember", "赤钢长剑", "main", 135312, 2, 10, 0, 2),
    ("buckler", "赤铜圆盾", "off", 134954, 2, 0, 13, 5),
    ("ruby", "赤钢肩铠", "shoulder", 135051, 3, 3, 9, 4),
    ("sentinel", "巡林者长剑", "main", 135302, 3, 16, 0, 3),
    ("keeper", "麦田守望者", "off", 134956, 3, 1, 19, 8),
    ("leaf", "艾尔文斗篷", "back", 133769, 3, 2, 4, 7),
    ("helm", "暴风城卫兵盔", "head", 133122, 2, 0, 6, 6),
    ("crown", "雄狮战盔", "head", 133127, 3, 2, 9, 9),
    ("mantle", "联盟锁甲护肩", "shoulder", 135082, 1, 1, 4, 2),
    ("pauldrons", "骑士板甲肩铠", "shoulder", 135059, 3, 2, 8, 4),
    ("cape", "王国蓝披风", "back", 133768, 1, 0, 1, 2),
    ("crimson", "赤焰披风", "back", 133770, 2, 1, 2, 5),
    ("mail", "卫兵锁甲", "chest", 132626, 1, 0, 8, 6),
    ("plate", "精钢胸甲", "chest", 132737, 3, 1, 15, 10),
    ("gloves", "锁链手套", "hands", 132964, 1, 2, 2, 0),
    ("fists", "铸铁护手", "hands", 132962, 2, 4, 5, 2),
    ("belt", "卫兵束带", "waist", 132504, 1, 0, 2, 2),
    ("girdle", "铁扣腰带", "waist", 132522, 2, 1, 4, 5),
    ("pants", "锁甲护腿", "legs", 134690, 1, 0, 5, 4),
    ("greaves", "秘银腿铠", "legs", 134679, 3, 1, 9, 7),
    ("boots", "巡逻长靴", "feet", 132586, 1, 0, 3, 2),
    ("treads", "钢铸战靴", "feet", 132582, 2, 0, 6, 6),
    ("blade", "联盟长剑", "main", 135328, 1, 7, 0, 0),
    ("saber", "北郡军刀", "main", 135314, 3, 13, 0, 0),
    ("shield", "联盟纹章盾", "off", 134947, 1, 0, 9, 2),
    ("lion", "狮心壁垒", "off", 134951, 3, 0, 16, 6),
    ("barb", "残酷倒钩", "main", 135325, 3, 29, 0, 6),
    ("defiasCape", "兄弟会斗篷", "back", 133757, 3, 6, 6, 10),
    ("militiaBlade", "西部荒野军刀", "main", 135321, 3, 25, 2, 12),
]
# Set 209: item IDs are distinct from the model and texture FileDataIDs.
MIGHT = [
    ("mightHelm", 16866, "力量头盔", "head", 133077, 3, 18, 15),
    ("mightShoulders", 16868, "力量肩铠", "shoulder", 135046, 5, 16, 12),
    ("mightChest", 16865, "力量胸甲", "chest", 132751, 4, 24, 20),
    ("mightBracers", 16861, "力量护腕", "wrist", 132618, 2, 9, 8),
    ("mightGloves", 16863, "力量护手", "hands", 132944, 6, 11, 8),
    ("mightBelt", 16864, "力量腰带", "waist", 132498, 3, 10, 12),
    ("mightLegs", 16867, "力量腿铠", "legs", 134679, 4, 20, 16),
    ("mightBoots", 16862, "力量马靴", "feet", 132585, 3, 12, 10),
]
SLOTS = {
    "head": ("头部", 136516),
    "shoulder": ("肩部", 136526),
    "back": ("背部", 136521),
    "chest": ("胸部", 136512),
    "wrist": ("手腕", 136530),
    "main": ("主手", 136518),
    "hands": ("手部", 136515),
    "waist": ("腰部", 136529),
    "legs": ("腿部", 136517),
    "feet": ("脚部", 136513),
    "off": ("副手", 136524),
}
# M2 attachment, model, replacement texture, uniform scale, item
MOUNTS = [
    (1, 148120, 148124, 1.12, "barb"),
    (1, 147959, 147960, 1.12, "militiaBlade"),
    (1, 148362, 148361, 0.82, "frostmourne"),
    (1, 147955, 147958, 1.05, "ember"),
    (0, 143005, 143013, 1.08, "buckler"),
    (5, 143539, 143961, 1.14, "ruby"),
    (6, 143237, 143961, 1.14, "ruby"),
    (0, 143005, 143010, 1.05, "keeper"),
    (1, 147959, 147962, 1.12, "sentinel"),
    (5, 143512, 143893, 0.82, "mantle"),
    (6, 143209, 143893, 0.82, "mantle"),
    (5, 143539, 143962, 1.15, "pauldrons"),
    (6, 143237, 143962, 1.15, "pauldrons"),
    (0, 142989, 142988, 1.14, "shield"),
    (0, 142939, 142938, 1.15, "lion"),
    (1, 148070, 148071, 0.83, "blade"),
    (1, 298704, 298703, 0.86, "saber"),
    (11, 140326, 140314, 1, "helm"),
    (11, 140825, 140837, 1, "crown"),
    (11, 141050, 141061, 1, "mightHelm"),
    (5, 143583, 144066, 1, "mightShoulders"),
    (6, 143284, 144066, 1, "mightShoulders"),
]
# Classic 512x512 skin atlas, in draw order. Belt and boots overlap leg armor.
LAYERS = [
    ("chest", 0, 0, 128, 151696, 152001),
    ("chest", 256, 0, 128, 163636, 164124),
    ("chest", 256, 128, 64, 160961, 161444),
    ("hands", 0, 128, 128, 149570, 150125),
    ("hands", 0, 256, 64, 154124, 154359),
    ("legs", 256, 192, 128, 158216, 158768),
    ("legs", 256, 320, 128, 155631, 156177),
    ("waist", 256, 192, 128, 158215, 158767),
    ("feet", 256, 320, 128, 155630, 156176),
    ("feet", 256, 448, 64, 153059, 153301),
]
SOUNDS = {
    "marshal": 552119,
    "gnollAggro": 550341,
    "gnollSwing": 550350,
    "gnollDeath": 550348,
    "weapons": 552204,
    "armorer": 552119,
    "inn": 552146,
    "repair": 569820,
    "sell": 567428,
    "eat": 567525,
    "drink": 567492,
    "sheetOpen": 567507,
    "sheetClose": 567433,
    "bagOpen": 567461,
    "bagClose": 567512,
    "coins": 567413,
    "loot": 567517,
    "equip": 567569,
    "unequip": 567554,
    "cloth": 567571,
    "punch": 567927,
}

CONSUMABLES = [
    ("bread", "新鲜面包", 133964, "food", 35, 450),
    ("cheese", "熟透的奶酪", 133943, "food", 55, 800),
    ("ham", "烤野猪肉", 133972, "food", 90, 1350),
    ("tonic", "初级治疗药水", 134830, "heal", 40, 1800),
    ("potion", "治疗药水", 134832, "heal", 80, 3200),
    ("fury", "怒气药水", 134834, "rage", 45, 2400),
]


def inventory_assets(blp, texture, save_image):
    from PIL import Image

    items = {}
    for key, title, slot, icon, quality, attack, armor, hp in ITEMS:
        items[key] = dict(
            title=title,
            slot=slot,
            icon=icon,
            quality=quality,
            attack=attack,
            armor=armor,
            hp=hp,
        )
    items["barb"]["itemId"] = 5191
    items["defiasCape"]["itemId"] = 5193
    for key, title, icon, kind, amount, price in CONSUMABLES:
        items[key] = dict(
            title=title, icon=icon, quality=1, kind=kind, amount=amount, price=price
        )
    for key, item_id, title, slot, icon, attack, armor, hp in MIGHT:
        items[key] = dict(
            itemId=item_id,
            setId=209,
            title=title,
            slot=slot,
            icon=icon,
            quality=4,
            attack=attack,
            armor=armor,
            hp=hp,
        )
    frame = Image.new("RGBA", (350, 454))
    for i, fid in enumerate([136425, 136426, 136420, 136421]):
        frame.paste(blp(fid), (256 * (i % 2), 256 * (i // 2)))
    save_image(frame, "vendor.webp", lossless=True)
    for fid in (
        {item["icon"] for item in items.values()}
        | {s[1] for s in SLOTS.values()}
        | {
            130981,
            130832,
            133633,
            136496,
            136509,
            136531,
            130914,
            136417,
            136424,
            136423,
            132060,
            134163,
            131113,
        }
    ):
        save_image(blp(fid), f"ui{fid}.webp", lossless=True)
    background = Image.new("RGBA", (318, 332))
    for i in range(4):
        background.paste(blp(131093 + i), (256 * (i % 2), 256 * (i // 2)))
    save_image(background, "dressing.webp", quality=95)
    layers = []
    might_by_slot = {slot: key for key, _, _, slot, *_ in MIGHT}
    might_layers = [
        152211,
        164499,
        161814,
        150507,
        154547,
        159188,
        156598,
        159187,
        156597,
        153488,
    ]
    for (slot, x, y, height, a, b), third in zip(LAYERS, might_layers, strict=True):
        if slot == "hands" and y == 128:
            layers.append(["wrist", 0, 128, 128, {"mightBracers": texture(150506)}])
        variants = [i for i in items if items[i].get("slot") == slot]
        layers.append(
            [
                slot,
                x,
                y,
                height,
                {
                    variants[0]: texture(a),
                    variants[1]: texture(b),
                    might_by_slot[slot]: texture(third),
                },
            ]
        )
    return dict(
        items=items,
        might=[row[0] for row in MIGHT],
        slots=SLOTS,
        layers=layers,
        capes={
            "cape": texture(137367),
            "crimson": texture(137372),
            "leaf": texture(137368),
            "defiasCape": texture(137369),
        },
    )
