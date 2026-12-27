[简体中文](README.md) · **English**

# WoW Web Demo · Goldshire and CASC Asset Explorer

Explore the same local World of Warcraft installation in two ways. In **WowDemo**, start outside the inn in Goldshire, take on Hogger, fly to Stormwind or run the Deadmines solo. In **CASC Asset Explorer**, fly over the same town, click the inn and follow its model references to the textures on its walls.

Both apps run on your computer. They load models, maps, textures and sounds on demand from your own **World of Warcraft Retail** installation. You can run either app on its own or both at once. The WoW client can stay closed. Neither app connects to game servers or asks for Battle.net credentials.

**Looking for the English interface?** [Download Asset Explorer](#downloads) and follow the [Windows setup guide](#quick-start-on-windows). Asset Explorer has an English interface. WowDemo supports English client data, but its menus and quests are still in Chinese. The [first steps](#your-first-character) below include the Chinese button labels.

[Downloads](#downloads) · [Languages](#languages) · [Asset Explorer](#using-asset-explorer) · [Game controls](#game-controls) · [Quests](#goldshire-quests) · [Troubleshooting](#troubleshooting) · [Development](#development)

## Screenshots

The first row shows WowDemo. The next two rows show Asset Explorer in Chinese and English. Click any screenshot to open the full image.

<table>
  <tr>
    <td align="center" width="33%">
      <a href="docs/screenshots/game-character.jpg"><img src="docs/screenshots/game-character.jpg" alt="Customizing a female Night Elf Warrior in WowDemo" width="100%"></a><br>
      <strong>Character creation</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/game-goldshire.jpg"><img src="docs/screenshots/game-goldshire.jpg" alt="A Warrior riding a Fire Hawk above the inn in Goldshire" width="100%"></a><br>
      <strong>Flying over Goldshire</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/game-stormwind.jpg"><img src="docs/screenshots/game-stormwind.jpg" alt="A Warrior beside the canals of Stormwind" width="100%"></a><br>
      <strong>Stormwind canals</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="docs/screenshots/zh-mount.jpg"><img src="docs/screenshots/zh-mount.jpg" alt="A mounted Warrior on a Crimson Gladiator’s Drake in the Chinese interface" width="100%"></a><br>
      <strong>Crimson Gladiator’s Drake</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/zh-tier36.jpg"><img src="docs/screenshots/zh-tier36.jpg" alt="A male Human Warrior wearing Mythic Tier 36 in the Chinese fitting room" width="100%"></a><br>
      <strong>Human Warrior · Mythic T36</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/zh-assets.jpg"><img src="docs/screenshots/zh-assets.jpg" alt="Fire Hawk model, animations, textures and file references in the Chinese asset browser" width="100%"></a><br>
      <strong>Fire Hawk preview</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="docs/screenshots/en-mount.jpg"><img src="docs/screenshots/en-mount.jpg" alt="English mount preview with the drake2mountgladiator.m2 model hovering" width="100%"></a><br>
      <strong>Draconic Gladiator’s Drake</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/en-tier36.jpg"><img src="docs/screenshots/en-tier36.jpg" alt="English fitting room with a male human warrior in Mythic Tier 36 armor" width="100%"></a><br>
      <strong>Human Warrior · Mythic T36</strong>
    </td>
    <td align="center" width="33%">
      <a href="docs/screenshots/en-home.jpg"><img src="docs/screenshots/en-home.jpg" alt="English home page with Collections, Asset Browser and Maps" width="100%"></a><br>
      <strong>Asset Explorer</strong>
    </td>
  </tr>
</table>

## Downloads

**[Current source ZIP from main](https://github.com/david3d-1978/wow-web-demo/archive/refs/heads/main.zip)** includes both apps, support for English-only clients, the mount collection, the T1–T36 fitting room and the bilingual interface shown above. Extract it once and run setup from the folder containing `Setup.cmd`.

**v2026.12.27** brings the bilingual Asset Explorer, mount collection and armor fitting room to the standalone downloads. Search [weapons and shields](docs/weapons.md), try them on a mounted character and explore building interiors. WowDemo adds mount sources, bow animations, indoor lighting and spatial audio.

| App | Standalone download | Windows launcher | Local address |
| --- | --- | --- | --- |
| WowDemo | [wow-game.zip](https://github.com/david3d-1978/wow-web-demo/releases/latest/download/wow-game.zip) | `Play.cmd` | [Play on port 5188](http://127.0.0.1:5188/) |
| CASC Asset Explorer | [wow-asset-browser.zip](https://github.com/david3d-1978/wow-web-demo/releases/latest/download/wow-asset-browser.zip) | `Browse.cmd` | [Browse on port 5189](http://127.0.0.1:5189/) |

[Release notes and SHA-256 checksums](https://github.com/david3d-1978/wow-web-demo/releases/latest). If you choose the two standalone ZIPs, extract them into separate folders and run setup in each.

## Quick start on Windows

1. Install **Node.js 24 with npm** and **Python 3.12**. Open a new PowerShell window and check that `node --version`, `npm --version` and `python --version` work. Chrome is recommended.
2. Make sure you have a complete **WoW Retail** installation. Locate the folder containing both `.build.info` and `Data`. The installer also accepts the `_retail_` folder inside it.
3. Extract your chosen [ZIP](#downloads) to a writable folder. Double-click **`Setup.cmd`**. The first run needs internet access to install Python and Node dependencies.
4. When you see **请输入 WoW 安装目录** (“Enter your WoW installation folder”), paste the path, for example `C:\Games\World of Warcraft`, and press Enter. Wait for the local data check to finish. **已保存本机路径** means the path was saved.
5. Double-click **`Browse.cmd`** for Asset Explorer or **`Play.cmd`** for the game. Keep the service window open. If a tab does not open automatically, use the local address in the table above. Press **Ctrl+C** in the service window to stop it.

You can also pass the installation path directly to skip the prompt. Run these commands from the extracted folder in PowerShell.

```powershell
.\Setup.cmd "C:\Games\World of Warcraft"
.\Browse.cmd
```

To run WowDemo at the same time, open a second PowerShell window in the same folder and run `.\Play.cmd`.

## Languages

| Installed Retail text | Asset Explorer on first visit | Client-provided names in WowDemo |
| --- | --- | --- |
| English (`enUS` or `enGB`) | English | English |
| Simplified Chinese (`zhCN`) | Chinese | Chinese |
| Both | Chinese by default | Chinese by default, with alternate mount names available for search |

Use **English** or **中文** at the top right of any Asset Explorer page. The choice survives a refresh and syncs between tabs in the same browser at the same address. Different browsers, ports, `localhost` and `127.0.0.1` each remember their own preference. Switching languages keeps the current camera, animation and outfit.

The interface and the names supplied by the game are separate. With a single language installed, you can still switch the interface. Names without a translation keep their original spelling. A bilingual installation can supply both names for the same record. For example, 堕落火鹰 and Corrupted Fire Hawk refer to Mount ID `417` and display ID `38046`.

To prefer English data on a bilingual installation, set `WOW_LOCALE` before starting the service in that PowerShell window.

```powershell
$env:WOW_LOCALE = 'enUS'
npm run game
```

Use `npm run browser` for Asset Explorer. A saved interface preference takes precedence over the first-visit default. Restart the service after changing installed languages. Check the active language under `locale` in [browser status](http://127.0.0.1:5189/api/status) or [game statistics](http://127.0.0.1:5188/data/stats.json).

We tested both apps in Chrome on Windows with Simplified Chinese Retail build `12.1.7.71586`. The English and bilingual tests used in-memory sample name tables alongside real local assets. We have yet to test a full English installation directly. Other builds may use different file IDs or table layouts.

## Using Asset Explorer

Start `Browse.cmd` before opening these links. The [home page](http://127.0.0.1:5189/) has three entrances.

### Collections

Choose **Ride on map** in the mount or set studio to explore in your current outfit. On [the map](http://127.0.0.1:5189/maps), choose Walk or Ride, then press **J** to pick a mount. Drag mounts onto slots **1–5** and right-click to clear a slot. Use **Space** to take off, **X** to descend and **H** to hide the interface. WMO tours support ground riding. With a [local world index](docs/world-population.md), nearby NPCs and creatures appear as you walk or ride. Use **NPCs & creatures** to hide them or the waveform button to mute mount sounds. The browser keeps its own shortcuts and position, independent of game saves.

- **[Mounts](http://127.0.0.1:5189/collections)** — Search by name, mount ID, model ID, display ID, vendor, quest or boss. Filter by source and check the selected appearance’s acquisition details in the right panel. Try [Crimson Gladiator’s Drake](http://127.0.0.1:5189/collections#4571488?mount=107712) or [Draconic Gladiator’s Drake](http://127.0.0.1:5189/collections#4571488?mount=114390). They share `creature/drake2mountgladiator/drake2mountgladiator.m2` but use different colors. Choose a rider, then try running, taking off, hovering, flying and landing. Dimmed actions are unavailable on that model.
- **[Sets](http://127.0.0.1:5189/sets.html)** — Pick one of 13 classes and search by tier, raid, set name or TransmogSet ID. The fitting room selects the highest available difficulty by default. Try [Mythic Warrior T36](http://127.0.0.1:5189/sets.html?raid=5888&role=0&race=human&sex=Male) on a male Human, then switch between poses. Hover over a piece for its display ID or follow a model link.
- **[Weapons & shields](http://127.0.0.1:5189/weapons)** — Search by available English or Chinese names, IDs, type or quality. Equip either hand, then switch to Sets or Mounts to keep your loadout. Some models include draw and release animations.
- **Try mount** — Choose a weapon and shield, then take the outfit back to the mount preview. A two-handed weapon clears the off hand. Try [a T19 warrior riding a Corrupted Fire Hawk](http://127.0.0.1:5189/collections?raid=939&main=blade&off=lion#514089?mount=38046). The outfit stays in this tab and leaves game saves untouched.

### Asset Browser

Open [the resource workspace](http://127.0.0.1:5189/resources), press **Ctrl+K**, enter `512303` and press Enter to inspect the [Fire Hawk](http://127.0.0.1:5189/resources#512303). Try a different animation or skin. Drag with the left mouse button to rotate, drag with the right button to pan, scroll to zoom, press **F** to reset the view and **Space** to pause or resume playback.

Search by a client name or numeric FileDataID, filter by format, preview M2 models and WMO buildings, inspect BLP textures or listen to audio. **References** lists files used by the current asset. **Used by** is limited to the last 128 assets inspected by the service. An unavailable asset may still have public metadata and references.

For broader path searches, supply an optional [community listfile](https://github.com/wowdev/wow-listfile). Put `community-listfile.csv` or `listfile.csv.gz` in the project root and restart the browser service. You can also pass the file explicitly.

```powershell
npm run browser -- --listfile "C:\WoWTools\community-listfile.csv"
```

A listfile maps IDs to paths, for example `126487;creature/wolf/wolf.m2`. Numeric IDs and names linked through local DB2 tables work without it.

### Maps

Open [Maps](http://127.0.0.1:5189/maps) to start in Goldshire. Select a map and terrain tile, drag to look around, use **WASD** to fly, **Q/E** to descend or climb and **Shift** to accelerate. Click a model to inspect its ID and references, then open it in the model viewer. To start from the list of objects placed around the inn, open [Goldshire’s tile object file](http://127.0.0.1:5189/resources#777833).

The [full Asset Explorer guide](docs/asset-browser.md) and [client language notes](docs/client-locales.md) are in Chinese.

## Your first character

Open [WowDemo](http://127.0.0.1:5188/). If you see the character list, choose **创建新角色** (New Character). Choose a race (种族), sex (男 or 女) and class (职业). Humans, Blood Elves, Dwarves, Night Elves, Orcs and Undead have customizable skin, faces, hair and other features.

| Class | Starting gear and resource | First moves |
| --- | --- | --- |
| 战士 · Warrior | Sword, shield and Rage | Face a target, press **Tab**, then **2** to Charge from 5–30 yards away. |
| 法师 · Mage | Staff and Mana | Slow a target with Frostbolt, then stand still to cast Fireball. |
| 弓箭手 · Archer | Bow and Focus | Use Concussive Shot to keep your distance, then Aimed Shot. |

Type a name under **角色名称**, click **创建角色** (Create Character), select the character and click **进入世界** (Enter World). Use 1–12 letters or digits for a simple name. From the road outside the inn, right-click a creature or its name to approach and attack. Right-click the corpse or gold marker to loot it.

### Saves and upgrades

The local game service saves each character in `%LOCALAPPDATA%\GoldshireDemo\characters.sqlite` on Windows. Browsers connected to the same service share the roster, including connections through `localhost` and `127.0.0.1`. Asset Explorer has no access to this database.

- **Back up** by stopping the game service and copying the entire `GoldshireDemo` directory.
- **Upgrade** by stopping the old server, setting up the new folder and launching it under the same Windows account. Selecting a character restores the last grounded position, facing and camera.
- **Import older browser saves** by opening the new game once in the original browser profile at the original address and port. Then use **刷新角色列表** (Refresh Character List) in your other browser.

## Game controls

| Action | Keys or mouse |
| --- | --- |
| Move forward or backward | **W / S** |
| Turn or strafe | **A / D** to turn, **Q / E** to strafe. Hold the right mouse button and use **A / D** to strafe as well. |
| Camera and facing | Left-drag to look around, right-drag to turn your character, scroll to zoom. |
| Jump or keep moving forward | **Space** to jump, hold both mouse buttons to move. |
| Autorun or toggle walking | **R** or **Num Lock** for autorun, **V** or numpad **/** for walking. |
| Select, cycle or clear a target | Left-click, **Tab**, **Esc** |
| Approach and attack | Right-click a creature or its name. **F** toggles attacks on a selected target. |
| Use or rearrange actions | **1–9**, **0**, **-**, **=**, **G** or click. Drag to swap slots, right-click to clear one. |
| Talk, train, trade or loot | Right-click an NPC, name, quest marker, corpse or loot marker. |
| Character and bags | **C** and **B**. Right-click, double-click or drag gear to equip or remove it. |
| Spellbook and talents | **P** and **N** |
| Mounts and armor collections | **J** or **Shift+P** |
| Quest tracker and world map | **L** and **M** |
| Music, volume and weather | **Ctrl+M** toggles music. **/** opens the controls and settings. |
| Hide the UI or return to town | **H** hides the interface. **Home** returns to Goldshire in the open world. |

**Tab** starts with the nearest visible attackable creature within 45 yards and 45° of either side of your character’s facing. Press it again within 1.5 seconds to cycle outward. Turning more than 15° or waiting resets the cycle. Looking around with the left mouse button leaves your facing unchanged.

## Goldshire quests

A yellow **!** offers a quest. A gray **?** means there is work left, and a yellow **?** means you can turn it in. Right-click the giver and choose **接受任务** (Accept Quest) or **完成任务** (Complete Quest). Click the tracker to approach the giver or target a nearby objective. Only kills after acceptance count. Loot quest items such as candles, gold dust and the necklace from the bodies.

The Chinese titles below match the tracker. The equipment column shows Warrior rewards. Mages and Archers receive gear for their classes.

| Quest and giver | Objective | Rewards |
| --- | --- | --- |
| 被拱翻的菜畦 · Farmer Oren | Kill 2 boars | 80 XP, 2 gold, shield |
| 石板路上的狼影 · Marshal Dughan | Kill 2 timber wolves | 100 XP, 3 gold, longsword |
| 一封迟到的口信 · Merchant Leah | Speak to Dughan and return to Leah | 60 XP, 1 gold, cloak |
| 5 · 霜痕之下 · Vera | Kill 3 timber wolves | 180 XP, 2 gold, Frostmourne |
| 6 · 悬赏：霍格 · Lena | Defeat Hogger | 260 XP, 3 gold, all 8 pieces of the Warrior Tier 1 set |
| 7 · 东路试骑 · Stable Master Aiden | Ride to the golden marker on the eastern road | 300 XP, 3 gold, swift horse |
| 8 · 展翅高飞 · Ella | Complete a gryphon trip after accepting the quest | 400 XP, 2 gold, Golden Gryphon |

Quest rewards are one-time grants. If there is too little bag space, the quest stays ready to turn in. Reaching level 2 takes 100 XP and each subsequent level requires 50 more. Leveling restores health and increases maximum health, attack power and armor.

### Frostmourne and Hogger

At level 5, find Vera on the road outside the inn. Leave one bag slot for the reward. The demo treats Frostmourne as a main-hand weapon so you can keep a shield equipped. It grants 26 attack power and 15 health. Press **C** and rotate the preview to see the runes and blue particles.

At level 6, accept the Hogger bounty and follow the tracker to the Riverpaw camp south of Westbrook Garrison. Hogger attacks within 6 yards. Every third attack has a 1.6-second windup. Face him and block, or step out of melee range. He attacks faster below 35% health.

Leave **eight bag slots** free for turn-in. Press **C** and choose **一键穿戴** (Equip Set), or equip each piece from **B**. Hover over a piece to see the full set and active bonuses. Broken pieces still count toward the set, but lose their individual stats until repaired.

| Warrior Battlegear of Might, set 209 | Cumulative bonus |
| --- | --- |
| 3 pieces | A successful frontal block with a working shield absorbs up to 30 more damage. |
| 5 pieces | Taking damage has a 20% chance to grant 1 extra Rage. Fully blocked hits do not trigger it. |
| 8 pieces | Sunder Armor generates 15% more threat, increasing it from 45 to 51.75 per use. |

Warriors learn **Sunder Armor** automatically at level 6, normally on **G**. It costs 15 Rage and needs a main-hand weapon. Each application removes 90 armor, down to zero, for up to five stacks. It refreshes the 30-second timer and has a 1.5-second cooldown. The target frame shows stacks and threat. Threat resets when the creature dies or leaves combat.

### Mounts and flight

Press **J** to open **藏品** (Collections). Filter by source or search for a vendor, boss, quest or zone. **原版** shows the installed client’s source notes. **演示任务** filters for quests available in this demo. Search by name, such as `Corrupted Fire Hawk`, or by display ID, such as `38046`. Filter by ground or flying mounts, drag to rotate the preview and scroll to zoom. Preview or star (**标星**) mounts you have yet to obtain. For mounts with a summon animation, select **上马** to preview it. Use **召唤坐骑** (Summon Mount) or drag an owned mount to the action bar. Stars and bindings are saved per character.

- The starting horse adds 60% ground speed. At level 7, ride east past the inn into the golden ring. Return to Aiden for a horse with a 100% speed bonus. The reward goes straight into Collections.
- At level 8, take Ella’s quest and fly between Goldshire and Stormwind in either direction. Return to Ella for a Golden Gryphon with 100% extra ground speed and 280% extra flight speed.
- In an open area, hold **Space** to take off and climb, release to hover and hold **X** to descend. Use the normal movement keys to steer. Hold the right mouse button while moving forward to follow the camera’s pitch. Use the mount shortcut in the air to land, then again on the ground to dismount.
- Attacking, entering combat or returning home dismounts you. Both horses have a backward walk animation. The lower-left FPS counter updates twice a second.

### Gryphon routes and Westfall

Right-click a gryphon master and select a green destination. The Goldshire master stands beside the smithy. In Stormwind, look for Dungar Longdrink at the gryphon roost.

| Route | One-way fare | What to expect |
| --- | --- | --- |
| Goldshire ↔ Stormwind | 1 gold | About 26 seconds to Stormwind and 32 seconds back. Each direction uses a separate route. |
| Stormwind ↔ Sentinel Hill | 5 copper | Connects to Westfall. A personal flying mount is optional. |

You can rotate the camera and open the map during a flight. The gryphon can hover while terrain loads. Refreshing during a scheduled flight refunds the fare and restores the departure position.

To fly there yourself, head southwest from Goldshire and use **M** to mark Sentinel Hill, Furlbrow’s Pumpkin Farm or Moonbrook. At level 9, visit the quest givers south of the Sentinel Hill tower. Defeat three Defias thieves and three harvest golems. At level 10, Captain Danuvin offers a hunt for three Riverpaw gnolls.

### The Deadmines solo dungeon

1. At level 10, accept **迪菲亚兄弟会** (The Defias Brotherhood) from Gryan Stoutmantle at Sentinel Hill. Follow the tracker to the barn southwest of Moonbrook.
2. Turn left inside, climb the wooden stairs and descend the spiral ramp in the silo. Open **M** and follow the gold line through the mine tunnels. Leave combat and walk into the blue portal, or press **T** beside it.
3. Use the two-level dungeon map. Defeat the bosses to open gates, collect Defias Gunpowder and fire the cannon to break through the door. Watch for Mr. Smite’s weapon changes at 66% and 33% health.
4. Board the ship in the Ironclad Cove and defeat Edwin VanCleef. Loot the bosses before pressing **Home** to return outside the portal. Retrace the route to the barn and turn the quest in at Sentinel Hill.

### Maps and Stormwind

The minimap faces north. Yellow dots are neutral creatures, red dots are hostile and white marks your current target. Your arrow shows your facing.

Open **M** to switch between the Eastern Kingdoms, Elwynn Forest, Westfall and Stormwind. Scroll to zoom and drag to pan. Use the quest and NPC filters to find objectives or vendors. Right-click to reset the zoom, then again to return to the continent. Discovering a named area in person for the first time awards 25 XP. Goldshire is already known.

In the Valley of Heroes, right-click a patrolling guard for directions. The map marks you and your destination. Visit vendors and trainers in the Trade District and Old Town, or buy food from the traveling baker.

## Combat, gear and training

### Warrior combat

A normal hit generates 9 Rage and taking an ordinary hit generates 5. Rage caps at 100 and drains by 4 per second after four seconds out of combat. The initial action bar is laid out as follows.

| Key | Action | Rage | Cooldown | Effect |
| --- | --- | --- | --- | --- |
| **1** | Attack | +9 on hit | — | Approach and swing while in range and facing the target. |
| **2** | Charge | +30 on hit | 10 s | Close a gap of 5–30 yards and stun for one second. |
| **3** | Heroic Strike | −15 | 3 s | Strike a target within 2.8 yards with your main-hand weapon. |
| **4** | Thunder Clap | −20 | 6 s | Hit nearby enemies within 7 yards and slow them by 40% for four seconds. |
| **5** | Shield Block | +10 per block | 8 s | Reduce frontal melee damage by 80% for 2.6 seconds. Using another active ability ends the block. |

Movement or right-dragging takes over from automatic approach. **Esc** cancels your attack, but enemies can still pursue you. They return home if you draw them too far away. Yellow numbers show outgoing damage, red numbers show incoming damage and an exclamation mark indicates a critical hit.

You begin regenerating health four seconds after combat. On death, you return to town after six seconds. Ordinary creatures respawn after nine seconds. Refreshing clears active combat and unclaimed loot.

### Trainers and the spellbook

Right-click your class trainer out of combat or use the trainer button below the quest tracker. Look for the Warrior trainer beside the inn, the Mage trainer on its ground floor and the Archer trainer near the stables. Press **P** to view abilities and drag learned spells to the action bar.

| Warrior skill | Rank 1 price | Rage | Cooldown | When to use it |
| --- | --- | --- | --- | --- |
| Rend | 12 silver | 10 | 3 s | Apply three bleed ticks, two seconds apart. Reapplying refreshes the bleed. |
| Battle Shout | 15 silver | 10 | 10 s | Gain 4, 6 or 8 attack power by rank for 30 seconds. |
| Overpower | 20 silver | 5 | 4 s | Counter within five seconds of a dodge or a successful block. |
| Execute | 25 silver | 10 | 4 s | Finish a target at 20% health or less. |

The delivery quest pays enough to learn all four for 72 silver. The eight trainable Warrior abilities have three ranks. Rank 2 requires level 2 and 45 silver. Rank 3 requires level 3 and 80 silver. You automatically use the highest rank learned.

Mages can learn Fire Blast, Frost Nova, Arcane Explosion and Evocation. Archers can learn Serpent Sting, Arcane Shot, Multi-Shot and a wolf summon. Ranged single-target attacks have a base range of 30 yards. Moving interrupts aimed shots and cast-time spells. Keep a working bow or crossbow equipped as an Archer.

### Talents

Press **N** outside combat. Left-click a node to spend a point and right-click to undo a pending allocation. Click **应用天赋** (Apply Talents) to save. Closing the window discards unconfirmed changes. Warriors start with one point and gain one per level up to 21 points. A point in a connected parent unlocks the next tier. You can mix trees.

| Warrior tree | Upgrades | Active ability |
| --- | --- | --- |
| Arms | Attack power, Heroic Strike, Charge and Rend | Mortal Strike costs 20 Rage and has a 6-second cooldown. |
| Fury | Critical hits, attack speed, Rage generation and Execute | Bloodthirst costs 15 Rage, heals 12% of maximum health on hit and has a 6-second cooldown. |
| Protection | Armor, health, Shield Block and Thunder Clap | Shield Slam requires a shield, costs 10 Rage and stuns for 1.5 seconds. Its cooldown is 8 seconds. |

The Warrior trainer resets all three trees for 1 gold. The reset refunds points and removes talent-granted abilities. Learned ranks and regular action bar assignments remain intact.

### Equipment and loot

Open **C** and **B** together to compare gear. Hover for stat differences and drag the character preview to inspect a cloak or weapon. The bag has 16 slots and stacks matching items. Equipping a two-handed weapon clears the off hand. Warriors can use a shield, dual wield or equip a two-handed sword, axe, mace or polearm.

Right-click a body or its gold marker within 9 yards. The marker lasts 60 seconds, even if the creature respawns. A full bag still lets you pick up coins. Make room and return for the gear before the marker expires.

Early Warrior drops rotate with each creature type’s kill count. Deer can drop a saber or legplates, wolves a helm or shoulders, rabbits a cloak or belt, boars a shield or gloves, and sheep a breastplate or boots. Gear changes preserve your health percentage. Armor reduces damage by `armor / (armor + 250)`.

### Shops and durability

Use the merchant shortcuts under the quest tracker. The weaponsmith and armorer near the forge sell and repair equipment. The innkeeper sells food and potions. Click an item to buy it, right-click a bag item to sell one while trading and use the shared buyback list to recover up to eight recent sales. **Esc**, walking away or entering combat closes the shop.

Food restores health over five seconds while you stand still out of combat. Potions work in combat and share a 15-second cooldown. Right-click consumables outside a shop or double-click them while trading.

Gear starts at 100 durability. Weapon hits, incoming attacks and blocks wear it down. Death costs 10 durability on every equipped piece. A warning appears at 20 or less. At zero, gear stays visible but loses its stats and associated weapon abilities. **全部修理** (Repair All) includes damaged gear in your bag.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Setup cannot find a command | Open a fresh PowerShell window and check `node`, `npm` and `python` on your PATH. Run `.\Setup.cmd` there to keep errors visible. |
| The directory check fails | Choose the Retail installation root containing `.build.info` and `Data`, or its `_retail_` folder. Let any installation or repair finish first. |
| The game moved to another drive | Run `npm run configure` again. The path is saved in `wow.local.txt`. If `WOW_HOME` still points to an old folder, run `Remove-Item Env:WOW_HOME` in that PowerShell session and restart. |
| The English toggle or Collections is missing | Check that you extracted the latest Asset Explorer ZIP. Stop the previous service before starting the new copy. |
| The page cannot connect | Leave the corresponding terminal running and check the address it prints. Ports 5188 and 5189 serve different apps. |
| A file name returns no matches | Try the numeric FileDataID, check your optional listfile, then restart the service. A catalog entry can exist even when the file is absent locally. |
| A dense area loads slowly | The first visit involves local conversion, texture uploads and shader preparation. Check [game cache statistics](http://127.0.0.1:5188/data/stats.json). CPU, graphics hardware and camera position affect timing. |
| A character is stuck | Press **Home** in the open world. Inside the Deadmines, **Home** returns you to the entrance area. |

## Development

The two apps share [the engine](engine), dependencies and the client path. Each service maintains its own memory cache. From the repository root, run setup once, then choose an app.

| App | Source | Start | Build a standalone ZIP |
| --- | --- | --- | --- |
| WowDemo | [apps/game](apps/game) | `npm start` or `npm run game` | `npm run pack:game` |
| Asset Explorer | [apps/asset-browser](apps/asset-browser) | `npm run browser` | `npm run pack:browser` |

`npm run pack:all` writes both source packages to `dist/`. Inside a standalone package, `npm start` starts that package’s app.

### Manual setup

Skip this section if `Setup.cmd` finished successfully. For manual installation, open PowerShell in the repository root and replace the example installation path.

```powershell
npm ci --ignore-scripts
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm run configure -- "C:\Games\World of Warcraft"
npm run browser
```

The npm scripts prefer the project’s `.venv`. For a temporary path, set `$env:WOW_HOME = 'C:\Games\World of Warcraft'` instead of running the configuration command. Run `npm run assets` to check scene conversion in memory.

### How the engine uses local assets

- [CASC reader](engine/casc/archive.py) and [language index](engine/casc/locales.py) resolve FileDataIDs using the local installation. Shared files use one index entry across languages. If a localized file is missing, the reader tries the available alternative.
- [Asset preparation](engine/assets/prepare.py) reads WDT map indexes, ADT tiles, WMO buildings, M2 models, SKIN meshes and BLP textures. The project draws on WebWowViewerCpp for file layouts, object placement and skeletal animation.
- [Three.js renderer](engine/rendering/renderer.js) blends terrain textures and renders instanced props and skinned meshes. Both apps share layered materials, alpha masks, UV animation, particles, trails and ribbons.
- [Game loop](apps/game/public/game.js) handles third-person movement, camera controls and creature behavior. Buildings use ambient and vertex lighting, while attached M2 props supply moving parts such as lamps and bellows. The scene uses the four nearest local lights. Reflections, particle blending and some light sources are approximations.
- The game loads nearby tiles as you move and releases distant ones. Its server-side LRU cache defaults to 320 MiB. Set `$env:WOW_CACHE_MB = '256'` before startup to choose a different limit. Indexes, conversion buffers, browser memory and GPU memory are separate. For the browser service, use `npm run browser -- --cache-mb 256`.

Both services listen locally. Game asset responses use `Cache-Control: no-store`. The apps read assets into memory on demand and do not export a permanent copy of the game data into the repository.

### Checks

Install the dependencies first. `npm run test:config` exercises client detection and language fallback using synthetic inputs without a WoW installation. Scene tests need local Retail data. Browser tests also need Chrome. Some interaction tests use Chinese names and require Chinese text data.

| Command | Coverage |
| --- | --- |
| `npm run test:layout` | App boundaries and package contents |
| `npm run test:smoke` | Startup, movement, targeting, skeletons and collision |
| `npm run test:profiles` | Character storage, appearance, class gear and the wardrobe |
| `npm run test:gameplay` | Combat, abilities, training, talents, quests, loot and shops |
| `npm run test:world` | Lighting, music, weather, travel, maps, mines and the dungeon |
| `npm run test:assets` | LRU reuse, concurrent requests, Stormwind streaming and disk writes |
| `npm run test:m2` and `npm run test:browser` | Shared effects, previews, animation, references and map navigation |
| `npm run test:packages` | Independent installation and startup of both ZIPs |
| `npm test` | Full regression suite |

Tests use temporary services and isolated characters. Test screenshots can appear in the ignored `.cache/` directory.

### Further reading

The detailed project notes are in Chinese.

- [Architecture](docs/architecture.md) · [CASC and memory budgets](docs/resources.md) · [Finding resource IDs](docs/asset-lookup.md) · [M2 materials and effects](docs/game-m2.md)
- [Character saves](docs/characters.md) · [Appearance](docs/appearance.md) · [Ranged classes](docs/ranged.md) · [Class gear](docs/class-gear.md) · [Wardrobe](docs/wardrobe.md)
- [Stormwind](docs/stormwind.md) · [World map](docs/world-map.md) · [Mounts](docs/mounts-and-streaming.md) · [Flight paths](docs/flight.md) · [Free flight](docs/free-flight.md)
- [Westfall](docs/westfall.md) · [Kobold mines](docs/kobold-mines.md) · [The Deadmines](docs/deadmines.md) · [Weather](docs/environment.md) · [Music](docs/music.md)
- [Game development history](docs/development-history.md) · [Asset Explorer development history](docs/asset-browser-history.md)

## Scope and license

This unofficial, single-player demo starts around `Azeroth_31_49` and `Azeroth_32_49`. The local origin is at game coordinates `(-9460, 60, 55)`, with Z pointing up. Automatic movement can get stuck on complex stairs or corners. Swimming and multiplayer are currently unsupported. The quests, combat values, gear balance and weather settings are specific to this demo.

The project’s original code and documentation use the [MIT License](LICENSE). Third-party dependencies retain their own licenses. World of Warcraft, its trademarks and game assets belong to their respective owners. Supply your own Retail installation. Keep client data, account files, local settings, caches and character saves out of contributions.
