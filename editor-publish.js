(function exposeEditorPublish(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.EditorPublish = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createEditorPublish() {
  const repository = { owner: "EmaireLi", repo: "EmaireLi.github.io", branch: "main" };
  const MAX_EDITOR_PENDING_BYTES = 80 * 1024 * 1024;
  const MAX_SEGMENT_UTF8_BYTES = 150;
  const defaultImageSettings = { maxEdge: 2000, quality: 0.88 };
  const refPath = `/git/ref/heads/${repository.branch}`;
  const assetPathPattern = /^assets\/posts\/([^/\\]+)\/([^/\\]+\.jpg)$/;
  const postFilePattern = /^articles\/[^/\\]+\.(?:html|md)$/;
  const renderMarkdown = (file, content) => {
    const format = typeof module === "object" && module.exports ? require("./post-format.js") : globalThis.PostFormat;
    return format.renderSource(file, content);
  };
  const utf8Encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;

  function utf8ByteLength(value) {
    const str = String(value || "");
    if (utf8Encoder) return utf8Encoder.encode(str).length;
    return unescape(encodeURIComponent(str)).length;
  }

  function truncateUtf8(value, maxBytes) {
    let out = "";
    let total = 0;
    for (const ch of String(value || "")) {
      const len = utf8ByteLength(ch);
      if (total + len > maxBytes) break;
      out += ch;
      total += len;
    }
    return out;
  }

  function isSafeSegment(seg) {
    if (typeof seg !== "string" || !seg) return false;
    if (seg !== seg.normalize("NFC")) return false;
    if (seg === "." || seg === ".." || seg.startsWith(".") || /^\.git$/i.test(seg)) return false;
    if (/^\s|\s$|\.$/.test(seg)) return false;
    if (/[\p{Cc}\p{Cf}\u2028\u2029\\/:*?"<>|]/u.test(seg)) return false;
    if (utf8ByteLength(seg) > MAX_SEGMENT_UTF8_BYTES) return false;
    return true;
  }

  function formatEditorImageFolder(rawTitle) {
    const input = String(rawTitle || "").trim();
    if (!input || /^\.+$|^\.git$/i.test(input)) {
      return { rawFolder: "", mdFolder: "" };
    }
    let rawFolder = input
      .normalize("NFC")
      .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "")
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/^[.\s]+|[.\s]+$/g, "");
    rawFolder = truncateUtf8(rawFolder, MAX_SEGMENT_UTF8_BYTES).replace(/^[.\s]+|[.\s]+$/g, "");
    if (!isSafeSegment(rawFolder)) {
      return { rawFolder: "", mdFolder: "" };
    }
    const mdFolder = rawFolder.replace(
      /[\s%?#()[\]<>]/g,
      (ch) => encodeURIComponent(ch).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    );
    return { rawFolder, mdFolder };
  }

  function validateEditorImageSettings(settings) {
    if (!Number.isInteger(settings.maxEdge) || settings.maxEdge < 640 || settings.maxEdge > 4096 ||
        !Number.isFinite(settings.quality) || settings.quality < 0.6 || settings.quality > 0.98) {
      throw new Error("配图压缩参数超出范围：长边 640–4096、JPEG 质量 0.60–0.98。");
    }
  }

  async function compressEditorImage(file, settings = defaultImageSettings) {
    validateEditorImageSettings(settings);
    if (!file || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("请选择 JPEG、PNG 或 WebP 图片。");
    }
    if (file.size > 100 * 1024 * 1024) {
      throw new Error("单张原图超过 100 MiB，请先在本地缩小后再添加。");
    }
    if (typeof globalThis.createImageBitmap !== "function") {
      throw new Error("当前浏览器不支持此图像处理方式，请使用新版 Chrome、Edge 或 Safari。");
    }

    let bitmap;
    const canvas = document.createElement("canvas");
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, settings.maxEdge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法分配图像内存。");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", settings.quality));
      if (!blob || blob.type !== "image/jpeg") throw new Error("浏览器无法生成 JPEG。");
      return { blob, width, height };
    } catch (error) {
      if (error && (error.message === "无法分配图像内存。" || error.message === "浏览器无法生成 JPEG。")) {
        throw error;
      }
      throw new Error("图片处理失败，可能是格式不支持或解码内存不足。");
    } finally {
      bitmap?.close();
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  function createGitHubClient(getToken, fetcher = fetch) {
    return async function api(path, method = "GET", body) {
      const token = getToken();
      if (!token) throw new Error("请先输入当前页面使用的 Token。");
      let response;
      try {
        response = await fetcher(`https://api.github.com/repos/${repository.owner}/${repository.repo}${path}`, {
          method,
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(60000),
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch {
        throw new Error("网络连接失败或请求超时。草稿仍在当前页面；请检查网络后重试。");
      }
      if (!response.ok) {
        const retry = response.headers.get("retry-after");
        const reset = response.headers.get("x-ratelimit-reset");
        if (response.status === 429 || (response.status === 403 && (retry || response.headers.get("x-ratelimit-remaining") === "0"))) {
          const wait = retry ? `等待 ${retry} 秒` : reset ? `${new Date(Number(reset) * 1000).toLocaleString()} 后` : "稍后";
          const err = new Error(`GitHub 请求限流，请${wait}重试。草稿已保留在当前页面。`);
          err.status = response.status;
          throw err;
        }
        const messages = {
          401: "Token 无效或已过期。",
          403: "访问被拒绝，请检查 Contents 权限、分支规则，或稍后再试（可能为限流）。",
          404: "仓库、分支或目标资料不存在，或 Token 无访问权限。",
          409: "远端发生冲突，未覆盖分支。",
          422: "远端拒绝更新，可能有新提交或分支规则限制，未强制覆盖。",
        };
        const err = new Error(messages[response.status] || `GitHub 请求失败（HTTP ${response.status}）。草稿仍在当前页面。`);
        err.status = response.status;
        throw err;
      }
      return response.json();
    };
  }

  async function toBase64(blobOrBytes) {
    let bytes;
    if (blobOrBytes instanceof Uint8Array) bytes = blobOrBytes;
    else if (blobOrBytes instanceof ArrayBuffer) bytes = new Uint8Array(blobOrBytes);
    else if (blobOrBytes && typeof blobOrBytes.arrayBuffer === "function") bytes = new Uint8Array(await blobOrBytes.arrayBuffer());
    else throw new Error("待上传二进制内容格式不受支持。");
    let binary = "";
    for (let i = 0; i < bytes.length; i += 16384) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    }
    return btoa(binary);
  }

  function fromBase64Utf8(base64String) {
    const clean = String(base64String || "").replace(/\s/g, "");
    const bytes = Uint8Array.from(atob(clean), (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  async function mapWithConcurrency(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    async function runner() {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index], index);
      }
    }
    const count = Math.min(limit, items.length);
    await Promise.all(Array.from({ length: count }, () => runner()));
    return results;
  }

  async function loadEditorRemoteBaseline(api, report = () => {}) {
    report("正在读取远端分支基线…");
    const head = (await api(refPath)).object.sha;
    const commit = await api(`/git/commits/${head}`);
    const treeSha = commit.tree.sha;
    const treeResp = await api(`/git/trees/${treeSha}?recursive=1`);
    if (treeResp.truncated) {
      throw new Error("仓库文件树过大且被截断，暂无法通过浏览器安全同步全量归档。");
    }

    const blobs = (treeResp.tree || []).filter((entry) => entry && entry.type === "blob");
    const indexNode = blobs.find((entry) => entry.path === "index.html");
    if (!indexNode) {
      throw new Error("远端仓库缺少 index.html，无法校验归档结构。");
    }
    const photosNode = blobs.find((entry) => entry.path === "photos/data.json");
    const modelsNode = blobs.find((entry) => entry.path === "models/data.json");
    const postNodes = blobs.filter((entry) => {
      if (!entry.path.startsWith("posts/")) return false;
      const rel = entry.path.slice("posts/".length);
      return (postFilePattern.test(rel) || /^xhs\/[^/\\]+\.html$/i.test(rel)) && rel !== "articles/new-post-template.html";
    });
    const existingAssetPaths = new Set(
      blobs.filter((entry) => entry.path.startsWith("assets/posts/")).map((entry) => entry.path)
    );

    const targets = [
      indexNode,
      ...(photosNode ? [photosNode] : []),
      ...(modelsNode ? [modelsNode] : []),
      ...postNodes,
    ];
    let done = 0;
    const contents = await mapWithConcurrency(targets, 4, async (node) => {
      const blob = await api(`/git/blobs/${node.sha}`);
      if (blob.encoding !== "base64" || typeof blob.content !== "string") {
        throw new Error(`远端文件 ${node.path} 无法解码。`);
      }
      report(`正在同步远端文件 ${++done} / ${targets.length}…`);
      return fromBase64Utf8(blob.content);
    });

    const indexHtml = contents[0];
    let offset = 1;
    let photoCount = null;
    if (photosNode) {
      try {
        const photosData = JSON.parse(contents[offset]);
        if (Array.isArray(photosData?.photos)) photoCount = photosData.photos.length;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      offset += 1;
    }
    let modelCount = null;
    if (modelsNode) {
      try {
        const modelsData = JSON.parse(contents[offset]);
        if (Array.isArray(modelsData?.models)) modelCount = modelsData.models.length;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      offset += 1;
    }

    const postFiles = new Map();
    postNodes.forEach((node, idx) => {
      postFiles.set(node.path.slice("posts/".length), contents[offset + idx]);
    });

    return {
      head,
      treeSha,
      indexHtml,
      photoCount,
      modelCount,
      postFiles,
      existingAssetPaths,
    };
  }

  function assertSafeTargetRelFile(targetRelFile) {
    if (
      typeof targetRelFile !== "string" ||
      !postFilePattern.test(targetRelFile) ||
      targetRelFile === "articles/new-post-template.html" ||
      targetRelFile.includes("..")
    ) {
      throw new Error("目标文章文件名不合法。");
    }
    const segment = targetRelFile.slice("articles/".length);
    if (!isSafeSegment(segment)) {
      throw new Error("目标文章文件名不合法（包含不允许的字符或超过长度限制）。");
    }
  }

  function assertSafeAssetPath(assetPath) {
    const match = typeof assetPath === "string" ? assetPath.match(assetPathPattern) : null;
    if (!match || !isSafeSegment(match[1]) || !isSafeSegment(match[2])) {
      throw new Error(`配图路径不合法：${assetPath}`);
    }
  }

  function extractReferencedPostAssets(postContent) {
    const referenced = new Set();
    const imgTagRegex = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
    let tagMatch = imgTagRegex.exec(postContent);
    while (tagMatch) {
      const srcMatch = tagMatch[0].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (srcMatch) {
        const rawAttr = (srcMatch[1] ?? srcMatch[2] ?? "")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, "\"")
          .replace(/&#39;/g, "'")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .trim();
        const clean = rawAttr.split(/[?#]/)[0].replace(/^(?:\.\.\/|\.\/)+/, "");
        if (clean.startsWith("assets/posts/")) {
          let decoded = clean;
          try {
            decoded = clean.split("/").map((seg) => decodeURIComponent(seg)).join("/");
          } catch {
            decoded = clean;
          }
          referenced.add(decoded.normalize("NFC"));
        }
      }
      tagMatch = imgTagRegex.exec(postContent);
    }
    return referenced;
  }

  function byteSizeOf(blobOrBytes) {
    if (!blobOrBytes) return 0;
    if (typeof blobOrBytes.size === "number") return blobOrBytes.size;
    if (typeof blobOrBytes.byteLength === "number") return blobOrBytes.byteLength;
    return 0;
  }

  function planEditorPublish({
    baseline,
    archiveCore,
    targetRelFile,
    postContent,
    pendingImages = new Map(),
    siteBaseUrl,
    expectedSource = null,
    allowOverwriteExisting = false,
  }) {
    if (!baseline || !baseline.head || !baseline.treeSha || typeof baseline.indexHtml !== "string" || !(baseline.postFiles instanceof Map)) {
      throw new Error("请先读取远端基线后再生成发布摘要。");
    }
    if (!archiveCore || typeof archiveCore.buildSiteArtifacts !== "function") {
      throw new Error("归档构建模块未加载。");
    }
    assertSafeTargetRelFile(targetRelFile);
    if (typeof postContent !== "string" || !postContent.trim()) {
      throw new Error("文章内容为空，无法发布。");
    }

    if (expectedSource !== null && expectedSource !== undefined) {
      if (baseline.postFiles.get(targetRelFile) !== expectedSource) {
        throw new Error("远端文章已比当前载入版本更新，为避免丢失修改，请重新载入后再编辑。");
      }
    } else if (!allowOverwriteExisting && baseline.postFiles.has(targetRelFile)) {
      throw new Error(`远端已存在同名文章 ${targetRelFile}；如需更新旧文请从左侧“持续更新已有文章”载入，或调整标题后再发布。`);
    }

    const targetLower = targetRelFile.normalize("NFC").toLowerCase();
    for (const existingKey of baseline.postFiles.keys()) {
      if (existingKey !== targetRelFile && existingKey.normalize("NFC").toLowerCase() === targetLower) {
        throw new Error(`文件名与远端已有文章 ${existingKey} 仅大小写不同，可能引发跨平台冲突。`);
      }
    }

    const rendered = targetRelFile.endsWith(".md") ? renderMarkdown(targetRelFile, postContent) : postContent;
    const referencedAssets = extractReferencedPostAssets(rendered);
    const existingAssets = baseline.existingAssetPaths instanceof Set ? baseline.existingAssetPaths : new Set();
    const existingAssetNfc = new Set(Array.from(existingAssets, (p) => String(p).normalize("NFC")));
    const existingAssetLower = new Set(Array.from(existingAssets, (p) => String(p).normalize("NFC").toLowerCase()));

    const imageEntries = [];
    const queuedAssetNfc = new Set();
    const skippedOrphanImages = [];
    let totalImageBytes = 0;
    for (const [imgPath, blob] of pendingImages.entries()) {
      assertSafeAssetPath(imgPath);
      const normImgPath = imgPath.normalize("NFC");
      if (!referencedAssets.has(normImgPath)) {
        skippedOrphanImages.push(imgPath);
        continue;
      }
      if (existingAssetLower.has(normImgPath.toLowerCase())) {
        throw new Error(`配图 ${imgPath} 已存在于远端仓库，已阻止覆盖旧图。请重新读取基线后重新添加配图或更改文章标题。`);
      }
      const size = byteSizeOf(blob);
      if (size <= 0) throw new Error(`待上传配图 ${imgPath} 为空。`);
      totalImageBytes += size;
      if (totalImageBytes > MAX_EDITOR_PENDING_BYTES) {
        throw new Error("待上传配图总体积超过 80 MiB 上限，请减少配图数量或分批发布。");
      }
      queuedAssetNfc.add(normImgPath);
      imageEntries.push([imgPath, blob]);
    }

    const missingAssets = [];
    for (const refPath of referencedAssets) {
      if (!queuedAssetNfc.has(refPath) && !existingAssetNfc.has(refPath)) {
        missingAssets.push(refPath);
      }
    }
    if (missingAssets.length > 0) {
      throw new Error(`正文引用了远端不存在且未在待上传队列中的配图：${missingAssets.join("、")}。请通过“添加压缩配图”上传，或先移除失效图片路径。`);
    }

    const nextPostFiles = new Map(baseline.postFiles);
    nextPostFiles.set(targetRelFile, postContent);

    const artifacts = archiveCore.buildSiteArtifacts({
      postFiles: nextPostFiles,
      renderMarkdown,
      indexHtml: baseline.indexHtml,
      photoCount: baseline.photoCount,
      modelCount: baseline.modelCount,
      siteBaseUrl,
    });

    return {
      targetRelFile,
      targetPath: `posts/${targetRelFile}`,
      isUpdate: baseline.postFiles.has(targetRelFile),
      imageEntries,
      skippedOrphanImages,
      totalImageBytes,
      artifacts,
    };
  }

  async function publishEditorBundle({ api, baseline, plan, postContent, commitMessage, report = () => {} }) {
    const conflict = () => new Error("远端分支已有变化。未覆盖；请保留草稿，重新读取远端基线并核对后再发布。");
    if ((await api(refPath)).object.sha !== baseline.head) throw conflict();

    const tree = [
      { path: plan.targetPath, mode: "100644", type: "blob", content: postContent },
      { path: "posts/posts.json", mode: "100644", type: "blob", content: plan.artifacts.manifestJson },
      { path: "index.html", mode: "100644", type: "blob", content: plan.artifacts.indexHtml },
      { path: "assets/tags.json", mode: "100644", type: "blob", content: plan.artifacts.tagsJson },
      { path: "feed.xml", mode: "100644", type: "blob", content: plan.artifacts.feedXml },
      { path: "feed.json", mode: "100644", type: "blob", content: plan.artifacts.feedJson },
    ];

    for (let i = 0; i < plan.imageEntries.length; i++) {
      const [imgPath, blob] = plan.imageEntries[i];
      report(`正在上传配图 ${i + 1} / ${plan.imageEntries.length}…`);
      const uploaded = await api("/git/blobs", "POST", { content: await toBase64(blob), encoding: "base64" });
      tree.push({ path: imgPath, mode: "100644", type: "blob", sha: uploaded.sha });
    }

    report("正在合并文章、配图与全站归档，创建单次提交…");
    const newTree = await api("/git/trees", "POST", { base_tree: baseline.treeSha, tree });
    const message = String(commitMessage || "").trim() || `${plan.isUpdate ? "Update" : "Publish"} ${plan.targetRelFile}`;
    const commit = await api("/git/commits", "POST", {
      message,
      tree: newTree.sha,
      parents: [baseline.head],
    });

    if ((await api(refPath)).object.sha !== baseline.head) throw conflict();

    const nextPostFiles = new Map(baseline.postFiles);
    nextPostFiles.set(plan.targetRelFile, postContent);
    const nextAssetPaths = new Set(baseline.existingAssetPaths || []);
    for (const [imgPath] of plan.imageEntries) nextAssetPaths.add(imgPath);
    let reconciledAhead = false;
    let finalHead = commit.sha;
    let finalTreeSha = newTree.sha;

    try {
      await api(`/git/refs/heads/${repository.branch}`, "PATCH", { sha: commit.sha, force: false });
    } catch (error) {
      let head;
      try {
        head = (await api(refPath)).object.sha;
      } catch {
        throw new Error(`发布结果暂时无法确认。请到 GitHub 提交记录核对 ${commit.sha}，不要直接重复发布。草稿仍在当前页面。`);
      }
      if (head !== commit.sha) {
        try {
          const cmp = await api(`/compare/${commit.sha}...${head}`);
          if (cmp && cmp.status === "identical") {
            finalHead = commit.sha;
          } else if (cmp && cmp.status === "ahead") {
            reconciledAhead = true;
            finalHead = head;
            finalTreeSha = null;
          } else {
            throw error;
          }
        } catch {
          throw new Error(`${error.message} 请核对提交 ${commit.sha} 是否已进入分支历史后再操作。`);
        }
      }
    }

    return {
      head: finalHead,
      treeSha: finalTreeSha,
      indexHtml: plan.artifacts.indexHtml,
      photoCount: baseline.photoCount,
      modelCount: baseline.modelCount,
      postFiles: nextPostFiles,
      existingAssetPaths: nextAssetPaths,
      ...(reconciledAhead ? { reconciledAhead: true } : {}),
    };
  }

  return {
    repository,
    MAX_EDITOR_PENDING_BYTES,
    MAX_SEGMENT_UTF8_BYTES,
    defaultImageSettings,
    isSafeSegment,
    formatEditorImageFolder,
    extractReferencedPostAssets,
    compressEditorImage,
    createGitHubClient,
    toBase64,
    fromBase64Utf8,
    loadEditorRemoteBaseline,
    planEditorPublish,
    publishEditorBundle,
  };
});
