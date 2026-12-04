const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const posts = JSON.parse(fs.readFileSync(path.join(root, "posts/posts.json"), "utf8"));
const source = fs.readFileSync(path.join(root, "script.js"), "utf8");

// Exercise the actual browser helpers with only their immediate DOM dependencies.
function loadHelper(name, globals = {}) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, name);
  const end = source.indexOf("\n}", start) + 2;
  return vm.runInNewContext("(" + source.slice(start, end) + ")", globals);
}

function assertLocalFile(page, href) {
  assert(!/^(?:[a-z][\w+.-]*:|\/|\\)/i.test(href), href);
  const target = path.resolve(path.dirname(page), decodeURIComponent(href.split(/[?#]/)[0]));
  assert(target.startsWith(root + path.sep), href);
  assert(fs.statSync(target).isFile(), href);
}

const formatReadingTime = loadHelper("formatReadingTime");
for (const post of posts) {
  assert(Number.isInteger(post.wordCount) && post.wordCount > 0, post.file);
  assert.equal(post.readingMinutes, Math.max(1, Math.ceil(post.wordCount / 400)), post.file);
  for (const echo of post.echoes || []) {
    assert(echo.title.trim().length > 0);
    assertLocalFile(path.join(root, "posts", post.file), echo.href);
  }
  if (post.wordCount < 1200) assert.equal(formatReadingTime(post), "");
}
assert.equal(formatReadingTime({ wordCount: 1199, readingMinutes: 3 }), "");
assert.equal(formatReadingTime({ wordCount: 1200, readingMinutes: 3 }), "约 1,200 字 · 3 分钟阅读");
const longPost = posts.find(post => post.file.includes("京吹3完结随笔"));
assert(longPost.wordCount >= 1200);
assert(formatReadingTime(longPost).includes(longPost.wordCount.toLocaleString("en-US")));
assert(formatReadingTime(longPost).includes(longPost.readingMinutes + " 分钟阅读"));

const handleClick = loadHelper("handleMediaLightboxClick");
for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }]) {
  let prevented = false;
  let opened = false;
  handleClick({ button: 0, ...modifiers, preventDefault() { prevented = true; } }, () => { opened = true; });
  assert.equal(opened, Object.keys(modifiers).length === 0);
  assert.equal(prevented, opened);
}

let onInput;
const range = { hidden: true, value: "50", addEventListener(name, callback) {
  assert.equal(name, "input");
  onInput = callback;
} };
let split;
let ready = false;
const figure = {
  querySelector: () => range,
  querySelectorAll: () => [{}, {}],
  style: { setProperty(property, value) { assert.equal(property, "--split"); split = value; } },
  classList: { add(name) { ready = name === "is-ready"; } },
};
loadHelper("initSpecComparisons", {
  window: { CSS: { supports: () => true } },
  document: { querySelectorAll: () => [figure] },
})();
assert(ready && !range.hidden);
assert.equal(split, "50%");
for (const [input, expected] of [["-1", "0%"], ["150", "100%"], ["35", "35%"], ["invalid", "50%"]]) {
  range.value = input;
  onInput();
  assert.equal(split, expected);
}

for (const file of ["anime-photography-vk.html", "_template.html"]) {
  const page = path.join(root, "projects", file);
  const html = fs.readFileSync(page, "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const plates = [...html.matchAll(/<figure class="spec-compare" data-spec-compare>([\s\S]*?)<\/figure>/g)];
  assert.equal(plates.length, 1, file);
  const plate = plates[0][1];
  const imgs = [...plate.matchAll(/<img\b[^>]*src="([^"]+)"/g)];
  assert.equal(imgs.length, 2);
  assert.notEqual(imgs[0][1], imgs[1][1]);
  for (const [, href] of imgs) assertLocalFile(page, href);
  assert.equal((plate.match(/class="spec-compare-frame"/g) || []).length, 2);
  assert.match(plate, /<input type="range" min="0" max="100" value="50"[^>]*aria-label="[^"]+"[^>]*hidden/);
  assert.match(plate, /<figcaption class="post-image-caption">[^<]+<\/figcaption>/);
  if (file !== "_template.html") {
    assert.equal((html.match(/<figure class="post-captioned-image">/g) || []).length, 4);
    assert.match(plate, /WORKBENCH HUD/);
    assert.match(plate, /TAB VIEWFINDER/);
  }
}

console.log("Reading and media: pass (word counts, reading threshold, local echoes, native clicks, split limits, figure assets)");
