# 汕头公交线网编辑器 · Shantou Bus Map

用于绘制带真实路名的严格横竖网格公交线网。第一阶段为金平区、龙湖区的主要道路及 OpenStreetMap（OSM）已收录的公交途经道路。地图为示意图，不是导航地图，也不是官方线路信息。

## [直接打开公交线网编辑器](https://skyskitown.github.io/Shantou-Bus-Map/)

## 道路方向校对（V4）

按原始 OSM 节点的坐标逐一计算 187 个具名项目的主轴，正东横向、正南纵向；只对真正斜向的东海岸局部街区按当地路网两组正交轴示意归类。不会再仅凭路名后缀或所在区域决定横纵向。同名不同方向的华山北路/华山南路、天山北路/天山南路分别布局。

- 天山北路、华山北路：横向；同名南路保持纵向。汕北大道及金鸿公路：纵向；东海岸大道及与其直接相连的津溪大桥、外砂河大桥：同一横向走廊。
- 湾津西一街：横向；东海岸斜向街区的方向结合原始节点相对关系判断。
- [方向审计表](data/direction-audit.json)：包含逐路坐标主轴、原始坐标横纵跨度、示意方向、待复核分类及 OSM 道路片段数量，非逐条商业地图人工确认。近 45° 的路段和极短源数据条目仍需复核。
- 旧版已编辑的本地项目不会被自动覆盖；仅未修改的 V3 官方底图自动升级。如果仍显示旧底图，请先导出备份，再点击“载入初始井字底图”。

## 快速使用

首次访问时，GitHub Pages 加载 `data/initial.json` 中的原始道路，并自动生成新版标准井字形路网。如果该数据文件未生成，可以在编辑器内下载初始道路，或导入 Overpass JSON。下载来自 OSM 的道路数据并非公交站点、实际线路的自动补全。

- **查看**：拖动、滚轮缩放，搜索路名、站名及线路，点击结果定位。点击道路或站点编辑信息。
- **道路**：输入名称，在地图依次点击网格点，保存。绘制的线段自动转为横竖直角；既有网格节点可连通。
- **站点**：输入站名，点击道路节点，保存。
- **线路**：填写名称、方向、颜色；依次点选站点或道路途经点。系统沿连通图寻路，若走向不符合实际，请补充道路途经点。一个方向建立一条记录，环线自动回到起点。选中已有线路可编辑方向、颜色、路径、显示状态。
- **保存**：数据存在当前浏览器的 localStorage；不同设备不会自动同步，请定期导出 JSON。导入会替换当前地图。清空浏览器数据会清除本地修改。
- **导出**：JSON 保留可编辑数据；SVG 为简单矢量线网图（不是屏幕视图的完全复刻）。

## 部署（GitHub Pages）

1. 创建公开仓库 `SkyskiTown/Shantou-Bus-Map`，默认分支 `main`，将项目文件上传至根目录。
2. 在 Settings → Pages → Build and deployment → Source 选择 **GitHub Actions**。
3. 在 Actions → Build and deploy grid map → Run workflow，运行 main。
4. 构建先运行核心测试，然后在未提供 `data/initial.json` 时，通过 Overpass 自动下载并生成真实道路；若下载失败，改用 Geofabrik 广东公开 PBF，依据两个区的 OSM 行政区边界提取真实路网。生成后的数据经格式和路名数量校验，保存在仓库中，后续部署无需重新下载。只有成功获得足够数量的道路才发布 Pages；下载失败会显示失败而不会发布虚假的初始数据。若公开 Overpass 服务繁忙，可等待后手动再次运行，或预先生成并提交初始数据。

不需要 API Key、后端数据库或商业地图账户。运行 GitHub Pages 和公开仓库的标准 GitHub-hosted runner 时，请遵循 GitHub 的免费使用条款；不要启用付费大型 runner。

## 本地生成初始数据

```sh
node scripts/update-initial.cjs
# 或使用已下载的 Overpass 原始 JSON：
node scripts/update-initial.cjs path/to/overpass.json
python -m http.server 8080
```

查询条件：金平区 OSM relation 3283307、龙湖区 OSM relation 3283308；trunk、primary、secondary、tertiary 及其连接线，另包含两区内映射到公交 route relation 的 highway。开放数据的边界或公交关系可能不完整，跨区道路也可能延伸出边界，不能当作完整行政区裁切。`data/road-audit.json` 记录少量政府公告中的公交途经道路名称用于补漏检查；这些名称不会被伪造为道路坐标。

- 数据源：[OpenStreetMap](https://www.openstreetmap.org/copyright) / [汕头 OSM Wiki](https://wiki.openstreetmap.org/wiki/Zh-hans:Shantou) / Overpass API。
- 道路数据授权：© OpenStreetMap contributors，ODbL 1.0。导出、传播衍生数据库应保留署名及许可要求。
- 新版连续井字布局：将每条具名道路整体安排在一条水平线或垂直线上，同名道路合并成连续且可选点、可编辑的整体，源数据缺口按示意连通，平行道路落在统一网格线上。依据共享原始节点、短无名连接道路及源连接路径，对接真实关联道路的示意交叉点，并绘制必要的横竖衔接线。默认显示连通的具名路网；数据中没有接入路网的独立名字保留在列表、标注待核实，可通过搜索或勾选“显示原始连接及待核实路段”查看，不会凭空接到附近路口。首次打开显示中心城区，◎回到市区中心，⤢查看全部。路名按缩放级别及避让规则显示；使用搜索查看全部收录的名字。示意图会拉伸道路，同名曲折道路被简化；缺口补齐及转接线是示意表达并非新增已验证的地理道路，视觉上的交叉不一定是原始路口，不能当作实际地理或导航信息。旧版本本地编辑数据会尝试在保留站点与途经点身份的前提下转换；建议先导出备份。
- 路径算法用于示意绘图，不保证现实公交允许通行；线路上下行和停站需要人工确认。未将 OSM 公交关系直接作为当前公交线网发布。
- 人工校对来源：[市交通运输局 2026-05-09 公告](https://www.shantou.gov.cn/jtj/zwgk/tzgg/content/post_2534116.html)、[公交线路调整公示 1](https://www.shantou.gov.cn/stsjtysj/gkmlpt/content/2/2407/post_2407145.html)、[公示 2](https://www.shantou.gov.cn/jtj/zwgk/tzgg/content/post_2407144.html)。公示仅用于道路名核验，不据此判定线路现状。

## 测试

```sh
node --test tests/core.test.cjs
```

测试夹具为虚构几何和名称，独立于产品数据，不用于正式地图。
