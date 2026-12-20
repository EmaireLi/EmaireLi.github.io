// The editor and the static build use the same Markdown, sanitizer and page template.
(function (root, create) {
  if (typeof module === "object" && module.exports) {
    const { JSDOM } = require("jsdom");
    const purify = require("./assets/vendor/dompurify/purify.min.js")(new JSDOM("").window);
    module.exports = create(require("./assets/vendor/markdown-it/markdown-it.min.js"), purify);
  } else if (root.markdownit && root.DOMPurify?.isSupported) {
    root.PostFormat = create(root.markdownit, root.DOMPurify);
  }
})(globalThis, function (markdownit, purify) {
"use strict";

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function normalizePostTags(post) {
  if (!post || !Array.isArray(post.tags)) return [];
  const seen = new Set();
  return post.tags
    .map((tag) => String(tag || "").trim().replace(/^#+/, "").replace(/\s+/g, " ").trim())
    .filter((tag) => {
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
function renderEditorTags(tags) {
  const normalized = normalizePostTags({ tags });
  return `<p class="post-tags" hidden>${normalized.map(tag => `<span class="post-tag">#${escapeHtml(tag)}</span>`).join(" ")}</p>`;
}
const md = markdownit({ html: true, linkify: true, breaks: true });
{
  const renderImage = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const image = renderImage(tokens, index, options, env, renderer);
    const caption = (tokens[index].attrGet("alt") || "").trim();
    if (!caption) return image;
    return `<span class="post-captioned-image">${image}<span class="post-image-caption">${escapeHtml(caption)}</span></span>`;
  };
}

// Keep the date out of Markdown markup, including for approximate dates with spaces.
md.core.ruler.before("inline", "timeline", (state) => {
  if (!state.env.timeline) return;
  state.tokens.forEach((token, i) => {
    if (token.type !== "inline" || state.tokens[i - 1]?.tag !== "h2") return;
    const match = token.content.match(/^([^|<>]+?) +\| +(.+)$/);
    if (match) token.content = `<span class="timeline-date">${escapeHtml(match[1])}</span> ${match[2]}`;
  });
});

function renderBody(source, timeline = false) {
  const html = md.render(source, { timeline });
  return purify.sanitize(html, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "option", "article"],
    FORBID_ATTR: ["autofocus"],
  });
}


// Front matter is a small YAML subset: one JSON value per key, no executable tags.
function parse(source) {
  const match = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").match(/^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/);
  if (!match) throw new Error("缺少 Markdown 文章头部或结束分隔线。");
  const meta = Object.create(null);
  for (const line of match[1].split("\n")) {
    const pair = line.match(/^([a-zA-Z]+): +(.*)$/);
    if (!pair || pair[1] in meta) throw new Error("文章头部字段无效或重复：" + line);
    meta[pair[1]] = JSON.parse(pair[2]);
  }
  if (typeof meta.title !== "string" || !meta.title.trim() || !match[2].trim()) throw new Error("文章标题和正文不能为空。");
  for (const key of ["tags", "changelogItems"]) {
    if (key in meta && (!Array.isArray(meta[key]) || meta[key].some(x => typeof x !== "string"))) throw new Error(key + " 必须是字符串数组。");
  }
  for (const key of ["timeline", "pinned"]) {
    if (key in meta && typeof meta[key] !== "boolean") throw new Error(key + " 必须是布尔值。");
  }
  return { meta, body: match[2] };
}

function serialize(meta, body) {
  const fields = Object.entries(meta).filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ": " + JSON.stringify(value));
  return ["---", ...fields, "---", "", body].join("\n");
}

function renderSource(file, source) {
  const date = file.match(/^articles\/(\d{4}-\d{2}-\d{2})-.+\.md$/)?.[1];
  if (!date) throw new Error("Markdown 文件名应为 YYYY-MM-DD-标题.md");
  const { meta, body } = parse(source);
  return renderPostHtml({
    ...meta, date, markdownHtml: renderBody(body, meta.timeline) + renderEditorTags(meta.tags),
  });
}

function renderPostHtml({ title, date, updatedDate = "", pinned = false, echoMeta = "", changelogItems = [], markdownHtml }) {
  const safeTitle = escapeHtml(title);
  const safeDate = escapeHtml(date);
  const effectiveUpdated = escapeHtml(updatedDate || date);
  const pinnedMetaTags = pinned
    ? `\n    <meta name="post-pinned" content="true" />\n    <meta name="post-updated" content="${effectiveUpdated}" />`
    : "";
  const echoTag = echoMeta ? `\n    <meta name="post-echo" content="${escapeHtml(echoMeta)}" />` : "";
  const articlePinnedAttr = pinned ? ' data-post-pinned="true"' : "";
  const metaDateLabel =
    pinned && effectiveUpdated && effectiveUpdated !== safeDate
      ? `${safeDate} · 更新于 ${effectiveUpdated}`
      : safeDate;
  const metaHtml = pinned
    ? `<span class="post-pinned-pill">持续更新</span><span>${metaDateLabel}</span>`
    : safeDate;
  const normalizedChangelog = Array.isArray(changelogItems)
    ? changelogItems.map((item) => String(item || "").trim()).filter(Boolean)
    : [];
  const changelogHtml = normalizedChangelog.length
    ? `\n            <details class="post-changelog">\n              <summary>最近修葺记录（${normalizedChangelog.length}）</summary>\n              <ol>${normalizedChangelog.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>\n            </details>`
    : "";
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="${safeTitle}：Alex Emaire 的个人归档文章。" />
    <meta name="theme-color" content="#edf5fc" />${pinnedMetaTags}${echoTag}
    <title>${safeTitle} · Alex Emaire</title>
    <link rel="icon" href="../../favicon.ico" sizes="16x16 32x32 48x48" />
    <link rel="stylesheet" href="../../styles.css?v=20261219" />
    <link rel="stylesheet" href="../../reading-layout.css?v=20261219" />
  </head>
  <body id="top" class="reading-page">
    <div class="headband"></div>
    <main class="main">
      <header class="reading-header" aria-label="Site header">
        <a class="reading-brand" href="../../index.html">Alex Emaire<span> / 个人归档</span></a>
        <nav aria-label="文章导航"><a href="../../index.html#blog">← 返回文章</a></nav>
        <details class="reading-search">
          <summary>搜索文章</summary>
          <section class="site-search-card" data-site-search data-posts-src="../../posts/posts.json" data-post-base="../../posts/" aria-label="Site search">
            <label class="site-search-label" for="site-search-input">搜索</label>
            <div class="site-search-control">
              <span class="site-search-icon" aria-hidden="true"></span>
              <input id="site-search-input" class="site-search-input" type="search" placeholder="搜索文章" autocomplete="off" />
            </div>
            <p class="site-search-status" data-search-status>输入关键词搜索全站文章</p>
            <div class="site-search-results" data-search-results role="list"></div>
          </section>
        </details>
      </header>

      <div class="main-inner page posts-expand">
        <article class="post-block"${articlePinnedAttr}>
          <header class="post-header">
            <h1 class="post-title">${safeTitle}</h1>
            <div class="post-meta-container">${metaHtml}</div>${changelogHtml}
          </header>

          <div class="post-body article-content">
            ${markdownHtml}
          </div>
        </article>
        <div class="reading-end">
          <aside class="sidebar" aria-label="Site overview">
            <div class="sidebar-inner">
              <div class="site-author">
                <p class="site-author-name">Alex</p>
                <p class="site-description">JavaBoy 转行引擎开发中</p>
              </div>
            </div>
          </aside>
          <nav class="account-links-card" aria-label="Third-party accounts">
            <a class="account-link account-link-bilibili" href="https://space.bilibili.com/436931264" target="_blank" rel="noreferrer">Bilibili</a>
            <a class="account-link account-link-xhs" href="https://www.xiaohongshu.com/user/profile/60c21d80000000000101de0a" target="_blank" rel="noreferrer">小红书</a>
            <a class="account-link account-link-github" href="https://github.com/EmaireLi" target="_blank" rel="noreferrer">GitHub</a>
            <a class="account-link account-link-steam" href="https://steamcommunity.com/id/Muwii" target="_blank" rel="noreferrer">Steam</a>
            <a class="account-link account-link-bangumi" href="https://bgm.tv/user/muwii_" target="_blank" rel="noreferrer">Bangumi</a>
            <a class="account-link account-link-leetcode" href="https://leetcode.cn/u/emaire/" target="_blank" rel="noreferrer">LeetCode</a>
          </nav>
        </div>
      </div>
    </main>

    <footer class="footer">
      <div class="footer-inner">
        <span>© <span id="year"></span> Alex Emaire</span>
        <span class="footer-dot">•</span>
        <span><a href="../../index.html#blog">返回文章</a></span>
      </div>
    </footer>

    <a class="back-to-top is-visible" href="#top" aria-label="返回顶部">↑</a>
    <script src="../../script.js?v=20261219"></script>
  </body>
</html>`;
}

return { parse, serialize, renderBody, renderSource, renderPostHtml };
});
