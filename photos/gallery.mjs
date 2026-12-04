import { validateData, visiblePhotos } from './model.mjs?v=20261204';
import { createPhotoReveal } from './reveal.mjs';
document.documentElement.classList.add('js');
const EMPTY_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const $ = id => document.getElementById(id);
const root = new URL('../', import.meta.url);
let data, filtered = [], selected = '', current = 0, opener, generation = 0, loadTimer;
const viewer = $('viewer');
const reveal = createPhotoReveal($('wall'));
const src = path => new URL(path, root).href;
function render(animate = true) {
  reveal.reset();
  filtered = visiblePhotos(data, selected);
  $('wall').replaceChildren();
  $('count').textContent = `${filtered.length} 张作品`;
  $('status').textContent = filtered.length ? '' : data.photos.length ? '这个相册还没有作品。' : '照片还在整理，稍后见。';
  $('status').hidden = !!filtered.length;
  $('status').classList.toggle('empty', !filtered.length);
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b.dataset.album === selected));
  filtered.forEach((p, index) => {
    const item = document.createElement('article'); item.className = 'photo'; item.dataset.photoId = p.id;
    const button = document.createElement('button'); button.className = 'photo-open'; button.setAttribute('aria-label', `查看 ${p.title || '未命名照片'}`);
    const img = document.createElement('img'); img.width = p.width; img.height = p.height; img.alt = p.title; img.loading = 'lazy'; img.decoding = 'async'; img.src = src(p.thumb);
    const error = document.createElement('span'); error.className = 'thumb-error'; error.hidden = true; error.textContent = '缩略图加载失败，仍可点击查看大图。';
    const retry = document.createElement('button'); retry.textContent = '重试缩略图'; retry.hidden = true;
    img.onerror = () => { error.hidden = retry.hidden = false; };
    img.onload = () => { error.hidden = retry.hidden = true; };
    retry.onclick = () => { img.src = `${src(p.thumb)}?retry=${Date.now()}`; };
    button.append(img, error); button.onclick = () => { opener = button; current = index; viewer.showModal(); $('close').focus(); showPhoto(); };
    const label = document.createElement('div'); label.className = 'photo-label';
    const title = document.createElement('span'); title.textContent = p.title || '未命名';
    const number = document.createElement('span'); number.textContent = String(index + 1).padStart(2, '0');
    label.append(title, number); item.append(button, label, retry); $('wall').append(item);
  });
  reveal.observe(animate);
}
const stage = $('stage');
const zoomButton = $('zoom');
let fullImage = $('full-image');
let loaded = false;
let zoomed = false;
let panX = 0, panY = 0, drag = null, touch = null;

function nativeScale() {
  return fullImage.naturalWidth / parseFloat(getComputedStyle(fullImage).width);
}

function applyPan() {
  if (!zoomed || !loaded || !fullImage.offsetWidth) return;
  const scale = nativeScale();
  const maxX = Math.max(0, (fullImage.naturalWidth - stage.clientWidth) / 2);
  const maxY = Math.max(0, (fullImage.naturalHeight - stage.clientHeight) / 2);
  panX = Math.min(maxX, Math.max(-maxX, panX));
  panY = Math.min(maxY, Math.max(-maxY, panY));
  fullImage.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
}

function endDrag() {
  const pointerId = drag?.pointerId;
  drag = null;
  stage.classList.remove('is-dragging');
  if (pointerId != null && stage.hasPointerCapture(pointerId)) stage.releasePointerCapture(pointerId);
}

function setZoom(on, point) {
  endDrag();
  touch = null;
  zoomed = on && loaded && !!fullImage.offsetWidth && nativeScale() > 1;
  stage.classList.toggle('is-zoomed', zoomed);
  zoomButton.setAttribute('aria-pressed', String(zoomed));
  zoomButton.textContent = zoomed ? '适应画面' : '1:1 放大';
  panX = panY = 0;
  if (!zoomed) {
    fullImage.style.removeProperty('transform');
    return;
  }
  // Keep the selected point beneath the pointer as the print grows around its center.
  if (point) {
    const rect = stage.getBoundingClientRect();
    const offset = 1 - nativeScale();
    panX = (point.clientX - rect.left - rect.width / 2) * offset;
    panY = (point.clientY - rect.top - rect.height / 2) * offset;
  }
  applyPan();
}

zoomButton.onclick = () => setZoom(!zoomed);
$('darkroom').onclick = () => {
  const active = viewer.dataset.viewerTheme !== 'darkroom';
  viewer.dataset.viewerTheme = active ? 'darkroom' : 'white';
  $('darkroom').setAttribute('aria-pressed', String(active));
};
stage.addEventListener('dblclick', event => {
  if (event.target === fullImage && loaded) setZoom(!zoomed, event);
});
stage.addEventListener('wheel', event => {
  if (!loaded || !event.deltaY || event.altKey || event.shiftKey || event.metaKey) return;
  event.preventDefault();
  const enlarge = event.deltaY < 0;
  if (enlarge !== zoomed) setZoom(enlarge, event);
}, { passive: false });
stage.addEventListener('pointerdown', event => {
  if (!zoomed || event.button !== 0 || !event.isPrimary) return;
  drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: panX, startY: panY };
  stage.setPointerCapture(event.pointerId);
  stage.classList.add('is-dragging');
});
stage.addEventListener('pointermove', event => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  panX = drag.startX + event.clientX - drag.x;
  panY = drag.startY + event.clientY - drag.y;
  applyPan();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  stage.addEventListener(type, event => { if (drag?.pointerId === event.pointerId) endDrag(); });
}
function refreshZoom() {
  if (!viewer.open || !loaded) return;
  zoomButton.disabled = nativeScale() <= 1;
  if (zoomed && zoomButton.disabled) setZoom(false);
  else applyPan();
}
if (typeof ResizeObserver === 'function') new ResizeObserver(refreshZoom).observe(stage);
else window.addEventListener('resize', refreshZoom);

function showPhoto(retry = false) {
  clearTimeout(loadTimer);
  if (document.activeElement === $('retry') || document.activeElement === zoomButton) $('close').focus();
  setZoom(false);
  loaded = false;
  zoomButton.disabled = true;
  const p = filtered[current], version = ++generation;
  $('position').textContent = `${current + 1} / ${filtered.length}`;
  $('photo-title').textContent = p.title || '未命名'; $('photo-description').textContent = p.description;
  $('photo-exif').textContent = p.exif || '';
  $('photo-exif').hidden = !p.exif;
  const story = $('photo-story');
  story.hidden = !p.storyUrl;
  story.removeAttribute('href');
  story.textContent = p.storyUrl ? `背后的记录 → ${p.storyTitle || '阅读关联文章'}` : '';
  if (p.storyUrl) story.href = p.storyUrl;
  $('original').hidden = !p.originalUrl; $('original').removeAttribute('href');
  if (p.originalUrl) $('original').href = p.originalUrl;
  $('previous').disabled = $('next').disabled = filtered.length < 2;
  fullImage.hidden = true;
  $('image-status').textContent = '正在加载查看图…'; $('retry').hidden = true; $('stage').setAttribute('aria-busy', 'true');
  const loader = new Image();
  loader.alt = p.title;
  loader.draggable = false;
  loader.onload = () => {
    if (version !== generation || !viewer.open) return;
    clearTimeout(loadTimer);
    loader.onload = loader.onerror = null;
    loader.id = 'full-image';
    fullImage.replaceWith(loader);
    fullImage = loader;
    loaded = true;
    $('image-status').textContent = '';
    stage.setAttribute('aria-busy', 'false');
    refreshZoom();
    if (!navigator.connection?.saveData) for (const offset of [-1, 1]) {
      const neighbor = filtered[current + offset]; if (neighbor) new Image().src = src(neighbor.view);
    }
  };
  loader.onerror = () => {
    if (version !== generation || !viewer.open) return;
    clearTimeout(loadTimer);
    loader.onload = loader.onerror = null;
    $('image-status').textContent = '图片加载失败，请检查网络后重试。'; $('retry').hidden = false; $('stage').setAttribute('aria-busy', 'false');
  };
  loadTimer = setTimeout(() => loader.onerror(), 30000);
  loader.src = src(p.view) + (retry ? `?retry=${Date.now()}` : '');
}
const step = delta => { current = (current + delta + filtered.length) % filtered.length; showPhoto(); };
$('close').onclick = () => viewer.close();
viewer.addEventListener('close', () => {
  if (viewer.open) return;
  generation++;
  clearTimeout(loadTimer);
  setZoom(false);
  loaded = false;
  zoomButton.disabled = true;
  fullImage.hidden = true;
  fullImage.src = EMPTY_IMAGE;
  opener?.focus({ preventScroll: true });
});
$('previous').onclick = () => step(-1); $('next').onclick = () => step(1); $('retry').onclick = () => showPhoto(true);
viewer.addEventListener('keydown', e => {
  if (e.key.toLowerCase() === 'z' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !zoomButton.disabled) {
    e.preventDefault();
    setZoom(!zoomed);
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); step(e.key === 'ArrowLeft' ? -1 : 1); }
  if (e.key === 'Tab') {
    const controls = [...viewer.querySelectorAll('button:not(:disabled),a[href]')].filter(x => !x.hidden);
    const first = controls[0], last = controls.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
stage.addEventListener('touchstart', e => { touch = !zoomed && e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
$('stage').addEventListener('touchmove', e => { if (e.touches.length > 1) { touch = null; endDrag(); } }, { passive: true });
$('stage').addEventListener('touchcancel', () => { touch = null; });
$('stage').addEventListener('touchend', e => {
  if (!touch || zoomed) return;
  const dx = e.changedTouches[0].clientX - touch[0], dy = e.changedTouches[0].clientY - touch[1]; touch = null;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
}, { passive: true });
async function load() {
  $('reload').hidden = true; $('status').hidden = false; $('status').textContent = '正在读取作品…';
  try {
    const response = await fetch(new URL('./data.json', import.meta.url), { cache: 'no-cache', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(); data = validateData(await response.json());
    $('filters').replaceChildren();
    for (const a of [{ id: '', name: '全部作品' }, ...data.albums]) {
      const b = document.createElement('button'); b.textContent = a.name; b.dataset.album = a.id;
      b.onclick = event => { selected = a.id; render(event.detail !== 0); }; $('filters').append(b);
    }
    selected = ''; render();
  } catch { $('status').textContent = '暂时无法读取相册，请稍后重试。'; $('reload').hidden = false; }
}
$('reload').onclick = load;
load();
