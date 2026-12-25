const fs = require("node:fs");
const path = require("node:path");
const core = require("../archive-core.js");

const repoRoot = process.cwd();
const postsDir = path.join(repoRoot, "posts");
const manifestPath = path.join(postsDir, "posts.json");
const indexPath = path.join(repoRoot, "index.html");

function readPhotoCount() {
  const dataPath = path.join(repoRoot, "photos", "data.json");
  if (!fs.existsSync(dataPath)) return null;
  try {
    const photos = JSON.parse(fs.readFileSync(dataPath, "utf8"))?.photos;
    return Array.isArray(photos) ? photos.length : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

function readModelCount() {
  const dataPath = path.join(repoRoot, "models", "data.json");
  if (!fs.existsSync(dataPath)) return null;
  try {
    const models = JSON.parse(fs.readFileSync(dataPath, "utf8"))?.models;
    return Array.isArray(models) ? models.length : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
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
        .filter((entry) => entry.isFile() && (entry.name.endsWith(".html") || (folder === "articles" && entry.name.endsWith(".md"))) && entry.name !== "new-post-template.html")
        .map((entry) => `${folder}/${entry.name}`);
    })
    .sort((a, b) => b.localeCompare(a));

  const postFiles = files.map((file) => [file, fs.readFileSync(path.join(postsDir, file), "utf8")]);
  const indexHtml = fs.readFileSync(indexPath, "utf8");
  const artifacts = core.buildSiteArtifacts({
    postFiles,
    renderMarkdown: (file, text) => require("../post-format.js").renderSource(file, text),
    indexHtml,
    photoCount: readPhotoCount(),
    modelCount: readModelCount(),
    siteBaseUrl: process.env.SITE_BASE_URL || "https://emaireli.github.io",
  });

  for (const [file, html] of artifacts.generated) {
    const output = path.join(repoRoot, "_site", "posts", file);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, html, "utf8");
  }
  console.log(`Rendered ${artifacts.generated.size} Markdown articles`);
  fs.writeFileSync(path.join(repoRoot, "feed.xml"), artifacts.feedXml, "utf8");
  fs.writeFileSync(path.join(repoRoot, "feed.json"), artifacts.feedJson, "utf8");
  fs.writeFileSync(manifestPath, artifacts.manifestJson, "utf8");
  fs.writeFileSync(indexPath, artifacts.indexHtml, "utf8");
  fs.mkdirSync(path.join(repoRoot, "assets"), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, "assets", "tags.json"), artifacts.tagsJson, "utf8");
  console.log(`Generated ${path.relative(repoRoot, manifestPath)} (${artifacts.manifest.length} posts)`);
  console.log("Generated feed.xml and feed.json");
  console.log(`Updated static archive in ${path.relative(repoRoot, indexPath)}`);
}

if (require.main === module) {
  run();
}

module.exports = {
  escapeHtml: core.escapeHtml,
  renderArchive: core.renderArchive,
  replaceArchiveBlock: core.replaceArchiveBlock,
  buildSiteArtifacts: core.buildSiteArtifacts,
};
