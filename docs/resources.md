# CASC 直读与内存预算

[启动项目](../README.md#本地构建和检查) · [地块调度](mounts-and-streaming.md) · [世界地图](world-map.md)

## 如何运行

首次运行请按[快速开始](../README.md#快速开始)安装依赖并设置游戏目录。`npm run configure` 会检查启用的正式服构建、本地配置、索引和数据卷，然后在内存中试读共享资源及闪金镇两个地块。检查成功才更新 `wow.local.txt`。路径也可通过环境变量临时指定，优先级高于本机配置。服务停止后地址索引和 LRU 一并释放。游戏更新或修复后重启服务，重新读取当前构建。首次访问会重新解码资源。

```powershell
$env:WOW_HOME = 'C:\Games\World of Warcraft'
$env:WOW_CACHE_MB = '320'
npm start
```

`WOW_CACHE_MB` 是服务端已转换资源的 LRU 上限，单位 MiB，默认 320。没有预分配整个预算。小内存机器可尝试 128 或 192，频繁在大城市之间往返可尝试 512。过小的上限会增加重复转换。浏览器、显存、CASC 地址索引、转换工作区和正在发送的数据另计。

访问 [本地资源统计](http://127.0.0.1:5188/data/stats.json) 可以看到缓存上限、当前和峰值字节数（`limit`、`used`、`peak`），以及命中、未命中、淘汰、并发合并、超大对象跳过缓存次数。 `indexBytes` 统计索引主要数组和数据页的字节数，不包含 Python 对象管理开销。

## 请求流程

1. [archive.py](../engine/casc/archive.py) 只读客户端自带的索引和归档。保留 zhCN 的 FileDataID、内容键、编码页和归档位置。按需查找目标记录，逐块解压 BLTE。派生索引不写入项目。
2. [server.mjs](../apps/game/server.mjs) 仅监听本机。静态代码由 Node 提供，`/data/` 是虚拟接口。资源由[子进程管道](../apps/game/asset-worker.mjs)传输，按 HTTP 背压分段写入，没有磁盘回退。响应发送 `Cache-Control: no-store`。中途取消仍会读完当前数据帧，保持下一条响应边界正确。
3. [asset_worker.py](../apps/game/asset_worker.py) 在一个常驻 Python 进程中处理请求。Node 允许最多 64 个在途请求，Python 使用六个线程。场景包构建串行，贴图可并行。只提供 WDT 中的地块、场景已声明的材质和已知 UI 资源。
4. [content.py](../apps/game/content.py) 把同一地块的 JSON、二进制和小地图作为一个缓存项。共享角色、技能、音频和基础 UI 组成另一个缓存项。独立贴图与世界地图各自按需生成。同键请求共享转换结果。每次命中移到最近使用端，插入前从另一端淘汰到足够容纳新数据。单项超过上限时直接传输，不挤走已有条目。
5. [blp.py](../engine/formats/blp.py) 批量解码 BLP2 的调色板和 DXT1/3/5 像素，区分透明度、纯 RGB 和反射遮罩。密集地块的新贴图优先解码原生较小层级，再按 256 像素最长边限制大小。浏览器仍按地块和引用计数释放 GPU 资源。
6. [atlas.py](../engine/formats/atlas.py) 在请求时拼接中文世界地图。服务不会创建 `public/data/` 或在 `.cache/` 留下游戏文件。[角色存档](characters.md)保存在本机服务器的 SQLite 数据库中，独立于游戏资源缓存。测试截图是独立的调试输出。

## 本机测量与复查

通过 `npm run test:assets` 使用独立 Chrome 角色，依次访问闪金镇、暴风城运河、城区交界、回镇、再次进入运河。下表为加入[暴风城居民](stormwind.md)后的一次实测，在地块与独立居民包都完成加载或回收后采样。浏览器贴图估算按池中图片宽 × 高 × 4 计算，不含地形数组纹理、mipmap、骨骼和渲染目标。

| 位置 | 服务端 LRU 合计 | 驻留地块 | 浏览器贴图估算 |
| --- | ---: | ---: | ---: |
| 闪金镇 | 64.8 MiB | 4 | 80.4 MiB |
| 暴风城运河 | 159.1 MiB | 1 | 235.4 MiB |
| 城区交界 | 200.2 MiB | 4 | 369.5 MiB |
| 返回闪金镇 | 200.2 MiB | 4 | 80.4 MiB |

默认预算在此路线未发生淘汰，回访运河没有新增未命中。独立的内存索引约 183.4 MiB。将预算调至 96 MiB 重测同一路线可触发淘汰和再次转换。冷启动、转换速度和内存随客户端版本及硬件变化。

- `python -B -m unittest tests.test_cache` 检查按字节淘汰、最近访问次序、并发合并、错误重试和大对象处理。
- `node tests/asset-test.mjs` 检查浏览器实际往返、资源响应头、缓存预算和项目资源目录是否变化。
- `python -B -m tools.verify_materials` 比对共享包及起始两个地块的原始 BLP 和内存编码结果。
- `npm run assets` 和 `python -B prepare.py --tile 30 48` 可单独检查转换，退出后释放结果。
