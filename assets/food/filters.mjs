export function includeShop(rank, name) {
  return rank !== "拉完了" && !name.includes("五里关");
}

// WGS-84 campus reference points shared with the local basemap preview.
const campuses = [
  ["江安", 103.9975, 30.5575],
  ["望江", 104.0838, 30.6305],
  ["华西", 104.0645, 30.6425],
];
export const areas = [...campuses.map(([name]) => name), "市区", "连锁多店"];
export const prices = ["≤40 元", "41–80 元", ">80 元", "未标价"];

function areaOf([lon, lat]) {
  // Approximate kilometres per degree around Chengdu.
  let nearest = "市区", distance = 1.5;
  for (const [name, x, y] of campuses) {
    const km = Math.hypot((lon - x) * 96, (lat - y) * 111);
    if (km <= distance) {
      nearest = name;
      distance = km;
    }
  }
  return nearest;
}

export function describe({ detail = "", name, rank }) {
  const match = detail.match(/(\d+)\s*r\/p$/i);
  const price = match ? prices[match[1] <= 40 ? 0 : match[1] <= 80 ? 1 : 2] : prices[3];
  const type = detail.slice(0, match?.index ?? detail.length).trim();
  const cuisines = type.split("/").filter(Boolean).map(value => {
    if (value === "预制川菜") return "川菜";
    if (value === "泰餐") return "东南亚料理";
    return value;
  });
  if (rank === "小吃") cuisines.push("小吃");
  if (!cuisines.length) cuisines.push(name.endsWith("铁板烧") ? "铁板烧" : "未分类");
  return { price, cuisines };
}

// OR within each group, AND across groups. Always work on a projection of
// the original points so that changing filters cannot alter the picker export.
export function filterShops(shops, filters) {
  const matches = (key, value) => !filters[key]?.length || filters[key].includes(value);
  return shops.flatMap(shop => {
    const { meta, rank } = shop;
    const { price, cuisines } = describe(shop);
    if (!matches("rank", rank) || !matches("price", price)
      || !cuisines.some(c => matches("cuisine", c))
      || (filters.hideClosed && meta.closed)) return [];

    const chain = meta.points.length > 1 && filters.area?.includes("连锁多店");
    function inArea(area) {
      if (filters.campus && !campuses.some(([name]) => name === area)) return false;
      return chain || matches("area", area);
    }
    if (!meta.points.length) return inArea(meta.area) ? [shop] : [];
    const points = meta.points.filter(point => inArea(point.area || meta.area || areaOf(point.lngLat)));
    return points.length ? [{ ...shop, meta: { ...meta, points } }] : [];
  });
}
