# 游戏内背景音乐

进入世界后，按 **Ctrl + M** 开关音乐，按 **/** 打开操作指南调整音量、查看当前音乐区域。默认开启，音量为 25%。开关和音量随角色存档保存，选角音乐、战斗音效各有独立开关。浏览器限制自动播放时，点击游戏画面即可开始播放。页面切到后台后暂停。

| 场景 | 客户端曲目 |
| --- | --- |
| 艾尔文森林、闪金镇室外 | DayForest 01–03、NightForest 01–04 |
| 暴风城 | Stormwind Intro，接 Stormwind 04–07。十分钟内再次入城跳过序曲 |
| 闪金镇旅店、暴风城酒馆等室内 | TavernAlliance 01–02、RA HumanTavern 1A–2B |
| 西部荒野 | Westfall GU 01–02，配合 DayPlains 或 NightPlains |
| 月溪镇地下矿道 | Gloomy 01–02 |
| 法戈第、玉石等野外矿洞 | Gloomy 01–02，叠加[矿井环境音](environment.md) |
| 死亡矿井副本 | Mystery 01、04–07 |

曲目来自本机客户端。分区、循环次序和时间由 Demo 编排。昼间取浏览器本地时间 06:00 至 20:00 前。矿道与副本选用客户端的地下氛围曲，未核实原版副本逐区播放表。

## 实现与验证

- `apps/game/content.py` 只在世界清单提供曲目 ID，在 WMO 室内组附加旅店标记。`apps/game/asset_worker.py` 限定可读取的曲目，按需从 CASC 读取，复用内存 LRU。音频不写入项目，HTTP 响应使用 `no-store`。
- `apps/game/public/world.js` 复用碰撞网格检测脚下的旅店地面。`apps/game/public/music.js` 优先识别副本和地下通道，再检查旅店和地块区域。空中飞行跳过旅店判定。地块未就绪时保留当前曲目。
- 每 250 毫秒检查一次，跨区稳定至少 500 毫秒后切换。新曲开始播放后用 1.8 秒交叉淡化，最多保留两路音乐。缺失曲目跳过并限制重试频率。
- 在项目根目录运行 `node tests/music-test.mjs`。测试使用临时端口，检查昼夜、室内、飞越、入城、自然换曲、离开酒馆、矿道及开关和音量恢复。运行 `node tests/asset-test.mjs` 检查地块缓存与释放，运行 `node tests/flight-test.mjs` 检查航线。
