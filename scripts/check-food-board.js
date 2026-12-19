const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const data = require("../assets/food/chengdu-meta.json");
const { bounds } = require("../assets/map/chengdu/meta.json");

async function checkFilters() {
  const { filterShops, describe, prices, includeShop } = await import("../assets/food/filters.mjs");
  assert(!includeShop("夯", "五里关（已绝版）"));
  assert(!includeShop("顶级", "五里关"));
  assert(!includeShop("拉完了", "旧店"));
  const points = [[104.084, 30.63], [104.064, 30.642], [104.1, 30.7]].map(lngLat => ({ lngLat }));
  const chain = { name: "分店", rank: "顶级", detail: "预制川菜/砂锅 80r/p", meta: { points } };
  const local = { name: "小店", rank: "小吃", meta: { area: "江安", points: [] } };
  const closed = { name: "旧店", rank: "夯", detail: "川菜 40r/p", meta: { closed: true, points: [] } };
  const all = [chain, local, closed];
  const select = filters => filterShops(all, filters);
  assert.equal(describe(closed).price, prices[0]);
  assert.equal(describe(chain).price, prices[1]);
  assert.equal(describe({ ...chain, detail: "川菜 81r/p" }).price, prices[2]);
  assert.deepEqual(select({ price: [prices[3]] }), [local]);
  assert.deepEqual(select({ cuisine: ["川菜"], hideClosed: true }), [chain]);
  assert.deepEqual(select({ area: ["江安"], campus: true }), [local]);
  assert.deepEqual(select({ cuisine: ["小吃"], rank: ["夯"] }), []);
  const result = select({ rank: ["顶级", "NPC"], area: ["望江"], cuisine: ["砂锅"] });
  assert.deepEqual(result[0].meta.points, [points[0]]);
  assert.deepEqual(select({ area: ["连锁多店"], campus: true })[0].meta.points, points.slice(0, 2));
  assert.deepEqual(select({ area: ["市区"] })[0].meta.points, [points[2]]);
  assert.equal(chain.meta.points.length, 3);
}

async function check() {
  await checkFilters();
  const { inside, fromAmap } = await import("../assets/food/coordinates.mjs");
  const filename = "2026-11-30-成都今天吃什么成都美食从夯到拉记录贴持续更新中.html";
  const html = fs.readFileSync(path.join(__dirname, "../posts/articles", filename), "utf8");
  const names = [];
  const { includeShop } = await import("../assets/food/filters.mjs");
  let rank;
  for (const [, level, title] of html.matchAll(/<h([23])\b[^>]*>(.*?)<\/h\1>/gs)) {
    const text = title.replace(/<[^>]+>/g, "").trim();
    const name = text.split("｜")[0].trim();
    if (level === "2") rank = text;
    else if (includeShop(rank, name)) names.push(name);
  }
  assert(names.length > 0);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(Object.keys(data.places).sort(), names.sort());
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.crs, "WGS-84");
  assert.deepEqual(fromAmap(104.080986, 30.654697), [104.078425, 30.656971]);
  assert(!inside([30.65, 104.08], bounds));
  let count = 0;
  const missing = [];
  for (const name of names) {
    const { points } = data.places[name];
    assert(Array.isArray(points), name);
    if (!points.length) missing.push(name);
    const seen = new Set();
    for (const { lngLat, label } of points) {
      assert(inside(lngLat, bounds), name);
      assert.equal(typeof label, "string");
      assert(!seen.has(lngLat.join()), name);
      seen.add(lngLat.join());
      count++;
    }
  }
  console.log(names.length + " 家，" + count + " 个点。未标注：" + missing.join("、"));
}
check().catch(error => { console.error(error); process.exitCode = 1; });
