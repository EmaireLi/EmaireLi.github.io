export const DATA_PATH = 'models/data.json';
export const emptyData = () => ({ schemaVersion: 1, categories: [], models: [] });

const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const thumbPattern = /^assets\/models\/[a-zA-Z0-9_-]{1,80}\/thumb\.jpg$/;
const localSplatPattern = /^assets\/models\/([a-zA-Z0-9_-]{1,80})\/scene\.(?:sog|compressed\.ply|ply|spz|gsaf)$/;
const localSettingsPattern = /^assets\/models\/([a-zA-Z0-9_-]{1,80})\/settings\.json$/;
const splatExtPattern = /\.(?:sog|compressed\.ply|ply|spz|gsaf)$/i;
const singleLineControlPattern = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
export const BACKDROPS = ['dark', 'gray', 'light'];

export function isExternalHttpsUrl(value, extRegex) {
  if (typeof value !== 'string' || value.length > 500 || value !== value.trim() || singleLineControlPattern.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname) return false;
    return extRegex ? extRegex.test(url.pathname) : true;
  } catch {
    return false;
  }
}

export function isValidSplatSource(value, id) {
  if (typeof value !== 'string' || !value) return false;
  const localMatch = localSplatPattern.exec(value);
  if (localMatch) return localMatch[1] === id;
  return isExternalHttpsUrl(value, splatExtPattern);
}

export function isValidSettingsSource(value, id) {
  if (typeof value !== 'string' || !value) return false;
  const localMatch = localSettingsPattern.exec(value);
  if (localMatch) return localMatch[1] === id;
  return isExternalHttpsUrl(value, /\.json$/i);
}

export function repoAssetPaths(data) {
  const paths = new Set();
  for (const m of data?.models || []) {
    if (typeof m.thumb === 'string' && m.thumb.startsWith('assets/models/')) paths.add(m.thumb);
    if (typeof m.splat === 'string' && m.splat.startsWith('assets/models/')) paths.add(m.splat);
    if (typeof m.settings === 'string' && m.settings.startsWith('assets/models/')) paths.add(m.settings);
  }
  return paths;
}

const optionalLimits = [
  ['subtitle', 160],
  ['scale', 60],
  ['maker', 100],
  ['craft', 120],
  ['splatMeta', 120],
];

export function validateData(data) {
  const fail = (reason = '') => {
    throw new Error(`模玩资料格式不正确${reason ? `（${reason}）` : ''}，请检查 data.json；未覆盖现有内容。`);
  };
  if (!data || data.schemaVersion !== 1 || !Array.isArray(data.categories) || !Array.isArray(data.models)) fail();

  const categories = new Set();
  const ids = new Set();
  const localPaths = new Set();

  for (const c of data.categories) {
    if (
      !c ||
      typeof c.id !== 'string' ||
      !idPattern.test(c.id) ||
      categories.has(c.id) ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      c.name.length > 100 ||
      singleLineControlPattern.test(c.name)
    ) {
      fail('分类字段无效');
    }
    categories.add(c.id);
  }

  for (const m of data.models) {
    if (
      !m ||
      typeof m.id !== 'string' ||
      !idPattern.test(m.id) ||
      ids.has(m.id) ||
      (m.categoryId !== '' && !categories.has(m.categoryId)) ||
      typeof m.title !== 'string' ||
      m.title.length > 200 ||
      singleLineControlPattern.test(m.title) ||
      typeof m.description !== 'string' ||
      m.description.length > 4000 ||
      !Number.isInteger(m.width) ||
      !Number.isInteger(m.height) ||
      m.width < 1 ||
      m.height < 1 ||
      m.width > 20000 ||
      m.height > 20000
    ) {
      fail('模型基础字段无效');
    }

    if (!thumbPattern.test(m.thumb) || m.thumb !== `assets/models/${m.id}/thumb.jpg` || localPaths.has(m.thumb)) {
      fail('封面路径不匹配');
    }
    localPaths.add(m.thumb);

    if (!isValidSplatSource(m.splat, m.id)) fail('3DGS 模型路径或后缀不合法');
    if (m.splat.startsWith('assets/models/')) {
      if (localPaths.has(m.splat)) fail('模型路径重复');
      localPaths.add(m.splat);
    }

    if ('settings' in m) {
      if (!isValidSettingsSource(m.settings, m.id)) fail('settings.json 路径不合法');
      if (m.settings.startsWith('assets/models/')) {
        if (localPaths.has(m.settings)) fail('配置路径重复');
        localPaths.add(m.settings);
      }
    }

    if ('splatBytes' in m && (!Number.isSafeInteger(m.splatBytes) || m.splatBytes < 0)) {
      fail('模型字节数无效');
    }

    if ('backdrop' in m && !BACKDROPS.includes(m.backdrop)) {
      fail('摄影棚底色选项无效');
    }

    for (const [key, maxLen] of optionalLimits) {
      if (key in m) {
        if (typeof m[key] !== 'string' || !m[key].trim() || m[key].length > maxLen || singleLineControlPattern.test(m[key])) {
          fail(`铭牌字段 ${key} 无效`);
        }
      }
    }

    ids.add(m.id);
  }

  return data;
}

export const visibleModels = (data, categoryId = '') =>
  (data?.models || []).filter(m => !categoryId || m.categoryId === categoryId);

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function splatFormatLabel(splatPath) {
  const clean = String(splatPath || '').split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.sog')) return 'SOG';
  if (clean.endsWith('.compressed.ply')) return 'C-PLY';
  if (clean.endsWith('.spz')) return 'SPZ';
  if (clean.endsWith('.gsaf')) return 'GSAF';
  if (clean.endsWith('.ply')) return 'PLY';
  return '3DGS';
}

export function summarizeChanges(before, after) {
  const lines = [];
  for (const [key, label] of [['categories', '分类'], ['models', '模玩']]) {
    const old = new Map(before[key].map(x => [x.id, x]));
    const next = new Map(after[key].map(x => [x.id, x]));
    for (const x of after[key]) {
      const name = x.name || x.title || x.id;
      if (!old.has(x.id)) lines.push(`新增${label}：${name}`);
      else if (JSON.stringify(old.get(x.id)) !== JSON.stringify(x)) lines.push(`修改${label}：${name}`);
    }
    for (const x of before[key]) {
      if (!next.has(x.id)) lines.push(`删除${label}：${x.name || x.title || x.id}`);
    }
    const sharedOld = before[key].filter(x => next.has(x.id)).map(x => x.id);
    const sharedNext = after[key].filter(x => old.has(x.id)).map(x => x.id);
    if (JSON.stringify(sharedOld) !== JSON.stringify(sharedNext)) lines.push(`调整${label}顺序`);
  }
  return lines;
}
