(function exposeArchiveCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ArchiveCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createArchiveCore() {
  const ARCHIVE_START_MARKER = "<!-- ARCHIVE:START -->";
  const ARCHIVE_END_MARKER = "<!-- ARCHIVE:END -->";
  const DEFAULT_SITE_URL = "https://emaireli.github.io";

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function xmlEscape(value) {
    return escapeHtml(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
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
    const base = String(file || "").split(/[\\/]/).pop() || "";
    const m = base.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : "";
  }

  function extractMetaContent(html, metaName) {
    const escaped = metaName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const forward = new RegExp(`<meta\\b[^>]*\\bname=["']${escaped}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`, "i");
    const reverse = new RegExp(`<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\bname=["']${escaped}["'][^>]*>`, "i");
    return (extractFirst(forward, html) || extractFirst(reverse, html)).trim();
  }

  function extractPinned(html) {
    const head = extractFirst(/<head\b[^>]*>([\s\S]*?)<\/head>/i, html);
    const metaPinned = extractMetaContent(head, "post-pinned").toLowerCase();
    if (metaPinned === "true" || metaPinned === "1" || metaPinned === "yes") return true;
    const firstArticleOpen = extractFirst(/(<article\b[^>]*>)/i, html);
    return /\bdata-post-pinned=["']true["']/i.test(firstArticleOpen);
  }

  function extractUpdatedDate(html) {
    const head = extractFirst(/<head\b[^>]*>([\s\S]*?)<\/head>/i, html);
    const metaUpdated = extractMetaContent(head, "post-updated");
    const metaMatch = metaUpdated.match(/\d{4}-\d{2}-\d{2}/);
    if (metaMatch) return metaMatch[0];
    const header = extractFirst(/<header\b[^>]*class=["'][^"']*post-header[^"']*["'][^>]*>([\s\S]*?)<\/header>/i, html);
    const containerMeta = extractFirst(/<(?:div|p)[^>]*class=["'][^"']*(?:post-meta-container|meta)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p)>/i, header);
    const inlineMatch = stripTags(containerMeta).match(/更新(?:于)?\s*(\d{4}-\d{2}-\d{2})/);
    return inlineMatch ? inlineMatch[1] : "";
  }

  function parsePostHtml(file, rawHtml) {
    const html = String(rawHtml || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ");

    const head = extractFirst(/<head\b[^>]*>([\s\S]*?)<\/head>/i, html);
    const header = extractFirst(/<header\b[^>]*class=["'][^"']*post-header[^"']*["'][^>]*>([\s\S]*?)<\/header>/i, html);

    const h1 = extractFirst(/<h1[^>]*>([\s\S]*?)<\/h1>/i, html);
    const titleTag = extractFirst(/<title[^>]*>([\s\S]*?)<\/title>/i, html);
    const title = decodeHtmlEntities(stripTags(h1 || titleTag || file.replace(/\.html$/i, "")));

    const metaDate = extractFirst(/<p[^>]*class=["'][^"']*meta[^"']*["'][^>]*>([\s\S]*?)<\/p>/i, header);
    const dateMatch = (metaDate || "").match(/\d{4}-\d{2}-\d{2}/);
    const date = dateMatch ? dateMatch[0] : inferDateFromFilename(file);
    const pinned = extractPinned(html);
    const updated = extractUpdatedDate(html);

    const article = extractFirst(/<article[^>]*>([\s\S]*)<\/article>/i, html);
    const postBody = extractFirst(/<div[^>]*class=["'][^"']*(?:post-body|article-content)[^"']*["'][^>]*>([\s\S]*)<\/div>\s*<\/article>/i, html);
    const bodyHtml = (postBody || article)
      .replace(/<details\b[^>]*class=["'][^"']*\bpost-changelog\b[^"']*["'][^>]*>[\s\S]*?<\/details>/gi, "")
      .replace(/<p\b[^>]*class=["'][^"']*\b(?:post|xhs)-tags\b[^"']*["'][^>]*>[\s\S]*?<\/p>/gi, "")
      .replace(/[ \t]*<button\b[^>]*class=["'][^"']*\bxhs-gallery-button\b[^"']*["'][^>]*>[\s\S]*?<\/button>[ \t]*\r?\n?/gi, "")
      .replace(/[ \t]*<p\b[^>]*class=["']xhs-gallery-count["'][^>]*>[\s\S]*?<\/p>[ \t]*\r?\n?/gi, "")
      .trim();
    const searchableHtml = (article || postBody || html)
      .replace(/<details\b[^>]*class=["'][^"']*\bpost-changelog\b[^"']*["'][^>]*>[\s\S]*?<\/details>/gi, " ")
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

    const bodyText = decodeHtmlEntities(stripTags(bodyHtml)).normalize("NFC");
    const wordCount = (bodyText.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{Script=Latin}\p{Nd}]+/gu) || []).length;
    const readingMinutes = Math.max(1, Math.ceil(wordCount / 400));
    const entry = { file, title, date, excerpt, searchText, tags, wordCount, readingMinutes };
    const echoes = decodeHtmlEntities(extractMetaContent(head, "post-echo")).split(";").flatMap((pair) => {
      const [label, target] = pair.split("|").map((part) => part.trim());
      const strippedTarget = (target || "").replace(/[\u0000-\u001f\u007f]/g, "");
      if (!label || !target || /[\u0000-\u001f\u007f]/.test(target) || !/^\.\.?\//.test(strippedTarget) || /^(?:[a-z][\w+.-]*:|[/\\])/i.test(strippedTarget)) return [];
      return [{ title: label, href: target }];
    });
    if (echoes.length) entry.echoes = echoes;
    if (pinned) {
      entry.pinned = true;
      entry.updated = updated || date;
    } else if (updated && updated !== date) {
      entry.updated = updated;
    }
    return { entry, bodyHtml };
  }

  function sortManifest(entries) {
    return entries.slice().sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      const dateA = a.pinned ? a.updated || a.date || "" : a.date || "";
      const dateB = b.pinned ? b.updated || b.date || "" : b.date || "";
      if (dateA === dateB) return b.file.localeCompare(a.file);
      return dateB.localeCompare(dateA);
    });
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
        ...groupPostsByYear(historyPosts).map(([year, yearPosts], index) => {
          const entries = yearPosts
            .map((post) => renderArchiveEntry(post))
            .join("\n");
          return `              <li class="archive-year-group">
                <details class="archive-year-disclosure" name="archive-years"${index === 0 ? " open" : ""}>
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

    const startIndex = indexHtml.indexOf(ARCHIVE_START_MARKER);
    const endIndex = indexHtml.indexOf(ARCHIVE_END_MARKER);
    if (startIndex >= endIndex) {
      throw new Error("Archive markers are reversed");
    }

    const before = indexHtml.slice(0, startIndex + ARCHIVE_START_MARKER.length);
    const after = indexHtml.slice(endIndex);
    return `${before}\n${archiveHtml}\n              ${after}`;
  }

  function absoluteFeedLinks(html, pageUrl, siteUrl) {
    // Only rewrite attributes inside real start tags. Text and escaped code examples stay intact.
    return html.replace(/<[a-z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) =>
      tag.replace(/(\s[^\s=/>]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/g, (attr, name, equals, value) => {
        if (!/^(?:src|href|poster)$/i.test(name.trim())) return attr;
        const raw = /^["']/.test(value) ? value.slice(1, -1) : value;
        const link = decodeHtmlEntities(raw);
        try {
          const assets = link.match(/^(?:\.\.\/)+(?=assets\/)/);
          const url = assets ? new URL(link.slice(assets[0].length), siteUrl) : new URL(link, pageUrl);
          return `${name}${equals}"${escapeHtml(url.href)}"`;
        } catch {
          return attr;
        }
      })
    );
  }

  function renderFeeds(posts, bodies, siteBaseUrl = DEFAULT_SITE_URL) {
    const home = new URL(String(siteBaseUrl || DEFAULT_SITE_URL).replace(/\/+$/, "") + "/");
    const title = "Alex Emaire · 个人归档";
    // Atom requires updated even for an empty archive or undated legacy entries.
    const epoch = "1970-01-01T00:00:00Z";
    const items = posts.map((post) => {
      const url = new URL("posts/" + post.file.split("/").map(encodeURIComponent).join("/"), home).href;
      const modified = post.updated || post.date;
      return {
        id: url,
        url,
        title: post.title,
        content_html: absoluteFeedLinks(bodies.get(post.file) || "", url, home),
        ...(post.date && { date_published: post.date + "T00:00:00Z" }),
        ...(modified && { date_modified: modified + "T00:00:00Z" }),
        tags: post.tags,
      };
    });
    const updated = items.map((item) => item.date_modified).filter(Boolean).sort().pop() || epoch;
    const json = {
      version: "https://jsonfeed.org/version/1.1",
      title,
      home_page_url: home.href,
      feed_url: new URL("feed.json", home).href,
      authors: [{ name: "Alex Emaire" }],
      language: "zh-CN",
      _updated: updated,
      items,
    };
    const atom = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-CN">
  <id>${xmlEscape(home.href)}</id>
  <title>${xmlEscape(title)}</title>
  <link rel="alternate" href="${xmlEscape(home.href)}"/>
  <link rel="self" href="${xmlEscape(new URL("feed.xml", home).href)}"/>
  <author><name>Alex Emaire</name></author>
  <updated>${updated}</updated>
${items.map((item) => `  <entry>
    <id>${xmlEscape(item.id)}</id>
    <title>${xmlEscape(item.title)}</title>
    <link href="${xmlEscape(item.url)}"/>
    <updated>${item.date_modified || epoch}</updated>
    ${item.tags.map((tag) => `<category term="${xmlEscape(tag)}"/>`).join("")}
    <content type="html">${xmlEscape(item.content_html)}</content>
  </entry>`).join("\n")}
</feed>
`;
    return { atom, json: JSON.stringify(json, null, 2) + "\n" };
  }

  function computeTagCounts(manifest) {
    const tagCounts = new Map();
    manifest.forEach((post) => post.tags.forEach((tag) => {
      const key = tag.toLowerCase();
      const entry = tagCounts.get(key) || { tag, count: 0 };
      entry.count += 1;
      tagCounts.set(key, entry);
    }));
    return [...tagCounts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"));
  }

  function updateIndexCounts(indexHtml, postCount, photoCount = null, modelCount = null) {
    let next = indexHtml.replace(
      /(<span[^>]*\bid="post-count"[^>]*>)\d+(<\/span>)/,
      (_, start, end) => start + postCount + end
    );
    if (Number.isInteger(photoCount) && photoCount >= 0) {
      next = next.replace(
        /(<span[^>]*\bid="photo-count"[^>]*>)\d+(<\/span>)/,
        (_, start, end) => start + photoCount + end
      );
    }
    if (Number.isInteger(modelCount) && modelCount >= 0) {
      next = next.replace(
        /(<span[^>]*\bid="model-count"[^>]*>)\d+(<\/span>)/,
        (_, start, end) => start + modelCount + end
      );
    }
    return next;
  }

  function isArchivePostPath(relFile) {
    return /^(?:xhs|articles)\/[^/\\]+\.html$/i.test(relFile) && relFile !== "articles/new-post-template.html";
  }

  function buildSiteArtifacts({ postFiles, renderMarkdown, indexHtml, photoCount = null, modelCount = null, siteBaseUrl = DEFAULT_SITE_URL }) {
    const entriesInput = Array.isArray(postFiles) ? postFiles : Array.from(postFiles.entries());
    const generated = new Map();
    const paths = new Set();
    const files = [];
    for (const [source, content] of entriesInput) {
      const markdown = /^articles\/[^/\\]+\.md$/.test(source);
      const file = markdown ? source.replace(/\.md$/, ".html") : source;
      if (!isArchivePostPath(file)) continue;
      const key = file.normalize("NFC").toLowerCase();
      if (paths.has(key)) throw new Error("文章输出路径冲突：" + file);
      paths.add(key);
      if (markdown) {
        try {
          generated.set(file, renderMarkdown(source, content));
        } catch (error) {
          throw new Error(source + "：" + error.message);
        }
      }
      files.push([file, markdown ? generated.get(file) : content]);
    }
    files.sort(([a], [b]) => b.localeCompare(a));

    const bodies = new Map();
    const manifest = sortManifest(files.map(([file, rawHtml]) => {
      const { entry, bodyHtml } = parsePostHtml(file, rawHtml);
      if (generated.has(file)) entry.source = file.replace(/\.html$/, ".md");
      bodies.set(file, bodyHtml);
      return entry;
    }));

    const archiveHtml = renderArchive(manifest);
    const nextIndexHtml = updateIndexCounts(replaceArchiveBlock(indexHtml, archiveHtml), manifest.length, photoCount, modelCount);
    const tags = computeTagCounts(manifest);
    const feeds = renderFeeds(manifest, bodies, siteBaseUrl);

    return {
      generated,
      manifest,
      manifestJson: JSON.stringify(manifest, null, 2) + "\n",
      indexHtml: nextIndexHtml,
      tags,
      tagsJson: JSON.stringify(tags, null, 2) + "\n",
      feedXml: feeds.atom,
      feedJson: feeds.json,
    };
  }

  return {
    escapeHtml,
    xmlEscape,
    stripTags,
    decodeHtmlEntities,
    extractTags,
    inferTags,
    mergeTags,
    inferDateFromFilename,
    extractMetaContent,
    extractPinned,
    extractUpdatedDate,
    parsePostHtml,
    sortManifest,
    getPostYear,
    groupPostsByYear,
    renderArchive,
    replaceArchiveBlock,
    absoluteFeedLinks,
    renderFeeds,
    computeTagCounts,
    updateIndexCounts,
    isArchivePostPath,
    buildSiteArtifacts,
  };
});
