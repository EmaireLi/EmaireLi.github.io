import {
  validateData,
  summarizeChanges,
  repoAssetPaths,
  isExternalHttpsUrl,
  BACKDROPS,
} from '../model.mjs?v=20261225';
import { createClient, loadRemote, publish } from './github.mjs?v=20261225';
import {
  processCoverImage,
  validateSplatFile,
  parseExperienceSettings,
  MAX_PENDING_BYTES,
} from './assets.mjs?v=20261225';

const $ = id => document.getElementById(id);
let data;
let baseData;
let baseline;
let busy = false;
let reviewed = '';

const pending = new Map();
const previews = new Map();
const api = createClient(() => $('token').value.trim());

const dirty = () => Boolean(data && JSON.stringify(data) !== JSON.stringify(baseData));
const status = message => { $('admin-status').textContent = message; };
const mib = n => `${(n / 1024 / 1024).toFixed(2)} MiB`;
const totalPendingBytes = () => [...pending.values()].reduce((sum, blob) => sum + blob.size, 0);

function lock(value) {
  busy = value;
  $('workspace').disabled = value || !data;
  $('connect').disabled = value;
  $('token').disabled = value;
}

function changed() {
  reviewed = '';
  $('review-panel').hidden = true;
}

function releaseModelPending(id) {
  const prefix = `assets/models/${id}/`;
  for (const key of [...pending.keys()]) {
    if (key.startsWith(prefix)) pending.delete(key);
  }
  for (const [key, url] of [...previews.entries()]) {
    if (key.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      previews.delete(key);
    }
  }
}

function previewUrl(path) {
  return previews.get(path) || new URL(`../../${path}`, import.meta.url).href;
}

function button(text, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.onclick = action;
  return b;
}

function textField(labelText, value, onInput, { multiline = false, maxLength = 200 } = {}) {
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement(multiline ? 'textarea' : 'input');
  if (!multiline) input.type = 'text';
  input.value = value;
  input.maxLength = maxLength;
  input.oninput = () => {
    onInput(input.value);
    changed();
  };
  label.append(input);
  return label;
}

function optionalField(model, key, labelText, maxLength) {
  return textField(
    labelText,
    model[key] || '',
    value => {
      const trimmed = value.trim();
      if (trimmed) model[key] = trimmed;
      else delete model[key];
    },
    { maxLength }
  );
}

function categoryOptions(select, value = '') {
  select.replaceChildren();
  for (const c of [{ id: '', name: '未归类（仅显示在全部藏品）' }, ...data.categories]) {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    select.append(o);
  }
  select.value = value;
}

function backdropSelect(value, onChange) {
  const label = document.createElement('label');
  label.textContent = '默认摄影棚底色';
  const select = document.createElement('select');
  for (const [key, text] of [['dark', '暗室炭黑'], ['gray', '中性灰棚'], ['light', '无影白棚']]) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = text;
    select.append(opt);
  }
  select.value = BACKDROPS.includes(value) ? value : 'dark';
  select.onchange = () => {
    onChange(select.value);
    changed();
  };
  label.append(select);
  return label;
}

function render() {
  const prevNewCat = $('new-category').value;
  categoryOptions($('new-category'), data.categories.some(c => c.id === prevNewCat) ? prevNewCat : '');

  $('categories').replaceChildren();
  $('models-list').replaceChildren();

  data.categories.forEach(cat => {
    const row = document.createElement('div');
    row.className = 'category-row';
    const nameField = textField('分类名称', cat.name, val => {
      cat.name = val;
      categoryOptions($('new-category'), $('new-category').value);
      for (const sel of $('models-list').querySelectorAll('select[data-role="category"]')) {
        categoryOptions(sel, sel.value);
      }
    }, { maxLength: 100 });
    const delBtn = button('删除分类', () => {
      if (!confirm(`删除分类“${cat.name}”？该分类下的模玩将移至未归类，不会删除模型。`)) return;
      data.categories = data.categories.filter(x => x.id !== cat.id);
      for (const m of data.models) if (m.categoryId === cat.id) m.categoryId = '';
      changed();
      render();
    });
    row.append(nameField, delBtn);
    $('categories').append(row);
  });

  data.models.forEach((m, index) => {
    const row = document.createElement('article');
    row.className = 'admin-row';
    row.dataset.id = m.id;

    const img = document.createElement('img');
    img.src = previewUrl(m.thumb);
    img.alt = m.title || '模玩封面预览';

    const content = document.createElement('div');
    const fields = document.createElement('div');
    fields.className = 'fields';

    const titleEl = textField('名称', m.title, val => { m.title = val; }, { maxLength: 200 });
    const catLabel = document.createElement('label');
    catLabel.textContent = '归属分类';
    const catSelect = document.createElement('select');
    catSelect.dataset.role = 'category';
    categoryOptions(catSelect, m.categoryId);
    catSelect.onchange = () => {
      m.categoryId = catSelect.value;
      changed();
    };
    catLabel.append(catSelect);

    const bgEl = backdropSelect(m.backdrop || 'dark', val => { m.backdrop = val; });

    fields.append(
      titleEl,
      catLabel,
      bgEl,
      optionalField(m, 'subtitle', '番号 / 作品出处', 160),
      optionalField(m, 'scale', '比例 / 级别', 60),
      optionalField(m, 'maker', '厂商 / 系列', 100),
      optionalField(m, 'craft', '工艺 / 状态', 120),
      optionalField(m, 'splatMeta', '点云规格备注', 120)
    );

    const descEl = textField('备注说明', m.description, val => { m.description = val; }, { multiline: true, maxLength: 4000 });
    descEl.className = 'wide';
    fields.append(descEl);

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar';

    const move = delta => {
      const to = index + delta;
      [data.models[index], data.models[to]] = [data.models[to], data.models[index]];
      changed();
      render();
      $('models-list').querySelector(`[data-id="${m.id}"] button:not(:disabled)`)?.focus();
    };
    const up = button('上移', () => move(-1));
    const down = button('下移', () => move(1));
    up.disabled = index === 0;
    down.disabled = index === data.models.length - 1;

    // Quick cover replacement
    const replaceCoverInput = document.createElement('input');
    replaceCoverInput.type = 'file';
    replaceCoverInput.accept = 'image/jpeg,image/png,image/webp';
    replaceCoverInput.hidden = true;
    replaceCoverInput.onchange = async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      lock(true);
      try {
        const settings = { thumbEdge: Number($('thumb-edge').value), thumbQuality: Number($('thumb-quality').value) };
        const cover = await processCoverImage(file, settings);
        const existingBytes = pending.get(m.thumb)?.size || 0;
        if (totalPendingBytes() - existingBytes + cover.blob.size > MAX_PENDING_BYTES) {
          throw new Error('待上传暂存体积超过 180 MiB 上限，请先发布当前批次。');
        }
        if (previews.has(m.thumb)) URL.revokeObjectURL(previews.get(m.thumb));
        pending.set(m.thumb, cover.blob);
        previews.set(m.thumb, URL.createObjectURL(cover.blob));
        m.width = cover.width;
        m.height = cover.height;
        changed();
        render();
        status(`已替换“${m.title}”的封面图（${cover.width}×${cover.height} / ${mib(cover.blob.size)}）。`);
      } catch (err) {
        status(err.message);
      } finally {
        lock(false);
      }
    };
    const replaceCoverBtn = button('更换封面', () => replaceCoverInput.click());

    // Quick settings.json attach / update
    const replaceSettingsInput = document.createElement('input');
    replaceSettingsInput.type = 'file';
    replaceSettingsInput.accept = '.json,application/json';
    replaceSettingsInput.hidden = true;
    replaceSettingsInput.onchange = async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      lock(true);
      try {
        const parsed = await parseExperienceSettings(file);
        const settingsPath = `assets/models/${m.id}/settings.json`;
        pending.set(settingsPath, parsed.blob);
        m.settings = settingsPath;
        changed();
        render();
        status(`已更新“${m.title}”的 settings.json（含 ${parsed.annotationCount} 个特写标注点）。`);
      } catch (err) {
        status(err.message);
      } finally {
        lock(false);
      }
    };
    const replaceSettingsBtn = button(m.settings ? '更新 settings.json' : '附加 settings.json', () => replaceSettingsInput.click());

    const removeBtn = button('删除模玩', () => {
      if (!confirm(`确定删除“${m.title || '未命名'}”及其仓库内关联模型与封面文件？发布后生效。`)) return;
      data.models.splice(index, 1);
      releaseModelPending(m.id);
      changed();
      render();
    });

    toolbar.append(up, down, replaceCoverBtn, replaceCoverInput, replaceSettingsBtn, replaceSettingsInput, removeBtn);

    const coverLink = document.createElement('a');
    coverLink.href = previewUrl(m.thumb);
    coverLink.target = '_blank';
    coverLink.rel = 'noopener';
    coverLink.textContent = `封面 ↗${pending.has(m.thumb) ? ` (${mib(pending.get(m.thumb).size)})` : ''}`;
    toolbar.append(coverLink);

    const splatBadge = document.createElement('span');
    splatBadge.className = 'notice';
    const splatPending = pending.get(m.splat);
    const splatSize = splatPending ? mib(splatPending.size) : m.splatBytes ? mib(m.splatBytes) : '';
    splatBadge.textContent = `模型：${m.splat.startsWith('https://') ? '外部 HTTPS' : m.splat.split('/').pop()}${splatSize ? ` (${splatSize})` : ''}${m.settings ? ' · 含 settings.json' : ''}`;
    toolbar.append(splatBadge);

    content.append(fields, toolbar);
    row.append(img, content);
    $('models-list').append(row);
  });
}

async function loadLocal() {
  lock(true);
  $('reload-local').hidden = true;
  try {
    const r = await fetch('../data.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error();
    data = validateData(await r.json());
    baseData = structuredClone(data);
    render();
    lock(false);
    status('可先在本地整理草稿；发布前需输入 GitHub Token 并读取远端基线。');
  } catch {
    status('读取本地模玩资料失败。请重试，或输入 Token 直接读取远端资料。');
    $('reload-local').hidden = false;
  } finally {
    lock(false);
  }
}

$('reload-local').onclick = loadLocal;

const TOKEN_IDLE_MS = 10 * 60 * 1000;
let tokenTimer = null;
const clearToken = () => {
  if (tokenTimer) {
    clearTimeout(tokenTimer);
    tokenTimer = null;
  }
  $('token').value = '';
};
const touchTokenTimer = () => {
  if (tokenTimer) {
    clearTimeout(tokenTimer);
    tokenTimer = null;
  }
  if ($('token').value.trim()) {
    tokenTimer = setTimeout(() => {
      tokenTimer = null;
      $('token').value = '';
      status('GitHub Token 因空闲超时已自动从页面内存清除。');
    }, TOKEN_IDLE_MS);
  }
};

$('token').oninput = touchTokenTimer;
$('clear-token').onclick = () => {
  clearToken();
  status('Token 已从内存清除；草稿仍保留在当前页面。');
};

window.addEventListener('pagehide', () => {
  clearToken();
  for (const url of previews.values()) URL.revokeObjectURL(url);
  previews.clear();
});

window.addEventListener('pageshow', e => {
  clearToken();
  if (e.persisted) {
    for (const [path, blob] of pending) {
      if (path.endsWith('/thumb.jpg')) previews.set(path, URL.createObjectURL(blob));
    }
    if (data) render();
  }
});

window.addEventListener('beforeunload', e => {
  if (dirty() || busy) {
    e.preventDefault();
    e.returnValue = '';
  }
});

$('connect').onclick = async () => {
  touchTokenTimer();
  lock(true);
  try {
    const remote = await loadRemote(api);
    if (dirty() && JSON.stringify(remote.data) !== JSON.stringify(baseData)) {
      throw new Error('远端模玩清单与当前草稿基线不同。草稿已保留；请先核对远端变更后刷新本页重新整理。');
    }
    if (!dirty()) {
      data = structuredClone(remote.data);
      baseData = structuredClone(remote.data);
    }
    baseline = remote;
    changed();
    render();
    status(`已同步远端 main @ ${remote.head.slice(0, 8)}。发布前仍会二次校验远端版本。`);
  } catch (e) {
    if (e?.status === 401) clearToken();
    status(e.message);
  } finally {
    lock(false);
  }
};

$('add-category').onclick = () => {
  data.categories.push({ id: `cat-${crypto.randomUUID()}`, name: '新分类' });
  changed();
  render();
  $('categories').lastElementChild?.querySelector('input')?.focus();
};

$('add-model').onclick = async () => {
  const title = $('new-title').value.trim();
  const coverFile = $('new-cover').files?.[0];
  const splatFile = $('new-splat-file').files?.[0];
  const splatUrl = $('new-splat-url').value.trim();
  const settingsFile = $('new-settings-file').files?.[0];

  $('add-result').textContent = '';
  if (!title) {
    status('请先填写模玩名称。');
    $('new-title').focus();
    return;
  }
  if (!coverFile) {
    status('请选择一张封面图片（JPEG / PNG / WebP）。');
    return;
  }
  if (!splatFile && !splatUrl) {
    status('请选择本地 3DGS 模型文件（如 .sog），或填写外部 HTTPS 模型地址。');
    return;
  }
  if (splatFile && splatUrl) {
    status('本地模型文件与外部 HTTPS 地址请二选一，避免混淆。');
    return;
  }

  lock(true);
  try {
    const id = `m-${crypto.randomUUID()}`;
    const coverSettings = {
      thumbEdge: Number($('thumb-edge').value),
      thumbQuality: Number($('thumb-quality').value),
    };
    status(`正在处理封面与校验模型资源：${title}…`);
    const cover = await processCoverImage(coverFile, coverSettings);

    let splatPath = '';
    let splatBytes = 0;
    if (splatFile) {
      const targetName = validateSplatFile(splatFile);
      splatPath = `assets/models/${id}/${targetName}`;
      splatBytes = splatFile.size;
    } else {
      if (!isExternalHttpsUrl(splatUrl, /\.(?:sog|compressed\.ply|ply|spz|gsaf)$/i)) {
        throw new Error('外部模型地址须为 https:// 开头，且路径以 .sog、.compressed.ply、.spz、.gsaf 或 .ply 结尾。');
      }
      splatPath = splatUrl;
    }

    let parsedSettings = null;
    let settingsPath = '';
    if (settingsFile) {
      parsedSettings = await parseExperienceSettings(settingsFile);
      settingsPath = `assets/models/${id}/settings.json`;
    }

    const addedBytes =
      cover.blob.size +
      (splatFile ? splatFile.size : 0) +
      (parsedSettings ? parsedSettings.blob.size : 0);

    if (totalPendingBytes() + addedBytes > MAX_PENDING_BYTES) {
      throw new Error('当前批次待上传文件总体积超过 180 MiB 上限，请先发布已有草稿后再继续添加。');
    }

    const thumbPath = `assets/models/${id}/thumb.jpg`;
    const entry = {
      id,
      categoryId: $('new-category').value,
      title,
      description: $('new-description').value.trim(),
      thumb: thumbPath,
      width: cover.width,
      height: cover.height,
      splat: splatPath,
      backdrop: $('new-backdrop').value,
    };
    if (splatBytes > 0) entry.splatBytes = splatBytes;
    if (settingsPath) entry.settings = settingsPath;

    for (const [inputId, key] of [
      ['new-subtitle', 'subtitle'],
      ['new-scale', 'scale'],
      ['new-maker', 'maker'],
      ['new-craft', 'craft'],
      ['new-splat-meta', 'splatMeta'],
    ]) {
      const val = $(inputId).value.trim();
      if (val) entry[key] = val;
    }

    // Validate against schema before mutating workspace state.
    const nextDraft = structuredClone(data);
    nextDraft.models.push(entry);
    validateData(nextDraft);

    pending.set(thumbPath, cover.blob);
    previews.set(thumbPath, URL.createObjectURL(cover.blob));
    if (splatFile) pending.set(splatPath, splatFile);
    if (parsedSettings) pending.set(settingsPath, parsedSettings.blob);

    data.models.push(entry);
    changed();

    // Reset creation inputs
    for (const fieldId of [
      'new-title',
      'new-subtitle',
      'new-scale',
      'new-maker',
      'new-craft',
      'new-splat-meta',
      'new-splat-url',
      'new-description',
    ]) {
      $(fieldId).value = '';
    }
    $('new-cover').value = '';
    $('new-splat-file').value = '';
    $('new-settings-file').value = '';

    render();
    const msg = `已加入草稿：“${title}”（封面 ${cover.width}×${cover.height} / ${mib(cover.blob.size)}${splatBytes ? `，模型 ${mib(splatBytes)}` : '，外部 HTTPS 模型'}${parsedSettings ? `，含 ${parsedSettings.annotationCount} 个特写标注点` : ''}）。尚未上传到 GitHub。`;
    $('add-result').textContent = msg;
    status(msg);
  } catch (err) {
    status(err.message);
    $('add-result').textContent = err.message;
  } finally {
    lock(false);
  }
};

$('review').onclick = () => {
  try {
    validateData(data);
    const summary = summarizeChanges(baseData, data);
    $('summary').replaceChildren();
    for (const line of summary) {
      const li = document.createElement('li');
      li.textContent = line;
      $('summary').append(li);
    }
    const wanted = repoAssetPaths(data);
    const previous = repoAssetPaths(baseData);
    const uploadCount = [...pending.keys()].filter(p => wanted.has(p)).length;
    const uploadBytes = [...pending.entries()]
      .filter(([p]) => wanted.has(p))
      .reduce((sum, [, blob]) => sum + blob.size, 0);
    const removed = [...previous].filter(p => !wanted.has(p)).length;

    $('upload-size').textContent = `目标 main · 待上传 ${uploadCount} 个资源文件（共 ${mib(uploadBytes)}），删除 ${removed} 个旧资源文件，并更新 models/data.json。`;
    $('publish').disabled = !summary.length;
    reviewed = JSON.stringify(data);
    $('review-panel').hidden = false;
    if (!summary.length) status('当前没有待提交变更。');
  } catch (e) {
    status(e.message);
  }
};

$('publish').onclick = async () => {
  touchTokenTimer();
  if (!baseline) {
    status('请先输入 GitHub Token 并点击“读取远端资料”，再核对摘要发布。');
    return;
  }
  if (JSON.stringify(data) !== reviewed) {
    status('草稿内容已变动，请重新点击“查看待提交摘要”。');
    changed();
    return;
  }
  lock(true);
  try {
    const result = await publish(api, baseline, data, pending, status);
    baseline = result.reconciledAhead ? null : result;
    baseData = structuredClone(data);
    pending.clear();
    changed();
    clearToken();
    status(`提交成功：${result.head}。Token 已自动从页面内存清除；请等待 GitHub Actions 完成 Pages 部署，并在本地执行 git pull --ff-only 同步。${result.reconciledAhead ? '（提示：分支同时有其他新提交，下次发布前请重新读取远端资料。）' : ''}`);
  } catch (e) {
    if (e?.status === 401) clearToken();
    status(e.message);
  } finally {
    lock(false);
  }
};

loadLocal();
