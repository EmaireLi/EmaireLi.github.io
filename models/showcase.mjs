import { validateData, visibleModels, formatBytes, splatFormatLabel, BACKDROPS } from './model.mjs?v=20261225';

document.documentElement.classList.add('js');

const EMPTY_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const BACKDROP_RGB = {
  dark: [0.067, 0.075, 0.090],
  gray: [0.235, 0.247, 0.267],
  light: [0.933, 0.941, 0.953],
};
const TURNTABLE_SPEED_DEG = 16; // Gentle showcase rotation (deg/sec)
const INTERACTION_RESUME_MS = 1800;

const $ = id => document.getElementById(id);
const root = new URL('../', import.meta.url);
const vendorBase = new URL('../assets/vendor/supersplat-viewer/', import.meta.url);
const src = path => (/^https:\/\//i.test(path) ? path : new URL(path, root).href);

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const dialog = $('viewer');
const viewerShell = $('viewer-shell');
const stage = $('stage');
const canvasHost = $('canvas-host');
const posterImg = $('stage-poster');
const stageOverlay = $('stage-overlay');
const stageStatus = $('stage-status');
const progressTrack = $('progress-track');
const progressFill = $('progress-fill');
const retryBtn = $('retry');
const turntableBtn = $('turntable');
const resetBtn = $('reset-camera');
const fullscreenBtn = $('fullscreen');
const annotationsPanel = $('annotations-panel');
const annotationsList = $('annotations-list');
const annotationNote = $('annotation-note');

let data;
let filtered = [];
let selectedCategory = '';
let current = 0;
let opener = null;
let generation = 0;

let viewerModulePromise = null;
let activeViewer = null;
let turntableEnabled = !reducedMotion.matches;
let turntableAngle = 0;
let turntableFrame = 0;
let lastFrameTime = 0;
let pointerActive = false;
let resumeUntil = 0;
let splatTransform = null;
let currentBackdrop = 'dark';

function syncTurntableBtn() {
  turntableBtn.setAttribute('aria-pressed', String(turntableEnabled));
  turntableBtn.textContent = turntableEnabled ? '转盘 · 开' : '转盘 · 关';
}
syncTurntableBtn();

function createCabinetReveal(cabinet) {
  const seen = new Set();
  let observer;
  const show = (item, immediate = false, delay = 0) => {
    seen.add(item.dataset.modelId);
    if (immediate) item.classList.remove('reveal-enabled');
    item.style.transitionDelay = `${delay}ms`;
    item.classList.remove('reveal-pending');
    observer?.unobserve(item);
  };
  cabinet.addEventListener('focusin', event => {
    const item = event.target.closest('.vitrine-card');
    if (item) show(item, true);
  });
  reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    observer?.disconnect();
    for (const item of cabinet.children) show(item, true);
  });
  return {
    reset() {
      observer?.disconnect();
    },
    observe(animate = true) {
      if (!animate) {
        for (const item of cabinet.children) show(item, true);
        return;
      }
      if (reducedMotion.matches || !('IntersectionObserver' in window)) return;
      observer = new IntersectionObserver(entries => {
        let order = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          show(entry.target, false, Math.min(order++ * 45, 180));
        }
      }, { threshold: 0, rootMargin: '0px 0px -24px 0px' });
      for (const item of cabinet.children) {
        if (seen.has(item.dataset.modelId)) continue;
        item.classList.add('reveal-enabled', 'reveal-pending');
        observer.observe(item);
      }
    },
  };
}

const reveal = createCabinetReveal($('cabinet'));

function specEntries(m) {
  const rows = [];
  if (m.scale) rows.push(['比例 / 级别', m.scale]);
  if (m.maker) rows.push(['厂商 / 系列', m.maker]);
  if (m.craft) rows.push(['工艺 / 状态', m.craft]);
  if (m.splatMeta) rows.push(['点云规格', m.splatMeta]);
  return rows;
}

function renderSpecsList(dl, entries) {
  dl.replaceChildren();
  if (!entries.length) {
    dl.hidden = true;
    return;
  }
  dl.hidden = false;
  for (const [term, val] of entries) {
    const cell = document.createElement('div');
    cell.className = 'spec-cell';
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = val;
    cell.append(dt, dd);
    dl.append(cell);
  }
}

function render(animate = true) {
  reveal.reset();
  filtered = visibleModels(data, selectedCategory);
  const cabinet = $('cabinet');
  cabinet.replaceChildren();
  $('count').textContent = `${filtered.length} 件藏品`;

  const statusEl = $('status');
  statusEl.textContent = filtered.length
    ? ''
    : data.models.length
      ? '该分类下暂时没有藏品。'
      : '展柜正在整理入库，稍后见。';
  statusEl.hidden = Boolean(filtered.length);
  statusEl.classList.toggle('empty', !filtered.length);

  for (const btn of $('filters').children) {
    btn.setAttribute('aria-pressed', String(btn.dataset.category === selectedCategory));
  }

  filtered.forEach((m, index) => {
    const card = document.createElement('article');
    card.className = 'vitrine-card';
    card.dataset.modelId = m.id;

    const slotBar = document.createElement('div');
    slotBar.className = 'vitrine-slot-bar';
    const slotCode = document.createElement('span');
    slotCode.className = 'slot-code';
    slotCode.textContent = `NO.${String(index + 1).padStart(2, '0')}`;
    const formatBadge = document.createElement('span');
    formatBadge.className = 'slot-badge';
    const sizeText = formatBytes(m.splatBytes);
    formatBadge.textContent = [splatFormatLabel(m.splat), sizeText].filter(Boolean).join(' · ');
    slotBar.append(slotCode, formatBadge);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'vitrine-open';
    openBtn.setAttribute('aria-label', `打开 3D 检视：${m.title || '未命名模玩'}`);

    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'vitrine-media';
    const img = document.createElement('img');
    img.width = m.width;
    img.height = m.height;
    img.alt = m.title || '模玩封面';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = src(m.thumb);

    const cue = document.createElement('span');
    cue.className = 'vitrine-cue';
    cue.setAttribute('aria-hidden', 'true');
    cue.textContent = '3D 检视';

    const errorMsg = document.createElement('span');
    errorMsg.className = 'thumb-error';
    errorMsg.hidden = true;
    errorMsg.textContent = '封面加载失败，点击仍可进入 3D 检视台。';
    img.onerror = () => { errorMsg.hidden = false; };
    img.onload = () => { errorMsg.hidden = true; };

    mediaWrap.append(img, cue, errorMsg);
    openBtn.append(mediaWrap);
    openBtn.onclick = () => {
      opener = openBtn;
      current = index;
      dialog.showModal();
      $('close').focus();
      openStageModel();
    };

    const nameplate = document.createElement('div');
    nameplate.className = 'vitrine-nameplate';

    const titleRow = document.createElement('div');
    titleRow.className = 'nameplate-head';
    const titleEl = document.createElement('h2');
    titleEl.className = 'nameplate-title';
    titleEl.textContent = m.title || '未命名模玩';
    titleRow.append(titleEl);
    if (m.scale) {
      const scaleTag = document.createElement('span');
      scaleTag.className = 'scale-tag';
      scaleTag.textContent = m.scale;
      titleRow.append(scaleTag);
    }
    nameplate.append(titleRow);

    if (m.subtitle) {
      const sub = document.createElement('p');
      sub.className = 'nameplate-subtitle';
      sub.textContent = m.subtitle;
      nameplate.append(sub);
    }

    const cardSpecs = [];
    if (m.maker) cardSpecs.push(['厂商', m.maker]);
    if (m.craft) cardSpecs.push(['工艺', m.craft]);
    if (m.splatMeta) cardSpecs.push(['点云', m.splatMeta]);
    if (cardSpecs.length) {
      const dl = document.createElement('dl');
      dl.className = 'card-specs';
      renderSpecsList(dl, cardSpecs);
      nameplate.append(dl);
    }

    if (m.description) {
      const desc = document.createElement('p');
      desc.className = 'nameplate-note';
      desc.textContent = m.description;
      nameplate.append(desc);
    }

    card.append(slotBar, openBtn, nameplate);
    cabinet.append(card);
  });

  reveal.observe(animate);
}

function loadViewerModules() {
  if (!viewerModulePromise) {
    viewerModulePromise = Promise.all([
      import(new URL('viewer.min.mjs?v=20261225', vendorBase).href),
      import(new URL('settings.mjs?v=20261225', vendorBase).href),
    ]).catch(err => {
      viewerModulePromise = null;
      throw err;
    });
  }
  return viewerModulePromise;
}

function stopTurntableLoop() {
  if (turntableFrame) {
    cancelAnimationFrame(turntableFrame);
    turntableFrame = 0;
  }
  lastFrameTime = 0;
}

function captureBaseSplatTransform(viewer) {
  const gsplatComp = viewer?.app?.root?.findComponent?.('gsplat');
  const entity = gsplatComp?.entity;
  if (!entity) return null;
  const pos = entity.getLocalPosition();
  const rot = entity.getLocalRotation();
  const basePos = pos.clone();
  const baseRot = rot.clone();
  const QuatCtor = rot.constructor;
  let pivotX = basePos.x;
  let pivotZ = basePos.z;
  const aabb = gsplatComp.customAabb || gsplatComp.resource?.aabb;
  if (aabb?.center && typeof entity.getWorldTransform === 'function') {
    const worldPoint = basePos.clone();
    entity.getWorldTransform().transformPoint(aabb.center, worldPoint);
    if (Number.isFinite(worldPoint.x) && Number.isFinite(worldPoint.z)) {
      pivotX = worldPoint.x;
      pivotZ = worldPoint.z;
    }
  }
  return { entity, basePos, baseRot, QuatCtor, pivotX, pivotZ, gsplatComp };
}

function applyTurntableAngle(angleDeg) {
  if (!splatTransform || !activeViewer) return;
  const { entity, basePos, baseRot, QuatCtor, pivotX, pivotZ } = splatTransform;
  const rad = (angleDeg * Math.PI) / 180;
  const half = rad * 0.5;
  const qYaw = new QuatCtor(0, Math.sin(half), 0, Math.cos(half));
  const nextRot = new QuatCtor();
  nextRot.mul2(qYaw, baseRot);

  const dx = basePos.x - pivotX;
  const dz = basePos.z - pivotZ;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const nextX = pivotX + dx * cos + dz * sin;
  const nextZ = pivotZ - dx * sin + dz * cos;

  entity.setLocalPosition(nextX, basePos.y, nextZ);
  entity.setLocalRotation(nextRot);
  activeViewer.app.renderNextFrame = true;
}

function tickTurntable(now) {
  if (!activeViewer || !dialog.open) {
    stopTurntableLoop();
    return;
  }
  if (!lastFrameTime) lastFrameTime = now;
  const dt = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (turntableEnabled && activeViewer.state.loaded && !pointerActive && now >= resumeUntil && splatTransform) {
    turntableAngle = (turntableAngle + TURNTABLE_SPEED_DEG * dt) % 360;
    applyTurntableAngle(turntableAngle);
  }
  if (turntableEnabled) {
    turntableFrame = requestAnimationFrame(tickTurntable);
  } else {
    stopTurntableLoop();
  }
}

function ensureTurntableLoop() {
  if (turntableEnabled && activeViewer?.state?.loaded && !turntableFrame) {
    lastFrameTime = 0;
    turntableFrame = requestAnimationFrame(tickTurntable);
  }
}

function applyBackdrop(mode) {
  const valid = BACKDROPS.includes(mode) ? mode : 'dark';
  currentBackdrop = valid;
  dialog.dataset.backdrop = valid;
  for (const btn of dialog.querySelectorAll('[data-bg]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.bg === valid));
  }
  if (activeViewer?.app) {
    const [r, g, b] = BACKDROP_RGB[valid];
    const camComp = activeViewer.app.root?.findComponent?.('camera');
    if (camComp?.clearColor) {
      camComp.clearColor.set(r, g, b, 1);
      activeViewer.app.renderNextFrame = true;
    }
  }
}

function destroyActiveViewer() {
  stopTurntableLoop();
  splatTransform = null;
  turntableAngle = 0;
  pointerActive = false;
  if (activeViewer) {
    try {
      activeViewer.destroy();
    } catch {
      // Ignore teardown errors during rapid switching.
    }
    activeViewer = null;
  }
  canvasHost.replaceChildren();
}

function renderAnnotationsBar(viewer) {
  annotationsList.replaceChildren();
  annotationNote.hidden = true;
  annotationNote.textContent = '';

  const list = viewer?.annotations || [];
  if (!list.length) {
    annotationsPanel.hidden = true;
    return;
  }
  annotationsPanel.hidden = false;

  const overviewBtn = document.createElement('button');
  overviewBtn.type = 'button';
  overviewBtn.className = 'hotspot-chip';
  overviewBtn.dataset.annotationIndex = 'all';
  overviewBtn.setAttribute('aria-pressed', String(viewer.state.selectedAnnotation === null));
  overviewBtn.textContent = '全身视角';
  overviewBtn.onclick = () => {
    if (!viewer.state.loaded) return;
    turntableAngle = 0;
    applyTurntableAngle(0);
    viewer.selectAnnotation(null);
    viewer.resetCamera();
  };
  annotationsList.append(overviewBtn);

  list.forEach((ann, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'hotspot-chip';
    chip.dataset.annotationIndex = String(idx);
    chip.setAttribute('aria-pressed', String(viewer.state.selectedAnnotation === idx));
    const code = String(idx + 1).padStart(2, '0');
    chip.textContent = `${code} ${ann.title || '特写机位'}`;
    chip.onclick = () => {
      if (!viewer.state.loaded) return;
      if (turntableEnabled) {
        turntableEnabled = false;
        syncTurntableBtn();
        stopTurntableLoop();
      }
      if (turntableAngle !== 0) {
        turntableAngle = 0;
        applyTurntableAngle(0);
      }
      viewer.selectAnnotation(idx);
    };
    annotationsList.append(chip);
  });

  const syncSelection = selectedIdx => {
    for (const chip of annotationsList.children) {
      const target = chip.dataset.annotationIndex;
      const pressed = selectedIdx === null ? target === 'all' : target === String(selectedIdx);
      chip.setAttribute('aria-pressed', String(pressed));
    }
    const currentAnn = selectedIdx === null ? null : list[selectedIdx];
    const text = currentAnn?.text?.trim() || '';
    annotationNote.textContent = text;
    annotationNote.hidden = !text;
  };

  viewer.events.on('selectedAnnotation:changed', syncSelection);
  syncSelection(viewer.state.selectedAnnotation);
}

function updateLiveSplatBadge(viewer) {
  const badge = $('live-splats');
  const resource = viewer?.app?.root?.findComponent?.('gsplat')?.resource;
  const count = resource?.numSplats ?? (resource?.centers ? Math.round(resource.centers.length / 3) : 0);
  if (Number.isFinite(count) && count > 0) {
    const formatted = count >= 1000 ? `${(count / 1000).toFixed(count >= 100000 ? 0 : 1)}k splats` : `${count} splats`;
    badge.textContent = formatted;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

async function resolveModelSettings(m, settingsMod, backdropMode) {
  let settings = settingsMod.defaultSettings('object');
  if (m.settings) {
    try {
      const res = await fetch(src(m.settings), { signal: AbortSignal.timeout(20000) });
      if (res.ok) {
        const parsed = await res.json();
        settingsMod.validateSettings(parsed);
        settings = settingsMod.importSettings(parsed);
      }
    } catch {
      // Fallback to object-fit orbit defaults if optional settings.json fails to load.
    }
  }
  settings.background = {
    ...settings.background,
    color: [...BACKDROP_RGB[backdropMode]],
  };
  return settings;
}

async function openStageModel(isRetry = false) {
  const version = ++generation;
  destroyActiveViewer();

  const m = filtered[current];
  if (!m) return;

  $('position').textContent = `${String(current + 1).padStart(2, '0')} / ${String(filtered.length).padStart(2, '0')}`;
  $('live-splats').hidden = true;
  $('model-title').textContent = m.title || '未命名模玩';

  const subEl = $('model-subtitle');
  subEl.textContent = m.subtitle || '';
  subEl.hidden = !m.subtitle;

  renderSpecsList($('model-specs'), specEntries(m));

  const descEl = $('model-description');
  descEl.textContent = m.description || '';
  descEl.hidden = !m.description;

  $('previous').disabled = $('next').disabled = filtered.length < 2;
  resetBtn.disabled = true;
  annotationsPanel.hidden = true;

  applyBackdrop(m.backdrop || 'dark');

  posterImg.src = src(m.thumb);
  posterImg.alt = m.title || '';
  posterImg.hidden = false;

  const sizeLabel = formatBytes(m.splatBytes);
  stage.setAttribute('aria-busy', 'true');
  stageOverlay.hidden = false;
  retryBtn.hidden = true;
  progressTrack.hidden = false;
  progressFill.style.width = '4%';
  stageStatus.textContent = `正在初始化 3D 检视引擎${sizeLabel ? `（${sizeLabel}）` : ''}…`;

  try {
    const [viewerMod, settingsMod] = await loadViewerModules();
    if (version !== generation || !dialog.open) return;

    const experienceSettings = await resolveModelSettings(m, settingsMod, currentBackdrop);
    if (version !== generation || !dialog.open) return;

    const contentUrl = src(m.splat) + (isRetry ? `${m.splat.includes('?') ? '&' : '?'}retry=${Date.now()}` : '');
    stageStatus.textContent = `正在加载 3DGS 模型${sizeLabel ? ` · ${sizeLabel}` : ''}…`;

    const viewer = await viewerMod.createViewer({
      container: canvasHost,
      contentUrl,
      settings: experienceSettings,
      ui: false,
      noanim: true,
      gsafDecoderUrl: new URL('gsaf-decoder.wasm', vendorBase).href,
      zstdDecoderUrl: new URL('zstd-decoder.wasm', vendorBase).href,
    });

    if (version !== generation || !dialog.open) {
      viewer.destroy();
      return;
    }

    activeViewer = viewer;
    // Keep global window keyboard shortcuts routed to our accessible dialog controls.
    viewer.state.inputEnabled = false;

    const updateProgress = pct => {
      if (version !== generation || viewer.state.loaded) return;
      const clamped = Math.max(5, Math.min(100, Math.round(pct || 0)));
      progressFill.style.width = `${clamped}%`;
      stageStatus.textContent = `正在加载 3DGS 模型… ${clamped}%${sizeLabel ? `（${sizeLabel}）` : ''}`;
    };

    viewer.events.on('progress:changed', updateProgress);

    const onReady = () => {
      if (version !== generation || !dialog.open) return;
      stage.setAttribute('aria-busy', 'false');
      stageOverlay.hidden = true;
      posterImg.hidden = true;
      resetBtn.disabled = false;
      applyBackdrop(currentBackdrop);
      splatTransform = captureBaseSplatTransform(viewer);
      updateLiveSplatBadge(viewer);
      renderAnnotationsBar(viewer);
      ensureTurntableLoop();
    };

    if (viewer.state.loaded) {
      onReady();
    } else {
      viewer.events.once('loaded:changed', loaded => {
        if (loaded) onReady();
      });
    }
  } catch {
    if (version !== generation || !dialog.open) return;
    stage.setAttribute('aria-busy', 'false');
    progressTrack.hidden = true;
    retryBtn.hidden = false;
    stageStatus.textContent = '3D 模型加载失败，请检查网络或当前浏览器 WebGL2 / WebGPU 支持后重试。';
  }
}

// Yield turntable immediately whenever the user touches, drags, or scrolls on the 3D canvas.
canvasHost.addEventListener('pointerdown', () => {
  pointerActive = true;
  resumeUntil = performance.now() + INTERACTION_RESUME_MS;
}, { passive: true });

for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture', 'mouseleave']) {
  window.addEventListener(evt, () => {
    if (!pointerActive) return;
    pointerActive = false;
    resumeUntil = performance.now() + INTERACTION_RESUME_MS;
  }, { passive: true });
}

canvasHost.addEventListener('wheel', () => {
  resumeUntil = performance.now() + INTERACTION_RESUME_MS;
}, { passive: true });

turntableBtn.onclick = () => {
  turntableEnabled = !turntableEnabled;
  syncTurntableBtn();
  if (turntableEnabled) {
    resumeUntil = 0;
    ensureTurntableLoop();
  } else {
    stopTurntableLoop();
  }
};

resetBtn.onclick = () => {
  if (!activeViewer?.state?.loaded) return;
  turntableAngle = 0;
  applyTurntableAngle(0);
  if (activeViewer.annotations.length) activeViewer.selectAnnotation(null);
  activeViewer.resetCamera();
};

for (const btn of dialog.querySelectorAll('[data-bg]')) {
  btn.onclick = () => applyBackdrop(btn.dataset.bg);
}

function syncFullscreenState() {
  const isFs = document.fullscreenElement === viewerShell;
  fullscreenBtn.setAttribute('aria-pressed', String(isFs));
  fullscreenBtn.textContent = isFs ? '退出全屏' : '全屏';
}
document.addEventListener('fullscreenchange', syncFullscreenState);

fullscreenBtn.onclick = async () => {
  try {
    if (document.fullscreenElement === viewerShell) {
      await document.exitFullscreen();
    } else if (viewerShell.requestFullscreen) {
      await viewerShell.requestFullscreen();
    }
  } catch {
    // Fullscreen can be rejected by browser permissions; safely ignore.
  }
};

const stepModel = delta => {
  if (filtered.length < 2) return;
  current = (current + delta + filtered.length) % filtered.length;
  openStageModel();
};

$('previous').onclick = () => stepModel(-1);
$('next').onclick = () => stepModel(1);
retryBtn.onclick = () => openStageModel(true);
$('close').onclick = () => {
  destroyActiveViewer();
  dialog.close();
};

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  generation++;
  if (document.fullscreenElement === viewerShell) {
    document.exitFullscreen().catch(() => {});
  }
  destroyActiveViewer();
  posterImg.hidden = true;
  posterImg.src = EMPTY_IMAGE;
  opener?.focus({ preventScroll: true });
});

dialog.addEventListener('keydown', e => {
  if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const key = e.key.toLowerCase();
    if (key === 'r') {
      e.preventDefault();
      turntableBtn.click();
    } else if (key === '0' && !resetBtn.disabled) {
      e.preventDefault();
      resetBtn.click();
    } else if (key === 'f') {
      e.preventDefault();
      fullscreenBtn.click();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      stepModel(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }
  if (e.key === 'Tab') {
    const controls = [...dialog.querySelectorAll('button:not(:disabled), a[href]')]
      .filter(el => !el.hidden && !el.closest('[hidden]'));
    if (!controls.length) return;
    const first = controls[0];
    const last = controls.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

async function loadCabinet() {
  $('reload').hidden = true;
  $('status').hidden = false;
  $('status').classList.remove('empty');
  $('status').textContent = '正在读取展柜资料…';
  try {
    const r = await fetch('./data.json', { cache: 'no-cache', signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error();
    data = validateData(await r.json());
    const filters = $('filters');
    filters.replaceChildren();
    for (const c of [{ id: '', name: '全部藏品' }, ...data.categories]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.category = c.id;
      b.textContent = c.name;
      b.onclick = () => {
        selectedCategory = c.id;
        render(false);
      };
      filters.append(b);
    }
    render();
  } catch {
    $('status').textContent = '展柜资料暂时无法加载，请稍后重试。';
    $('reload').hidden = false;
  }
}

$('reload').onclick = loadCabinet;
loadCabinet();
