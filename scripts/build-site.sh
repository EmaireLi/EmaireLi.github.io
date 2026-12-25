#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Mirror the publishable inputs first, removing stale pages from previous builds.
mkdir -p _site
rsync -a --delete --exclude='/assets/local-image/' --delete-excluded \
  assets posts projects photos models scripts docs editor.html admin-guestbook.html \
  styles.css reading-layout.css script.js archive-core.js archive-filter-state.js \
  post-format.js editor-publish.js guestbook-config.js favicon.ico .nojekyll _site/
node scripts/generate-posts-manifest.js
node scripts/check-static-archive.js
cp index.html feed.xml feed.json _site/
cp posts/posts.json _site/posts/
cp assets/tags.json _site/assets/
