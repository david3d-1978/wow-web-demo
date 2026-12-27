# CASC 资源浏览器

按文件编号浏览本机 CASC，检查模型、动画、贴图、声音和引用关系。启动后可打开[火鹰](http://127.0.0.1:5189/#512303)或[闪金镇地块](http://127.0.0.1:5189/#777833)。首页提供[藏品](http://127.0.0.1:5189/collections)、[资源浏览器](http://127.0.0.1:5189/resources)和[地图](http://127.0.0.1:5189/maps)三个入口。进入藏品可查看坐骑，切至「套装」可按职业试穿 T1～T36，在[武器与盾牌](http://127.0.0.1:5189/weapons)中按名称、编号、类型和品质搭配装备后点击「试骑坐骑」。也可直接打开[战士 T19 剑盾骑乘预览](http://127.0.0.1:5189/collections?raid=939&main=blade&off=lion#514089?mount=38046)。详见[使用指南](https://github.com/david3d-1978/wow-web-demo/blob/main/docs/asset-browser.md)。

使用 Node.js 24、Python 3.12 和已安装的 WoW 正式服客户端。将独立 ZIP 完整解压到可写目录，在包含 `Setup.cmd` 的目录运行命令。首次安装依赖需要网络。

1. Windows 用户运行 `Setup.cmd`，选择包含 Data 和 .build.info 的游戏根目录。
2. 双击 `Browse.cmd` 或运行 `npm run browser`，访问 [本机入口](http://127.0.0.1:5189/)。在独立包内也可以运行 `npm start`。
3. 在服务窗口按 Ctrl+C 停止。客户端路径保存在本目录的 wow.local.txt，可用环境变量 WOW_HOME 覆盖。

手动安装时在同一目录执行以下命令。若有 Python 虚拟环境，请先激活。

```sh
python -m pip install -r requirements.txt
npm ci --ignore-scripts
npm run configure
npm run browser
```

点击「坐骑」可按中文名搜索，例如「棕马」「金色狮鹫」「堕落火鹰」。选择骑手种族、性别和姿势，点起飞、飞行、降落等动作进行预览。缺少的动作会置灰。空格暂停，F 重置视角，取消勾选「显示骑手」可单看模型。

可在启动目录放置可选的 `community-listfile.csv` 或 `listfile.csv.gz`，也可以用 `npm start -- --listfile "文件路径"` 指定名称表。没有名称表时仍可按文件编号预览。名称表与游戏资源不在包内。浏览器不打开角色数据库。

此包只含运行源码和依赖清单。游戏数据由本机 CASC 按需读取。开发仓库中从仓库根目录运行 `npm run pack:browser` 即可重新生成独立包。

[查看发布版本及校验值](https://github.com/david3d-1978/wow-web-demo/releases/latest) · [项目主页](https://github.com/david3d-1978/wow-web-demo)
