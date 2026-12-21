# 从游戏画面找到 WoW 资源 ID 和 CASC 归档位置

[Web 资源浏览器](asset-browser.md) · [只读查询脚本](../tools/asset_lookup.py) · [CASC 直读与内存预算](resources.md) · [地图流式加载](mounts-and-streaming.md) · [角色与装备](characters.md)

找资源时，先问一句 **现在手里有什么线索**。知道英文名就查文件名表，知道位置就从地图往下追，已经能看到某个角色就从项目配置反查。最后用本机 CASC 读出文件，确认它和画面中的对象一致。

| 已有线索 | 从这里开始 | 接着看 |
| --- | --- | --- |
| 人类战士、某个种族的外观 | [人物模型与皮肤](#人物模型与皮肤) | 种族和性别决定身体，职业配置决定装备 |
| NPC 名称、怪物种类或刷怪点 | [NPC 与生物](#npc-与生物) | 找项目里的角色键，再查 M2、替换贴图和音效 |
| 地图坐标、某间旅店、某棵树 | [地块与建筑](#地块与建筑) | WDT → ADT → 模型 → 材质 → BLP |
| 装备名、物品 ID 或套装 ID | [装备与物品](#装备与物品) | 图标、挂件、身体贴图分别查 |
| 登录音乐、技能音效 | [音乐与音效](#音乐与音效) | 先定位触发事件，再核对音频文件 |
| 已知 FileDataID，想知道文件在哪个包里 | [本机归档位置](#本机归档位置) | 查当前构建的索引，得到数据卷、偏移和长度 |

本文示例在本机正式服 **12.1.7.71423** 上核对。游戏更新、客户端版本和安装进度都会影响查询结果。文中的路径是客户端虚拟路径，数值示例均为十进制，另有标注的除外。

## 先试三个查询

在项目根目录用安装了项目依赖的 Python 运行。若使用项目虚拟环境，可将下列 `python` 换为 `.\.venv\Scripts\python.exe`。脚本直接读本机文件，不用先启动网页服务，也不会导出模型、贴图或音频。

```powershell
# 1. 按虚拟路径找森林狼的毛色和透明层
python -B docs/asset_lookup.py find creature/wolf/ timber --limit 2

# 2. 已知 ID，查文件名、数据卷、文件头和主要引用
python -B docs/asset_lookup.py id 119940 126487 106851 53223

# 3. 查闪金镇这一块地形、建筑和第一块地表的材质
python -B docs/asset_lookup.py tile 31 49
```

**文件名表从哪里来？** 本机开发时使用 `.cache/listfile.csv.gz`，格式为每行 `FileDataID;虚拟路径`。该文件已被 Git 忽略，可以从 [wowdev 社区文件名表](https://github.com/wowdev/wow-listfile) 获取同格式的表，或指定已有 CSV、CSV.GZ 的位置。

```powershell
python -B docs/asset_lookup.py --listfile .\community-listfile.csv find humanmale .m2 --limit 10
```

`find` 按不区分大小写的多个关键词取交集。尽量加目录、种族、性别或文件后缀，注意排除同名的 `.meta` 条目。它只查表，**不会证明本机已安装这个文件**。反过来，文件没有社区名称也可能读得出来。`id` 和 `tile` 在缺少文件名表时仍可使用，游戏运行也不依赖这份表。

## 先把几种 ID 分开

| 示例 | 含义 | 用途 |
| --- | --- | --- |
| `mightHelm` | Demo 里的物品键 | 串联背包、外观、装备栏和奖励 |
| `16866`、`209` | 力量头盔物品 ID、力量套装 ID | 查物品和套装定义 |
| `141050`、`141061`、`133077` | 头盔模型、蓝色贴图、图标各自的 FileDataID | 传给 `casc.read()` |
| `71414` | 地图中一座旅店的放置实例 UID | 识别跨地块重复出现的同一个实例 |
| `61`、`471109` | 人类男性的一个动作编号、对应外部动画文件 ID | 在该模型的 `AFID` 中从动作编号查文件 |
| `31, 49`、`37` | 地块列和行、艾尔文森林的 UiMapID | 分别查三维地形和按 M 打开的地图 |
| `data.062`、`689098282` | 本机数据卷和卷内字节偏移 | 本次安装中定位一条归档记录 |

最容易出错的是把表中的某个小整数直接当文件 ID。先看它指向哪张表。例如地形图层写着 `2` 时，要先读本地块的 `MDID[2]`。同样，浏览器里的材质下标要回到对应场景包的 `textures` 数组里解释。

### 从中文名或已有代码反查

以「农夫奥伦」为例，先找到名字附近的 `kind`，再用这个键串起前端和 Python。也可以从装备 ID 和模型 ID 两端交叉核对。安装了 ripgrep 时可运行下面的命令，或直接在编辑器中全文搜索相同关键词。

```powershell
rg -n -C 3 '农夫奥伦' public/quests.js
rg -n 'farmer|124490|124491' prepare.py public/quests.js
rg -n '16866|mightHelm|141050|141061' equipment.py
rg -n 'emberBolt|fireball' public/ranged.js prepare.py
```

遇到项目中还没有的对象，先确认手里的数字属于物品、展示外观、声音集合还是文件。下面是本机文件名表中可继续调查的 DB2 表。表名右边的数字是**整张表的 FileDataID**，表内记录还要按对应构建的字段定义读取。

| 想查的关联 | 值得先查的表和文件 ID |
| --- | --- |
| 生物展示、模型与材质 | `CreatureDisplayInfo` 1108759、`CreatureModelData` 1365368 |
| 物品的不同外观及展示 | `ItemModifiedAppearance` 982457、`ItemAppearance` 982462、`ItemDisplayInfo` 1266429 |
| 模型与纹理文件映射 | `ModelFileData` 1337833、`TextureFileData` 982459 |
| 一组声音及其成员 | `SoundKit` 1237434、`SoundKitEntry` 1237435 |

**能定位记录、能解码文件、能解释表结构是三件事。** 本机读 `1365368`、`1337833`、`982459` 得到 `WDC5` 文件头，完整读取 `1108759`、`1266429`、`1237435` 时则遇到不支持的 BLTE 块。生物展示表已有专门的[公开区段读取器](../engine/inspection/creature_skins.py)，下文介绍如何使用。[atlas.py](../engine/formats/atlas.py) 的 `records()` 只覆盖地图所用的部分 WDC5 布局。

## 本机归档位置

以 `character/human/male/humanmale.m2` 为例，文件名表给出 `119940`。运行 `python -B docs/asset_lookup.py id 119940`，本机得到以下结果节选。

```text
119940 character/human/male/humanmale.m2
  Data/data/data.062 offset=689098282 stored=8431332
  header=b'MD21' decoded=17368320
  SFID[0]=471055
```

本例读取的是安装目录下的 `Data\data\data.062`。偏移指向归档记录起点，可能还包含外层头。磁盘记录长度和解码后长度也可以不同。**代码里应保存 FileDataID，每次根据本机索引重新定位。**

在 [client.py](../engine/casc/client.py) 和 [archive.py](../engine/casc/archive.py) 中，这条查询分两步完成。

1. 启动时，按 `WOW_HOME`、`wow.local.txt` 的顺序找到安装目录。解析 `.build.info` 中启用的正式服构建，按 Build Key 打开 `Data/config/前两位/接下来两位/完整键`。读取 `Data/data/*.idx`，加载 Encoding 和 Root。当前实现保留 zhCN、enUS、enGB 相关记录，按文本语言和本地数据可用性选择。详见[客户端语言和回退规则](client-locales.md)。
2. 查询时，`Index.locate(fid)` 在 Root 中查内容键 CKey，`resolve()` 在 Encoding 中找本地可用的编码键 EKey，`archive()` 用编码键前 9 字节匹配本地索引，返回位置记录。最后由 `read_pos()` 处理 BLTE 数据块。

项目把位置记录的前 5 字节按大端读成 `loc`。卷号是 `loc >> 30`，偏移是 `loc & 0x3fffffff`，其余 4 字节按小端读取记录长度。日常开发直接用 `casc.read(fid)` 即可。具体卷号和偏移只在排查本机读取错误时有用。

## 人物模型与皮肤

### 从人类战士反查模型

先在 [classes.js](../apps/game/public/classes.js) 查 `warrior` 和 `initialGear()`。它们给出剑、盾、锁甲等初始装备。再从角色的种族、性别、外观配置确定身体模型。直接搜索 `humanwarrior` 容易找到穿着固定的 NPC。

| 路径 | 身体 M2 | 第一份 SKIN | 皮肤与面部 |
| --- | ---: | ---: | --- |
| 原有固定人类男性外观 | 119940 | 471055 | 底色 120191，上半脸 120061，下半脸 119941 |
| 自定义人类男性外观 | 1838385 | 1853083 | 首个肤色 1027767，首个脸型对应贴图 1027494 |

固定外观查 [prepare.py](../engine/assets/prepare.py) 的 `AVATARS` 和 `outfit()`。自定义外观查 [appearances.json](../engine/assets/appearances.json) 的 `humanMale` 条目和 `skin_image()`。自定义示例按 `skin[肤色]`、`face[脸型][肤色]`、`hair[发色]` 选图，发型还需要切换几何分组。带有面部覆盖层的组合会继续叠加头皮、胡须或面纹。不同体型的 UV 排布可以不同，例如这里的 SDR 身体图集为 1024 × 512，脸部占右半张。

### 拿到 M2 后怎样继续追

- **网格**。用 `dict(casc.chunks(casc.read(fid), False))` 解析 M2。当前项目读取 `MD21` 的顶点和材质定义，用 `SFID` 的第一项找到 `.skin`。这里的 SKIN 保存三角形索引、子网格和绘制批次。肉眼看到的肤色来自 BLP。
- **材质**。从 SKIN 批次查 M2 的纹理查找表，再查纹理类型与 `TXID`。非零值可直接追到贴图。遇到零先检查可替换纹理类型。项目中人物身体常用类型 1、披风用 2、头发用 6。具体覆盖规则见 `model()` 的 `skins` 参数。
- **骨架与动作**。有 `SKID` 时追到独立 SKEL，检查 `SKB1`、`SKS1` 和 `SKA1`。没有时检查模型内嵌骨架。外部动作按 `AFID` 的动作编号和变体查找。以 `119940` 为例，动作 61、变体 0 指向 `471109`，路径为 `character/human/male/humanmale0061-00.anim`。内嵌动作不一定有单独的文件。
- **装备**。从挂点 ID 找该体型对应的骨骼，再绑定装备。不同种族的骨骼下标会变化。对照 [dress_avatar()](../apps/game/content.py)、[world.js](../apps/game/public/world.js) 的 `createRig()` 和 `dress()`，分别检查角色选择、游戏内角色和装备纸娃娃。

## NPC 与生物

### 从展示记录匹配生物贴图

批量查询可先看[全量贴图检查报告](creature-audit.md)和[逐项清单](creature-audit.csv)。按「DB2状态」筛选无模型记录或无展示记录，再按「结果」区分固定贴图、推断配色和缺槽。

已知 M2 的 FileDataID 时，可以直接在[资源浏览器](asset-browser.md#生物皮肤与配色)中查看候选。项目在 [creature_skins.py](../engine/inspection/creature_skins.py) 中按需构建一次内存索引，不依赖英文虚拟路径，也不把表或贴图导出到磁盘。

1. 从 CreatureModelData（文件 `1365368`）读取记录 ID 和 FileDataID，处理复制记录。多个模型记录可以指向同一个 M2 文件。
2. 将 CreatureDisplayInfo（文件 `1108759`）的 ModelID 与上一步的记录 ID 关联，按 M2 文件编号分组。每行的 `TextureVariationFileDataID[4]` 是一套组合。项目将四个位置分别对应到替换纹理类型 **11、12、13、5**。
3. [creature_match.py](../engine/inspection/creature_match.py) 按 M2 纹理查找表和首个 SKIN 的有效绘制批次筛选使用的槽位。固定类型 0 仍使用 TXID。过滤无法在本机定位的组合，并按实际使用的贴图去重。例如 `123555` 声明了 11、12、13，查找表只用到 11、12，故可接受第三项为零的展示记录。
4. [prepare.py](../engine/assets/prepare.py) 解析材质，按需传递反射遮罩和附加发光层。机械侏儒身体使用 `0x8003`，漫反射和反射由底图 Alpha 混合，第三张图按自身 Alpha 叠加发光。预览切换贴图时保留同一套几何和动作。

以 [clockworkgnome_a.m2](http://127.0.0.1:5189/#123248) 为例，FileDataID 为 `123248`，模型记录为 `2735`。金色展示 `24109` 使用 `123262 / 123258 / 123254`，红色展示 `24111` 使用 `123263 / 123259 / 123254`。如果只按文件名颜色后缀拼接，就会误选红色头饰。可在项目目录直接复查整组记录。

```powershell
python -B -c "from creature_skins import display_index; print(display_index().get(123248))"
```

本机正式服 12.1.7.71423 的展示表有 122,032 行，其中 121,994 行位于完整可读的公开区段，末尾 38 行在加密区段中，读取器跳过这些区段。默认 CASC 读取仍然要求完整文件。此版本按 WDC5 布局号校验字段，遇到其他布局或表不完整时回退到项目配置和名称候选。

这次从展示表得到 2,978 个带非空贴图记录的 M2 文件编号、13,549 组去重后的记录，1,955 个编号有多组记录。这是索引数量，界面还要按模型实际槽位和本机文件可用性筛选。按文件编号排序后，用 Python `random.Random(19)` 从上述索引中路径以 `creature/` 开头且本机可定位的文件抽取 180 个，36 个仅引用固定纹理，144 个可匹配 DB2 替换组，115 个有多组候选。该抽查核对的是数据关联，未逐个审看所有模型的渲染效果。

### 展示表不完整时怎样找候选

- 先检查模型有没有固定 TXID。若一个模型本身已有完整的展示组合，保留这组记录。缺少配件时，已有的有效槽位仍有参考价值。**材质配对**把身体、毛发、翼膜、鞍具和发光等用途分开，再用同一颜色后缀组合。少数旧系列在脚本中有文件名规则或参考目录提示。
- **同族 UV**会检查同目录、低精度变体目录和少量跨目录参考模型。比较前将每个槽使用的三角形按 UV 顶点排序并去重。分母是目标模型的独立 UV 三角形数，取所有必需槽中最低的覆盖率。候选必须覆盖所有需要的槽，每槽至少 8 个独立面，普通面覆盖门槛为 70%。两槽都完整落在同一张参考图集时也可共用它。
- 对低精度版本或面覆盖率已达 60% 的近似网格，可将 UV 坐标量化到 1/128 再比较独立点。每槽至少 32 个点，覆盖率至少 73%。界面分别标记「面」「点」或「共图」，百分比只表示 UV 覆盖，并非配色正确的概率。自动搜索每次最多比较 16 个参考模型，超出网格预算时跳过 UV 比对。
- 无法确认时，单槽模型可提供同名候选，多槽模型避免再按文件名长度随意拼组。看不到主体时先检查是否有未指定的槽。若主体正常而发光或颜色缺失，再看 CSV 的「非首层替换槽导出」和「异常BLP」。

### 从项目配置反查 NPC

**先找这个对象在项目里叫什么，再找它长什么样。** 例如在 [quests.js](../apps/game/public/quests.js) 搜索「农夫奥伦」，得到 `kind: 'farmer'`。在 `prepare.shared()` 查到 `124490` 和 `{11: 124491}`。查询这两个 ID，便能看到农夫 M2 和对应的 BLP。右键问候声再沿 `farmer` 查到 `552187`。

| 对象 | 可以直接复查的资源 | 还要检查什么 |
| --- | --- | --- |
| 农夫、迪菲亚矿工 | 同一个 M2 `124490`，分别配 `124491`、`124492` | 矿工还挂矿镐 `144607`，贴图 `144609` |
| 暴风城卫兵 | M2 `124494`，贴图 `124493` | `population()` 另挂剑 `2180605` 和盾 `2180614` |
| 森林狼 | M2 `126487`，SKIN `480811` | 类型 11 用 `126498`，类型 12 用 `126499` |
| 野猪 | M2 `123090`，棕色贴图 `123093` | 查 `boar` 对应的区域和等级 |
| 霍格 | M2 `4665405`，SKIN `4675244` | 模型有多个非零 `TXID`，其中也有特效贴图 |

森林狼是检查替换纹理的好例子。运行 `id 126487` 会看到两个 `TXID=0`，而且类型顺序是 **12、11**。在文件名表搜 `creature/wolf/` 和 `timber`，会得到 `wolfskintimber.blp` 与 `wolfskintimberalpha.blp`。按类型匹配并实际查看毛发边缘，避免按列表顺序交换两张图。

模型和贴图只能解释外观。本项目的刷怪中心、等级、密度见 [elwynn.js](../apps/game/public/elwynn.js) 和 [westfall.js](../apps/game/public/westfall.js)，巡逻路线见 [stormwind.js](../apps/game/public/stormwind.js)，副本队伍和掉落见 [mine-roster.js](../apps/game/public/mine-roster.js)。这些是 Demo 配置。地图里有一座房子，不能据此推断房子里的商人、货物和任务。

## 地块与建筑

如果手里只有场景截图或大致位置，可以运行 `npm run browser`，打开[闪金镇地图预览](http://127.0.0.1:5189/#777833)。飞到要找的建筑或树旁边，点击模型就能看到 FileDataID、所在对象文件和引用。点「预览模型」核对外观，再用后退箭头返回原视角。详见[地图预览与自由飞行](asset-browser.md#地图预览与自由飞行)。

### 从角色位置找到 ADT

项目的东部王国使用客户端内部地图名 `Azeroth`。查询 `world/maps/azeroth/azeroth.wdt` 得到 `775971`。在 [prepare.py](../engine/assets/prepare.py) 中，`catalog()` 将 WDT 的 `MAID` 按 64 × 64 排列，每个格子读 8 个小端无符号整数。格子索引是 `row * 64 + col`。本机构建中，地形和材质两项都非零的格子有 1,176 个。

如果已有 Demo 局部坐标，直接调用 `prepare.owner(x, y)` 或 [stream.js](../engine/rendering/stream.js) 的 `address(x, y)`。起点附近 `(-25, 1)` 得到 `(31, 49)`，隔壁地块为 `(32, 49)`。每块边长约 533.33 码。这里的列、行与世界坐标轴方向不同，地图 UI 的百分比也需要先转换。

| MAID 下标 | 闪金镇 `31,49` 的文件 ID | 文件和用途 |
| --- | ---: | --- |
| 0 | 777832 | `azeroth_31_49.adt`，地形高度、区域、水体等 |
| 1 | 777833 | `azeroth_31_49_obj0.adt`，本项目读取的模型放置记录 |
| 2 | 777834 | `azeroth_31_49_obj1.adt`，另一份对象数据 |
| 3 | 777835 | `azeroth_31_49_tex0.adt`，地表材质与混合 |
| 4 | 1287916 | `azeroth_31_49_lod.adt`，细节层次数据 |
| 5、6 | 1293871、1293872 | `world/maptextures/azeroth/` 下的贴图与法线图 |
| 7 | 204454 | `world/minimaps/azeroth/map31_49.blp`，小地图 |

地形块里有重复的 `MCNK`，要按顺序遍历。直接把整个文件转成字典会丢掉同名块。当前转换器从基础 ADT 的 `MCVT` 取高度，从材质 ADT 的 `MCLY` 取图层索引，再查 `MDID` 得 BLP，按 `MCAL` 混合。示例中首个地表块的图层索引是 `0, 2, 1, 3`，对应泥土 `187115`、草地 `187127`、岩石 `187138`、花草 `187125`。

### 从旅店地板反查贴图

1. 运行 `python -B docs/asset_lookup.py tile 31 49`。对象文件中有 1,306 条 `MDDF` 和 9 条 `MODF`。前者放置 M2，例如树冠 `189929`。后者放置 WMO，例如旅店 `106851`，实例 UID 为 `71414`。相邻的 `32,49` 也能看到同一个 UID。
2. 运行 `python -B docs/asset_lookup.py id 106851`。根文件路径为 `world/wmo/azeroth/buildings/goldshireinn/goldshireinn.wmo`，`GFID[0]` 指向组文件 `106852`。
3. 读取组内 `MOGP` 的第一个 `MOBA` 批次，得到材质索引 8。用它回查根文件的 `MOMT[8]`，得到主纹理 `127979`。项目按批次标志位选择材质索引字段，见 `prepare.wmo()`。
4. 运行 `python -B docs/asset_lookup.py id 127979`。实际路径是 `dungeons/textures/floor/mm_strmwnd_int_floor_01.blp`。**只搜 Goldshire 会漏掉这张地板图。** 如果画面仍不对，再查 `MOTV`、`MOCV`、混合模式和第二层材质。室内灯光查 `MOLT`，室内摆件继续追 `MODS → MODD → MODI`。

此外，三个常见入口使用不同数据。远景高度查 `775970` 的 WDL。按 **M** 打开的艾尔文地图查 [atlas.py](../engine/formats/atlas.py) 的 `MAP_ART[37] = 41` 和 `UiMapArtTile.db2`（`1957210`）。死亡矿井入口外的矿道查 WMO `108444`，传送门内的独立副本查 WMO `108483`。

## 装备与物品

以力量头盔为例，在 [equipment.py](../engine/assets/equipment.py) 搜索 `16866` 得到 `mightHelm`，再在 `MOUNTS` 搜同一个键。这里的 `MOUNTS` 是装备挂点表。

| 资源 | 在项目中的值 | 对照方式 |
| --- | --- | --- |
| 背包图标 | 133077 | `interface/icons/inv_helmet_09.blp` |
| 人类男性头盔 M2 | 141050 | 搜 `helm_plate_raidwarrior_a_01_hum.m2` |
| 头盔配色 | 141061 | 搜 `helm_plate_raidwarrior_a_01blue.blp` |
| 头部挂点 | 11 | 在当前体型的挂点表中找对应骨骼 |
| 左右肩甲 | 143583、143284 | 挂点 5、6，配色共用 `144066` |
| 初始剑与盾 | 148070、142989 | 分别配 `148071`、`142988`，挂点 1、0 |

头盔要按种族和性别选模型，后缀如 `hum`、`huf`、`bem`、`bef`。优先查实际文件名或 `helm` 映射，别根据相邻 ID 推算。胸甲、手套和裤子还要看 `LAYERS` 与 [class_gear.py](../engine/assets/class_gear.py) 的分区合成。商人、任务与掉落由 [class-gear.js](../apps/game/public/class-gear.js) 等逻辑选出物品键。

如果只有一个新物品的游戏 ID，先确定名称、展示外观、套装、颜色和体型。手上有匹配版本的物品外观表时，可沿物品与外观的关联查展示记录，再查模型和贴图资源。**本项目没有实现任意物品 ID 自动转换为模型 ID 的通用查询。** 现有装备是按物品资料、文件名、同系列资源和实际试穿结果建立映射的。

## 音乐与音效

先按播放场景缩小候选范围。选角音乐查 `sound/music/gluescreenmusic/`，按钮查 `sound/interface/`，问候声查 `sound/creature/`，技能查 `sound/spells/`，武器碰撞查 `sound/item/weapons/`。

| 场景 | FileDataID | 文件或调用线索 |
| --- | ---: | --- |
| 经典主题音乐 | 53223 | `wow_main_theme.mp3`，选角资源名 `lobby.mp3` |
| 选择、创建、切换 | 567437、567522、567422 | 对应 `select.ogg`、`create.ogg`、`switch.ogg` |
| 农夫问候 | 552187 | `humanmaleofficialnpcgreeting01.ogg` |
| 单手剑击中 | 567880 | `m1hswordhitflesh1a.ogg` |
| 火球术 | 568461 | `fireballimpacta.ogg`，同技能的飞弹模型是 `166128`，图标是 `135808` |

选角音频映射见 [asset_worker.py](../apps/game/asset_worker.py) 的 `LOBBY_AUDIO`，播放和停止见 [appearance.js](../apps/game/public/appearance.js)。战斗短音效在 `prepare.shared()`、`equipment.SOUNDS` 或区域包中声明，再由浏览器按事件播放。文件头可确认格式，例如本机主题音乐以 `ID3` 开头、创建音效以 `OggS` 开头。最终还要试听，确认是起手、飞行、命中还是循环音，以及切场景时是否停止。

## 接入与排错

1. **搜不到名字**。缩短关键词，尝试英文内部名，例如亡灵目录是 `scourge`。已有上级文件时，优先追 `SFID`、`TXID`、`GFID`、`MAID` 等引用。文件名表只有命名线索。
2. **查到 ID 却读不到**。确认客户端目录、构建、语言和本地安装进度。当前读取器针对本机正式服、特定 Root 布局和已支持的 BLTE 块。遇到不支持的格式要记录构建与错误，不能单凭文件名判断可用性。
3. **文件能读，画面却有问题**。先核对实际模型、体型、挂点、替换纹理和透明通道，再核对材质、光照及动画。运行 `python -B -m tools.verify_materials` 可复查共享资源与两个起始地块的贴图转换。
4. **本地能读，网页返回 404**。检查 [asset_worker.py](../apps/game/asset_worker.py) 是否把资源列入场景依赖或明确的接口。浏览器请求的 `/data/` 是虚拟路径，普通数字贴图需先被场景声明。调整 Python 映射后重启服务，避免继续命中旧进程里的缓存。
5. **需要对照解析方式**。可参考 WebWowViewerCpp 的实现。从 `wowViewerLib/src/engine/persistance/` 下的 `wdtFile.cpp`、`adtFile.cpp`、`m2File.cpp`、`skelFile.cpp` 搜块名，再对照 [prepare.py](../engine/assets/prepare.py) 与 [world.js](../apps/game/public/world.js)。判断某个字段的含义时，以当前构建实际读出的数据和渲染结果为准。

建议每次确认新资源后，记录用途、项目键、虚拟路径、FileDataID、依赖关系、验证过的构建和验证方式。把客户端直接引用与人工搭配分开标注。这样下次更新客户端时，只需复查受影响的链路，无需保存整份解包数据。
