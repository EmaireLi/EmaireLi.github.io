#!/usr/bin/env node
/*
 * 生成成都离线地图资源（assets/map/chengdu/）。
 *
 *   tiles  从 Protomaps 每日构建裁出成都范围，拆成 tiles/{z}/{x}/{y}.pbf（保留 gzip 原样存放）
 *          需要 go-pmtiles CLI：brew install pmtiles，或设置 PMTILES_BIN=<路径>
 *          可选 PROTOMAPS_BUILD=YYYYMMDD 指定构建日期，默认前两天
 *
 *   style  用 @protomaps/basemaps 生成 style.json；依赖装在仓库之外：
 *          npm install --prefix /tmp/personal-site-map --no-save @protomaps/basemaps@5.7.2
 *          NODE_PATH=/tmp/personal-site-map/node_modules node scripts/build-chengdu-map.cjs style
 *
 * 字形（glyphs/）与图标（sprites/）是一次性下载的静态文件，见 assets/map/chengdu/NOTICE.md。
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "assets/map/chengdu");
const BBOX = [103.78, 30.38, 104.32, 30.9]; // minLon, minLat, maxLon, maxLat
const MIN_ZOOM = 10;
const MAX_ZOOM = 15;
const CENTER = [104.04, 30.62];

function lonToX(lon, z) {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

function latToY(lat, z) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * 2 ** z);
}

function defaultBuildDate() {
  const d = new Date(Date.now() - 2 * 24 * 3600 * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function runTile(bin, archive, z, x, y) {
  return new Promise((resolve, reject) => {
    execFile(bin, ["tile", archive, String(z), String(x), String(y)], { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

async function buildTiles() {
  const bin = process.env.PMTILES_BIN || "pmtiles";
  const build = process.env.PROTOMAPS_BUILD || defaultBuildDate();
  const url = `https://build.protomaps.com/${build}.pmtiles`;
  const archive = path.join(os.tmpdir(), `chengdu-${build}.pmtiles`);

  if (!fs.existsSync(archive)) {
    console.log(`extract ${url}`);
    execFileSync(bin, ["extract", url, archive, `--bbox=${BBOX.join(",")}`, `--minzoom=${MIN_ZOOM}`, `--maxzoom=${MAX_ZOOM}`], { stdio: "inherit" });
  }

  const tilesDir = path.join(OUT, "tiles");
  fs.rmSync(tilesDir, { recursive: true, force: true });

  const jobs = [];
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z += 1) {
    const [x0, x1] = [lonToX(BBOX[0], z), lonToX(BBOX[2], z)];
    const [y0, y1] = [latToY(BBOX[3], z), latToY(BBOX[1], z)];
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) jobs.push([z, x, y]);
  }

  let written = 0;
  let bytes = 0;
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const [z, x, y] = jobs[next++];
      const data = await runTile(bin, archive, z, x, y);
      if (!data.length) continue;
      const file = path.join(tilesDir, String(z), String(x), `${y}.pbf`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
      written += 1;
      bytes += data.length;
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));

  const metaFile = path.join(OUT, "meta.json");
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, "utf8")) : {};
  Object.assign(meta, {
    bounds: BBOX,
    center: CENTER,
    minzoom: MIN_ZOOM,
    maxzoom: MAX_ZOOM,
    source: `Protomaps Basemap build ${build} (OpenStreetMap)`,
  });
  fs.writeFileSync(metaFile, `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`tiles: ${written}/${jobs.length} written, ${(bytes / 1048576).toFixed(1)} MiB`);
}

// 站点浅蓝毛玻璃配色；川大校区所在的 school 用地稍微提亮成淡蓝紫，便于辨认。
const FLAVOR_OVERRIDES = {
  background: "#eef3f6",
  earth: "#f1f4f6",
  park_a: "#dcebe1",
  park_b: "#c6e2cf",
  wood_a: "#dcebe1",
  wood_b: "#c6e2cf",
  scrub_a: "#e1ece4",
  scrub_b: "#cfe5d6",
  school: "#e1e6f5",
  hospital: "#f1e4e6",
  industrial: "#e7ecf0",
  pedestrian: "#eef1f3",
  water: "#b8d8ea",
  buildings: "#dfe5ea",
  railway: "#a3afbb",
  boundaries: "#b4bec8",
  minor_casing: "#dbe2e8",
  minor_service_casing: "#dbe2e8",
  link_casing: "#d3dbe2",
  major_casing_early: "#d3dbe2",
  major_casing_late: "#d3dbe2",
  highway_casing_early: "#d7cdb8",
  highway_casing_late: "#d7cdb8",
  highway: "#fbf5e6",
  roads_label_minor: "#6f7c88",
  roads_label_major: "#5a6875",
  subplace_label: "#6f7c88",
  subplace_label_halo: "#f4f7f9",
  city_label: "#33414e",
  city_label_halo: "#f4f7f9",
  landcover: {
    grassland: "rgba(222, 238, 226, 1)",
    barren: "rgba(244, 241, 232, 1)",
    urban_area: "rgba(234, 238, 241, 1)",
    farmland: "rgba(226, 238, 224, 1)",
    glacier: "rgba(255, 255, 255, 1)",
    scrub: "rgba(229, 238, 226, 1)",
    forest: "rgba(210, 231, 218, 1)",
  },
};

function buildStyle() {
  let basemaps;
  try {
    basemaps = require("@protomaps/basemaps");
  } catch (error) {
    console.error("缺少 @protomaps/basemaps，安装方式见脚本顶部注释。");
    process.exit(1);
  }
  const flavor = { ...basemaps.namedFlavor("light"), ...FLAVOR_OVERRIDES };
  flavor.landcover = { ...basemaps.namedFlavor("light").landcover, ...FLAVOR_OVERRIDES.landcover };
  const layers = basemaps.layers("protomaps", flavor, { lang: "zh-Hans" });

  const style = {
    version: 8,
    name: "Chengdu offline",
    // 运行时由 chengdu-map.mjs 注册的 cdmap:// 与 cdglyph:// 协议读取本地文件；sprite 在运行时换成绝对地址。
    glyphs: "cdglyph://{fontstack}/{range}",
    sprite: "sprites/light",
    sources: {
      protomaps: {
        type: "vector",
        tiles: ["cdmap://{z}/{x}/{y}"],
        minzoom: MIN_ZOOM,
        maxzoom: MAX_ZOOM,
        bounds: BBOX,
        attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a> · <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a>',
      },
    },
    layers,
  };
  fs.writeFileSync(path.join(OUT, "style.json"), `${JSON.stringify(style)}\n`);
  console.log(`style: ${layers.length} layers`);
}

const command = process.argv[2];
if (command === "tiles") {
  buildTiles().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (command === "style") {
  buildStyle();
} else {
  console.error("用法: node scripts/build-chengdu-map.cjs <tiles|style>");
  process.exit(1);
}
