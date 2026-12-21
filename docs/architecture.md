# 双应用目录、启动和打包

游戏和资源浏览器使用同一份本地客户端配置、文件解析器与 WebGL 渲染模块。两端分别启动 HTTP 服务，在各自进程中维护缓存。只启动其中一个应用即可使用它的全部功能。

两个应用共用[客户端语言选择和 CASC 文件回退机制](client-locales.md)。选择文本语言不会复制资源或产生第二份角色存档。

## 运行

在仓库根目录执行一次 `Setup.cmd`，安装 Three.js、Python 依赖并配置正式服客户端。手动安装见[快速开始](../README.md#快速开始)。已经完成安装的开发目录可继续使用原有的 `.venv`、`node_modules` 和 `wow.local.txt`。

| 用途 | 游戏 | 资源浏览器 |
| --- | --- | --- |
| 仓库根目录 | `npm start` 或 `npm run game` | `npm run browser` |
| Windows 快捷入口 | `Play.cmd` | `Browse.cmd` |
| 兼容入口 | `node server.mjs` | `python -B asset_browser.py` |
| 应用目录内 | `cd apps/game` 后运行 `npm start` | `cd apps/asset-browser` 后运行 `npm start` |
| 默认地址 | [127.0.0.1:5188](http://127.0.0.1:5188/) | [127.0.0.1:5189](http://127.0.0.1:5189/) |
| 独立打包 | `npm run pack:game` | `npm run pack:browser` |
| 输出 | `dist/wow-game.zip` | `dist/wow-asset-browser.zip` |

两个服务仅监听本机。如果需要修改端口，游戏读取环境变量 `PORT`，浏览器可使用 `node python.mjs -m apps.asset-browser --port 5199`。游戏端口 0 专供测试，使用内存角色库。资源浏览器接受 `--listfile` 与 `--cache-mb`，详见[资源浏览器](asset-browser.md)。

## 目录与依赖

| 目录 | 职责 |
| --- | --- |
| [apps/game](../apps/game) | Node 服务、SQLite 角色库、CASC 工作进程、游戏内容组装、场景调度、战斗和 UI |
| [apps/asset-browser](../apps/asset-browser) | Python HTTP 服务、搜索、预览、资源引用、地块浏览与网页界面 |
| [engine/casc](../engine/casc) | 正式服安装目录、CASC 索引、BLTE 读取、按字节限制的内存 LRU |
| [engine/formats](../engine/formats) | BLP、地图图集、M2 图层与特效轨道 |
| [engine/assets](../engine/assets) | M2、WMO、ADT 转换与打包，外观和物品资源表 |
| [engine/inspection](../engine/inspection) | 名称表、资源引用、DB2 皮肤匹配、单模型预览，供浏览器与审计工具使用 |
| [engine/rendering](../engine/rendering) | 地形、材质、模型实例、骨骼、地块加载与回收 |
| [engine/animation](../engine/animation) | UV、透明度、粒子模拟、批量绘制与飘带 |
| [tests](../tests) 与 [tools](../tools) | 自动回归、静态检查、资源查询、审计报告与 ZIP 生成 |

[游戏场景](../apps/game/public/world.js)负责碰撞、可见角色、装备和技能事件。[共享渲染器](../engine/rendering/renderer.js)提供 `assetPack`、地形、放置矩阵、实例裁剪和骨骼更新。游戏和独立预览从同一路径导入这些模块，浏览器无需加载职业、任务、存档或游戏服务。两端从[模块清单](../engine/modules.json)公开指定的 JavaScript 文件，Python、存档与本地配置位于静态目录之外。

游戏的[内容组装器](../apps/game/content.py)通过[资源转换器](../engine/assets/prepare.py)生成角色、装备、区域和副本资源包。两端各自读取 CASC，缓存互相独立，同时启动时需为两个进程分别预留内存。游戏资源仍然按需读取，详见[资源与内存预算](resources.md)及[M2 渲染](game-m2.md)。

## 升级与存档

- 保持原系统账号和应用数据目录。Windows 下默认角色库仍为 `%LOCALAPPDATA%\GoldshireDemo\characters.sqlite`，未设置 `LOCALAPPDATA` 时使用用户主目录下的 `GoldshireDemo/characters.sqlite`。数据库表结构、角色 ID、版本号、历史备份与本地浏览器导入记录均保持兼容。
- 更新程序前先退出旧版服务。可以备份整个 `GoldshireDemo` 目录。新旧版本共用默认角色库，无需导出或迁移。不同浏览器通过同一个 [角色接口](../apps/game/character-store.mjs)访问存档。资源浏览器不连接游戏数据库。
- 在新目录解压时，通过 `Setup.cmd` 重新指定安装路径，或设置 `WOW_HOME`。名称表为可选输入，可通过 `--listfile` 指向已有文件。旧的 `docs/asset_lookup.py` 与 `prepare.py --tile 30 48` 命令可以继续使用。

## 独立发行包

在仓库根目录执行 `npm run pack:all`，或进入任意应用目录执行 `npm run pack`。[打包工具](../tools/package.py)按应用选择源码，保留公共引擎的相对目录、安装脚本和对应说明书，生成各自的 `package.json` 和锁文件。Three.js 版本与仓库一致，Playwright 仅用于开发测试。包内没有另一个应用、测试、开发工具、客户端文件、本机路径配置或数据库。相同输入重复打包的 ZIP 内容一致。

发行包是可独立安装的源码包，需要 Node.js 24、Python 和本机客户端。完整解压任意一个 ZIP 后在解压根目录运行 `Setup.cmd`，再执行 `npm start`。详细步骤见[游戏包](../apps/game/README.md)和[浏览器包](../apps/asset-browser/README.md)。首次依赖安装需要联网。生成目录 `dist/` 已从 Git 排除。

## 回归与开发工具

| 命令 | 检查内容 |
| --- | --- |
| `npm run test:layout` | 依赖方向、共享 JS 清单、入口和打包文件，无需游戏客户端 |
| `npm run test:config` | 本机配置、安装完整性与失败后保留旧设置 |
| `npm run test:character-store` | 持久化、旧存档导入、冲突保护、删除和跨浏览器访问 |
| `npm run test:browser`、`npm run test:m2` | 资源预览、地图飞行、皮肤、透明遮罩、拖尾与释放 |
| `npm run test:packages` | 临时路径下分别解压两份 ZIP，使用已安装的 Three.js 实测网页、CASC 和模拟旧版存档 |
| `node python.mjs -m tests.test_packages --install` | 在临时目录各自执行 `npm ci`，验证实际依赖安装。需要 npm 缓存或网络 |
| `npm test` | 游戏各组、共享渲染、浏览器及独立包回归 |
| `npm run verify:materials` | 对照客户端 BLP 检查贴图与遮罩 |

审计脚本改由 `npm run audit:creatures`、`npm run audit:effects` 和 `npm run audit:layers` 调用。它们会更新对应的报告文件。只读查询使用 `node python.mjs -m tools.asset_lookup --help`。

## 2026-12-21 迁移验证

本机正式服 12.1.7.71423，Node.js 24 和无头 Chrome。分组执行 34 个游戏及资源浏览器测试脚本，覆盖选角、跨浏览器存档、战斗、装备、训练、任务、城市、飞行、西部荒野、死亡矿井、地图流式加载、独立预览及 M2 特效。首轮有 4 项失败，修正测试条件后逐项复测通过。

| 测试 | 复测调整 |
| --- | --- |
| 战士技能 | 每帧记录有真实存活粒子的打击拖尾，避免截图编码期间错过短暂特效。只对有坐标的陪练样本进行摆放。 |
| 职业训练 | 中立鹿会在玩家靠近时逃离。固定陪练在近战范围，继续检查撕裂首次命中、跳数、反击与斩杀。 |
| 力量套装 | 首次进入世界使用与重新加载相同的 30 秒等待时间，保留套装效果与战斗检查。 |
| 暴风城 WMO | 将固定对比度的取样环境设为晴天正午，保留原来大于 100 的阈值。城门与隧道分别测得 1,691 和 239。昼夜、天气切换由独立环境测试覆盖。 |

另通过 8 项 Python 目录、配置和缓存单元测试，871 个 M2 绘制批次材质检查，以及独立包解压测试。游戏与资源浏览器分别在含空格和中文的临时目录中通过安装、配置和本机 CASC 读取。模拟旧数据库包含 14 级战士、武器、位置和生命值，读取后只修改金币，核对新版本号和旧快照。未用玩家真实角色执行写入测试。
