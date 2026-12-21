# WoW Web Demo

创建战士、法师或弓箭手，从闪金镇前往暴风城、西部荒野和死亡矿井。按 J，选择「套装 → 全职业图鉴」可试穿 T1～T36。详见[操作与任务指南](https://github.com/david3d-1978/wow-web-demo#玩法)和[存档说明](https://github.com/david3d-1978/wow-web-demo/blob/main/docs/characters.md)。

使用 Node.js 24、Python 3.12 和已安装的 WoW 正式服客户端。将独立 ZIP 完整解压到可写目录，在包含 `Setup.cmd` 的目录运行命令。首次安装依赖需要网络。

1. Windows 用户运行 `Setup.cmd`，选择包含 Data 和 .build.info 的游戏根目录。
2. 双击 `Play.cmd` 或运行 `npm run game`，访问 [本机入口](http://127.0.0.1:5188/)。在独立包内也可以运行 `npm start`。
3. 在服务窗口按 Ctrl+C 停止。客户端路径保存在本目录的 wow.local.txt，可用环境变量 WOW_HOME 覆盖。

按 **J** 打开坐骑藏品，搜索「白马」或「堕落火鹰」，点击「收藏」后可以召唤，也可拖入快捷栏。支持地面和飞行筛选。图鉴数据直接从本机游戏客户端读取，无需另装资源浏览器。

手动安装时在同一目录执行以下命令。若有 Python 虚拟环境，请先激活。

```sh
python -m pip install -r requirements.txt
npm ci --ignore-scripts
npm run configure
npm run game
```

角色保存在本机服务器的 SQLite 数据库。Windows 默认路径为 `%LOCALAPPDATA%\GoldshireDemo\characters.sqlite`。更新时保留该目录，在同一个系统账号下启动即可读取原有角色。不要在两个目录里同时启动游戏服务。

此包只含运行源码和依赖清单。游戏数据由本机 CASC 按需读取。开发仓库中从仓库根目录运行 `npm run pack:game` 即可重新生成独立包。

[查看发布版本及校验值](https://github.com/david3d-1978/wow-web-demo/releases/latest) · [项目主页](https://github.com/david3d-1978/wow-web-demo)
