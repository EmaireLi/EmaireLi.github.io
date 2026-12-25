const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const archiveCore = require("../archive-core.js");
const editorPublish = require("../editor-publish.js");

const root = path.resolve(__dirname, "..");

function readRepoPosts() {
  const entries = [];
  for (const folder of ["xhs", "articles"]) {
    const dir = path.join(root, "posts", folder);
    if (!fs.existsSync(dir)) continue;
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!item.isFile() || !(item.name.endsWith(".html") || (folder === "articles" && item.name.endsWith(".md"))) || item.name === "new-post-template.html") continue;
      entries.push([`${folder}/${item.name}`, fs.readFileSync(path.join(dir, item.name), "utf8")]);
    }
  }
  return entries;
}

(async () => {
  // 1. Byte-for-byte isomorphic parity with scripts/generate-posts-manifest.js outputs.
  const realPostFiles = readRepoPosts();
  const realIndexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const realPhotos = JSON.parse(fs.readFileSync(path.join(root, "photos", "data.json"), "utf8"));
  const realModels = JSON.parse(fs.readFileSync(path.join(root, "models", "data.json"), "utf8"));
  const artifacts = archiveCore.buildSiteArtifacts({
    postFiles: realPostFiles,
    renderMarkdown: require("../post-format.js").renderSource,
    indexHtml: realIndexHtml,
    photoCount: realPhotos.photos.length,
    modelCount: realModels.models.length,
    siteBaseUrl: process.env.SITE_BASE_URL || "https://emaireli.github.io",
  });

  assert.equal(artifacts.manifestJson, fs.readFileSync(path.join(root, "posts", "posts.json"), "utf8"), "posts.json parity");
  assert.equal(artifacts.indexHtml, realIndexHtml, "index.html parity");
  assert.equal(artifacts.tagsJson, fs.readFileSync(path.join(root, "assets", "tags.json"), "utf8"), "tags.json parity");
  assert.equal(artifacts.feedXml, fs.readFileSync(path.join(root, "feed.xml"), "utf8"), "feed.xml parity");
  assert.equal(artifacts.feedJson, fs.readFileSync(path.join(root, "feed.json"), "utf8"), "feed.json parity");

  // 2. Atomic remote baseline read, planning, single-commit tree publish, and conflict guards.
  const blobContents = new Map();
  const treeEntries = [
    { path: "index.html", type: "blob", sha: "sha-index" },
    { path: "photos/data.json", type: "blob", sha: "sha-photos" },
    { path: "models/data.json", type: "blob", sha: "sha-models" },
  ];
  blobContents.set("sha-index", Buffer.from(realIndexHtml, "utf8").toString("base64"));
  blobContents.set("sha-photos", Buffer.from(JSON.stringify(realPhotos), "utf8").toString("base64"));
  blobContents.set("sha-models", Buffer.from(JSON.stringify(realModels), "utf8").toString("base64"));
  for (const [rel, html] of realPostFiles) {
    const sha = `sha-${rel}`;
    treeEntries.push({ path: `posts/${rel}`, type: "blob", sha });
    blobContents.set(sha, Buffer.from(html, "utf8").toString("base64"));
  }

  function createMockApi({ heads = ["head-1", "head-1", "head-1"], patchError = false, compareStatus = "" } = {}) {
    const calls = [];
    let headReads = 0;
    const api = async (apiPath, method = "GET", body) => {
      calls.push({ path: apiPath, method, body });
      if (apiPath === "/git/ref/heads/main") {
        return { object: { sha: heads[Math.min(headReads++, heads.length - 1)] } };
      }
      if (apiPath.startsWith("/compare/")) {
        if (!compareStatus) throw new Error("compare unavailable");
        return { status: compareStatus };
      }
      if (apiPath === "/git/commits/head-1") return { tree: { sha: "base-tree-1" } };
      if (apiPath === "/git/trees/base-tree-1?recursive=1") return { truncated: false, tree: treeEntries };
      if (apiPath.startsWith("/git/blobs/") && method === "GET") {
        const sha = decodeURIComponent(apiPath.slice("/git/blobs/".length));
        return { encoding: "base64", content: blobContents.get(sha) };
      }
      if (apiPath === "/git/blobs" && method === "POST") return { sha: `uploaded-blob-${calls.length}` };
      if (apiPath === "/git/trees" && method === "POST") return { sha: "next-tree-2" };
      if (apiPath === "/git/commits" && method === "POST") return { sha: "next-commit-2" };
      if (apiPath === "/git/refs/heads/main" && method === "PATCH") {
        if (patchError) throw new Error("network timeout");
        return {};
      }
      throw new Error(`Unexpected API call: ${method} ${apiPath}`);
    };
    return { api, calls };
  }

  const mockEnv = createMockApi();
  const baseline = await editorPublish.loadEditorRemoteBaseline(mockEnv.api);
  assert.equal(baseline.head, "head-1");
  assert.equal(baseline.postFiles.size, realPostFiles.length);
  assert.equal(baseline.photoCount, realPhotos.photos.length);
  assert.equal(baseline.modelCount, realModels.models.length);

  // The Git tree contains the Markdown source. Public links and feeds use rendered HTML.
  const sourceFile = realPostFiles.find(([file]) => file.endsWith(".md"))[0];
  const original = baseline.postFiles.get(sourceFile);
  const updated = original + "\n**新增记录**\n";
  const mdArgs = { baseline, archiveCore, targetRelFile: sourceFile, postContent: updated, expectedSource: original };
  const mdPlan = editorPublish.planEditorPublish(mdArgs);
  const publicFile = sourceFile.replace(/\.md$/, ".html");
  assert(mdPlan.artifacts.generated.get(publicFile).includes("<strong>新增记录</strong>"));
  assert(mdPlan.artifacts.manifest.some(post => post.file === publicFile && post.source === sourceFile));
  assert.throws(() => editorPublish.planEditorPublish({ ...mdArgs, expectedSource: "stale" }), /重新载入/);
  assert.throws(() => editorPublish.planEditorPublish({ baseline, archiveCore, targetRelFile: publicFile, postContent: "<p>test</p>" }), /路径冲突/);
  const mdMock = createMockApi();
  const mdNext = await editorPublish.publishEditorBundle({ api: mdMock.api, baseline, plan: mdPlan, postContent: updated });
  assert.equal(mdNext.postFiles.get(sourceFile), updated);
  const mdTree = mdMock.calls.find(call => call.path === "/git/trees").body.tree;
  assert(mdTree.some(item => item.path === "posts/" + sourceFile && item.content === updated));
  assert(!mdTree.some(item => item.path === "posts/" + publicFile));

  const samplePostHtml = `<!doctype html><html lang="zh-CN"><head>
    <meta name="post-pinned" content="true" />
    <meta name="post-updated" content="2026-12-04" />
    <title>测试新文 · Alex Emaire</title>
  </head><body><article data-post-pinned="true">
    <header class="post-header"><h1 class="post-title">测试新文</h1>
      <details class="post-changelog"><summary>最近修葺记录（1）</summary><ol><li>2026-12-04：新增一条</li></ol></details>
    </header>
    <div class="post-body article-content"><p>你好测试正文<img src="../../assets/posts/%E6%B5%8B%E8%AF%95%E6%96%B0%E6%96%87/01.jpg" alt="" /><img src="../../assets/posts/%E6%B5%8B%E8%AF%95%E6%96%B0%E6%96%87/02.jpg" alt="" /></p><p class="post-tags" hidden><span class="post-tag">#生活</span></p></div>
  </article></body></html>`;

  const pendingImages = new Map([
    ["assets/posts/测试新文/01.jpg", new Uint8Array([1, 2, 3, 4])],
    ["assets/posts/测试新文/02.jpg", new Uint8Array([5, 6, 7, 8])],
  ]);

  const plan = editorPublish.planEditorPublish({
    baseline,
    archiveCore,
    targetRelFile: "articles/2026-12-04-测试新文.html",
    postContent: samplePostHtml,
    pendingImages,
  });

  assert.equal(plan.targetPath, "posts/articles/2026-12-04-测试新文.html");
  assert.equal(plan.isUpdate, false);
  assert.equal(plan.imageEntries.length, 2);
  const newManifestEntry = plan.artifacts.manifest.find((entry) => entry.file === "articles/2026-12-04-测试新文.html");
  assert.ok(newManifestEntry && newManifestEntry.pinned === true);
  assert.equal(newManifestEntry.wordCount, 6, "changelog must not pollute article wordCount");

  const nextBaseline = await editorPublish.publishEditorBundle({
    api: mockEnv.api,
    baseline,
    plan,
    postContent: samplePostHtml,
    commitMessage: "Publish test post",
  });
  assert.equal(nextBaseline.head, "next-commit-2");

  const blobPosts = mockEnv.calls.filter((c) => c.path === "/git/blobs" && c.method === "POST");
  const treePosts = mockEnv.calls.filter((c) => c.path === "/git/trees" && c.method === "POST");
  const commitPosts = mockEnv.calls.filter((c) => c.path === "/git/commits" && c.method === "POST");
  const patchCalls = mockEnv.calls.filter((c) => c.path === "/git/refs/heads/main" && c.method === "PATCH");
  assert.equal(blobPosts.length, 2);
  assert.equal(treePosts.length, 1);
  assert.equal(commitPosts.length, 1);
  assert.equal(patchCalls.length, 1);
  assert.equal(patchCalls[0].body.force, false);
  assert.equal(treePosts[0].body.base_tree, "base-tree-1");
  assert.equal(treePosts[0].body.tree.length, 8);

  // Conflict guards & lost PATCH reconciliation.
  for (const heads of [["head-other"], ["head-1", "head-other"]]) {
    const conflictMock = createMockApi({ heads });
    await assert.rejects(
      editorPublish.publishEditorBundle({ api: conflictMock.api, baseline, plan, postContent: samplePostHtml }),
      /远端分支已有变化/
    );
    assert.equal(conflictMock.calls.some((c) => c.method === "PATCH"), false);
  }
  const reconciled = await editorPublish.publishEditorBundle({
    api: createMockApi({ heads: ["head-1", "head-1", "next-commit-2"], patchError: true }).api,
    baseline,
    plan,
    postContent: samplePostHtml,
  });
  assert.equal(reconciled.head, "next-commit-2");
  assert.equal(Boolean(reconciled.reconciledAhead), false);

  const reconciledAhead = await editorPublish.publishEditorBundle({
    api: createMockApi({ heads: ["head-1", "head-1", "other-commit-3"], patchError: true, compareStatus: "ahead" }).api,
    baseline,
    plan,
    postContent: samplePostHtml,
  });
  assert.equal(reconciledAhead.head, "other-commit-3");
  assert.equal(reconciledAhead.treeSha, null);
  assert.equal(reconciledAhead.reconciledAhead, true);

  await assert.rejects(
    editorPublish.publishEditorBundle({
      api: createMockApi({ heads: ["head-1", "head-1", "other-commit-3"], patchError: true, compareStatus: "diverged" }).api,
      baseline,
      plan,
      postContent: samplePostHtml,
    }),
    /核对提交/
  );

  // Path validation & normalization checks (M3).
  assert.deepEqual(editorPublish.formatEditorImageFolder(""), { rawFolder: "", mdFolder: "" });
  assert.deepEqual(editorPublish.formatEditorImageFolder(".git"), { rawFolder: "", mdFolder: "" });
  const longFolder = editorPublish.formatEditorImageFolder("汉".repeat(90));
  assert.ok(longFolder.rawFolder.length > 0);
  assert.ok(Buffer.byteLength(longFolder.rawFolder, "utf8") <= 150);
  const bidiFolder = editorPublish.formatEditorImageFolder("测试\u202E标题");
  assert.equal(bidiFolder.rawFolder, "测试标题");

  for (const badRel of ["../secret.html", "articles/.git.html", "articles/.hidden.html", `articles/${"汉".repeat(60)}.html`, "articles/2026-12-04-\u202Etest.html"]) {
    assert.throws(
      () => editorPublish.planEditorPublish({ baseline, archiveCore, targetRelFile: badRel, postContent: samplePostHtml }),
      /文件名不合法/
    );
  }
  for (const badImg of ["assets/posts/../evil/01.jpg", "assets/posts/.git/01.jpg", `assets/posts/${"汉".repeat(60)}/01.jpg`]) {
    assert.throws(
      () => editorPublish.planEditorPublish({
        baseline,
        archiveCore,
        targetRelFile: "articles/2026-12-04-ok.html",
        postContent: samplePostHtml.replace(/测试新文/g, "ok"),
        pendingImages: new Map([[badImg, new Uint8Array([1])]]),
      }),
      /配图路径不合法/
    );
  }

  // M1, M2, M3 duplicate & case-collision, L2 orphan/missing checks.
  const [existingRel, existingHtml] = realPostFiles.find(([f]) => f.startsWith("articles/"));
  assert.throws(
    () => editorPublish.planEditorPublish({
      baseline,
      archiveCore,
      targetRelFile: existingRel,
      postContent: existingHtml,
      expectedSource: existingHtml + "<!-- stale -->",
    }),
    /远端文章已比当前载入版本更新/
  );
  assert.throws(
    () => editorPublish.planEditorPublish({
      baseline,
      archiveCore,
      targetRelFile: existingRel,
      postContent: existingHtml,
    }),
    /已存在同名文章/
  );
  const matchedUpdatePlan = editorPublish.planEditorPublish({
    baseline,
    archiveCore,
    targetRelFile: existingRel,
    postContent: existingHtml,
    expectedSource: existingHtml,
  });
  assert.equal(matchedUpdatePlan.isUpdate, true);

  const assetBaseline = {
    ...baseline,
    existingAssetPaths: new Set([...baseline.existingAssetPaths, "assets/posts/MyFolder/01.jpg"]),
  };
  assert.throws(
    () => editorPublish.planEditorPublish({
      baseline: assetBaseline,
      archiveCore,
      targetRelFile: "articles/2026-12-04-collision.html",
      postContent: '<div class="post-body"><img src="../../assets/posts/myfolder/01.jpg" /></div>',
      pendingImages: new Map([["assets/posts/myfolder/01.jpg", new Uint8Array([1, 2])]]),
    }),
    /已存在于远端仓库/
  );

  const orphanPlan = editorPublish.planEditorPublish({
    baseline,
    archiveCore,
    targetRelFile: "articles/2026-12-04-orphan.html",
    postContent: samplePostHtml,
    pendingImages: new Map([...pendingImages.entries(), ["assets/posts/测试新文/99.jpg", new Uint8Array([9])]]),
  });
  assert.equal(orphanPlan.imageEntries.length, 2);
  assert.deepEqual(orphanPlan.skippedOrphanImages, ["assets/posts/测试新文/99.jpg"]);

  assert.throws(
    () => editorPublish.planEditorPublish({
      baseline,
      archiveCore,
      targetRelFile: "articles/2026-12-04-missing.html",
      postContent: '<div class="post-body"><img src="../../assets/posts/测试新文/missing.jpg" /></div>',
    }),
    /不存在且未在待上传队列中的配图/
  );

  // L4 (Atom control chars), L5 (body metadata spoof / greedy article), L8 (post-echo control bypass).
  const feedsWithControl = archiveCore.renderFeeds(
    [{ file: "articles/ctrl.html", title: "标题\u0008\u000B测试", date: "2026-12-04", tags: ["Tag\u000C"] }],
    new Map([["articles/ctrl.html", "<p>正文\u0007完</p>"]])
  );
  assert(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(feedsWithControl.atom));

  const spoofHtml = `<!doctype html><html><head>
    <meta name="post-echo" content="BadTab|java&#9;script:alert(1); Good|../articles/ok.html" />
  </head><body><article class="post-block">
    <header class="post-header"><h1 class="post-title">正常文章</h1><div class="post-meta-container">2026-12-04</div></header>
    <div class="post-body article-content"><p class="meta">1999-01-01 更新于 2099-01-01</p><article data-post-pinned="true"><p>前段</p></div></article><p>后段保留</p></div>
  </article></body></html>`;
  const spoofParsed = archiveCore.parsePostHtml("articles/2026-12-04-spoof.html", spoofHtml);
  assert.equal(spoofParsed.entry.pinned, undefined);
  assert.equal(spoofParsed.entry.date, "2026-12-04");
  assert.equal(spoofParsed.entry.updated, undefined);
  assert(spoofParsed.bodyHtml.includes("后段保留"));
  assert.deepEqual(spoofParsed.entry.echoes, [{ title: "Good", href: "../articles/ok.html" }]);

  // 3. CSP, security attributes & zero persistence / console scan (L9).
  const editorHtml = fs.readFileSync(path.join(root, "editor.html"), "utf8");
  assert.match(editorHtml, /<meta name="referrer" content="no-referrer"/);
  assert.match(editorHtml, /http-equiv="Content-Security-Policy"/);
  assert.match(editorHtml, /script-src 'self'/);
  assert.match(editorHtml, /object-src 'none'/);
  assert.match(editorHtml, /data-1p-ignore/);
  assert.doesNotMatch(editorHtml, /<script[^>]+src="https?:/i);
  for (const file of ["archive-core.js", "editor-publish.js"]) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|console\./);
  }
  const scriptSrc = fs.readFileSync(path.join(root, "script.js"), "utf8");
  const editorStart = scriptSrc.indexOf("function initEditorPage(");
  const editorEnd = scriptSrc.indexOf("\nfunction ", editorStart + 1);
  assert.ok(editorStart >= 0 && editorEnd > editorStart);
  assert.doesNotMatch(scriptSrc.slice(editorStart, editorEnd), /localStorage|sessionStorage|indexedDB|document\.cookie|console\./);

  const deployYml = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  assert.doesNotMatch(deployYml, /^permissions:/m);
  assert.match(deployYml, /\n  build:\n[\s\S]*?permissions:\n\s+contents: read/);
  assert.match(deployYml, /\n  deploy:\n[\s\S]*?permissions:\n\s+pages: write\n\s+id-token: write/);

  console.log("Editor publish contract: pass (isomorphic parity, atomic tree, M1-M3/L2/L4/L5/L7/L8/L9 hardening, strict CSP)");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
