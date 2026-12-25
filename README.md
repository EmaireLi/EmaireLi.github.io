# personal-github-pages-site

一个可直接部署到 GitHub Pages 的个人静态网站模板。

## 本地预览

使用 Node.js 22.13+（22.x）、Bash 和 rsync。在仓库根目录运行以下命令。

```bash
npm ci --ignore-scripts
npm run build
python3 -m http.server 8319 --bind 127.0.0.1 --directory _site
```

打开 [本地首页](http://127.0.0.1:8319/) 或 [编辑器](http://127.0.0.1:8319/editor.html)。修改源文件后重新运行 `npm run build` 并刷新浏览器。构建会同步覆盖 `_site/`，请勿在其中编辑或保存原稿。依赖未变化时不用重复安装。

## 写文章（博客模式）

1. 打开 `editor.html`，填写标题、正文和标签，按需勾选 **设为置顶 · 持续更新文章** 并填写修葺摘要。
2. 点击 **保存 Markdown**，将下载的 `日期-标题.md` 放进 `posts/articles/`。也可在 VS Code 直接修改源文件。**保存草稿** 只下载正文，不含文章头部，不能直接拿来构建。
3. 在 **持续更新已有文章** 中选文，编辑器会直接读取 Markdown 源文件，保留文件名和修葺记录。历史 HTML 文章仍用原来的导入流程，按钮显示 **保存 HTML**。下载不会自动覆盖仓库文件。
4. 运行 `npm run build` 预览并按「维护验证」检查。提交文章源文件、相关图片及有变化的归档和订阅产物，生成的文章 HTML 只放在 `_site/`。也可选用编辑器内的 GitHub 直发。

Markdown 文件名以发布日期 `YYYY-MM-DD-` 开头。头部用两行 `---` 包围，每行一个字段，值用 JSON 写法（字符串加双引号）。`title` 必填，`tags` 可省略。以下为时间线示例。

```markdown
---
title: "我用 AI 的感受记录"
tags: ["技术","工具"]
timeline: true
---

## 26.12.13 | Muse + Orca 多 Agent 协作

正文
```

仅在 `timeline: true` 时，二级标题里的 `日期 | 标题` 会按两行显示，日期可写「约」「记不清」。普通文章省略该字段。编辑器按需写入 `pinned`、`updatedDate`、`changelogItems`。源文件随静态站公开供编辑器读取，不要加入私密信息。构建会拒绝同名的 Markdown 和 HTML 文章。

编辑器的渲染和过滤使用随站发布的 `markdown-it`（`assets/vendor/markdown-it/`）与 DOMPurify（`assets/vendor/dompurify/`），不依赖外部 CDN 并启用严格 CSP；保留普通 Markdown、图片、表格及行内字号/颜色，转义的 HTML 示例保持文字，清理库加载失败时按纯文本显示并拒绝导出或直发。Markdown 草稿保存原文，不代表已经过滤。手工编辑或外部导入的完整 HTML 文件仍须在发布前检查，不能依靠运行时脚本清理已经执行的 HTML。

展开 **直发 GitHub 仓库（可选）** 时，编辑器复用仅授予本仓库 `Contents: Read and write` 的内存级细粒度 Token（刷新或离开即焚，`pagehide` 自动清除），通过 `archive-core.js` 与 `editor-publish.js` 同构计算最新 `posts/posts.json`、`index.html`、`assets/tags.json`、`feed.xml` 与 `feed.json`，将文章源文件（Markdown 或原有 HTML）、待上传压缩配图与上述归档产物合并为单次 Git 提交（含远端 `HEAD` 冲突校验）。

## 成都美食地图与标点工具

启动 `python3 -m http.server 8000`，打开[成都美食文章](posts/articles/2026-11-30-成都今天吃什么成都美食从夯到拉记录贴持续更新中.html)。黑板菜单替代本文的普通目录，点击店名跳到原文点评。在文章地址后加 `?map=1` 可直接打开地图。原文和地图共用筛选条件。点击地图下方已标注的店名，只显示当前条件内该店的所有分店，再点一次取消。点击标记查看地址和点评，同一位置有多家店时可在弹窗里切换。

- **维护文章**。保留原文件名，`script.js` 按路径加载 `assets/food/board.mjs`。正文用二级标题表示等级，三级标题按 `店名｜品类 人均` 编写。店名须与 [chengdu-meta.json](assets/food/chengdu-meta.json) 的 `places` 键一致。菜单、地图和筛选都排除“五里关”和“拉完了”整档。
- **新增或调整位置**。在文章地址后加 `?pick`，选中店名，选择新增位置或已有分店，填写分店名。在图上点选、拖动已有标记，或粘贴高德经度和纬度后点击“转换并定位”。工具将高德坐标转换为 WGS-84。刷新前导出 JSON，核对差异后替换 `assets/food/chengdu-meta.json`。工具只修改页面内的数据。
- **记录定位依据**。每个分店对应一个 `points` 条目，`lngLat` 依次为经度、纬度。商场定位用 `locationType: "mall"`，在 `address` 中注明已核实的楼层和铺位。沿街门店按门牌定位。身份或地址存疑时不添加点位，无坐标的店保留 `points: []`。
- **维护底图**。瓦片、字体和 MapLibre 均随站托管，浏览时无需地图 Key。范围及署名见[资源说明](assets/map/chengdu/NOTICE.md)，重建命令见[生成脚本](scripts/build-chengdu-map.cjs)。只更新门店时无需重建底图。

## 编辑器图片工具

左侧工具栏支持两种方式插图：

- **添加压缩配图**（或在正文框内直接粘贴截图、拖入照片）：浏览器使用 Canvas 按方向解码并缩放重绘为最大长边 `2000 px` / JPEG `0.88`（天然剥离原始 EXIF/GPS），自动按文章标题编号为 `01.jpg`、`02.jpg` 暂存队列并插入相对路径 `![](../../assets/posts/文章标题/01.jpg)`；右侧预览区通过内存 `blob:` URL 实时所见即所得显示（支持在工具栏队列单张下载到本地或移除），导出与提交的 HTML 保持纯净相对路径。
- **仅插图片路径**：在光标位置直接插入递增路径（若选中正文则替换）。标题修改不会改写已插入的路径；未走直发时请将图片放入对应 `assets/posts/` 文件夹。

## 编辑器标签

编辑区下方可输入标签并按回车（或点“添加”），也可从历史标签下拉框选择。已选标签支持移除、忽略大小写去重，保存时作为隐藏标签数据附在文章中，不在正文和预览中显示；尚未按回车的输入也会随保存加入。

历史列表来自 `assets/tags.json`，记录已发布文章的标签及文章使用次数，按使用次数排序。`node scripts/generate-posts-manifest.js` 与线上部署都会刷新它。保存到本地不会写回服务器：新标签在文章加入 `posts/articles/`、提交并部署后进入历史列表。历史读取失败不影响手动添加和导出。手动设置过标签的文章不再补充关键词推断标签；新导出文章未选标签时保持无标签。旧文章未设置标签时仍按关键词推断，小红书来源标签仍由目录决定。

## 文章目录与识别规则

- 小红书同步文章：`posts/xhs/日期-标题.html`。
- 一般文章使用 `posts/articles/日期-标题.md`，保留已有的 `posts/articles/日期-标题.html`。
- 两类文章使用相同命名习惯，例如 `2026-10-16-川大随拍.html`，不需要 `xhs-` 前缀。
- 扫描两个目录第一层的 `.html` 和 `articles/` 第一层的 `.md`。全量渲染 Markdown 后统一按 HTML 建档，链接始终用 `.html`，清单的 `source` 字段标明 Markdown 源文件。标题读取正文第一个 `<h1>`，没有时读取 `<title>`。日期建议使用文件名开头的 `YYYY-MM-DD`。
- “小红书”来源标签由 `posts/xhs/` 目录判断，不再根据标题、正文或文件名中的关键词推断。其他主题标签继续按正文推断。
- 图片仍放在 `assets/` 下。文章多了一层目录，图片引用应写成 `../../assets/posts/文章名称/01.jpg`，Markdown 示例：`![说明](../../assets/posts/文章名称/01.jpg)`。
- 图片资源按展示方式分为两个目录：正文插图放在 `assets/posts/文章标题/`，顶部多图轮播放在 `assets/gallery/日期-标题/`。
- 小红书导入器使用 `assets/gallery/`，自动维护本地图片路径；编辑器插图按钮仍使用 `assets/posts/`。目录名不决定展示方式，正文图片或轮播组件的 HTML 决定实际布局。
- `posts/articles/new-post-template.html` 是模板，不被收录。`posts/` 根目录仅保留旧文章跳转页和清单，跳转页不重复收录。
- 放入文件后运行 `node scripts/generate-posts-manifest.js` 可本地更新列表；提交并推送到 `main` 后，部署流程会自动生成清单并发布。

## 站点定位

这是一个长期个人归档站，主要记录技术学习、项目实践和日常写作。首页应优先帮助读者进入文章、项目和时间线，不以招聘转化、岗位匹配或能力举证作为信息架构。

维护原则：

- 项目是个人归档的一部分，不是全站唯一主线。
- 求职相关文章和 `求职` 标签作为真实阶段记录保留，不把它们提升为站点定位。
- 首页文案描述正在学习、实践和记录的内容，避免 recruiter、reviewer、proof map、evidence receipt 等评审式表达。
- 搜索、时间线、标签筛选、编辑器和留言板是长期归档的基础能力，改版时应继续保留。

## 维护项目记录

首页“项目记录”区展示简短项目卡片（仅保留 `查看详情` 入口），详细说明与 `Github` 仓库入口统一放在 `projects/` 下的静态项目页，并共用独立浅色工业说明书样式 `projects/projects.css`：

- `projects/smartlabeling.html`
- `projects/yomii.html`
- `projects/_template.html`（新增项目详情页时直接复制此模板）

维护原则：

- 全站保持四套按内容场景划分的独立视觉空间：首页与文章使用浅蓝毛玻璃（`styles.css` + `reading-layout.css`），摄影页使用美术馆白墙展厅风（`photos/photos.css`），模玩页使用浅色精密陈列室与暗室 3DGS 检视舞台风（`models/models.css`），项目详情页统一使用浅色工业说明书风（`projects/projects.css`）。
- 首页记录项目用途、技术栈和阶段性收获；`Github` 按钮放在项目详情页头部 `.project-detail-actions` 中，文本统一为 `Github`。
- 项目页按实际资料组织内容，不强制固定章节；以用户提供的汇报或 README 为依据，区分个人贡献、团队成果与尚未验证的计划。
- 项目侧栏搜索位于说明卡片上方；卡片标题和章节链接由 `initArticleOutline()` 从 `.post-title` 与 `.article-content h2` 自动生成，不手写第二份目录。
- 如果后续补项目截图或流程图，放在 `assets/projects/<project-name>/`，避免热链外部图片。需要比对双帧渲染或前后效果时，可使用 `<figure class="spec-compare" data-spec-compare>` 光学擦除对比框（无 JS 时退化为双图对照，含 JS 时由原生范围滑块控制 `--split`）。
- 首页记录项目用途、技术栈和阶段性收获，详情页图版与文章正文插图统一复用 `assets/media-controls.css` 与 `script.js` 提供的分材质原生 `<dialog>` 看片台（左键点击页内放大，中键或 `Cmd/Ctrl` 点击保留原生新窗口打开）及代码块一键复制。
- 不写夸张结论，也不把项目页包装成面试评审材料。

## 维护首页内容入口

首页采用四座独立毛玻璃岛屿，按“现有个人介绍 → 文章归档 → 项目记录 → 留言”排列，保留液态玻璃样式和项目卡片结构；侧栏 `.site-state` 并列展示文章、项目、`photos/` 摄影与 `models/` 模玩数量。

维护原则：

- 原有导航使用“文章 / 项目 / 关于”，沿用 `#blog`、`#projects`、`#about`；首页另有独立“摄影”入口 `photos/` 与“模玩”入口 `models/`，页脚附 RSS 入口（`feed.xml`），文章模板保持原导航。
- 编辑器入口放在首页页脚（含 `44×44px` 隐形触控热区）；修改导航时同步现有页面、编辑器导出模板和小红书导入模板。
- 不添加站内路标或泛化板块导语，个人介绍与文章原文保持原样。
- 静态和动态归档仅显示日期、标题和标签；清单中的摘要和全文数据继续供搜索使用。文章阅读页内，仅在正文字数达到 `1200` 字及以上时展示字数与阅读时长，并在标题数不少于 3 个时生成微刻度/折叠目录；文章页底部的隐藏标签由脚本点亮为 `?tag=` 回流链接，并附时间轴前后篇与可选 `<meta name="post-echo">` 站内回响。
- 四套样式表均启用原生 `@view-transition { navigation: auto; }` 柔和叠化（`prefers-reduced-motion: reduce` 自动关闭）。

## 维护搜索入口

- 首页搜索位于“近期更新”标题下方；项目详情页搜索在左侧说明卡片上方；文章阅读页保留顶部搜索入口。不要将不同页面强制改成同一种布局。
- 每个页面只保留一套搜索输入与结果节点，复用 `script.js` 的清单缓存和结果渲染。
- JavaScript 不可用时，保留静态文章归档与阅读链接。
- 改动搜索样式或交互时检查桌面和窄屏布局，并更新受影响页面的资源版本参数。

## 维护移动端返回顶部

首页、文章页和项目案例页复用同一个返回顶部控件；移动端滚动超过阈值后显示，输入时临时隐藏，避免遮挡软键盘和表单。

维护原则：

- 任何渲染 `.back-to-top` 的页面都必须在 `<body>` 上提供唯一的 `id="top"`，并保留普通 `href="#top"` 作为无 JavaScript 回退。
- 控件标记默认带 `is-visible`；`script.js` 加载后立即同步滚动阈值和输入焦点状态，不要复制第二个移动端控件。
- 移动端触控区域保持至少 44×44px，并保留 safe-area 偏移、可见键盘焦点和 `prefers-reduced-motion` 行为。
- 同步维护 `script.js` 的编辑器导出模板、`scripts/import-xhs-notes.js` 的导入模板、现有文章/案例页及 CSS/脚本版本参数。

## 导入小红书笔记

导入器读取本地 JSON，不依赖浏览器登录态。可手动整理自己的笔记，或使用下方的页面导出脚本，再导入到 `posts/xhs/`。

### 手动填写 JSON

1. 复制 `imports/xhs-notes.example.json` 为 `imports/xhs-notes.json`。
2. 按示例填写笔记标题、日期、原文链接、正文、标签和图片链接。
3. 运行：

   ```bash
   node scripts/import-xhs-notes.js imports/xhs-notes.json
   ```

脚本会生成 `posts/xhs/*.html`，并自动更新 `posts/posts.json`。

## 访客留言板

主页的“联系我”区域会从 `window.GUESTBOOK_API_URL` 读取留言 API 地址。公开站点只保存 Worker 地址，不保存管理员 token。

### 部署 Cloudflare Worker + D1

1. 创建 D1 数据库，并执行表结构：

   ```bash
   wrangler d1 execute <database-name> --file=guestbook/schema.sql
   ```

2. 部署 `guestbook/worker.mjs`，并给 Worker 绑定 D1，绑定名必须是 `DB`。
3. 设置 Worker 环境变量：
   - `ALLOWED_ORIGIN`：站点域名，例如 `https://emaireli.github.io`
   - `ADMIN_TOKEN`：只保存在 Worker secret 中的管理员 token
   - `RATE_LIMIT_SALT`：用于哈希访客 IP 的随机盐
   - `GUESTBOOK_POST_INTERVAL_SECONDS`：发送间隔，默认 `60`
4. 把 Worker URL 填进 `guestbook-config.js`：

   ```js
   window.GUESTBOOK_API_URL = "https://<your-worker>.<your-subdomain>.workers.dev";
   ```

### 留言规则

- 访客可以 `GET /messages` 读取留言。
- 访客可以 `POST /messages` 新增留言，请求体为 `{"signature":"署名","message":"留言"}`。
- Worker 强制署名必填、留言最多 100 字、发送间隔限制、同一规范化署名只能有一条留言，且忽略访客提交的 `owner_note` 字段。
- 访客端没有编辑和删除入口。
- 仓库管理者可以访问 `admin-guestbook.html`，输入 Worker secret 中的 `ADMIN_TOKEN` 后编辑或删除留言，并可为每条留言选填最多 120 字的“站长附言（`owner_note`）”；仅修改附言时不改动访客原有的 `created_at` 与 `updated_at` 时间戳，留空保存即可清空附言。
- 管理页也会展示 D1 中记录的访客 IP、User-Agent、访问次数、首次访问时间和最近访问时间。
- 留言限流与写入在同一个 D1 事务批次执行；署名冲突等写入失败不会消耗发送额度。
- 访客统计按 IP 复用记录，User-Agent 只作为展示信息。同一 IP 的 60 秒内访问合并计数，共享出口 IP 会合并；保留历史记录及累计总数，不追溯重算。此措施限制重复写入和 UA 刷量，不替代边缘层对分布式请求洪泛的防护。
- 仓库管理者也可以用 API 调用：

   ```bash
   curl -X PATCH "$GUESTBOOK_API/messages/<id>" \
     -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"message":"更新后的留言","owner_note":"站长单行附言"}'

   curl -X DELETE "$GUESTBOOK_API/messages/<id>" \
     -H "Authorization: Bearer $ADMIN_TOKEN"
   ```

### 安全更新部署与验证

2026-10-26 及 2026-12-03 更新不清空或重算留言、访客数据。已有数据库按顺序补齐查询索引与 `owner_note` 列，再部署 Worker（静态站的 Pages 部署不会部署 Worker）：

```bash
npx wrangler@4.108.0 login
npx wrangler@4.108.0 d1 execute emaire-guestbook --remote --config guestbook/wrangler.toml --file guestbook/migrations/20261026-visitor-ip-index.sql
npx wrangler@4.108.0 d1 execute emaire-guestbook --remote --config guestbook/wrangler.toml --file guestbook/migrations/20261203-guestbook-owner-note.sql
npx wrangler@4.108.0 deploy --config guestbook/wrangler.toml
```

安全回归测试只访问本地文件、模拟浏览器 API 和临时 Miniflare 数据库。可将测试依赖安装在仓库之外；浏览器测试默认使用本机 Chrome：

```bash
npm install --prefix /tmp/personal-site-security-tests --no-save playwright@1.62.1 markdown-it@14.1.0 miniflare@4.20260706.0
NODE_PATH=/tmp/personal-site-security-tests/node_modules node scripts/check-browser-security.cjs
NODE_PATH=/tmp/personal-site-security-tests/node_modules node scripts/check-worker-security.cjs
```

浏览器测试可额外设置 `COMPARE_BASELINE=<修复前提交>`，比较首页、文章页及编辑器的桌面/手机完整截图。依赖清理库随 `assets/` 一同发布，不依赖第三方 CDN 才能进行安全过滤。

### 从小红书页面导出 JSON

1. 打开小红书主页或某篇笔记详情页。
2. 打开浏览器开发者工具 Console。
3. 复制 `scripts/xhs-export-console.js` 的全部内容粘贴运行。
4. 页面右下角会出现导出面板：
   - 在主页点击“收集当前页可见笔记链接”。
   - 逐篇打开笔记后点击“收集当前笔记详情”。
   - 完成后点击“下载 xhs-notes.json”。
5. 把下载的 `xhs-notes.json` 放到 `imports/xhs-notes.json`，再运行导入命令。

## 部署步骤

1. 在 GitHub 新建仓库（例如：`my-site`）。
2. 把本目录代码推送到该仓库的 `main` 分支。
3. 进入 GitHub 仓库：`Settings` → `Pages`。
4. 在 **Build and deployment** 中选择 **Source: GitHub Actions**。
5. 推送后等待 Actions 执行完成，访问：
   `https://<你的GitHub用户名>.github.io/<仓库名>/`

如果你使用仓库名 `username.github.io`（User Site），访问地址就是：
`https://username.github.io/`

## 维护静态文章归档

- `index.html` 中 `ARCHIVE:START` 与 `ARCHIVE:END` 之间由 `scripts/generate-posts-manifest.js`（底层调用同构核心 `archive-core.js`）自动生成，不要手动编辑。
- 带有 `<meta name="post-pinned" content="true" />`（或 `<article data-post-pinned="true">`）的文章会收录进文章栏顶部的常驻“置顶 · 持续更新”列表，按 `post-updated`（未填写时回退为创建日期）倒序排列，不再重复混入下方按年份折叠的历史文章列表。
- 历史年份分组中最新的年份默认带有 `open`，其余年份默认收起；交互采用纯点击/键盘互斥手风琴展开收起动效（不再于桌面端鼠标路过时自动开关）。
- 运行 `node scripts/generate-posts-manifest.js` 会从同一份已排序文章数据同时更新 `posts/posts.json`（含字数、阅读时长与 `post-echo`）、首页静态归档与 `id="post-count"` / `id="photo-count"`、`assets/tags.json`，以及根目录 Atom/JSON 订阅源 `feed.xml` 与 `feed.json`（顶层更新时间取文章最大修改日期，保持构建幂等）。
- 生成器要求恰好一对且顺序正确的标记；标记缺失、重复或颠倒时会在写文件前失败。
- JavaScript 只增强静态归档的标签筛选。manifest 请求失败时必须保留静态文章链接，不能清空列表。
- 仅在修改生成器时检查幂等性：连续生成两次，第二次输出应保持不变。普通文章更新生成一次即可。

## 维护归档筛选 URL

- 精确标签筛选使用 `?tag=<manifest 中的标签>#blog`；“全部”用缺少 `tag` 表示，不维护第二份标签词表。
- 修改筛选状态时只删除/写入 `tag`，必须保留其他参数（包括重复值）与它们的顺序。
- 只有真实的用户筛选变化可以 `pushState`；初始规范化最多 `replaceState` 一次，`popstate` 只重绘且不能移动焦点或滚动。
- 空、未知、重复或值为“全部”的 `tag` 都降级到完整归档。无 JavaScript 或 manifest 失败时仍显示已生成的静态归档。

## 维护公开留言说明

- 公开说明必须在留言按钮之前始终可见，并由按钮和表单共同通过 `aria-describedby` 引用。
- 文案只能陈述当前事实：署名和留言公开显示、不要填写私密信息、留言最多 100 字；不要承诺审核、隐私保护、删除、保留期限、回复或私密联系。
- 修改长度限制时，同步更新说明、textarea `maxlength`、`script.js` 的 `guestbookMaxLength` 与 Worker 的 `MESSAGE_MAX_LENGTH`。

## 维护验证

按改动选择检查；无需每次执行整套。授权与提交规则统一见 [AGENTS.md](AGENTS.md)。

| 受影响内容 | 检查 |
| --- | --- |
| JavaScript | 对修改的文件运行 `node --check <文件路径>` |
| 文章或清单生成规则 | `node scripts/generate-posts-manifest.js`，然后 `node scripts/check-static-archive.js` |
| XHS 导入、文章目录识别 | `node --check scripts/import-xhs-notes.js`、`node scripts/check-post-directories.js`；发布说明见“导入小红书笔记” |
| 编辑器标签与直发发布流 | `node scripts/check-editor-tags.js`、`node scripts/check-editor-publish.js` |
| 归档标签 URL、年份展开 | 分别运行 `node scripts/check-archive-filter-state.js`、`node scripts/check-archive-disclosure.js` |
| 成都美食菜单、地图与标点工具 | `node scripts/check-food-board.js`，并在桌面和 390px 宽度检查菜单跳转、分店筛选、同址弹窗和标点导出 |
| 阅读导航、灯箱与对比滑块 | `node scripts/check-reading-and-media.js` |
| 独立摄影相册与 EXIF 展签 | `node scripts/check-photos.mjs` |
| 独立 3DGS 模玩展柜与管理发布 | `node scripts/check-models.mjs` |
| 公开留言说明 | `node scripts/check-guestbook-disclosure.js`；这不代替 Worker/API 行为验证 |
| HTML 安全渲染、留言/访客接口 | `node scripts/check-browser-security.cjs`、`node scripts/check-worker-security.cjs`；依赖安装见“安全更新部署与验证” |
| 页面样式与交互 | 本地预览受影响页面，检查相关交互、链接、图片及窄屏溢出 |
| 仅文档 | 核对文档涉及的路径与命令，运行 `git diff --check` |

生成命令会写入五个归档与订阅产物，并把 Markdown 渲染结果写到 `_site/posts/articles/`；不要把它作为无关修改的例行检查。现有 `check-*.js` 使用本地文件或临时测试目录，不访问线上留言数据库。新增或修改测试时重新确认其副作用。

本地和部署共用 `scripts/build-site.sh`。部署配置以 `.github/workflows/deploy.yml` 为准：推送 `main` 会生成归档并发布 `_site/`。增加发布资源（如 `archive-core.js`、`editor-publish.js`、`feed.xml`、`feed.json`）时核对构建脚本的复制列表；推送成功不等于部署成功，只有观察到 Actions 或线上结果后才能声称已上线。


## 独立摄影相册

- 首页“摄影”进入 `photos/index.html`；默认全部作品，相册按钮筛选，数组顺序即展示顺序。照片首次进入视口时轻微上浮淡入，看过的照片筛选后不重复播放；减少动态效果、键盘聚焦或不支持 IntersectionObserver 时直接显示。
- 展厅灯箱（`<dialog id="viewer">`）支持双击、滚轮、`Z` 键或按钮切换 `1:1` 原始像素放大平移检视（放大态暂停单指横滑切图），并提供零色偏中性炭黑“暗室”切换按钮（`data-viewer-theme="darkroom"`）以及可选的光学展签与“背后的记录”站内文章跳转链接。
- `photos/data.json` 独立于文章清单与标签；普通相册更新不需要运行文章生成器（如需刷新首页侧栏摄影计数，再运行一次 `generate-posts-manifest.js`）。
- `assets/photos/<id>/thumb.jpg` 和 `view.jpg` 为两级展示图。`assets/posts/` 和 `assets/gallery/` 用途不变。
- `assets/local-image/` 仅用于本地原图测试，已加入 Git 忽略及部署排除规则，不提交、不上传。
- 本地预览：`python3 -m http.server 8000`，打开 `http://localhost:8000/photos/` 与 `/photos/admin/`。

### 管理与发布

1. 进入相册管理页后，先选择少量本地 JPEG/PNG/WebP，检查生成结果。在前端读取文件头前 128 KiB 时，`extractOpticalExif()` 会用原生 `DataView` 白名单提取机身、镜头、焦段、光圈、快门、ISO 与年月（`YYYY.MM`），代码层物理跳过 `GPSInfo (0x8825)` 等隐私字段；新建/重命名相册，编辑标题、说明、光学展签、关联站内文章路径/标题和归属，使用上移/下移排序。删除需要确认；刷新会丢失未发布草稿。
2. 图像逐张处理，每批最多 20 张、单张输入最多 100 MiB，待发布展示图最多 100 MiB。浏览器按图像方向解码并重绘为 JPEG，不上传原文件（双重去隐私）；大尺寸解码仍可能耗尽设备内存。RAW/HEIC 需要先在本地导出 JPEG。
3. 暂定缩略长边 960 px / JPEG 0.86，查看长边 3200 px / JPEG 0.90；不放大小图。参数可调整，仅影响之后添加的照片。已比较本地 S5M2 普通 JPEG 与 DJI 样片的 2560/0.88、3200/0.90、3840/0.92 输出，当前保留 3200/0.90 默认值；一亿像素真实样片仍待验证。生成图预览链接及大小用于本地比较；透明像素转白底。
4. 自行创建细粒度 GitHub Token，只授权 `EmaireLi/EmaireLi.github.io`，Contents: Read and write；Metadata 自动只读，不需要 Workflows 权限。只在管理页手动输入，不发给助手。Token 仅存在页面内存，刷新/关闭/主动清除后重新输入；不写入任何浏览器持久存储、日志或仓库。Token 权限并非目录级，持有者可在授权范围内写仓库。管理页不加载第三方脚本。
5. 点击“读取远端资料”，核对草稿。点击“查看待提交摘要”，检查新增、编辑、顺序、删除与上传体积，再明确点击“确认发布到 GitHub”。展示图与 JSON 通过 Git Database API 合并为一次提交，更新 `main`，触发现有 Pages 工作流。
6. 远端基线变化会停止发布，不自动覆盖或强推；草稿保留在当前页。可在另一窗口查看远端，记录草稿后刷新重新整理。网络/权限/限流错误会提示；收到结果不明提示时先在 GitHub 提交记录核对给出的 SHA，避免重复提交。上传失败可能留下不可达 Git 对象，但不会逐图触发部署。
7. 提交成功后等待 Actions；本地仓库另行 `git pull --ff-only` 同步。未提交修改先妥善保存，分支分歧需人工核对。提交成功、部署成功与线上验证是不同状态。

数据格式为 `schemaVersion: 1`、`albums: [{id,name}]`、`photos: [{id,albumId,title,description,thumb,view,width,height}]`，单张作品支持可选 `exif`（光学展签）、`storyUrl`（仅允许站内 `../posts/(articles|xhs)/...html` 或 `../projects/...html`）与 `storyTitle`。空 `albumId` 表示未归类。可手工保留 `originalUrl`（真实 HTTPS 地址）及 `originalBytes`；无地址不显示原图链接。第一版管理页不配置原图存储、下载服务或 RAW，也不提供原图备份。

### 相册验证

- `node scripts/check-photos.mjs`：数据与 GitHub 发布模拟；不访问线上写接口，不需要 Token。
- 对 `photos/*.mjs`、`photos/admin/*.mjs` 运行 `node --check`。
- 本地桌面/窄屏检查筛选、顺序、比例、大图、键盘/焦点、单指横滑、加载失败重试、管理编辑及清除 Token。
- 发布工作流复制整个 `photos/`，并通过 rsync 将 `assets/`（排除 `local-image/`）复制到 `_site/`。相册更新无需无关地重写文章产物。

实现交互参考 [PhotographyWebsite](https://github.com/aatmaj28/PhotographyWebsite)；检查时未找到可复用许可证，本站代码独立编写，不使用其照片、文案或源码。Git API 语义依据 [GitHub refs 文档](https://docs.github.com/en/rest/git/refs#update-a-reference)。

## 独立模玩展柜（3D Gaussian Splatting）

- 首页、摄影页与项目详情页顶部“模玩”进入 `models/index.html`；默认展示全部藏品，支持按分类筛选。列表页采用浅色精密陈列室与机体规格铭牌布局，仅加载静态封面图，不预载 3D 引擎。
- 点击卡片后在全屏 `<dialog id="viewer">` 检视舞台中按需动态加载自托管的 `@playcanvas/supersplat-viewer`（`assets/vendor/supersplat-viewer/`，MIT 许可，不依赖外部 CDN），关闭弹窗或切件时立即调用 `viewer.destroy()` 释放 WebGPU / WebGL2 上下文。
- 检视舞台支持电动转盘自动水平环绕（`R` 键或按钮切换，拖拽/滚轮/触控时自动避让）、复位视角（`0` 键）、暗室黑 / 中性灰 / 无影白三档摄影棚底色切换、全屏检视（`F` 键），以及可选 SuperSplat `settings.json` 局部特写标注点平滑运镜。
- `models/data.json` 独立于文章清单；日常通过 `models/admin/` 更新模玩无需运行文章生成器（如需同步刷新首页侧栏 `#model-count`，运行一次 `node scripts/generate-posts-manifest.js` 即可）。
- 推荐预处理流程：将原始 3DGS `.ply` 拖入 SuperSplat Editor 裁掉背景杂点、摆正机身并设好初始视角，导出高压缩 `.sog`（通常 3–15 MB）及可选 `settings.json`，再在 `models/admin/` 上传封面图（浏览器本地重绘为 `assets/models/<id>/thumb.jpg`，剥离 EXIF / GPS）与模型文件合并单次 Git 提交发布；同时支持填写外部 `https://` 模型地址以便扩展到 Cloudflare R2。
- 验证：运行 `node scripts/check-models.mjs`，并对 `models/*.mjs`、`models/admin/*.mjs` 运行 `node --check`。
