document.documentElement.classList.add("js");

const yearEl = document.getElementById("year");
if (yearEl) {
  yearEl.textContent = String(new Date().getFullYear());
}

const panelLinks = document.querySelectorAll("[data-panel-link]");
const panels = document.querySelectorAll("[data-panel]");

function showPanel(name) {
  panels.forEach((panel) => {
    panel.hidden = panel.dataset.panel !== name;
  });
  panelLinks.forEach((link) => {
    link.classList.toggle("is-active", link.dataset.panelLink === name);
  });
}

if (panelLinks.length > 0 && panels.length > 0) {
  const initial = window.location.hash.replace("#", "");
  const hasInitial = Array.from(panels).some((panel) => panel.dataset.panel === initial);
  showPanel(hasInitial ? initial : "about");

  panelLinks.forEach((link) => {
    link.addEventListener("click", () => showPanel(link.dataset.panelLink));
  });

  window.addEventListener("hashchange", () => {
    const current = window.location.hash.replace("#", "");
    const valid = Array.from(panels).some((panel) => panel.dataset.panel === current);
    showPanel(valid ? current : "about");
  });
}

const md = typeof window.markdownit === "function" ? window.markdownit({ html: true, linkify: true, breaks: true }) : null;
if (md) {
  const renderImage = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const image = renderImage(tokens, index, options, env, renderer);
    const caption = (tokens[index].attrGet("alt") || "").trim();
    if (!caption) return image;
    return `<span class="post-captioned-image">${image}<span class="post-image-caption">${escapeHtml(caption)}</span></span>`;
  };
}
const postsCache = new Map();
let revealObserver = null;
const guestbookMaxLength = 100;
const guestbookOwnerNoteMaxLength = 120;
const guestbookPostIntervalMs = 60 * 1000;

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderWithoutMarkdownIt(normalized) {
  if (/<\/?[a-zA-Z][\s\S]*?>/.test(normalized)) {
    return normalized;
  }
  return `<pre>${escapeHtml(normalized)}</pre>`;
}

function renderMarkdownToHtml(text) {
  const source = String(text || "");
  // Do not decode entities: escaped examples must remain text, including on export.
  const html = md ? md.render(source) : renderWithoutMarkdownIt(source);
  if (!window.DOMPurify?.isSupported) return `<pre>${escapeHtml(source)}</pre>`;
  return window.DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "option", "article"],
    FORBID_ATTR: ["autofocus"],
  });
}

function slugify(value) {
  const cleaned = String(value || "")
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\u4e00-\u9fa5\- ]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!cleaned) return "post";
  const encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;
  let out = "";
  let totalBytes = 0;
  for (const ch of cleaned) {
    const size = encoder ? encoder.encode(ch).length : unescape(encodeURIComponent(ch)).length;
    if (totalBytes + size > 100) break;
    out += ch;
    totalBytes += size;
  }
  return out.replace(/^-|-$/g, "") || "post";
}

function downloadTextFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function fetchPosts(src = "./posts/posts.json") {
  if (!postsCache.has(src)) {
    postsCache.set(
      src,
      fetch(src, { cache: "no-store" })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((data) => (Array.isArray(data) ? data : Array.isArray(data.posts) ? data.posts : []))
    );
  }
  return postsCache.get(src);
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

function getPostYear(post) {
  const match = String((post && post.date) || "").match(/^(\d{4})/);
  return match ? match[1] : "未归档";
}

function getArchiveTags(posts) {
  const seen = new Set();
  const tags = [];
  posts.forEach((post) => {
    normalizePostTags(post).forEach((tag) => {
      const key = tag.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      tags.push(tag);
    });
  });
  return tags.sort((a, b) => a.localeCompare(b, "zh-CN"));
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

function createArchiveFilters(listEl) {
  let filterEl = document.querySelector("[data-archive-filters]");
  if (!filterEl) {
    filterEl = document.createElement("nav");
    filterEl.className = "archive-filters";
    filterEl.dataset.archiveFilters = "";
    filterEl.setAttribute("aria-label", "文章标签筛选");
    listEl.parentNode.insertBefore(filterEl, listEl);
  }
  return filterEl;
}

function renderArchiveFilters(filterEl, tags, activeTag) {
  const options = ["全部"].concat(tags);
  filterEl.replaceChildren(...options.map((tag) => {
    const isActive = tag === activeTag;
    const button = document.createElement("button");
    button.className = `archive-filter${isActive ? " is-active" : ""}`;
    button.type = "button";
    button.dataset.archiveTag = tag;
    button.setAttribute("aria-pressed", String(isActive));
    button.textContent = tag;
    return button;
  }));
}

function renderPostTags(tags) {
  if (tags.length === 0) return "";
  return `<div class="archive-entry-tags">${tags.map((tag) => `<span class="archive-entry-tag">${escapeHtml(tag)}</span>`).join("")}</div>`;
}

function renderArchiveItem(post, { isPinned = false } = {}) {
  const title = escapeHtml(post.title || post.file || "Untitled");
  const displayDate = escapeHtml((isPinned ? post.updated || post.date : post.date) || "");
  const createdDate = escapeHtml(post.date || "");
  const href = `./posts/${encodeURI(post.file)}`;
  const tags = normalizePostTags(post);
  const pinnedAttr = isPinned ? ' data-pinned="true"' : "";
  const timeTitle =
    isPinned && displayDate
      ? createdDate && createdDate !== displayDate
        ? ` title="最近更新 ${displayDate}（创建于 ${createdDate}）"`
        : ` title="最近更新 ${displayDate}"`
      : "";
  return `<li class="archive-entry blog-item"${pinnedAttr}>
            <time class="archive-entry-date" datetime="${displayDate}"${timeTitle}>${displayDate || "未注明日期"}</time>
            <div class="archive-entry-main">
              <a class="item-title archive-entry-title" href="${href}">${title}</a>
              ${renderPostTags(tags)}
            </div>
          </li>`;
}

function renderTimelineArchive(listEl, posts, activeTag) {
  const filteredPosts = activeTag === "全部" ? posts : posts.filter((post) => normalizePostTags(post).includes(activeTag));
  if (filteredPosts.length === 0) {
    listEl.innerHTML = `<li class="archive-empty">没有匹配这个标签的文章。</li>`;
    return 0;
  }

  const pinnedPosts = filteredPosts.filter((post) => Boolean(post.pinned));
  const historyPosts = filteredPosts.filter((post) => !post.pinned);
  const blocks = [];

  if (pinnedPosts.length > 0) {
    const pinnedEntries = pinnedPosts.map((post) => renderArchiveItem(post, { isPinned: true })).join("");
    blocks.push(`<li class="archive-pinned-group">
        <section class="archive-pinned-card" aria-label="置顶持续更新文章">
          <div class="archive-pinned-head">
            <span class="archive-pinned-title"><span class="archive-pinned-dot" aria-hidden="true"></span><span>置顶 · 持续更新</span></span>
            <span class="archive-year-count archive-pinned-count">${pinnedPosts.length} 篇</span>
          </div>
          <ol class="archive-timeline archive-pinned-list">${pinnedEntries}</ol>
        </section>
      </li>`);
  }

  if (pinnedPosts.length > 0 && historyPosts.length > 0) {
    blocks.push(`<li class="archive-section-label" role="presentation"><span>历史文章</span></li>`);
  }

  if (historyPosts.length > 0) {
    blocks.push(
      ...groupPostsByYear(historyPosts).map(([year, yearPosts], index) => {
        const entries = yearPosts.map((post) => renderArchiveItem(post)).join("");
        return `<li class="archive-year-group">
        <details class="archive-year-disclosure" name="archive-years"${index === 0 ? " open" : ""}>
          <summary class="archive-year-toggle"><span class="archive-year-label">${escapeHtml(year)}</span><span class="archive-year-count">${yearPosts.length} 篇</span><span class="archive-year-chevron" aria-hidden="true"></span></summary>
          <ol class="archive-timeline">${entries}</ol>
        </details>
      </li>`;
      })
    );
  }

  listEl.innerHTML = blocks.join("");
  return filteredPosts.length;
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
    <link rel="stylesheet" href="../../styles.css?v=20261204" />
    <link rel="stylesheet" href="../../reading-layout.css?v=20261204" />
  </head>
  <body id="top" class="reading-page">
    <div class="headband"></div>
    <main class="main">
      <header class="reading-header" aria-label="Site header">
        <a class="reading-brand" href="../../index.html">Alex Emaire<span> / 个人归档</span></a>
        <nav aria-label="文章导航"><a href="../../index.html#blog">返回文章</a></nav>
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
    <script src="../../script.js?v=20261204"></script>
  </body>
</html>`;
}

function initArchiveDisclosure(listEl) {
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const supportsCssDetailsSize =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("interpolate-size: allow-keywords");
  const canUseWaapiFallback = (year) =>
    !supportsCssDetailsSize &&
    typeof year?.animate === "function" &&
    !reducedMotionQuery.matches;

  const setYearOpen = (year, nextOpen) => {
    if (!canUseWaapiFallback(year)) {
      year.open = nextOpen;
      return;
    }

    // Keep the outgoing year expanded until its closing animation finishes.
    year.removeAttribute("name");
    const timeline = year.querySelector?.(".archive-timeline");

    if (nextOpen) {
      if (year.open && !year._closingAnim) return;
      const startHeight = year.getBoundingClientRect().height;
      year._closingAnim = false;
      year._disclosureAnim?.cancel();
      year._timelineAnim?.cancel();
      year.open = true;
      const endHeight = year.getBoundingClientRect().height;
      if (endHeight <= startHeight) return;
      year.style.overflow = "clip";
      const anim = year.animate(
        [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
        { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
      year._disclosureAnim = anim;
      if (timeline?.animate) {
        year._timelineAnim = timeline.animate(
          [
            { opacity: 0, transform: "translateY(-6px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      }
      const cleanup = () => {
        if (year._disclosureAnim === anim) {
          year.style.overflow = "";
          year._disclosureAnim = null;
        }
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
      return;
    }

    if (!year.open || year._closingAnim) return;
    const startHeight = year.getBoundingClientRect().height;
    const summaryHeight = year.querySelector(".archive-year-toggle").getBoundingClientRect().height
      + (year.offsetHeight - year.clientHeight);
    year._disclosureAnim?.cancel();
    year._timelineAnim?.cancel();
    if (!summaryHeight || startHeight <= summaryHeight) {
      year.open = false;
      return;
    }
    year._closingAnim = true;
    year.style.overflow = "clip";
    const anim = year.animate(
      [{ height: `${startHeight}px` }, { height: `${summaryHeight}px` }],
      { duration: 190, easing: "cubic-bezier(0.25, 1, 0.5, 1)" }
    );
    year._disclosureAnim = anim;
    if (timeline?.animate) {
      year._timelineAnim = timeline.animate(
        [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: "translateY(-4px)" },
        ],
        { duration: 150, easing: "ease-out" }
      );
    }
    anim.onfinish = () => {
      if (year._closingAnim && year._disclosureAnim === anim) {
        year._closingAnim = false;
        year.open = false;
        year.style.overflow = "";
        year._disclosureAnim = null;
      }
    };
    anim.oncancel = () => {
      if (year._disclosureAnim === anim) {
        year.style.overflow = "";
        year._disclosureAnim = null;
      }
    };
  };

  const closeOtherYears = (current) => {
    listEl.querySelectorAll(".archive-year-disclosure[open]").forEach((year) => {
      if (year !== current) setYearOpen(year, false);
    });
  };

  listEl.addEventListener("click", (event) => {
    const summary = event.target?.closest?.(".archive-year-toggle");
    if (!summary || !listEl.contains(summary)) return;
    const year = summary.closest(".archive-year-disclosure");
    if (!year || !canUseWaapiFallback(year)) return;
    event.preventDefault();
    const nextOpen = !year.open || year._closingAnim;
    if (nextOpen) closeOtherYears(year);
    setYearOpen(year, nextOpen);
  });

  // Native summary click/keyboard behavior remains available without JavaScript.
  // Capture toggle for engines that do not yet implement details[name] grouping.
  listEl.addEventListener("toggle", (event) => {
    const year = event.target;
    if (year.matches(".archive-year-disclosure") && year.open && !year._closingAnim) closeOtherYears(year);
  }, true);
}

async function initBlogAutoList() {
  const listEl = document.getElementById("blog-auto-list");
  const statusEl = document.getElementById("blog-auto-status");
  if (!listEl || !statusEl) return;

  initArchiveDisclosure(listEl);
  statusEl.hidden = true;
  statusEl.textContent = "";
  const filterEl = createArchiveFilters(listEl);
  let activeTag = "全部";

  try {
    const posts = await fetchPosts("./posts/posts.json");
    const postCountEl = document.getElementById("post-count");
    if (postCountEl) {
      postCountEl.textContent = String(posts.length);
    }

    const validPosts = posts.filter((post) => post && post.file);
    const tags = getArchiveTags(validPosts);
    const stateApi = window.ArchiveFilterState;
    const renderState = (tag, { announce = false } = {}) => {
      activeTag = tag;
      renderArchiveFilters(filterEl, tags, activeTag);
      const count = renderTimelineArchive(listEl, validPosts, activeTag);
      if (announce || activeTag !== "全部") {
        statusEl.hidden = false;
        statusEl.textContent = activeTag === "全部" ? `全部文章 · ${count} 篇` : `标签“${activeTag}” · ${count} 篇文章`;
      } else {
        statusEl.hidden = true;
        statusEl.textContent = "";
      }
      initRevealOnScroll();
    };

    if (!stateApi) throw new Error("归档 URL 状态模块未加载");
    const initialState = stateApi.resolveArchiveState(window.location.href, tags);
    const initialTransition = stateApi.planArchiveTransition(activeTag, initialState, "initial");
    renderState(initialTransition.tag);
    if (initialTransition.action === "replace") {
      const ensureBlogHash = initialState.tag !== stateApi.ALL_TAG;
      const canonicalUrl = stateApi.buildArchiveUrl(window.location.href, initialState.tag, { ensureBlogHash });
      window.history.replaceState(window.history.state, "", canonicalUrl);
    }

    filterEl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-archive-tag]");
      if (!button) return;
      const nextTag = button.dataset.archiveTag || stateApi.ALL_TAG;
      const transition = stateApi.planArchiveTransition(activeTag, { tag: nextTag }, "user");
      if (transition.action === "none") return;
      renderState(transition.tag, { announce: true });
      const nextUrl = stateApi.buildArchiveUrl(window.location.href, transition.tag);
      window.history.pushState(window.history.state, "", nextUrl);
    });

    window.addEventListener("popstate", () => {
      const nextState = stateApi.resolveArchiveState(window.location.href, tags);
      const transition = stateApi.planArchiveTransition(activeTag, nextState, "popstate");
      renderState(transition.tag, { announce: true });
    });
  } catch (error) {
    statusEl.hidden = false;
    statusEl.textContent = "标签筛选暂不可用，以下为完整静态归档。";
    filterEl.remove();
    initRevealOnScroll();
  }
}

function initRevealOnScroll() {
  if (!document.body.classList.contains("home-page")) return;
  if (revealObserver) {
    revealObserver.disconnect();
    revealObserver = null;
  }

  const targets = Array.from(
    document.querySelectorAll(
      ".home-page .post-body > h1, .home-page .post-body > h2, .home-page .project-list > li, .home-page .archive-pinned-group, .home-page .archive-section-label, .home-page .archive-year-group, .home-page .archive-pinned-list .archive-entry, .home-page blockquote, .home-page .guestbook"
    )
  );
  if (targets.length === 0) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let pendingIndex = 0;
  targets.forEach((target) => {
    if (target.classList.contains("is-visible")) return;
    target.dataset.reveal = "";
    target.style.transitionDelay = reducedMotion ? "0ms" : `${Math.min(pendingIndex * 30, 150)}ms`;
    pendingIndex += 1;
  });

  if (reducedMotion || !("IntersectionObserver" in window)) {
    targets.forEach((target) => target.classList.add("is-visible"));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    { rootMargin: "0px 0px 28% 0px", threshold: 0.01 }
  );
  revealObserver = observer;

  targets.forEach((target) => {
    if (target.classList.contains("is-visible")) return;
    const rect = target.getBoundingClientRect();
    if (rect.top < window.innerHeight * 1.15) {
      target.classList.add("is-visible");
      return;
    }
    observer.observe(target);
  });
}

function normalizeSearchText(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function makeSearchExcerpt(post, query) {
  const excerpt = String(post.excerpt || "");
  const searchText = String(post.searchText || excerpt || post.title || "");
  const normalized = normalizeSearchText(searchText);
  const normalizedQuery = normalizeSearchText(query);
  const index = normalized.indexOf(normalizedQuery);
  if (index < 0) return excerpt || searchText.slice(0, 96);
  const start = Math.max(0, index - 28);
  const end = Math.min(searchText.length, index + normalizedQuery.length + 72);
  return `${start > 0 ? "..." : ""}${searchText.slice(start, end)}${end < searchText.length ? "..." : ""}`;
}

function highlightSearchTerm(text, query) {
  const safeText = escapeHtml(String(text || ""));
  const safeQuery = escapeHtml(String(query || "").trim());
  if (!safeQuery) return safeText;

  const index = safeText.toLowerCase().indexOf(safeQuery.toLowerCase());
  if (index < 0) return safeText;

  const before = safeText.slice(0, index);
  const match = safeText.slice(index, index + safeQuery.length);
  const after = safeText.slice(index + safeQuery.length);
  return `${before}<mark class="site-search-mark">${match}</mark>${after}`;
}

function renderSearchResults(resultsEl, posts, query, basePath) {
  const normalizedQuery = normalizeSearchText(query);
  const matches = posts
    .filter((post) => normalizeSearchText([post.title, post.date, post.excerpt, post.searchText].filter(Boolean).join(" ")).includes(normalizedQuery))
    .slice(0, 8);

  resultsEl.innerHTML = matches
    .map((post) => {
      const title = highlightSearchTerm(post.title || post.file || "Untitled", query);
      const dateText = post.pinned
        ? `持续更新 · ${escapeHtml(post.updated || post.date || "")}`
        : escapeHtml(post.date || "");
      const excerpt = highlightSearchTerm(makeSearchExcerpt(post, query), query);
      const href = `${basePath}${encodeURI(post.file)}`;
      return `<a class="site-search-result" href="${href}" role="listitem">
        <span class="site-search-result-title">${title}</span>
        <span class="site-search-result-meta">${dateText}</span>
        <span class="site-search-result-excerpt">${excerpt}</span>
      </a>`;
    })
    .join("");

  return matches.length;
}

function formatReadingTime(post) {
  if (!Number.isInteger(post.wordCount) || post.wordCount < 1200 || !Number.isInteger(post.readingMinutes)) return "";
  return `约 ${post.wordCount.toLocaleString("zh-CN")} 字 · ${post.readingMinutes} 分钟阅读`;
}

function enhanceReadingMeta(meta, post) {
  if (!meta) return;
  if (post.pinned || (post.updated && post.updated !== post.date)) {
    const dates = `初记 ${post.date} · 最近修葺 ${post.updated || post.date}`;
    const walker = document.createTreeWalker(meta, NodeFilter.SHOW_TEXT);
    let replaced = false;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!post.date || !node.textContent.includes(post.date)) continue;
      node.textContent = node.textContent.replace(/\d{4}-\d{2}-\d{2}(?:\s*·\s*更新于?\s*\d{4}-\d{2}-\d{2})?/, dates);
      replaced = true;
      break;
    }
    if (!replaced) meta.append(dates);
  }
  const estimate = formatReadingTime(post);
  if (estimate) {
    const span = document.createElement("span");
    span.textContent = `· ${estimate}`;
    meta.append(span);
  }
}

async function initReadingNavigation() {
  const end = document.querySelector(".reading-page .reading-end");
  if (!end) return;
  let posts;
  try {
    posts = await fetchPosts("../../posts/posts.json");
  } catch {
    return;
  }
  const pageUrl = new URL(location.href);
  const siteRoot = new URL("../../", pageUrl);
  const articleHref = post => "../../posts/" + post.file.split("/").map(encodeURIComponent).join("/");
  const timeline = posts.filter(post => typeof post?.file === "string" && /^(?:articles|xhs)\/[^/\\]+\.html$/i.test(post.file))
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.file.localeCompare(a.file));
  const index = timeline.findIndex(post => new URL(articleHref(post), pageUrl).pathname === pageUrl.pathname);
  if (index < 0) return;
  const post = timeline[index];
  enhanceReadingMeta(document.querySelector(".post-header .post-meta-container"), post);
  const tags = normalizePostTags(post);
  if (tags.length) {
    const list = document.createElement("nav");
    list.className = "reading-tags";
    list.setAttribute("aria-label", "按标签浏览文章");
    tags.forEach(tag => {
      const link = document.createElement("a");
      link.href = `../../index.html?tag=${encodeURIComponent(tag)}#blog`;
      link.textContent = tag;
      list.append(link);
    });
    document.querySelector(".post-body")?.append(list);
  }
  const neighbors = document.createElement("nav");
  neighbors.className = "reading-neighbors";
  neighbors.setAttribute("aria-label", "前后篇");
  for (const [neighbor, direction] of [[timeline[index - 1], "← 较新一篇"], [timeline[index + 1], "较早一篇 →"]]) {
    if (!neighbor) continue;
    const link = document.createElement("a");
    link.href = articleHref(neighbor);
    const label = document.createElement("small");
    label.textContent = direction;
    link.append(label, neighbor.title || neighbor.file);
    neighbors.append(link);
  }
  if (neighbors.childElementCount) end.before(neighbors);

  if (!Array.isArray(post.echoes)) return;
  const echoes = document.createElement("nav");
  echoes.className = "reading-echoes";
  echoes.setAttribute("aria-label", "站内回响");
  for (const echo of post.echoes) {
    if (!echo?.title || typeof echo.href !== "string") continue;
    let url;
    try {
      url = new URL(echo.href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== pageUrl.protocol || url.host !== pageUrl.host || !url.pathname.startsWith(siteRoot.pathname)) continue;
    const link = document.createElement("a");
    link.href = url.href;
    link.textContent = echo.title;
    echoes.append(link);
  }
  if (echoes.childElementCount) {
    const label = document.createElement("small");
    label.textContent = "站内回响";
    echoes.prepend(label);
    end.before(echoes);
  }
}

function initSiteSearch() {
  const search = document.querySelector("[data-site-search]");
  if (!search) return;

  const input = search.querySelector(".site-search-input");
  const status = search.querySelector("[data-search-status]");
  const results = search.querySelector("[data-search-results]");
  const postsSrc = search.dataset.postsSrc || "./posts/posts.json";
  const postBase = search.dataset.postBase || "./posts/";
  if (!input || !status || !results) return;

  let posts = [];
  fetchPosts(postsSrc)
    .then((items) => {
      posts = items;
      status.textContent = `可搜索 ${items.length} 篇文章`;
    })
    .catch(() => {
      status.textContent = "搜索索引暂不可用，可通过下方归档浏览文章";
    });

  input.addEventListener("input", () => {
    const query = input.value.trim();
    results.innerHTML = "";
    if (!query) {
      status.textContent = posts.length ? `可搜索 ${posts.length} 篇文章` : "输入关键词搜索全站文章";
      return;
    }

    const count = renderSearchResults(results, posts, query, postBase);
    status.textContent = count ? `找到 ${count} 条结果` : "没有匹配结果";
  });
}

function renderEditorTags(tags) {
  const normalized = normalizePostTags({ tags });
  return `<p class="post-tags" hidden>${normalized.map(tag => `<span class="post-tag">#${escapeHtml(tag)}</span>`).join(" ")}</p>`;
}

function articleHtmlToMarkdown(containerEl) {
  if (!containerEl) return "";

  const escapeMdText = (text) =>
    String(text || "").replace(/[\\`*_\[\]#<>&]/g, (ch) => {
      if (ch === "&") return "&amp;";
      if (ch === "<") return "&lt;";
      if (ch === ">") return "&gt;";
      return `\\${ch}`;
    });

  const formatMdDestination = (url) => {
    const clean = String(url || "").trim();
    if (!clean) return "";
    return /[\s()<>]/.test(clean) ? `<${clean.replace(/[<>]/g, encodeURIComponent)}>` : clean;
  };

  const escapeMdAlt = (text) =>
    String(text || "").replace(/[\[\]\r\n]/g, (ch) => (ch === "[" || ch === "]" ? `\\${ch}` : " "));

  const inlineNodesToMd = (nodes) =>
    Array.from(nodes)
      .map((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          return escapeMdText(node.nodeValue || "");
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return "";
        const tag = node.tagName.toLowerCase();
        if (tag === "br") return "\n";
        if (tag === "strong" || tag === "b") return `**${inlineNodesToMd(node.childNodes)}**`;
        if (tag === "em" || tag === "i") return `*${inlineNodesToMd(node.childNodes)}*`;
        if (tag === "code") {
          const rawCode = node.textContent || "";
          if (!rawCode.includes("`")) return `\`${rawCode}\``;
          const pad = /^`|`$/.test(rawCode) ? " " : "";
          return `\`\`${pad}${rawCode}${pad}\`\``;
        }
        if (tag === "a") {
          const href = formatMdDestination(node.getAttribute("href") || "");
          return `[${inlineNodesToMd(node.childNodes)}](${href})`;
        }
        if (tag === "img") {
          const alt = escapeMdAlt(node.getAttribute("alt") || "");
          const src = formatMdDestination(node.getAttribute("src") || "");
          return `![${alt}](${src})`;
        }
        if (tag === "span") {
          if (node.classList.contains("post-captioned-image")) {
            const img = node.querySelector("img");
            if (!img) return "";
            const alt = escapeMdAlt(img.getAttribute("alt") || "");
            const src = formatMdDestination(img.getAttribute("src") || "");
            return `![${alt}](${src})`;
          }
          const style = node.getAttribute("style");
          if (style) {
            return `<span style="${escapeHtml(style)}">${inlineNodesToMd(node.childNodes)}</span>`;
          }
          return inlineNodesToMd(node.childNodes);
        }
        return inlineNodesToMd(node.childNodes);
      })
      .join("");

  const blockToMd = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.classList.contains("post-tags") || el.classList.contains("xhs-tags") || el.classList.contains("post-changelog")) return "";
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = inlineNodesToMd(el.childNodes).replace(/\s+/g, " ").trim();
      return text ? `${"#".repeat(level)} ${text}` : "";
    }
    if (tag === "p") {
      return inlineNodesToMd(el.childNodes)
        .replace(/[ \t]*\n[ \t]*/g, "\n")
        .trim();
    }
    if (tag === "ul") {
      return Array.from(el.children)
        .filter((item) => item.tagName.toLowerCase() === "li")
        .map((item) => `- ${inlineNodesToMd(item.childNodes).replace(/\n+/g, " ").trim()}`)
        .join("\n");
    }
    if (tag === "ol") {
      return Array.from(el.children)
        .filter((item) => item.tagName.toLowerCase() === "li")
        .map((item, index) => `${index + 1}. ${inlineNodesToMd(item.childNodes).replace(/\n+/g, " ").trim()}`)
        .join("\n");
    }
    if (tag === "blockquote") {
      const inner = Array.from(el.children).length
        ? Array.from(el.children).map(blockToMd).filter(Boolean).join("\n\n")
        : inlineNodesToMd(el.childNodes).trim();
      return inner
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    }
    if (tag === "pre") {
      const codeEl = el.querySelector("code");
      const langMatch = (codeEl?.className || "").match(/language-([\w-]+)/);
      const lang = langMatch ? langMatch[1] : "";
      const code = (codeEl || el).textContent || "";
      return `\`\`\`${lang}\n${code.replace(/\n$/, "")}\n\`\`\``;
    }
    if (tag === "hr") return "---";
    if (tag === "table") {
      const rows = Array.from(el.querySelectorAll("tr")).map((tr) =>
        Array.from(tr.querySelectorAll("th, td")).map((cell) => inlineNodesToMd(cell.childNodes).replace(/\s+/g, " ").trim())
      );
      if (rows.length === 0) return "";
      const header = `| ${rows[0].join(" | ")} |`;
      const divider = `| ${rows[0].map(() => "---").join(" | ")} |`;
      const body = rows.slice(1).map((row) => `| ${row.join(" | ")} |`).join("\n");
      return [header, divider, body].filter(Boolean).join("\n");
    }
    return inlineNodesToMd(el.childNodes).trim();
  };

  return Array.from(containerEl.children)
    .map(blockToMd)
    .filter(Boolean)
    .join("\n\n");
}

function initEditorPage() {
  const mdInput = document.getElementById("md-input");
  const mdPreview = document.getElementById("md-preview");
  const mdTitleInput = document.getElementById("md-title-input");
  const saveDraftBtn = document.getElementById("save-draft-btn");
  const saveLocalBtn = document.getElementById("save-local-btn");
  const cancelEditorBtn = document.getElementById("cancel-editor-btn");
  const statusEl = document.getElementById("save-status");
  const pinnedInput = document.getElementById("editor-pinned-input");
  const existingPostSelect = document.getElementById("editor-existing-post");
  const resetNewBtn = document.getElementById("editor-reset-new-btn");
  const editingHintEl = document.getElementById("editor-editing-hint");
  const uploadImageBtn = document.getElementById("upload-image-btn");
  const imageInputEl = document.getElementById("editor-image-input");
  const imageQueueEl = document.getElementById("editor-image-queue");
  const changelogFieldEl = document.getElementById("editor-changelog-field");
  const changelogInputEl = document.getElementById("editor-changelog-input");
  const changelogHistoryEl = document.getElementById("editor-changelog-history");
  const githubTokenInput = document.getElementById("editor-github-token");
  const githubClearBtn = document.getElementById("editor-token-clear");
  const githubLoadBtn = document.getElementById("editor-load-remote");
  const githubReviewBtn = document.getElementById("editor-review-publish");
  const githubStatusEl = document.getElementById("editor-publish-status");
  const githubReviewEl = document.getElementById("editor-publish-review");
  const githubSummaryEl = document.getElementById("editor-publish-summary");
  const githubConfirmBtn = document.getElementById("editor-confirm-publish");

  if (!mdInput || !mdPreview || !mdTitleInput || !saveLocalBtn || !cancelEditorBtn) return;

  const insertImageBtn = document.getElementById("insert-image-btn");
  const tagAddBtn = document.getElementById("editor-tag-add");
  const tokenIdleMs = 10 * 60 * 1000;
  const initialDraftValue = mdInput.value;
  let editingSource = null;
  let remoteBaseline = null;
  let publishPlan = null;
  let publishBusy = false;
  let loadArticleSeq = 0;
  let tokenIdleTimer = null;
  const pendingImages = new Map();
  const pendingPreviews = new Map();

  const clearPublishPlan = () => {
    publishPlan = null;
    if (githubReviewEl) githubReviewEl.hidden = true;
    if (githubSummaryEl) githubSummaryEl.replaceChildren();
  };

  const formatBytes = (size) => (size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(2)} MiB` : `${Math.max(1, Math.round(size / 1024))} KiB`);
  const totalPendingBytes = () => [...pendingImages.values()].reduce((sum, blob) => sum + blob.size, 0);

  const syncChangelogUi = () => {
    const show = Boolean(pinnedInput?.checked || editingSource);
    if (changelogFieldEl) changelogFieldEl.hidden = !show;
    if (changelogHistoryEl) {
      const existingCount = editingSource?.changelogItems?.length || 0;
      changelogHistoryEl.hidden = existingCount === 0;
      changelogHistoryEl.textContent = existingCount ? `已保留原有 ${existingCount} 条修葺记录；填写上方摘要将在保存时追加到顶部。` : "";
    }
  };

  const selectedTags = [];
  const tagInput = document.getElementById("editor-tag-input");
  const tagList = document.getElementById("editor-selected-tags");
  const tagHistory = document.getElementById("editor-tag-history");
  const tagStatus = document.getElementById("editor-tags-status");
  const renderPreview = () => {
    mdPreview.innerHTML = renderMarkdownToHtml(mdInput.value) + renderEditorTags(selectedTags);
    if (pendingPreviews.size > 0) {
      mdPreview.querySelectorAll("img").forEach((img) => {
        const rawSrc = img.getAttribute("src") || "";
        const stripped = rawSrc.replace(/^(?:(?:\.\.\/)+|\.\/)/, "");
        if (!stripped.startsWith("assets/posts/")) return;
        let decoded = stripped;
        try {
          decoded = decodeURIComponent(stripped);
        } catch {
          decoded = stripped;
        }
        const blobUrl = pendingPreviews.get(decoded.normalize("NFC")) || pendingPreviews.get(decoded) || pendingPreviews.get(stripped);
        if (blobUrl) img.setAttribute("src", blobUrl);
      });
    }
  };
  const renderImageQueue = () => {
    if (!imageQueueEl) return;
    imageQueueEl.replaceChildren();
    imageQueueEl.hidden = pendingImages.size === 0;
    for (const [repoPath, blob] of pendingImages.entries()) {
      const item = document.createElement("li");
      item.className = "editor-image-queue-item";

      const meta = document.createElement("span");
      meta.className = "editor-image-queue-meta";
      meta.textContent = `${repoPath.split("/").slice(-2).join("/")} (${formatBytes(blob.size)})`;

      const actions = document.createElement("span");
      actions.className = "editor-image-queue-actions";

      const downloadBtn = document.createElement("button");
      downloadBtn.type = "button";
      downloadBtn.className = "editor-queue-btn";
      downloadBtn.textContent = "下载";
      downloadBtn.addEventListener("click", () => {
        const previewUrl = pendingPreviews.get(repoPath) || URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = previewUrl;
        link.download = repoPath.split("/").pop() || "image.jpg";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        if (!pendingPreviews.has(repoPath)) URL.revokeObjectURL(previewUrl);
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "editor-queue-btn";
      removeBtn.textContent = "移除";
      removeBtn.addEventListener("click", () => {
        if (publishBusy) return;
        pendingImages.delete(repoPath);
        const oldUrl = pendingPreviews.get(repoPath);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        pendingPreviews.delete(repoPath);
        clearPublishPlan();
        renderImageQueue();
        renderPreview();
      });

      actions.append(downloadBtn, removeBtn);
      item.append(meta, actions);
      imageQueueEl.append(item);
    }
  };
  const renderSelectedTags = () => {
    tagList.replaceChildren();
    selectedTags.forEach((tag, index) => {
      const chip = document.createElement("span");
      chip.className = "editor-tag-chip";
      chip.append(document.createTextNode(`#${tag}`));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `移除标签 ${tag}`);
      remove.addEventListener("click", () => {
        if (publishBusy) return;
        selectedTags.splice(index, 1);
        clearPublishPlan();
        renderSelectedTags();
        tagStatus.textContent = `已移除 ${tag}`;
        tagInput.focus();
      });
      chip.append(remove);
      tagList.append(chip);
    });
    renderPreview();
  };
  const addTag = (value) => {
    const tag = normalizePostTags({ tags: [value] })[0];
    if (!tag) { tagInput.value = ""; return; }
    if (selectedTags.some(item => item.toLowerCase() === tag.toLowerCase())) {
      tagStatus.textContent = `标签 ${tag} 已添加`;
    } else {
      selectedTags.push(tag);
      clearPublishPlan();
      renderSelectedTags();
      tagStatus.textContent = `已添加 ${tag}`;
    }
    tagInput.value = "";
  };
  tagInput.addEventListener("input", clearPublishPlan);
  tagInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      addTag(tagInput.value);
    }
  });
  tagAddBtn?.addEventListener("click", () => {
    addTag(tagInput.value);
    tagInput.focus();
  });
  tagHistory.addEventListener("change", () => {
    if (tagHistory.value) addTag(tagHistory.value);
    tagHistory.value = "";
  });
  fetch("./assets/tags.json", { cache: "no-cache" })
    .then(response => {
      if (!response.ok) throw new Error("Tag history unavailable");
      return response.json();
    })
    .then(history => {
      if (!Array.isArray(history)) throw new Error("Invalid tag history");
      tagHistory.replaceChildren(new Option(history.length ? "选择历史标签" : "暂无历史标签", ""));
      history.forEach(({ tag, count }) => {
        if (typeof tag === "string" && tag.trim()) tagHistory.add(new Option(`${tag}（${count} 篇）`, tag));
      });
      tagHistory.disabled = history.length === 0;
    })
    .catch(() => {
      tagHistory.replaceChildren(new Option("历史标签暂不可用", ""));
      tagStatus.textContent = "历史标签读取失败，仍可手动添加标签。";
    });
  mdInput.addEventListener("input", () => {
    clearPublishPlan();
    renderPreview();
  });
  mdTitleInput.addEventListener("input", clearPublishPlan);
  pinnedInput?.addEventListener("change", () => {
    clearPublishPlan();
    syncChangelogUi();
  });
  changelogInputEl?.addEventListener("input", clearPublishPlan);
  syncChangelogUi();
  renderPreview();

  let imageNumber = 0;
  const getFolderNames = () => {
    if (window.EditorPublish?.formatEditorImageFolder) {
      return window.EditorPublish.formatEditorImageFolder(mdTitleInput.value);
    }
    const rawFolder = mdTitleInput.value.trim().replace(/[\\/]/g, "-").trim();
    if (!rawFolder || /^\.+$|^\.git$/i.test(rawFolder)) return { rawFolder: "", mdFolder: "" };
    const mdFolder = rawFolder.replace(/[\s%?#()[\]<>]/g, (character) =>
      encodeURIComponent(character).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    );
    return { rawFolder, mdFolder };
  };
  const allocateNextImageNumber = (rawFolder) => {
    for (const match of mdInput.value.matchAll(/\.\.\/\.\.\/assets\/posts\/[^\n]*?\/(\d+)\.jpg/g)) {
      const number = Number(match[1]);
      if (Number.isSafeInteger(number)) imageNumber = Math.max(imageNumber, number);
    }
    const prefixLower = `assets/posts/${rawFolder.normalize("NFC")}/`.toLowerCase();
    for (const key of pendingImages.keys()) {
      const keyNorm = key.normalize("NFC");
      if (!keyNorm.toLowerCase().startsWith(prefixLower)) continue;
      const m = keyNorm.slice(prefixLower.length).match(/^(\d+)\.jpg$/);
      if (m) imageNumber = Math.max(imageNumber, Number(m[1]));
    }
    if (remoteBaseline?.existingAssetPaths) {
      for (const key of remoteBaseline.existingAssetPaths) {
        const keyNorm = key.normalize("NFC");
        if (!keyNorm.toLowerCase().startsWith(prefixLower)) continue;
        const m = keyNorm.slice(prefixLower.length).match(/^(\d+)\.jpg$/);
        if (m) imageNumber = Math.max(imageNumber, Number(m[1]));
      }
    }
    imageNumber += 1;
    return imageNumber;
  };
  const insertTextAtCursor = (snippet) => {
    const start = mdInput.selectionStart ?? mdInput.value.length;
    const end = mdInput.selectionEnd ?? mdInput.value.length;
    mdInput.setRangeText(snippet, start, end, "end");
    mdInput.focus();
    mdInput.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const handleImageFiles = async (files) => {
    if (!files || files.length === 0 || publishBusy) return;
    const publisher = window.EditorPublish;
    if (!publisher?.compressEditorImage) {
      if (statusEl) statusEl.textContent = "图片压缩模块未加载。";
      return;
    }
    const { rawFolder, mdFolder } = getFolderNames();
    if (!rawFolder) {
      if (statusEl) statusEl.textContent = "请先填写有效的文章标题后再添加配图（避免不同文章共用默认目录）。";
      mdTitleInput.focus();
      return;
    }
    const inserted = [];
    const errors = [];
    if (statusEl) statusEl.textContent = `正在压缩处理 ${files.length} 张配图…`;
    for (const file of files) {
      try {
        const output = await publisher.compressEditorImage(file);
        if (totalPendingBytes() + output.blob.size > publisher.MAX_EDITOR_PENDING_BYTES) {
          throw new Error("待上传配图总体积达到 80 MiB 上限，请先发布或清理队列。");
        }
        const nextNum = allocateNextImageNumber(rawFolder);
        const filename = `${String(nextNum).padStart(2, "0")}.jpg`;
        const repoPath = `assets/posts/${rawFolder}/${filename}`;
        const prevUrl = pendingPreviews.get(repoPath);
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        pendingImages.set(repoPath, output.blob);
        pendingPreviews.set(repoPath, URL.createObjectURL(output.blob));
        const rawAlt = file.name && !/^image\./i.test(file.name)
          ? file.name.replace(/\.[^.]+$/, "").replace(/[\[\]\r\n]/g, "").trim()
          : "";
        inserted.push(`![${rawAlt}](../../assets/posts/${mdFolder}/${filename})`);
      } catch (error) {
        errors.push(`${file.name || "剪贴板图片"}：${error.message}`);
      }
    }
    clearPublishPlan();
    renderImageQueue();
    if (inserted.length > 0) insertTextAtCursor(inserted.join("\n"));
    if (statusEl) {
      statusEl.textContent = errors.length
        ? `已处理 ${inserted.length} 张；${errors.join("；")}`
        : `已压缩并插入 ${inserted.length} 张配图，预览区已实时加载。`;
    }
  };

  uploadImageBtn?.addEventListener("click", () => imageInputEl?.click());
  imageInputEl?.addEventListener("change", async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await handleImageFiles(files);
  });
  mdInput.addEventListener("paste", (event) => {
    if (publishBusy) return;
    const items = Array.from(event.clipboardData?.items || []);
    const files = items
      .filter((item) => item.kind === "file" && /^image\/(jpeg|png|webp)$/i.test(item.type))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (files.length === 0) return;
    event.preventDefault();
    handleImageFiles(files);
  });
  mdInput.addEventListener("dragover", (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes("Files")) {
      event.preventDefault();
    }
  });
  mdInput.addEventListener("drop", (event) => {
    if (publishBusy) return;
    const files = Array.from(event.dataTransfer?.files || []).filter((file) =>
      ["image/jpeg", "image/png", "image/webp"].includes(file.type)
    );
    if (files.length === 0) return;
    event.preventDefault();
    handleImageFiles(files);
  });

  const loadExistingArticle = async (postMeta) => {
    if (!postMeta || !postMeta.file || publishBusy) return;
    const seq = ++loadArticleSeq;
    try {
      let html = "";
      let loadedFromRemote = false;
      if (remoteBaseline?.postFiles?.has(postMeta.file)) {
        html = remoteBaseline.postFiles.get(postMeta.file);
        loadedFromRemote = true;
      } else {
        const res = await fetch(`./posts/${encodeURI(postMeta.file)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        html = await res.text();
      }
      if (seq !== loadArticleSeq) return;

      const doc = new DOMParser().parseFromString(html, "text/html");
      const title = (doc.querySelector(".post-title, h1")?.textContent || postMeta.title || "").trim();
      const bodyEl = doc.querySelector(".article-content, .post-body");
      const markdown = articleHtmlToMarkdown(bodyEl);
      const isPinned =
        Boolean(postMeta.pinned) ||
        doc.querySelector('meta[name="post-pinned"]')?.getAttribute("content") === "true" ||
        doc.querySelector("article[data-post-pinned='true']") !== null;
      const parsedTags = Array.from(doc.querySelectorAll(".post-tag, .xhs-tag")).map((el) => el.textContent || "");
      const initialTags = normalizePostTags({ tags: parsedTags.length ? parsedTags : postMeta.tags || [] });
      const fileBase = postMeta.file.split("/").pop().replace(/\.html$/i, "");
      const changelogItems = Array.from(doc.querySelectorAll("details.post-changelog li"))
        .map((li) => (li.textContent || "").trim())
        .filter(Boolean);

      let lossyWarning = "";
      if (bodyEl) {
        const hasLossyStructure = Boolean(bodyEl.querySelector("details:not(.post-changelog), figure, ul ul, ol ol, ul ol, ol ul"));
        const clone = bodyEl.cloneNode(true);
        clone.querySelectorAll(".post-tags, .xhs-tags, .post-changelog").forEach((node) => node.remove());
        const originalText = (clone.textContent || "").replace(/\s+/g, " ").trim();
        const roundtripDoc = new DOMParser().parseFromString(renderMarkdownToHtml(markdown), "text/html");
        const roundtripText = (roundtripDoc.body.textContent || "").replace(/\s+/g, " ").trim();
        if (hasLossyStructure || originalText !== roundtripText) {
          lossyWarning = "（提示：此文包含编辑器无法完全无损还原的结构，保存或发布前请核对右侧预览）";
        }
      }

      editingSource = {
        file: postMeta.file,
        baseName: fileBase,
        sourceHtml: html,
        echoMeta: doc.head.querySelector('meta[name="post-echo"]')?.content || "",
        date: postMeta.date || (fileBase.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || "",
        changelogItems,
      };
      imageNumber = 0;
      mdTitleInput.value = title;
      mdInput.value = markdown;
      if (pinnedInput) pinnedInput.checked = isPinned;
      if (changelogInputEl) changelogInputEl.value = "";
      selectedTags.splice(0, selectedTags.length, ...initialTags);
      clearPublishPlan();
      syncChangelogUi();
      renderSelectedTags();
      if (resetNewBtn) resetNewBtn.hidden = false;
      if (editingHintEl) {
        editingHintEl.textContent = `正在更新：${editingSource.baseName}.html（保存时沿用原文件名并刷新更新日期）`;
      }
      if (statusEl) {
        const sourceTag = loadedFromRemote ? "（来自远端最新基线）" : "";
        statusEl.textContent = `已载入《${title}》${sourceTag}，可直接追加内容后点击“保存到本地”或直发 GitHub。${lossyWarning}`;
      }
    } catch (_error) {
      if (seq !== loadArticleSeq) return;
      if (statusEl) {
        statusEl.textContent = "读取已有文章失败，请确认本地静态服务已启动。";
      }
    }
  };

  if (existingPostSelect) {
    fetchPosts("./posts/posts.json")
      .then((posts) => {
        const editablePosts = posts.filter((post) => post && typeof post.file === "string" && post.file.startsWith("articles/"));
        existingPostSelect.replaceChildren(
          new Option(editablePosts.length ? "选择文章继续更新…" : "暂无可更新文章", "")
        );
        editablePosts.forEach((post) => {
          const prefix = post.pinned ? "★ [持续更新] " : "";
          existingPostSelect.add(new Option(`${prefix}${post.title || post.file}`, post.file));
        });
        existingPostSelect.disabled = editablePosts.length === 0;

        const editParam = new URLSearchParams(window.location.search).get("edit");
        if (editParam) {
          const target = editablePosts.find((post) => post.file === editParam);
          if (target) {
            existingPostSelect.value = target.file;
            loadExistingArticle(target);
          }
        }

        existingPostSelect.addEventListener("change", () => {
          const target = editablePosts.find((post) => post.file === existingPostSelect.value);
          if (target) loadExistingArticle(target);
        });
      })
      .catch(() => {
        existingPostSelect.replaceChildren(new Option("文章列表暂不可用", ""));
      });
  }

  resetNewBtn?.addEventListener("click", () => {
    if (publishBusy) return;
    loadArticleSeq += 1;
    editingSource = null;
    imageNumber = 0;
    if (existingPostSelect) existingPostSelect.value = "";
    mdTitleInput.value = "";
    mdInput.value = initialDraftValue;
    if (pinnedInput) pinnedInput.checked = false;
    if (changelogInputEl) changelogInputEl.value = "";
    selectedTags.splice(0, selectedTags.length);
    clearPublishPlan();
    syncChangelogUi();
    renderSelectedTags();
    resetNewBtn.hidden = true;
    if (editingHintEl) {
      editingHintEl.textContent = "选择置顶或历史文章载入正文，保存时保留原文件名并刷新更新日期。";
    }
    if (statusEl) {
      statusEl.textContent = "已切回新建文章模式。";
    }
  });

  insertImageBtn?.addEventListener("click", () => {
    if (publishBusy) return;
    const { rawFolder, mdFolder } = getFolderNames();
    if (!rawFolder) {
      if (statusEl) statusEl.textContent = "请先填写有效的文章标题后再插入配图路径（避免不同文章共用默认目录）。";
      mdTitleInput.focus();
      return;
    }
    const nextNum = allocateNextImageNumber(rawFolder);
    const filename = `${String(nextNum).padStart(2, "0")}.jpg`;
    insertTextAtCursor(`![](../../assets/posts/${mdFolder}/${filename})`);
  });

  saveDraftBtn?.addEventListener("click", () => {
    const title = mdTitleInput.value.trim()
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
      .replace(/[. ]+$/g, "") || "无标题";
    const filename = `${title}.md`;
    downloadTextFile(filename, mdInput.value, "text/markdown;charset=utf-8");
    if (statusEl) {
      statusEl.textContent = `已下载草稿 ${filename}（Markdown 原文）。`;
    }
  });

  const buildExportDocument = () => {
    const title = mdTitleInput.value.trim();
    const markdown = mdInput.value.trim();
    if (!title || !markdown) {
      return { missingInput: true };
    }
    if (!window.DOMPurify?.isSupported) {
      throw new Error("安全过滤组件未就绪，已拒绝导出或发布未净化的 HTML。");
    }

    const today = new Date().toISOString().slice(0, 10);
    const isPinned = Boolean(pinnedInput?.checked);
    addTag(tagInput.value);
    const createdDate = editingSource?.date || today;
    let baseName = editingSource?.baseName;
    if (!baseName) {
      const slug = slugify(title);
      let uniqueSlug = slug;
      if (slug === "post") {
        let hash = 2166136261;
        for (const ch of title.normalize("NFC")) {
          hash ^= ch.codePointAt(0);
          hash = Math.imul(hash, 16777619);
        }
        uniqueSlug = `post-${(hash >>> 0).toString(36).padStart(6, "0").slice(0, 6)}`;
      }
      baseName = `${createdDate}-${uniqueSlug}`;
    }
    const existingLogs = Array.isArray(editingSource?.changelogItems) ? editingSource.changelogItems.slice() : [];
    const note = (isPinned || editingSource) ? (changelogInputEl?.value || "").trim() : "";
    if (note) {
      const entryLine = `${today}：${note}`;
      if (existingLogs[0] !== entryLine) existingLogs.unshift(entryLine);
    }

    const html = renderPostHtml({
      title,
      date: createdDate,
      updatedDate: today,
      echoMeta: editingSource?.echoMeta,
      pinned: isPinned,
      changelogItems: existingLogs,
      markdownHtml: renderMarkdownToHtml(markdown) + renderEditorTags(selectedTags),
    });

    return {
      missingInput: false,
      title,
      baseName,
      targetRelFile: `articles/${baseName}.html`,
      html,
    };
  };

  saveLocalBtn.addEventListener("click", () => {
    try {
      const built = buildExportDocument();
      if (built.missingInput) {
        window.alert("请先填写标题和正文再保存。");
        return;
      }
      downloadTextFile(`${built.baseName}.html`, built.html, "text/html;charset=utf-8");
      if (statusEl) {
        statusEl.textContent = editingSource
          ? `已保存更新版 ${built.baseName}.html，覆盖放入 posts/articles/ 后更新归档即可。`
          : `已保存 ${built.baseName}.html，请放入 posts/articles/ 后提交发布。`;
      }
    } catch (error) {
      if (statusEl) statusEl.textContent = error.message;
    }
  });

  cancelEditorBtn.addEventListener("click", () => {
    window.location.href = "./index.html#blog";
  });

  const clearGithubToken = () => {
    if (tokenIdleTimer) {
      clearTimeout(tokenIdleTimer);
      tokenIdleTimer = null;
    }
    if (githubTokenInput) githubTokenInput.value = "";
  };
  const touchTokenTimer = () => {
    if (tokenIdleTimer) {
      clearTimeout(tokenIdleTimer);
      tokenIdleTimer = null;
    }
    if (githubTokenInput && githubTokenInput.value.trim()) {
      tokenIdleTimer = window.setTimeout(() => {
        tokenIdleTimer = null;
        if (githubTokenInput) githubTokenInput.value = "";
        setGithubStatus("GitHub Token 因空闲超时已自动从页面内存清除。");
      }, tokenIdleMs);
    }
  };
  const setGithubBusy = (busy) => {
    publishBusy = busy;
    if (mdTitleInput) mdTitleInput.disabled = busy;
    if (mdInput) mdInput.disabled = busy;
    if (pinnedInput) pinnedInput.disabled = busy;
    if (changelogInputEl) changelogInputEl.disabled = busy;
    if (tagInput) tagInput.disabled = busy;
    if (tagAddBtn) tagAddBtn.disabled = busy;
    if (tagHistory) tagHistory.disabled = busy || tagHistory.options.length <= 1;
    if (uploadImageBtn) uploadImageBtn.disabled = busy;
    if (imageInputEl) imageInputEl.disabled = busy;
    if (insertImageBtn) insertImageBtn.disabled = busy;
    if (existingPostSelect) existingPostSelect.disabled = busy || existingPostSelect.options.length <= 1;
    if (resetNewBtn) resetNewBtn.disabled = busy;
    if (saveDraftBtn) saveDraftBtn.disabled = busy;
    if (saveLocalBtn) saveLocalBtn.disabled = busy;
    if (githubTokenInput) githubTokenInput.disabled = busy;
    if (githubLoadBtn) githubLoadBtn.disabled = busy;
    if (githubReviewBtn) githubReviewBtn.disabled = busy;
    if (githubConfirmBtn) githubConfirmBtn.disabled = busy;
    if (githubClearBtn) githubClearBtn.disabled = busy;
  };
  const setGithubStatus = (message) => {
    if (githubStatusEl) githubStatusEl.textContent = message;
  };

  githubTokenInput?.addEventListener("input", touchTokenTimer);

  window.addEventListener("pagehide", () => {
    clearGithubToken();
    for (const url of pendingPreviews.values()) URL.revokeObjectURL(url);
    pendingPreviews.clear();
  });
  window.addEventListener("pageshow", (event) => {
    clearGithubToken();
    if (event.persisted) {
      for (const [repoPath, blob] of pendingImages.entries()) {
        pendingPreviews.set(repoPath, URL.createObjectURL(blob));
      }
      renderImageQueue();
      renderPreview();
    }
  });

  if (window.EditorPublish && githubTokenInput && githubLoadBtn && githubReviewBtn && githubConfirmBtn) {
    const githubApi = window.EditorPublish.createGitHubClient(() => githubTokenInput.value.trim());

    githubClearBtn?.addEventListener("click", () => {
      clearGithubToken();
      clearPublishPlan();
      remoteBaseline = null;
      setGithubStatus("Token 已从页面内存清除；草稿与配图队列仍留在当前页面。");
    });

    githubLoadBtn.addEventListener("click", async () => {
      touchTokenTimer();
      setGithubBusy(true);
      clearPublishPlan();
      try {
        remoteBaseline = await window.EditorPublish.loadEditorRemoteBaseline(githubApi, setGithubStatus);
        let staleNote = "";
        if (editingSource && remoteBaseline.postFiles.has(editingSource.file)) {
          if (remoteBaseline.postFiles.get(editingSource.file) !== editingSource.sourceHtml) {
            staleNote = " 注意：远端该文章已有更新版本，请重新从左侧选择载入后再编辑发布。";
          }
        }
        setGithubStatus(`已读取 main @ ${remoteBaseline.head.slice(0, 8)}（共 ${remoteBaseline.postFiles.size} 篇文章）。请核对正文后点击“查看待提交摘要”。${staleNote}`);
      } catch (error) {
        if (error?.status === 401) clearGithubToken();
        setGithubStatus(error.message);
      } finally {
        setGithubBusy(false);
      }
    });

    githubReviewBtn.addEventListener("click", () => {
      touchTokenTimer();
      try {
        if (!remoteBaseline) {
          setGithubStatus("请先输入 Token 并点击“读取远端基线”。");
          return;
        }
        const built = buildExportDocument();
        if (built.missingInput) {
          setGithubStatus("请先填写文章标题和正文后再生成发布摘要。");
          return;
        }
        const plan = window.EditorPublish.planEditorPublish({
          baseline: remoteBaseline,
          archiveCore: window.ArchiveCore,
          targetRelFile: built.targetRelFile,
          postHtml: built.html,
          pendingImages,
          expectedSourceHtml: editingSource ? editingSource.sourceHtml : null,
          allowOverwriteExisting: Boolean(editingSource),
        });
        publishPlan = { built, plan };
        if (githubSummaryEl) {
          githubSummaryEl.replaceChildren();
          const lines = [
            `${plan.isUpdate ? "更新" : "新增"}文章：${plan.targetPath}`,
            `待上传压缩配图：${plan.imageEntries.length} 张（共 ${formatBytes(plan.totalImageBytes)}）`,
            "同步更新归档与订阅源：posts/posts.json、index.html、assets/tags.json、feed.xml、feed.json",
          ];
          if (plan.skippedOrphanImages?.length) {
            lines.push(`已自动跳过未在正文中引用的待传配图：${plan.skippedOrphanImages.length} 张`);
          }
          lines.forEach((line) => {
            const li = document.createElement("li");
            li.textContent = line;
            githubSummaryEl.append(li);
          });
        }
        if (githubReviewEl) githubReviewEl.hidden = false;
        setGithubStatus("请核对上述待提交摘要，确认无误后点击“确认原子发布到 GitHub”。");
      } catch (error) {
        clearPublishPlan();
        setGithubStatus(error.message);
      }
    });

    githubConfirmBtn.addEventListener("click", async () => {
      if (!publishPlan || publishBusy) return;
      touchTokenTimer();
      const { built, plan } = publishPlan;
      try {
        const currentBuilt = buildExportDocument();
        if (
          currentBuilt.missingInput ||
          currentBuilt.html !== built.html ||
          currentBuilt.targetRelFile !== built.targetRelFile
        ) {
          clearPublishPlan();
          setGithubStatus("草稿或标签已发生变化，请重新点击“查看待提交摘要”后再确认发布。");
          return;
        }
      } catch (error) {
        clearPublishPlan();
        setGithubStatus(error.message);
        return;
      }
      setGithubBusy(true);
      try {
        const nextBaseline = await window.EditorPublish.publishEditorBundle({
          api: githubApi,
          baseline: remoteBaseline,
          plan,
          postHtml: built.html,
          commitMessage: `${plan.isUpdate ? "Update" : "Publish"} post: ${built.title}`,
          report: setGithubStatus,
        });
        for (const [imgPath] of plan.imageEntries) {
          pendingImages.delete(imgPath);
        }
        renderImageQueue();
        clearPublishPlan();
        clearGithubToken();
        if (editingSource && !nextBaseline.reconciledAhead) {
          editingSource.sourceHtml = built.html;
        }
        remoteBaseline = nextBaseline.reconciledAhead ? null : nextBaseline;
        const aheadNote = nextBaseline.reconciledAhead ? "（注意：分支上同时有其他新提交落库，下次发布前请重新读取远端基线。）" : "";
        setGithubStatus(`发布成功：提交 ${nextBaseline.head.slice(0, 8)} 已写入 main，GitHub Actions 将同步部署站点。Token 已从页面内存清除；本地仓库请记得 git pull --ff-only。${aheadNote}`);
      } catch (error) {
        if (error?.status === 401) clearGithubToken();
        setGithubStatus(error.message);
      } finally {
        setGithubBusy(false);
      }
    });
  }
}

function initBackToTop() {
  const link = document.querySelector(".back-to-top");
  if (!link) return;

  const mobileQuery = window.matchMedia("(max-width: 767px)");
  const textEntrySelector = 'input, textarea, select, [contenteditable="true"]';

  const isTextEntryFocused = () => {
    const activeElement = document.activeElement;
    return Boolean(mobileQuery.matches && activeElement && typeof activeElement.matches === "function" && activeElement.matches(textEntrySelector));
  };

  const sync = () => {
    const isVisible = window.scrollY > 240;
    const isSuspended = isTextEntryFocused();
    const isAvailable = isVisible && !isSuspended;
    link.classList.toggle("is-visible", isVisible);
    link.classList.toggle("is-suspended", isSuspended);
    link.tabIndex = isAvailable ? 0 : -1;
    if (isAvailable) {
      link.removeAttribute("aria-hidden");
    } else {
      link.setAttribute("aria-hidden", "true");
    }
  };

  link.addEventListener("click", (event) => {
    event.preventDefault();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    link.blur();
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  });
  window.addEventListener("scroll", sync, { passive: true });
  document.addEventListener("focusin", sync);
  document.addEventListener("focusout", () => window.requestAnimationFrame(sync));
  if (typeof mobileQuery.addEventListener === "function") {
    mobileQuery.addEventListener("change", sync);
  }
  sync();
}

function initXhsGalleries() {
  document.querySelectorAll("[data-xhs-gallery]").forEach((gallery) => {
    const track = gallery.querySelector(".xhs-gallery-track");
    const slides = Array.from(gallery.querySelectorAll(".xhs-image"));
    if (!track || slides.length < 2 || gallery.dataset.ready) return;
    const prev = gallery.querySelector(".xhs-gallery-prev");
    const next = gallery.querySelector(".xhs-gallery-next");
    const count = gallery.querySelector(".xhs-gallery-count");
    const indicators = document.createElement("div");
    indicators.className = "xhs-gallery-dots";
    indicators.setAttribute("role", "group");
    indicators.setAttribute("aria-label", "选择图片");

    const current = () => Math.min(slides.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(track.clientWidth, 1))));
    const go = (index) => track.scrollTo({
      left: index * track.clientWidth,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    const dots = slides.map((_, index) => {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "xhs-gallery-dot";
      dot.setAttribute("aria-label", `第 ${index + 1} 张图片`);
      dot.addEventListener("click", () => go(index));
      indicators.append(dot);
      return dot;
    });
    gallery.append(indicators);
    const sync = () => {
      const index = current();
      if (gallery.dataset.current === String(index + 1)) return;
      gallery.dataset.current = String(index + 1);
      if (count) count.textContent = `${index + 1} / ${slides.length}`;
      if (prev) prev.disabled = index === 0;
      if (next) next.disabled = index === slides.length - 1;
      dots.forEach((dot, i) => dot.setAttribute("aria-current", String(i === index)));
    };
    prev?.addEventListener("click", () => go(current() - 1));
    next?.addEventListener("click", () => go(current() + 1));
    track.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      go(current() + (event.key === "ArrowLeft" ? -1 : 1));
    });
    gallery.addEventListener("pointerenter", () => gallery.classList.add("is-controls-visible"));
    gallery.addEventListener("pointerleave", () => gallery.classList.remove("is-controls-visible"));
    track.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    gallery.dataset.ready = "true";
    sync();
  });
}

function handleMediaLightboxClick(event, openViewer) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openViewer();
}

function mediaButton(label, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = className;
  return button;
}

function createMediaViewer(items, project) {
  const dialog = document.createElement("dialog");
  dialog.className = "media-lightbox";
  dialog.setAttribute("aria-label", "图片查看器");
  const stage = document.createElement("div");
  stage.className = "media-stage";
  const fullImage = document.createElement("img");
  stage.append(fullImage);

  const toolbar = document.createElement("div");
  toolbar.className = "media-toolbar";
  const close = mediaButton("关闭", "media-close");
  const prev = mediaButton("上一张", "media-prev");
  const next = mediaButton("下一张", "media-next");
  if (items.length > 1) toolbar.append(prev, next);
  toolbar.append(close);

  const legend = document.createElement("div");
  legend.className = "media-legend";
  legend.setAttribute("aria-live", "polite");
  const position = document.createElement("span");
  position.className = "media-position";
  const caption = document.createElement("span");
  legend.append(position, caption);
  const original = document.createElement("a");
  if (project) {
    original.target = "_blank";
    original.rel = "noopener";
    original.textContent = "新窗口打开原图";
    legend.append(original);
  }
  dialog.append(toolbar, stage, legend);
  document.body.append(dialog);

  let current = 0;
  let opener;
  function show(index) {
    current = (index + items.length) % items.length;
    const { img, anchor, title, figureNumber } = items[current];
    fullImage.alt = img.alt;
    fullImage.src = anchor?.href || img.currentSrc || img.src;
    caption.textContent = title;
    position.textContent = project ? `FIG.${String(figureNumber).padStart(2, "0")}` : `${current + 1} / ${items.length}`;
    if (project) original.href = fullImage.src;
  }

  prev.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target === stage) dialog.close();
  });
  dialog.addEventListener("close", () => opener?.focus({ preventScroll: true }));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      show(current + (event.key === "ArrowLeft" ? -1 : 1));
    } else if (event.key === "Tab") {
      const first = items.length > 1 ? prev : close;
      const last = project ? original : close;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  let touch;
  stage.addEventListener("touchstart", (event) => {
    touch = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  stage.addEventListener("touchmove", (event) => {
    if (event.touches.length > 1) touch = null;
  }, { passive: true });
  stage.addEventListener("touchcancel", () => { touch = null; });
  stage.addEventListener("touchend", (event) => {
    if (!touch) return;
    const dx = event.changedTouches[0].clientX - touch.clientX;
    const dy = event.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) show(current + (dx < 0 ? 1 : -1));
  }, { passive: true });

  return (index) => {
    opener = items[index].trigger;
    show(index);
    dialog.showModal();
    close.focus({ preventScroll: true });
  };
}

function initMediaLightbox() {
  const room = document.querySelector(".reading-page, .project-workspace");
  if (!room || typeof window.HTMLDialogElement?.prototype.showModal !== "function") return;
  const project = room.matches(".project-workspace");
  const figures = project ? Array.from(room.querySelectorAll(".post-captioned-image, .spec-compare")) : [];
  const items = [];
  let openViewer;
  const selector = project ? ".post-captioned-image img" : ".article-content img";
  room.querySelectorAll(selector).forEach((img) => {
    const anchor = img.closest("a[href]");
    // A linked illustration can also lead to a normal article or website.
    if (anchor && !/\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(anchor.pathname)) return;
    if (anchor && !["http:", "https:", "file:"].includes(anchor.protocol)) return;
    const trigger = anchor || img;
    const title = img.closest(".post-captioned-image, figure")?.querySelector(".post-image-caption, figcaption")?.textContent.trim() || img.alt;
    const index = items.length;
    items.push({ img, anchor, title, trigger, figureNumber: figures.indexOf(img.closest(".post-captioned-image")) + 1 });
    const open = () => {
      if (!openViewer) openViewer = createMediaViewer(items, project);
      openViewer(index);
    };
    trigger.classList.add("media-opener");
    trigger.setAttribute("aria-haspopup", "dialog");
    if (!anchor) {
      trigger.tabIndex = 0;
      trigger.setAttribute("role", "button");
      trigger.setAttribute("aria-label", title ? `查看大图：${title}` : "查看大图");
      trigger.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
    }
    trigger.addEventListener("click", (event) => handleMediaLightboxClick(event, open));
  });
}

function initCodeCopy() {
  if (!navigator.clipboard?.writeText) return;
  document.querySelectorAll(".article-content pre").forEach((pre) => {
    const wrap = document.createElement("div");
    wrap.className = "code-copy-block";
    const button = mediaButton("复制", "code-copy");
    button.setAttribute("aria-live", "polite");
    pre.before(wrap);
    wrap.append(pre, button);
    let feedbackTimer;
    button.addEventListener("click", async () => {
      clearTimeout(feedbackTimer);
      try {
        await navigator.clipboard.writeText(pre.textContent);
        button.textContent = "已复制";
      } catch {
        button.textContent = "复制失败";
      }
      feedbackTimer = setTimeout(() => { button.textContent = "复制"; }, 1600);
    });
  });
}

function normalizeGuestbookApiUrl(value) {
  return String(value || "").trim().replace(/\/+$/g, "");
}

function getGuestbookApiUrl(root) {
  return normalizeGuestbookApiUrl(root.dataset.guestbookApiUrl || window.GUESTBOOK_API_URL || "");
}

function setGuestbookStatus(statusEl, message, tone = "") {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.dataset.tone = tone;
}

function getGuestbookCharCount(text) {
  return Array.from(String(text || "")).length;
}

function renderGuestbookMessages(listEl, messages) {
  if (!listEl) return;
  listEl.innerHTML = "";

  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "guestbook-empty";
    empty.textContent = "还没有留言。";
    listEl.appendChild(empty);
    return;
  }

  messages.forEach((item) => {
    const entry = document.createElement("article");
    entry.className = "guestbook-item";

    const header = document.createElement("div");
    header.className = "guestbook-item-head";

    const signature = document.createElement("strong");
    signature.textContent = item.signature || "访客";

    const time = document.createElement("time");
    const date = new Date(item.created_at || item.updated_at || Date.now());
    time.dateTime = Number.isNaN(date.getTime()) ? "" : date.toISOString();
    time.textContent = Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });

    const message = document.createElement("p");
    message.textContent = item.message || "";

    header.append(signature, time);
    entry.append(header, message);

    const ownerNote = typeof item.owner_note === "string" ? item.owner_note.trim() : "";
    if (ownerNote) {
      const noteEl = document.createElement("p");
      noteEl.className = "guestbook-owner-note";
      const badge = document.createElement("span");
      badge.className = "guestbook-owner-badge";
      badge.textContent = "Alex 附言";
      const noteText = document.createElement("span");
      noteText.textContent = ownerNote;
      noteEl.append(badge, noteText);
      entry.append(noteEl);
    }

    listEl.appendChild(entry);
  });
}

async function fetchGuestbookMessages(apiUrl) {
  const response = await fetch(`${apiUrl}/messages`, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return Array.isArray(data.messages) ? data.messages : [];
}

async function submitGuestbookMessage(apiUrl, payload) {
  const response = await fetch(`${apiUrl}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

async function fetchAdminGuestbookMessages(apiUrl, token) {
  const response = await fetch(`${apiUrl}/admin/messages`, {
    cache: "no-store",
    headers: { "Authorization": `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return Array.isArray(data.messages) ? data.messages : [];
}

async function fetchAdminVisitors(apiUrl, token) {
  const response = await fetch(`${apiUrl}/admin/visitors`, {
    cache: "no-store",
    headers: { "Authorization": `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return {
    total: Number(data.total) || 0,
    visitors: Array.isArray(data.visitors) ? data.visitors : [],
  };
}

async function updateGuestbookMessage(apiUrl, id, token, payload) {
  const response = await fetch(`${apiUrl}/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

async function deleteGuestbookMessage(apiUrl, id, token) {
  const response = await fetch(`${apiUrl}/messages/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "Authorization": `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

async function recordSiteVisit(apiUrl) {
  const response = await fetch(`${apiUrl}/stats/visit`, { method: "POST", cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return Number(data.visitors) || 0;
}

function getGuestbookIntervalWait() {
  let lastSentAt = 0;
  try {
    lastSentAt = Number(window.localStorage.getItem("guestbook:lastSentAt") || 0);
  } catch (_error) {
    lastSentAt = 0;
  }
  const elapsed = Date.now() - lastSentAt;
  return Math.max(0, guestbookPostIntervalMs - elapsed);
}

function initGuestbook() {
  const root = document.querySelector("[data-guestbook]");
  if (!root) return;

  const form = root.querySelector("[data-guestbook-form]");
  const composeButton = root.querySelector("[data-guestbook-compose]");
  const signatureInput = root.querySelector("#guestbook-signature");
  const messageInput = root.querySelector("#guestbook-message");
  const counter = root.querySelector("[data-guestbook-counter]");
  const submitButton = root.querySelector("[data-guestbook-submit]");
  const status = root.querySelector("[data-guestbook-status]");
  const list = root.querySelector("[data-guestbook-list]");
  const apiUrl = getGuestbookApiUrl(root);

  if (!form || !signatureInput || !messageInput || !counter || !submitButton || !list) return;

  const expandForm = () => {
    form.hidden = false;
    form.classList.add("is-expanded");
    if (composeButton) {
      composeButton.hidden = true;
      composeButton.setAttribute("aria-expanded", "true");
    }
    signatureInput.focus();
  };

  if (composeButton) {
    composeButton.addEventListener("click", expandForm);
  }

  const syncCounter = () => {
    const count = getGuestbookCharCount(messageInput.value);
    counter.textContent = `${count} / ${guestbookMaxLength}`;
    counter.dataset.tone = count > guestbookMaxLength ? "error" : "";
  };

  syncCounter();
  messageInput.addEventListener("input", syncCounter);

  if (!apiUrl) {
    if (composeButton) composeButton.disabled = true;
    submitButton.disabled = true;
    setGuestbookStatus(status, "留言服务未配置。", "muted");
    renderGuestbookMessages(list, []);
    return;
  }

  setGuestbookStatus(status, "正在加载留言...", "muted");
  fetchGuestbookMessages(apiUrl)
    .then((messages) => {
      renderGuestbookMessages(list, messages);
      setGuestbookStatus(status, "");
    })
    .catch((error) => {
      renderGuestbookMessages(list, []);
      setGuestbookStatus(status, `留言加载失败：${error.message}`, "error");
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const signature = signatureInput.value.trim();
    const message = messageInput.value.trim();
    const count = getGuestbookCharCount(message);
    const waitMs = getGuestbookIntervalWait();

    if (!signature) {
      setGuestbookStatus(status, "请填写署名。", "error");
      signatureInput.focus();
      return;
    }

    if (!message) {
      setGuestbookStatus(status, "请填写留言。", "error");
      messageInput.focus();
      return;
    }

    if (count > guestbookMaxLength) {
      setGuestbookStatus(status, `留言最多 ${guestbookMaxLength} 字。`, "error");
      messageInput.focus();
      return;
    }

    if (waitMs > 0) {
      setGuestbookStatus(status, `请 ${Math.ceil(waitMs / 1000)} 秒后再发送。`, "error");
      return;
    }

    submitButton.disabled = true;
    setGuestbookStatus(status, "正在发送...", "muted");

    try {
      await submitGuestbookMessage(apiUrl, { signature, message });
      try {
        window.localStorage.setItem("guestbook:lastSentAt", String(Date.now()));
      } catch (_error) {
        // Ignore storage failures; the Worker still enforces rate limits.
      }
      messageInput.value = "";
      syncCounter();
      const messages = await fetchGuestbookMessages(apiUrl);
      renderGuestbookMessages(list, messages);
      setGuestbookStatus(status, "已发送。", "success");
    } catch (error) {
      if (String(error.message || "").includes("署名已经留过言")) {
        window.alert("这个 From 已经留过言。");
      }
      setGuestbookStatus(status, error.message, "error");
    } finally {
      submitButton.disabled = false;
    }
  });
}

function formatGuestbookTime(value) {
  const date = new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function createAdminMessageCard(item, handlers) {
  const card = document.createElement("article");
  card.className = "admin-message-card";
  card.dataset.messageId = item.id || "";

  const meta = document.createElement("div");
  meta.className = "admin-message-meta";

  const idText = document.createElement("span");
  idText.textContent = item.id || "";

  const createdText = document.createElement("span");
  createdText.textContent = `创建 ${formatGuestbookTime(item.created_at)}`;

  const updatedText = document.createElement("span");
  updatedText.textContent = `更新 ${formatGuestbookTime(item.updated_at)}`;

  meta.append(idText, createdText, updatedText);
  if (item.owner_note_at) {
    const noteTimeText = document.createElement("span");
    noteTimeText.textContent = `附言 ${formatGuestbookTime(item.owner_note_at)}`;
    meta.append(noteTimeText);
  }

  const grid = document.createElement("div");
  grid.className = "admin-message-grid";

  const signatureField = document.createElement("label");
  signatureField.className = "guestbook-field";
  const signatureLabel = document.createElement("span");
  signatureLabel.textContent = "署名";
  const signatureInput = document.createElement("input");
  signatureInput.type = "text";
  signatureInput.maxLength = 24;
  signatureInput.value = item.signature || "";
  signatureField.append(signatureLabel, signatureInput);

  const messageField = document.createElement("label");
  messageField.className = "guestbook-field";
  const labelRow = document.createElement("span");
  labelRow.className = "guestbook-label-row";
  const messageLabel = document.createElement("span");
  messageLabel.textContent = "留言";
  const counter = document.createElement("span");
  counter.className = "guestbook-counter";
  labelRow.append(messageLabel, counter);
  const messageInput = document.createElement("textarea");
  messageInput.maxLength = guestbookMaxLength;
  messageInput.rows = 3;
  messageInput.value = item.message || "";
  messageField.append(labelRow, messageInput);

  const ownerNoteField = document.createElement("label");
  ownerNoteField.className = "guestbook-field admin-message-note-field";
  const noteLabelRow = document.createElement("span");
  noteLabelRow.className = "guestbook-label-row";
  const noteLabel = document.createElement("span");
  noteLabel.textContent = "站长附言（选填，留空即不显示）";
  const noteCounter = document.createElement("span");
  noteCounter.className = "guestbook-counter";
  noteLabelRow.append(noteLabel, noteCounter);
  const ownerNoteInput = document.createElement("textarea");
  ownerNoteInput.maxLength = guestbookOwnerNoteMaxLength;
  ownerNoteInput.rows = 2;
  ownerNoteInput.placeholder = "选填，留空即不显示";
  ownerNoteInput.value = item.owner_note || "";
  ownerNoteField.append(noteLabelRow, ownerNoteInput);

  grid.append(signatureField, messageField, ownerNoteField);

  const actions = document.createElement("div");
  actions.className = "admin-message-actions";

  const saveButton = document.createElement("button");
  saveButton.className = "editor-btn";
  saveButton.type = "button";
  saveButton.textContent = "保存";

  const deleteButton = document.createElement("button");
  deleteButton.className = "editor-btn secondary admin-danger";
  deleteButton.type = "button";
  deleteButton.textContent = "删除";

  const status = document.createElement("p");
  status.className = "guestbook-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  const syncCounter = () => {
    const count = getGuestbookCharCount(messageInput.value);
    counter.textContent = `${count} / ${guestbookMaxLength}`;
    counter.dataset.tone = count > guestbookMaxLength ? "error" : "";
    const noteCount = getGuestbookCharCount(ownerNoteInput.value);
    noteCounter.textContent = `${noteCount} / ${guestbookOwnerNoteMaxLength}`;
    noteCounter.dataset.tone = noteCount > guestbookOwnerNoteMaxLength ? "error" : "";
  };

  messageInput.addEventListener("input", syncCounter);
  ownerNoteInput.addEventListener("input", syncCounter);
  syncCounter();

  saveButton.addEventListener("click", () => {
    handlers.onSave({
      id: item.id,
      signature: signatureInput.value.trim(),
      message: messageInput.value.trim(),
      owner_note: ownerNoteInput.value.trim(),
      status,
      saveButton,
      deleteButton,
    });
  });

  deleteButton.addEventListener("click", () => {
    handlers.onDelete({
      id: item.id,
      signature: signatureInput.value.trim() || item.signature || item.id,
      status,
      saveButton,
      deleteButton,
    });
  });

  actions.append(saveButton, deleteButton, status);
  card.append(meta, grid, actions);
  return card;
}

function renderAdminGuestbookMessages(listEl, messages, handlers) {
  if (!listEl) return;
  listEl.innerHTML = "";

  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "guestbook-empty";
    empty.textContent = "还没有留言。";
    listEl.appendChild(empty);
    return;
  }

  messages.forEach((item) => {
    listEl.appendChild(createAdminMessageCard(item, handlers));
  });
}

function renderAdminVisitors(listEl, summaryEl, data) {
  if (!listEl || !summaryEl) return;
  listEl.innerHTML = "";
  summaryEl.textContent = `去重访客 ${data.total} 位，最近记录 ${data.visitors.length} 条。`;

  if (!data.visitors.length) {
    const empty = document.createElement("p");
    empty.className = "guestbook-empty";
    empty.textContent = "还没有访客记录。";
    listEl.appendChild(empty);
    return;
  }

  data.visitors.forEach((item) => {
    const card = document.createElement("article");
    card.className = "admin-visitor-card";

    const head = document.createElement("div");
    head.className = "admin-visitor-head";

    const ip = document.createElement("strong");
    ip.textContent = item.ip_address || "unknown";

    const count = document.createElement("span");
    count.textContent = `${Number(item.visit_count) || 0} 次`;

    head.append(ip, count);

    const meta = document.createElement("div");
    meta.className = "admin-message-meta";

    const hash = document.createElement("span");
    hash.textContent = `hash ${String(item.visitor_hash || "").slice(0, 12)}`;

    const firstSeen = document.createElement("span");
    firstSeen.textContent = `首次 ${formatGuestbookTime(item.first_seen_at)}`;

    const lastSeen = document.createElement("span");
    lastSeen.textContent = `最近 ${formatGuestbookTime(item.last_seen_at)}`;

    meta.append(hash, firstSeen, lastSeen);

    const ua = document.createElement("p");
    ua.className = "admin-visitor-ua";
    ua.textContent = item.user_agent || "";

    card.append(head, meta, ua);
    listEl.appendChild(card);
  });
}

function initAdminGuestbook() {
  const root = document.querySelector("[data-admin-guestbook]");
  if (!root) return;

  const form = root.querySelector("[data-admin-token-form]");
  const tokenInput = root.querySelector("#admin-token-input");
  const clearTokenButton = root.querySelector("[data-admin-clear-token]");
  const status = root.querySelector("[data-admin-status]");
  const list = root.querySelector("[data-admin-message-list]");
  const visitorList = root.querySelector("[data-admin-visitor-list]");
  const visitorSummary = root.querySelector("[data-admin-visitor-summary]");
  const tabs = Array.from(root.querySelectorAll("[data-admin-tab]"));
  const panels = Array.from(root.querySelectorAll("[data-admin-panel]"));
  const apiUrl = getGuestbookApiUrl(root);

  if (!form || !tokenInput || !clearTokenButton || !list || !visitorList || !visitorSummary) return;

  if (!apiUrl) {
    setGuestbookStatus(status, "留言服务未配置。", "error");
    return;
  }

  const getToken = () => tokenInput.value.trim();

  const showPanel = (name) => {
    tabs.forEach((tab) => {
      const active = tab.dataset.adminTab === name;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.adminPanel !== name;
    });
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => showPanel(tab.dataset.adminTab || "messages"));
  });

  const loadMessages = async () => {
    const token = getToken();
    if (!token) {
      setGuestbookStatus(status, "请输入管理员 Token。", "error");
      tokenInput.focus();
      return;
    }

    setGuestbookStatus(status, "正在读取...", "muted");
    try {
      const [messages, visitors] = await Promise.all([
        fetchAdminGuestbookMessages(apiUrl, token),
        fetchAdminVisitors(apiUrl, token),
      ]);
      renderAdminGuestbookMessages(list, messages, {
        onSave: async ({ id, signature, message, owner_note, status: itemStatus, saveButton, deleteButton }) => {
          if (!signature || !message) {
            setGuestbookStatus(itemStatus, "署名和留言不能为空。", "error");
            return;
          }
          if (getGuestbookCharCount(message) > guestbookMaxLength) {
            setGuestbookStatus(itemStatus, `留言最多 ${guestbookMaxLength} 字。`, "error");
            return;
          }
          if (getGuestbookCharCount(owner_note) > guestbookOwnerNoteMaxLength) {
            setGuestbookStatus(itemStatus, `站长附言最多 ${guestbookOwnerNoteMaxLength} 字。`, "error");
            return;
          }

          saveButton.disabled = true;
          deleteButton.disabled = true;
          setGuestbookStatus(itemStatus, "正在保存...", "muted");
          try {
            await updateGuestbookMessage(apiUrl, id, getToken(), { signature, message, owner_note });
            setGuestbookStatus(itemStatus, "已保存。", "success");
            await loadMessages();
          } catch (error) {
            setGuestbookStatus(itemStatus, error.message, "error");
          } finally {
            saveButton.disabled = false;
            deleteButton.disabled = false;
          }
        },
        onDelete: async ({ id, signature, status: itemStatus, saveButton, deleteButton }) => {
          if (!window.confirm(`删除 ${signature} 的留言？`)) return;

          saveButton.disabled = true;
          deleteButton.disabled = true;
          setGuestbookStatus(itemStatus, "正在删除...", "muted");
          try {
            await deleteGuestbookMessage(apiUrl, id, getToken());
            setGuestbookStatus(status, "已删除。", "success");
            await loadMessages();
          } catch (error) {
            setGuestbookStatus(itemStatus, error.message, "error");
          } finally {
            saveButton.disabled = false;
            deleteButton.disabled = false;
          }
        },
      });
      renderAdminVisitors(visitorList, visitorSummary, visitors);
      setGuestbookStatus(status, `共 ${messages.length} 条留言，${visitors.total} 位访客。`, "success");
    } catch (error) {
      setGuestbookStatus(status, `读取失败：${error.message}`, "error");
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    loadMessages();
  });

  clearTokenButton.addEventListener("click", () => {
    tokenInput.value = "";
    list.innerHTML = "";
    visitorList.innerHTML = "";
    visitorSummary.textContent = "";
    setGuestbookStatus(status, "");
    showPanel("messages");
    tokenInput.focus();
  });
}

function ensureHeadingId(heading, index) {
  if (!heading.id || document.getElementById(heading.id) !== heading) {
    const base = `section-${index + 1}`;
    let id = base;
    let suffix = 2;
    while (document.getElementById(id)) id = `${base}-${suffix++}`;
    heading.id = id;
  }
}

function buildOutlineLinks(nav, headings) {
  const links = headings.map((heading, index) => {
    ensureHeadingId(heading, index);
    const link = document.createElement("a");
    link.href = `#${encodeURIComponent(heading.id)}`;
    const label = document.createElement("span");
    label.textContent = heading.textContent.trim();
    link.append(label);
    if (heading.tagName === "H3") link.classList.add("toc-subsection");
    return link;
  });
  nav.replaceChildren(...links);
  return links;
}

function makeOutlineDrawer(className, label, headings) {
  const drawer = document.createElement("details");
  drawer.className = className;
  const summary = document.createElement("summary");
  summary.textContent = label;
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", label);
  buildOutlineLinks(nav, headings);
  nav.addEventListener("click", (event) => {
    if (!event.target.closest("a") || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    drawer.open = false;
  });
  drawer.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      drawer.open = false;
      summary.focus();
    }
  });
  drawer.append(summary, nav);
  return drawer;
}

function initArticleOutline() {
  const article = document.querySelector(".article-content");
  if (!article) return;
  const headingsFor = (selector) =>
    [...article.querySelectorAll(selector)].filter((heading) => heading.textContent.trim() && !heading.closest("[hidden]"));
  let headings = headingsFor("h2");
  if (!document.body.classList.contains("reading-page")) {
    const nav = document.querySelector(".case-study-nav");
    if (!nav) return;
    buildOutlineLinks(nav, headings);
    nav.hidden = headings.length === 0;
    const name = nav.closest(".sidebar")?.querySelector(".site-author-name");
    const title = document.querySelector(".post-title");
    if (name && title) name.textContent = title.textContent.trim();
    if (headings.length >= 3) {
      const drawer = makeOutlineDrawer("project-toc-drawer", "章节", headings);
      document.querySelector(".project-topbar-inner")?.append(drawer);
      nav.classList.add("has-mobile-drawer");
    }
    return;
  }

  const hasStepHeadings = !headings.length && headingsFor("h1").length >= 2;
  headings = headingsFor(hasStepHeadings ? "h1, h3" : "h2, h3");
  if (headings.length < 3) return;
  // The food menu uses the same stable anchors, without a second directory.
  if (isChengduFoodArticle) headings.forEach(ensureHeadingId);
  else initReadingOutline(headings);

  const progress = document.createElement("div");
  progress.className = "reading-scroll-progress";
  progress.setAttribute("aria-hidden", "true");
  document.body.append(progress);
  if (!window.CSS?.supports("animation-timeline: scroll()")) {
    const updateProgress = () => {
      const total = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.transform = `scaleX(${total > 0 ? Math.min(1, Math.max(0, window.scrollY / total)) : 0})`;
    };
    updateProgress();
    window.addEventListener("scroll", updateProgress, { passive: true });
    window.addEventListener("resize", updateProgress);
  }
}

function initReadingOutline(headings) {
  const rail = document.createElement("nav");
  rail.className = "reading-toc-rail";
  rail.setAttribute("aria-label", "文章目录");
  const links = buildOutlineLinks(rail, headings);
  const drawer = makeOutlineDrawer("reading-toc-drawer", "文章目录", headings);
  document.querySelector(".post-header").after(drawer);
  document.body.append(rail);

  // Select the last heading to reach the upper reading band, even on a deep link.
  const markCurrent = () => {
    let current = 0;
    for (let i = 1; i < headings.length; i += 1) {
      if (headings[i].getBoundingClientRect().top > window.innerHeight * 0.22) break;
      current = i;
    }
    links.forEach((link, i) => {
      if (i === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  markCurrent();
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(markCurrent, { rootMargin: "0px 0px -77% 0px" });
    headings.forEach((heading) => observer.observe(heading));
  }
  window.addEventListener("scrollend", markCurrent);
}

function initSpecComparisons() {
  if (!window.CSS?.supports("clip-path", "inset(0 50% 0 0)")) return;
  document.querySelectorAll("[data-spec-compare]").forEach(figure => {
    const range = figure.querySelector('input[type="range"]');
    if (!range || figure.querySelectorAll(".spec-compare-frame img").length !== 2) return;
    const update = () => {
      const value = Number(range.value);
      const split = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 50;
      figure.style.setProperty("--split", split + "%");
    };
    update();
    range.addEventListener("input", update);
    range.hidden = false;
    figure.classList.add("is-ready");
  });
}

function initVisitorCount() {
  const root = document.querySelector("[data-visitor-count]");
  if (!root) return;

  const valueEl = root.querySelector("[data-visitor-count-value]");
  const apiUrl = normalizeGuestbookApiUrl(window.GUESTBOOK_API_URL || "");
  if (!valueEl || !apiUrl) return;

  recordSiteVisit(apiUrl)
    .then((visitors) => {
      valueEl.textContent = String(visitors);
      root.hidden = false;
    })
    .catch(() => {
      root.hidden = true;
    });
}

// The editor rebuilds article HTML, so attach the menu by permalink.
const isChengduFoodArticle = window.location?.pathname.endsWith("/posts/articles/" + encodeURIComponent("2026-11-30-成都今天吃什么成都美食从夯到拉记录贴持续更新中.html"));

initSpecComparisons();
initArticleOutline();
initBlogAutoList();
initEditorPage();
initReadingNavigation();
initSiteSearch();
initXhsGalleries();
initMediaLightbox();
initCodeCopy();
initGuestbook();
initAdminGuestbook();
initVisitorCount();
initBackToTop();
initRevealOnScroll();

if (isChengduFoodArticle) {
  import("./assets/food/board.mjs?v=map-5").catch(console.error);
}
