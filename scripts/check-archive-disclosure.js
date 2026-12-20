const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { renderArchive } = require("./generate-posts-manifest.js");

const source = fs.readFileSync("script.js", "utf8");
const disclosure = source.slice(source.indexOf("function initArchiveDisclosure("), source.indexOf("async function initBlogAutoList("));
const renderers = source.slice(source.indexOf("function normalizePostTags("), source.indexOf("function initArchiveDisclosure("));
const posts = [
  { file: "c.html", date: "2025-01-01", title: "Three", tags: [] },
  { file: "a.html", date: "2026-01-01", title: "One", tags: [] },
  { file: "b.html", date: "2026-02-01", title: "Two", tags: [] },
];
const list = {};
const renderer = vm.createContext({ escapeHtml: String });
vm.runInContext(renderers, renderer);
renderer.renderTimelineArchive(list, posts, "全部");
for (const html of [renderArchive(posts), list.innerHTML]) {
  const groups = [...html.matchAll(/<details class="archive-year-disclosure" name="archive-years"( open)?>\s*<summary[^>]*><span class="archive-year-label">(\d+)<\/span>/g)];
  assert.deepEqual(groups.map(match => [match[2], Boolean(match[1])]), [["2026", true], ["2025", false]]);
  assert(html.includes("2 篇") && html.includes("1 篇"));
  for (const post of posts) assert(html.includes('href="./posts/' + post.file + '"'));
}

function setup({ css = false, reduced = false } = {}) {
  const listeners = {};
  const timeline = { animate: () => ({ cancel() {} }) };
  const years = [true, false].map(open => ({
    open, style: {}, offsetHeight: 102, clientHeight: 100,
    matches: selector => selector === ".archive-year-disclosure",
    getBoundingClientRect() { return { height: this.open ? 102 : 42 }; },
    querySelector(selector) { return selector === ".archive-timeline" ? timeline : this.summary; },
    removeAttribute(name) { assert.equal(name, "name"); },
    animate(frames, options) {
      assert.equal(frames.length, 2);
      return { duration: options.duration, cancel() { this.oncancel?.(); } };
    },
  }));
  for (const year of years) {
    year.summary = { closest: () => year, getBoundingClientRect: () => ({ height: 40 }) };
  }
  const context = vm.createContext({
    window: { matchMedia: () => ({ matches: reduced }) },
    CSS: { supports: () => css },
    document: { addEventListener(type) { assert.fail("Unexpected document listener " + type); } },
  });
  vm.runInContext(disclosure, context);
  context.initArchiveDisclosure({
    addEventListener(type, handler, capture) {
      if (type === "toggle") assert.equal(capture, true);
      listeners[type] = handler;
    },
    contains: node => years.some(year => year.summary === node),
    querySelectorAll: () => years.filter(year => year.open),
  });
  assert.deepEqual(Object.keys(listeners).sort(), ["click", "toggle"]);
  const click = year => {
    let prevented = false;
    listeners.click({ target: { closest: () => year.summary }, preventDefault() { prevented = true; } });
    return prevented;
  };
  return { years, click, toggle: year => listeners.toggle({ target: year }) };
}

// Native summary activation (including keyboard) is handled by the browser.
for (const options of [{ css: true }, { reduced: true }]) {
  const { years: [latest, older], click, toggle } = setup(options);
  assert.equal(click(older), false);
  older.open = true;
  toggle(older);
  assert.equal(latest.open, false);
  assert.equal(click(older), false);
  older.open = false;
  toggle(older);
  assert.equal(older.open, false);
}

// WAAPI keeps the old year open just until its closing animation finishes.
const { years: [latest, older], click, toggle } = setup();
assert.equal(click(older), true);
assert.equal(older.open, true);
assert.equal(latest._disclosureAnim.duration, 190);
assert.equal(older._disclosureAnim.duration, 260);
toggle(latest); // A queued toggle from the outgoing year must not re-close the new one.
toggle(older);
latest._disclosureAnim.onfinish();
older._disclosureAnim.onfinish();
assert.deepEqual([latest.open, older.open], [false, true]);
assert.equal(click(older), true);
assert.equal(older._disclosureAnim.duration, 190);
older._disclosureAnim.onfinish();
assert.equal(older.open, false);

console.log("Archive disclosure: pass (latest year open, click only, native and WAAPI exclusivity, reduced motion, counts, static links)");
