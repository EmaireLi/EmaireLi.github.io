const fs = require("node:fs");
const path = require("node:path");

const repoRoot = process.cwd();
const postsDir = path.join(repoRoot, "posts");
const manifestPath = path.join(postsDir, "posts.json");
const indexPath = path.join(repoRoot, "index.html");
const archiveStartMarker = "<!-- ARCHIVE:START -->";
const archiveEndMarker = "<!-- ARCHIVE:END -->";

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripTags(html) {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

function extractFirst(regex, text) {
  const match = text.match(regex);
  return match ? match[1] : "";
}

function extractTags(html) {
  const tags = [];
  const seen = new Set();
  // Accept legacy exports; all new exports use post-tag.
  const tagRegex = /<span[^>]*class=["'][^"']*\b(?:post|xhs)-tag\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  let match = tagRegex.exec(html);

  while (match) {
    const tag = decodeHtmlEntities(stripTags(match[1]))
      .replace(/^#/, "")
      .replace(/\s+/g, " ")
      .trim();
    const key = tag.toLowerCase();
    if (tag && !seen.has(key)) {
      seen.add(key);
      tags.push(tag);
    }
    match = tagRegex.exec(html);
  }

  return tags;
}

function addTag(tags, tag) {
  if (!tags.includes(tag)) tags.push(tag);
}

function inferTags({ file, title, text }) {
  const haystack = [file, title, text].join(" ").toLowerCase();
  const tags = [];

  if (file.startsWith("xhs/")) addTag(tags, "小红书");
  if (/京吹|上低音号|京阿尼|动画|acgn|bangumi/.test(haystack)) addTag(tags, "ACGN");
  if (/求职|实习|保研|就业|面试|转正|牛客|大厂|读研|java/.test(haystack)) addTag(tags, "求职");
  if (/java|fastapi|算法|代码|编程|开发/.test(haystack)) addTag(tags, "技术");
  if (/apple|gpt|plus|礼品卡|充值|账号|account|工具/.test(haystack)) addTag(tags, "工具");
  if (/朋友|西湖|灵隐|川大|銀杏|银杏|杭州|高中|生活|失眠|焦虑|焦慮/.test(haystack)) addTag(tags, "生活");

  return tags;
}

function mergeTags(primary, fallback) {
  const tags = [];
  const seen = new Set();
  primary.concat(fallback).forEach((tag) => {
    const normalized = String(tag || "").replace(/^#/, "").replace(/\s+/g, " ").trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) return;
    seen.add(key);
    tags.push(normalized);
  });
  return tags;
}

function inferDateFromFilename(file) {
  const m = path.basename(file).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function extractMetaContent(html, metaName) {
  const escaped = metaName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const forward = new RegExp(`<meta\\b[^>]*\\bname=["']${escaped}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`, "i");
  const reverse = new RegExp(`<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\bname=["']${escaped}["'][^>]*>`, "i");
  return (extractFirst(forward, html) || extractFirst(reverse, html)).trim();
}

function extractPinned(html) {
  const metaPinned = extractMetaContent(html, "post-pinned").toLowerCase();
  if (metaPinned === "true" || metaPinned === "1" || metaPinned === "yes") return true;
  return /<article\b[^>]*\bdata-post-pinned=["']true["'][^>]*>/i.test(html);
}

function extractUpdatedDate(html) {
  const metaUpdated = extractMetaContent(html, "post-updated");
  const metaMatch = metaUpdated.match(/\d{4}-\d{2}-\d{2}/);
  if (metaMatch) return metaMatch[0];
  const containerMeta = extractFirst(/<(?:div|p)[^>]*class=["'][^"']*(?:post-meta-container|meta)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p)>/i, html);
  const inlineMatch = stripTags(containerMeta).match(/更新(?:于)?\s*(\d{4}-\d{2}-\d{2})/);
  return inlineMatch ? inlineMatch[1] : "";
}

function buildManifestEntry(file) {
  const fullPath = path.join(postsDir, file);
  const html = fs
    .readFileSync(fullPath, "utf8")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");

  const h1 = extractFirst(/<h1[^>]*>([\s\S]*?)<\/h1>/i, html);
  const titleTag = extractFirst(/<title[^>]*>([\s\S]*?)<\/title>/i, html);
  const title = decodeHtmlEntities(stripTags(h1 || titleTag || file.replace(/\.html$/i, "")));

  const metaDate = extractFirst(/<p[^>]*class=["'][^"']*meta[^"']*["'][^>]*>([\s\S]*?)<\/p>/i, html);
  const dateMatch = (metaDate || "").match(/\d{4}-\d{2}-\d{2}/);
  const date = dateMatch ? dateMatch[0] : inferDateFromFilename(file);
  const pinned = extractPinned(html);
  const updated = extractUpdatedDate(html);

  const article = extractFirst(/<article[^>]*>([\s\S]*?)<\/article>/i, html);
  const postBody = extractFirst(/<div[^>]*class=["'][^"']*(?:post-body|article-content)[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/article>/i, html);
  const searchableHtml = (article || postBody || html)
    .replace(
      /<div[^>]*class=["'][^"']*xhs-gallery[^"']*["'][\s\S]*?<p[^>]*class=["'][^"']*xhs-gallery-count[^"']*["'][\s\S]*?<\/p>\s*<\/div>/gi,
      " "
    )
    .replace(/<p[^>]*class=["'][^"']*\b(?:post|xhs)-tags\b[^"']*["'][^>]*>[\s\S]*?<\/p>/gi, " ");
  const text = decodeHtmlEntities(stripTags(searchableHtml));
  const excerpt = text.replace(title, "").trim().slice(0, 160);
  const explicitTags = extractTags(html);
  const hasExplicitTags = explicitTags.length > 0 || /class=["'][^"']*\b(?:post|xhs)-tags\b[^"']*["']/i.test(html);
  const tags = hasExplicitTags
    ? mergeTags(explicitTags, file.startsWith("xhs/") ? ["小红书"] : [])
    : inferTags({ file, title, text });
  const searchText = [title, date, updated, pinned ? "置顶 持续更新" : "", tags.join(" "), text]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const entry = { file, title, date, excerpt, searchText, tags };
  if (pinned) {
    entry.pinned = true;
    entry.updated = updated || date;
  } else if (updated && updated !== date) {
    entry.updated = updated;
  }
  return entry;
}

function getPostYear(post) {
  const match = String(post.date || "").match(/^(\d{4})/);
  return match ? match[1] : "未归档";
}

function groupPostsByYear(posts) {
  const groups = new Map();
  posts.forEach((post) => {
    const year = getPostYear(post);
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(post);
  });
  return Array.from(groups.entries()).sort(([yearA], [yearB]) => {
    if (yearA === yearB) return 0;
    if (yearA === "未归档") return 1;
    if (yearB === "未归档") return -1;
    return yearB.localeCompare(yearA);
  });
}

function renderPostTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return "";
  return `<div class="archive-entry-tags">${tags.map((tag) => `<span class="archive-entry-tag">${escapeHtml(tag)}</span>`).join("")}</div>`;
}

function renderArchiveEntry(post, { isPinned = false } = {}) {
  const title = escapeHtml(post.title || post.file || "Untitled");
  const displayDate = escapeHtml((isPinned ? post.updated || post.date : post.date) || "");
  const createdDate = escapeHtml(post.date || "");
  const href = escapeHtml(`./posts/${encodeURI(post.file)}`);
  const pinnedAttr = isPinned ? ' data-pinned="true"' : "";
  const timeTitle =
    isPinned && displayDate
      ? createdDate && createdDate !== displayDate
        ? ` title="最近更新 ${displayDate}（创建于 ${createdDate}）"`
        : ` title="最近更新 ${displayDate}"`
      : "";
  return `                  <li class="archive-entry blog-item"${pinnedAttr}>
                    <time class="archive-entry-date" datetime="${displayDate}"${timeTitle}>${displayDate || "未注明日期"}</time>
                    <div class="archive-entry-main">
                      <a class="item-title archive-entry-title" href="${href}">${title}</a>
                      ${renderPostTags(post.tags)}
                    </div>
                  </li>`;
}

function renderArchive(posts) {
  const pinnedPosts = posts.filter((post) => Boolean(post && post.pinned));
  const historyPosts = posts.filter((post) => !post || !post.pinned);
  const blocks = [];

  if (pinnedPosts.length > 0) {
    const pinnedEntries = pinnedPosts
      .map((post) => renderArchiveEntry(post, { isPinned: true }))
      .join("\n");
    blocks.push(`              <li class="archive-pinned-group">
                <section class="archive-pinned-card" aria-label="置顶持续更新文章">
                  <div class="archive-pinned-head">
                    <span class="archive-pinned-title"><span class="archive-pinned-dot" aria-hidden="true"></span><span>置顶 · 持续更新</span></span>
                    <span class="archive-year-count archive-pinned-count">${pinnedPosts.length} 篇</span>
                  </div>
                  <ol class="archive-timeline archive-pinned-list">
${pinnedEntries}
                  </ol>
                </section>
              </li>`);
  }

  if (pinnedPosts.length > 0 && historyPosts.length > 0) {
    blocks.push(`              <li class="archive-section-label" role="presentation"><span>历史文章</span></li>`);
  }

  if (historyPosts.length > 0) {
    blocks.push(
      ...groupPostsByYear(historyPosts).map(([year, yearPosts]) => {
        const entries = yearPosts
          .map((post) => renderArchiveEntry(post))
          .join("\n");
        return `              <li class="archive-year-group">
                <details class="archive-year-disclosure" name="archive-years">
                  <summary class="archive-year-toggle"><span class="archive-year-label">${escapeHtml(year)}</span><span class="archive-year-count">${yearPosts.length} 篇</span><span class="archive-year-chevron" aria-hidden="true"></span></summary>
                  <ol class="archive-timeline">
${entries}
                  </ol>
                </details>
              </li>`;
      })
    );
  }

  return blocks.join("\n");
}

function replaceArchiveBlock(indexHtml, archiveHtml) {
  const startMatches = indexHtml.match(/<!-- ARCHIVE:START -->/g) || [];
  const endMatches = indexHtml.match(/<!-- ARCHIVE:END -->/g) || [];
  if (startMatches.length !== 1 || endMatches.length !== 1) {
    throw new Error(`Expected exactly one archive marker pair; found ${startMatches.length} start and ${endMatches.length} end markers`);
  }

  const startIndex = indexHtml.indexOf(archiveStartMarker);
  const endIndex = indexHtml.indexOf(archiveEndMarker);
  if (startIndex >= endIndex) {
    throw new Error("Archive markers are reversed");
  }

  const before = indexHtml.slice(0, startIndex + archiveStartMarker.length);
  const after = indexHtml.slice(endIndex);
  return `${before}\n${archiveHtml}\n              ${after}`;
}

function run() {
  if (!fs.existsSync(postsDir)) {
    throw new Error(`posts directory not found: ${postsDir}`);
  }

  const files = ["xhs", "articles"]
    .flatMap((folder) => {
      const dir = path.join(postsDir, folder);
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".html") && entry.name !== "new-post-template.html")
        .map((entry) => `${folder}/${entry.name}`);
    })
    .sort((a, b) => b.localeCompare(a));

  const manifest = files.map(buildManifestEntry).sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    const dateA = a.pinned ? a.updated || a.date || "" : a.date || "";
    const dateB = b.pinned ? b.updated || b.date || "" : b.date || "";
    if (dateA === dateB) return b.file.localeCompare(a.file);
    return dateB.localeCompare(dateA);
  });

  const indexHtml = fs.readFileSync(indexPath, "utf8");
  const nextIndexHtml = replaceArchiveBlock(indexHtml, renderArchive(manifest)).replace(
    /(<span[^>]*\bid="post-count"[^>]*>)\d+(<\/span>)/,
    `$1${manifest.length}$2`
  );
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  fs.writeFileSync(indexPath, nextIndexHtml, "utf8");
  const tagCounts = new Map();
  manifest.forEach(post => post.tags.forEach(tag => {
    const key = tag.toLowerCase();
    const entry = tagCounts.get(key) || { tag, count: 0 };
    entry.count += 1;
    tagCounts.set(key, entry);
  }));
  const tags = [...tagCounts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"));
  fs.mkdirSync(path.join(repoRoot, "assets"), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, "assets", "tags.json"), `${JSON.stringify(tags, null, 2)}\n`, "utf8");
  console.log(`Generated ${path.relative(repoRoot, manifestPath)} (${manifest.length} posts)`);
  console.log(`Updated static archive in ${path.relative(repoRoot, indexPath)}`);
}

if (require.main === module) {
  run();
}

module.exports = { escapeHtml, renderArchive, replaceArchiveBlock };
