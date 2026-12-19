# 成都离线地图资源说明

- `tiles/`：矢量瓦片，裁自 [Protomaps Basemap](https://protomaps.com) 每日构建，数据来自 © [OpenStreetMap](https://www.openstreetmap.org/copyright) 贡献者，按 ODbL 授权。页面右下角保留署名。
- `style.json`：由 [@protomaps/basemaps](https://github.com/protomaps/basemaps)（BSD-3-Clause）生成，配色按本站调整。
- `glyphs/`：Noto Sans 字形 PBF，来自 [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets)，SIL Open Font License。只保留拉丁字母与标点区段，中日文字由访客本机字体绘制。
- `sprites/`：地图图标，来自 protomaps/basemaps-assets `sprites/v4`。
- 地图库：`assets/vendor/maplibre-gl/`，MapLibre GL JS 6.22.0，BSD-3-Clause（见同目录 `LICENSE.txt`）。

范围：东经 103.78–104.32，北纬 30.38–30.90；缩放 10–15 级（更高级别由 15 级数据放大显示）。
坐标系为 WGS-84；从高德/腾讯（GCJ-02）或百度（BD-09）取得的坐标需要换算后再使用。

重新生成：见 `scripts/build-chengdu-map.cjs` 顶部注释。
