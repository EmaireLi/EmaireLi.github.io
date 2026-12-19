// 成都离线地图：只读取本站 assets/map/chengdu/ 下的文件，不请求任何外部地图服务。
// 用法：const { map, maplibregl } = await createChengduMap(containerEl, { zoom, center });
import * as maplibregl from "../vendor/maplibre-gl/maplibre-gl.mjs";

const MAP_BASE = new URL("./chengdu/", import.meta.url);
const CJK_FONT_FAMILY = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';

let protocolsRegistered = false;

async function gunzipIfNeeded(buffer) {
  const bytes = new Uint8Array(buffer);
  // 瓦片以 gzip 原样存放；若托管方已按 Content-Encoding 解压，这里直接使用。
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

async function fetchLocal(relativePath, signal) {
  const response = await fetch(new URL(relativePath, MAP_BASE), { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`地图资源加载失败：${relativePath}（${response.status}）`);
  return response.arrayBuffer();
}

function registerProtocols() {
  if (protocolsRegistered) return;
  protocolsRegistered = true;

  maplibregl.addProtocol("cdmap", async (params, abortController) => {
    const match = params.url.match(/^cdmap:\/\/(\d+)\/(\d+)\/(\d+)$/);
    if (!match) throw new Error(`无效瓦片地址：${params.url}`);
    const [, z, x, y] = match;
    const buffer = await fetchLocal(`tiles/${z}/${x}/${y}.pbf`, abortController.signal);
    // 范围外或空白海面没有瓦片文件：按空瓦片处理。
    return { data: buffer ? await gunzipIfNeeded(buffer) : new Uint8Array() };
  });

  maplibregl.addProtocol("cdglyph", async (params, abortController) => {
    const match = params.url.match(/^cdglyph:\/\/([^/]+)\/(\d+-\d+)$/);
    if (!match) throw new Error(`无效字形地址：${params.url}`);
    const font = decodeURIComponent(match[1]).split(",")[0].trim();
    const buffer = await fetchLocal(`glyphs/${encodeURIComponent(font)}/${match[2]}.pbf`, abortController.signal);
    // 中日文字由浏览器本机字体绘制（localIdeographFontFamily），本地只放拉丁与标点字形，缺失的区段返回空。
    return { data: buffer || new ArrayBuffer(0) };
  });
}

async function fetchJson(name) {
  const response = await fetch(new URL(name, MAP_BASE));
  if (!response.ok) throw new Error(`地图配置加载失败：${name}（${response.status}）`);
  return response.json();
}

export async function createChengduMap(container, options = {}) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("当前浏览器不支持离线地图（缺少 DecompressionStream），请升级浏览器。");
  }
  const [meta, style] = await Promise.all([fetchJson("meta.json"), fetchJson("style.json")]);
  registerProtocols();
  style.sprite = new URL(style.sprite, MAP_BASE).href;

  const [minLon, minLat, maxLon, maxLat] = meta.bounds;
  const map = new maplibregl.Map({
    container,
    style,
    center: options.center || meta.center,
    zoom: options.zoom ?? 11.5,
    minZoom: meta.minzoom,
    maxZoom: 18,
    maxBounds: [
      [minLon, minLat],
      [maxLon, maxLat],
    ],
    localIdeographFontFamily: CJK_FONT_FAMILY,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
  return { map, maplibregl, meta };
}

export { maplibregl };
