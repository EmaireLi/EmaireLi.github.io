import { inside, fromAmap } from "./coordinates.mjs";
import { areas, describe, filterShops, includeShop, prices } from "./filters.mjs";

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const node = element("button", text);
  node.type = "button";
  node.onclick = action;
  return node;
}

function stylesheet(path) {
  const link = element("link");
  link.rel = "stylesheet";
  link.href = new URL(path, import.meta.url);
  document.head.append(link);
  return link;
}

const picking = new URLSearchParams(location.search).has("pick");
const article = document.querySelector(".article-content");
const tabs = element("div", "", "food-tabs");
const original = button("原文", () => show(false));
const view = button(picking ? "地图标点" : "地图", () => show(true));
const panel = element("section", "", "food-panel");
// Also handle an older cached script.js that still inserts the generic outline.
document.querySelectorAll(".reading-toc-rail, .reading-toc-drawer").forEach(node => node.remove());
const styleVersion = new URL(import.meta.url).search || "?v=map-5";
tabs.append(original, view);
article.before(tabs, panel);
let loading, data, shops, refreshMap, fitResults;
panel.hidden = true;
tabs.hidden = true;
function show(open) {
  tabs.hidden = false;
  if (!picking) {
    const url = new URL(location.href);
    if (open) url.searchParams.set("map", "1");
    else url.searchParams.delete("map");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }
  document.body.classList.toggle("food-open", open);
  article.hidden = open;
  panel.hidden = !open;
  original.setAttribute("aria-pressed", String(!open));
  view.setAttribute("aria-pressed", String(open));
  if (!open) return;
  loading ??= initialize().catch(error => {
    console.error(error);
    panel.replaceChildren(element("p", "地图加载失败，请检查网络和浏览器 WebGL 支持。"),
      button("重试", () => show(true)));
    loading = null;
  });
  loading.then(map => {
    if (map && !panel.hidden) { map.resize(); fitResults?.(); }
  });
}

function review(heading) {
  show(false);
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "center" });
  heading.classList.add("food-highlight");
  setTimeout(() => heading.classList.remove("food-highlight"), 2400);
}

const colors = { "夯": "#c52f43", "顶级": "#d56b13", "人上人": "#167e72", NPC: "#4173ac", "小吃": "#9455ad" };
function readShops(data) {
  let rank;
  const shops = [];
  for (const heading of article.querySelectorAll("h2,h3")) {
    if (heading.tagName === "H2") {
      rank = heading.textContent.trim().split("单开帖")[0];
      continue;
    }
    const [name, detail] = heading.textContent.trim().split("｜");
    if (!includeShop(rank, name)) continue;
    const next = heading.nextElementSibling;
    const text = next?.matches("p:not(.post-tags)") ? next.textContent.trim() : "";
    const meta = data.places[name] ??= { points: [] };
    shops.push({ name, detail, rank, heading, meta, excerpt: text.slice(0, 40) + (text.length > 40 ? "…" : "") });
  }
  data.places = Object.fromEntries(shops.map(shop => [shop.name, shop.meta]));
  return shops;
}

async function initialize() {
  panel.textContent = "正在加载成都地图…";
  const css = stylesheet("../vendor/maplibre-gl/maplibre-gl.css");
  const [{ createChengduMap }] = await Promise.all([
    import("../map/chengdu-map.mjs"),
    new Promise((resolve, reject) => { css.onload = resolve; css.onerror = reject; })
  ]);
  const legend = element("div", "", "food-legend");
  for (const [rank, color] of Object.entries(colors)) {
    const item = element("span", rank);
    item.style.setProperty("--rank", color);
    legend.append(item);
  }
  const side = element("div", "", "food-side");
  const canvas = element("div", "", "food-canvas");
  const status = element("div", "", "food-status");
  status.role = "status";
  panel.replaceChildren(canvas, legend, side, status);
  const { map, maplibregl, meta } = await createChengduMap(canvas);
  const popup = new maplibregl.Popup({ maxWidth: "260px", offset: 10, anchor: "bottom", focusAfterOpen: false });
  let selected = shops[0], active = null;
  let onlyShop = null;
  const markers = [];
  const pins = new Map();
  const list = element("div", "", "food-list");
  const tools = element("div", "", "food-tools");
  side.append(tools, list);

  function inspect(shop, point) {
    if (picking) select(shop, point);
    const card = element("div", "", "food-card");
    const nearby = visibleShops().flatMap(entry => entry.meta.points
      .filter(p => p.lngLat[0] === point.lngLat[0] && p.lngLat[1] === point.lngLat[1])
      .map(p => ({ shop: entry, point: p })));
    if (nearby.length > 1) {
      const choices = element("select");
      choices.setAttribute("aria-label", "切换同位置门店");
      nearby.forEach((entry, i) => choices.add(new Option(entry.shop.name + " · " + entry.point.label, i)));
      choices.selectedIndex = nearby.findIndex(entry => entry.point === point);
      choices.onchange = () => {
        const entry = nearby[choices.selectedIndex];
        inspect(entry.shop, entry.point);
        popup.getElement().querySelector("select")?.focus({ preventScroll: true });
      };
      card.append(choices);
    }
    card.append(element("strong", [shop.name, point.label].filter(Boolean).join(" · ")));
    if (point.address) {
      const prefix = point.locationType === "mall" ? "商场位置 · " : "";
      card.append(element("div", prefix + point.address, "food-address"));
    }
    card.append(
      element("div", [shop.rank, shop.detail].filter(Boolean).join(" ｜ ")),
      element("p", shop.excerpt), button("看点评", () => review(shop.heading)));
    popup.setLngLat(point.lngLat).setDOMContent(card).addTo(map);
    // Keep the full popup above the pin, clear of the attribution controls.
    const rect = popup.getElement().getBoundingClientRect();
    const frame = canvas.getBoundingClientRect();
    const dx = Math.min(0, rect.left - frame.left - 8) + Math.max(0, rect.right - frame.right + 8);
    const dy = Math.min(0, rect.top - frame.top - 8) + Math.max(0, rect.bottom - frame.bottom + 42);
    if (dx || dy) map.panBy([dx, dy], { duration: 0 });
  }

  function locate(shop, point) {
    if (canvas.getBoundingClientRect().top < 0) canvas.scrollIntoView({ block: "center" });
    map.jumpTo({ center: point.lngLat, zoom: Math.max(14, map.getZoom()) });
    inspect(shop, point);
  }

  function visibleShops() {
    return onlyShop ? [onlyShop] : shops;
  }

  function draw() {
    const visible = visibleShops();
    for (const item of legend.children) {
      item.hidden = Boolean(onlyShop) && item.textContent !== onlyShop.rank;
    }
    const counts = new Map();
    for (const { meta } of visible) {
      for (const { lngLat } of meta.points) {
        const key = lngLat.join();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    popup.remove();
    markers.splice(0).forEach(m => m.remove());
    pins.clear();
    list.replaceChildren();
    for (const marked of [true, false]) {
      const group = visible.filter(s => Boolean(s.meta.points.length) === marked);
      if (group.length) list.append(element("strong", (marked ? "已标注" : "未标注") + " · " + group.length));
      for (const shop of group) {
        const points = shop.meta.points;
        const row = button(shop.name + (marked ? " · " + points.length : ""), () => {
          if (picking && !marked) select(shop);
          else if (!marked) review(shop.heading);
          else if (picking) locate(shop, points[0]);
          else {
            onlyShop = onlyShop === shop ? null : shop;
            draw();
            fitResults();
            const target = Array.from(list.querySelectorAll("button")).find(b => b.dataset.shop === shop.name);
            target?.focus({ preventScroll: true });
            if (canvas.getBoundingClientRect().top < 0) canvas.scrollIntoView({ block: "start" });
          }
        });
        if (marked && !picking) {
          row.setAttribute("aria-pressed", String(onlyShop === shop));
          if (onlyShop === shop) row.append("　取消筛选 ×");
        }
        row.style.setProperty("--rank", colors[shop.rank]);
        row.dataset.shop = shop.name;
        list.append(row);
        for (const point of points) {
          const pin = button("", e => { e.stopPropagation(); inspect(shop, point); });
          pin.className = "food-pin";
          const count = counts.get(point.lngLat.join());
          if (count > 1) pin.textContent = String(count);
          pin.title = [shop.name, point.label, shop.rank].filter(Boolean).join(" · ");
          pin.setAttribute("aria-label", count > 1 ? pin.title + "，此处共 " + count + " 家" : pin.title);
          pin.style.setProperty("--rank", colors[shop.rank]);
          const marker = new maplibregl.Marker({ element: pin })
            .setLngLat(point.lngLat).addTo(map);
          marker.on("dragend", () => {
            select(shop, point);
            save(marker.getLngLat().toArray());
            marker.setLngLat(point.lngLat);
          });
          pins.set(point, marker);
          markers.push(marker);
        }
      }
    }
    status.textContent = markers.length + " 个位置 · 分店信息持续补充中，营业情况以门店为准。";
    if (picking) select(selected, active);
  }

  const current = element("strong");
  const branches = element("select");
  branches.setAttribute("aria-label", "编辑位置");
  const label = element("input");
  label.placeholder = "分店名（可选）";
  label.setAttribute("aria-label", "分店名");
  const coords = element("input");
  coords.placeholder = "高德经度,纬度";
  coords.setAttribute("aria-label", coords.placeholder);
  const remove = button("删除位置", () => {
    if (!active || !confirm("删除这个位置？")) return;
    selected.meta.points.splice(selected.meta.points.indexOf(active), 1);
    active = null;
    draw();
  });

  function select(shop, point = null) {
    popup.remove();
    for (const [position, marker] of pins) {
      marker.setDraggable(position === point);
      marker.getElement().classList.toggle("food-active", position === point);
    }
    selected = shop;
    active = point;
    current.textContent = shop.name;
    label.value = point?.label || "";
    coords.value = "";
    remove.disabled = !point;
    branches.replaceChildren(new Option("＋ 新增位置", ""));
    shop.meta.points.forEach((p,i) => branches.add(new Option(p.label || "位置 " + (i+1), i)));
    branches.value = point ? String(shop.meta.points.indexOf(point)) : "";
    for (const row of list.querySelectorAll("button")) {
      row.setAttribute("aria-pressed", String(row.dataset.shop === shop.name));
    }
    status.textContent = point ? "WGS-84 · " + point.lngLat.join(", ") + " · 点击地图移动此点" : "点击地图或输入高德坐标新增位置。";
  }

  function save(position) {
    if (!inside(position, meta.bounds)) {
      status.textContent = "坐标超出地图范围，请检查经纬度顺序。";
      return;
    }
    if (!active) {
      active = {};
      selected.meta.points.push(active);
    }
    delete active.coordSource;
    delete active.locationType;
    if (!active.address) delete active.source;
    active.lngLat = position.map(n => +n.toFixed(6));
    active.label = label.value.trim();
    draw();
  }

  if (picking) {
    branches.onchange = () => {
      if (!branches.value) select(selected);
      else locate(selected, selected.meta.points[branches.value]);
    };
    label.onchange = () => {
      if (!active) return;
      if (active.label !== label.value.trim()) {
        delete active.address;
        delete active.addressSource;
        delete active.source;
      }
      active.label = label.value.trim();
      const index = selected.meta.points.indexOf(active);
      branches.options[index + 1].text = active.label || "位置 " + (index + 1);
      const pin = pins.get(active).getElement();
      pin.title = [selected.name, active.label, selected.rank].filter(Boolean).join(" · ");
      pin.setAttribute("aria-label", pin.title);
      popup.remove();
    };
    map.on("click", e => {
      if (!e.originalEvent.target.closest(".food-pin,.maplibregl-popup")) save(e.lngLat.toArray());
    });
    const convert = button("转换并定位", () => {
      const match = coords.value.trim().match(/^(\d+(?:\.\d+)?)[，,\s]+(\d+(?:\.\d+)?)$/);
      if (!match) {
        status.textContent = "请输入高德经度和纬度，用逗号分隔。";
        return;
      }
      const point = fromAmap(+match[1], +match[2]);
      save(point);
      if (inside(point, meta.bounds)) map.jumpTo({ center: point, zoom: 15 });
    });
    const download = button("导出 JSON", () => {
      const a = element("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], {type:"application/json"}));
      a.download = "chengdu-meta.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    });
    tools.append(current, branches, label, coords, convert, remove, download,
      element("small", "仅本页暂存，刷新前请导出。"));
  }
  fitResults = () => {
    if (!markers.length || panel.hidden) return;
    const bounds = new maplibregl.LngLatBounds();
    markers.forEach(m => bounds.extend(m.getLngLat()));
    map.fitBounds(bounds, { padding: 32, maxZoom: 14, duration: 0 });
  };
  refreshMap = () => {
    onlyShop = null;
    draw();
    list.scrollTop = 0;
    fitResults();
  };
  draw();
  return map;
}

function createMenu() {
  const menu = element("details", "", "food-menu");
  menu.open = true;
  const title = element("summary");
  title.append(element("span", "成都食单"));
  title.setAttribute("aria-label", "成都食单 · 文章目录");
  const nav = element("nav");
  nav.setAttribute("aria-label", "文章目录");
  menu.append(title, nav);
  panel.before(menu);

  return results => {
    menu.hidden = !results.length;
    nav.replaceChildren();
    let row, previous;
    for (const shop of results) {
      if (shop.rank !== previous) {
        row = element("div", "", "food-menu-row");
        row.append(element("strong", shop.rank), element("div"));
        nav.append(row);
        previous = shop.rank;
      }
      const link = element("a", shop.name);
      link.href = "#" + encodeURIComponent(shop.heading.id);
      row.lastElementChild.append(link);
    }
  };
}

function setupFilters(allShops) {
  const updateMenu = createMenu();
  const toolbar = element("div", "", "food-toolbar");
  const controls = element("div", "", "food-filters");
  controls.id = "food-filters";
  controls.hidden = true;
  const summary = element("div", "", "food-summary");
  summary.role = "status";
  const toggle = button("筛选", () => {
    controls.hidden = !controls.hidden;
    toggle.setAttribute("aria-expanded", String(!controls.hidden));
  });
  toggle.setAttribute("aria-controls", controls.id);
  toggle.setAttribute("aria-expanded", "false");
  const reset = button("重置", () => {
    for (const input of inputs) input.checked = false;
    apply();
  });
  tabs.before(toolbar);
  toolbar.append(tabs, toggle, reset);
  toolbar.after(controls, summary);

  const inputs = [];
  const params = new URLSearchParams(location.search);
  function group(title, key, choices) {
    const field = element("fieldset");
    const options = element("div");
    field.append(element("legend", title));
    for (const value of choices) {
      const label = element("label");
      const input = element("input");
      input.type = "checkbox";
      input.name = key || value[0];
      input.value = key ? value : "1";
      input.checked = params.getAll(input.name).includes(input.value);
      input.onchange = () => apply();
      label.append(input, element("span", key ? value : value[1]));
      options.append(label);
      inputs.push(input);
    }
    field.append(options);
    controls.append(field);
  }
  group("等级", "rank", Object.keys(colors));
  group("品类", "cuisine", new Set(allShops.flatMap(shop => describe(shop).cuisines)));
  group("人均", "price", prices);
  group("区域", "area", areas);
  group("其他", null, [["hideClosed", "隐藏绝版"], ["campus", "只看学校周边"]]);
  controls.append(element("small", "校区按原文标注或距校区参考点约 1.5 公里划分，其余已定位分店归入市区。连锁多店指已标注多个位置的店。"));

  function apply(initial = false) {
    const url = new URL(location.href);
    const filters = {};
    const chosen = [];
    for (const input of inputs) url.searchParams.delete(input.name);
    for (const input of inputs) {
      if (!input.checked) continue;
      (filters[input.name] ??= []).push(input.value);
      chosen.push(input.nextElementSibling.textContent);
      url.searchParams.append(input.name, input.value);
    }
    const active = chosen.length > 0;
    reset.hidden = !active;
    toggle.textContent = active ? "筛选 · " + chosen.length : "筛选";
    shops = active ? filterShops(allShops, filters) : allShops;
    updateMenu(shops);
    const total = shops.reduce((count, shop) => count + shop.meta.points.length, 0);
    summary.hidden = !active;
    const result = shops.length ? shops.length + " 家店 · " + total + " 个标记" : "没有符合条件的店，试试减少筛选条件";
    summary.textContent = chosen.join(" / ") + "　" + result;
    filterArticle(active ? new Set(shops.map(shop => shop.heading)) : null);
    if (!initial) {
      url.hash = "";
      history.replaceState(history.state, "", url);
      refreshMap?.();
    }
  }
  apply(true);
}

function filterArticle(visible) {
  let section, hide = false;
  for (const node of article.children) {
    if (node.matches("h2")) {
      section = node;
      hide = Boolean(visible);
    } else if (node.matches("h3")) {
      hide = visible && !visible.has(node);
      if (!hide) section?.classList.remove("food-hidden");
    }
    if (!node.matches(".post-tags, .post-changelog")) node.classList.toggle("food-hidden", Boolean(hide));
  }
}

let boardStyles;
async function start() {
  boardStyles ??= new Promise((resolve, reject) => {
    const link = stylesheet("./board.css" + styleVersion);
    link.onload = resolve;
    link.onerror = () => {
      link.remove();
      boardStyles = null;
      reject(new Error("菜单样式加载失败"));
    };
  });
  const [response] = await Promise.all([
    fetch(new URL("./chengdu-meta.json", import.meta.url)),
    boardStyles,
  ]);
  if (!response.ok) throw Error("门店加载失败");
  data = await response.json();
  if (data.crs !== "WGS-84" || data.schemaVersion !== 1) throw Error("地图数据格式错误");
  shops = readShops(data);
  if (!picking) setupFilters(shops);
  show(picking || new URLSearchParams(location.search).get("map") === "1");
}

function loadFailed(error) {
  console.error(error);
  article.hidden = false;
  panel.hidden = true;
  tabs.hidden = false;
  original.setAttribute("aria-pressed", "true");
  view.textContent = "重试加载门店";
  view.onclick = () => {
    view.textContent = picking ? "地图标点" : "地图";
    view.onclick = () => show(true);
    start().catch(loadFailed);
  };
}

start().catch(loadFailed);
