"""Small fixed-look actor packets for immersive WMO tours. No game state."""

import struct

from engine.assets import prepare as p
from engine.assets.equipment import MOUNTS
from engine.casc.archive import chunks, read
from engine.inspection.asset_preview import _packet, model_data

# M2, replaceable textures starting at slot 11, hand items.
LOOKS = {
    "host": (124490, (124491,), ()),
    "server": (124463, (124460,), ()),
    "patron": (124506, (124505,), ()),
    "traveler": (124468, (124470,), ()),
    "mage": (124448, (124449,), ("apprenticeStaff",)),
    "merchant": (124467, (124466,), ()),
    "guard": (124494, (124493,), ("militiaBlade", "shield")),
    "smith": (124482, (124484,), ("pick",)),
    "cat": (123162, (123166,), ()),
    "rat": (125576, (125575,), ()),
    "mountaineer": (123708, (123710,), ("forgeAxe", "forgeShield")),
    "dwarf": (123708, (123711,), ()),
    "gnome": (124198, (124200,), ()),
    "ram": (125531, (125537, 125538), ()),
    "guide": (p.LOOKS["nightElfMale"]["model"], (), ("apprenticeStaff",)),
    "goblin": (124224, (124223,), ()),
    "raptor": (125559, (125562,), ()),
    "ravager": (125559, (125565,), ()),
    "viper": (125851, (125848,), ()),
    "wind": (126452, (126455, 126461), ()),
    "ooze": (125957, (125962,), ()),
    "crocolisk": (123324, (123328,), ()),
    "miner": (124691, (124693,), ("pick",)),
    "bandit": (124553, (124557,), ("militiaBlade",)),
}
GEAR = {key: (slot, mid, tex, scale) for slot, mid, tex, scale, key in MOUNTS}
GEAR["forgeShield"] = (0, 142992, 142994, 1.0)
GEAR["forgeAxe"] = (1, 4885832, 4891730, 0.87)
GEAR["pick"] = (1, 144607, 144609, 0.8)


def resident_packet(db, kind):
    fid, textures, equipment = LOOKS[kind]
    with p.pack_lock:
        try:
            if fid in p.PLAYERS:
                parts = dict(chunks(read(fid), False))
                actor = model_data(db, fid, parts, {}, 0, walking=True)["actor"]
            else:
                actor = p.model(fid, dict(enumerate(textures, 11)), citizen=True)
            if equipment:
                sockets = actor.get("sockets")
                if not sockets:
                    m = dict(chunks(read(fid), False))["MD21"]
                    sockets = dict(
                        struct.unpack_from("<IH", m, p.u(m, 244) + 40 * i)
                        for i in range(p.u(m, 240))
                    )
                actor["gear"] = []
                for key in equipment:
                    slot, mid, tex, scale = GEAR[key]
                    if slot in sockets:
                        piece = p.model(mid, {2: tex}, equipment=True)
                        actor["gear"].append([sockets[slot], piece, scale, slot, key])
            return _packet(dict(actor=actor, model=fid, body=fid in p.PLAYERS))
        finally:
            p.blob.clear()
            p.textures.clear()
