import { validateSettings as validateSuperSplatSettings, importSettings } from '../../assets/vendor/supersplat-viewer/settings.mjs?v=20261225';

export const defaults = { thumbEdge: 1200, thumbQuality: 0.88 };
export const MAX_SINGLE_SPLAT_BYTES = 95 * 1024 * 1024;
export const MAX_SETTINGS_BYTES = 2 * 1024 * 1024;
export const MAX_PENDING_BYTES = 180 * 1024 * 1024;

export function validateCoverSettings(s) {
  if (
    !s ||
    !Number.isInteger(s.thumbEdge) ||
    s.thumbEdge < 480 ||
    s.thumbEdge > 2400 ||
    !Number.isFinite(s.thumbQuality) ||
    s.thumbQuality < 0.6 ||
    s.thumbQuality > 0.98
  ) {
    throw new Error('封面压缩参数超出范围：最长边 480–2400 px、JPEG 质量 0.60–0.98。');
  }
}

export function normalizeSplatFilename(rawName) {
  const lower = String(rawName || '').trim().toLowerCase();
  if (lower.endsWith('.compressed.ply')) return 'scene.compressed.ply';
  if (lower.endsWith('.sog')) return 'scene.sog';
  if (lower.endsWith('.spz')) return 'scene.spz';
  if (lower.endsWith('.gsaf')) return 'scene.gsaf';
  if (lower.endsWith('.ply')) return 'scene.ply';
  throw new Error('不支持的 3D 模型后缀。推荐使用 SuperSplat 导出的 .sog 或 .compressed.ply（也支持 .spz / .gsaf / .ply）。');
}

export function validateSplatFile(file) {
  if (!file || typeof file.name !== 'string') throw new Error('请选择有效的 3DGS 模型文件。');
  const targetName = normalizeSplatFilename(file.name);
  if (file.size <= 0) throw new Error('所选 3DGS 模型文件为空。');
  if (file.size > MAX_SINGLE_SPLAT_BYTES) {
    throw new Error('单个模型文件超过 95 MiB（接近 GitHub 100 MB 单文件硬限制）。请先用 SuperSplat 导出为 .sog（通常仅 3–15 MB），或改填外部 HTTPS 地址。');
  }
  return targetName;
}

export async function parseExperienceSettings(fileOrText) {
  let text;
  if (typeof fileOrText === 'string') {
    if (fileOrText.length > MAX_SETTINGS_BYTES) throw new Error('settings.json 体积超过 2 MiB 上限。');
    text = fileOrText;
  } else if (fileOrText && typeof fileOrText.text === 'function') {
    if (fileOrText.size <= 0) throw new Error('settings.json 文件为空。');
    if (fileOrText.size > MAX_SETTINGS_BYTES) throw new Error('settings.json 体积超过 2 MiB 上限。');
    text = await fileOrText.text();
  } else {
    throw new Error('无法读取 settings.json 内容。');
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('settings.json 不是合法的 JSON 文件。');
  }

  try {
    validateSuperSplatSettings(parsed);
    const migrated = importSettings(parsed);
    return {
      normalizedText: JSON.stringify(migrated, null, 2) + '\n',
      blob: new Blob([JSON.stringify(migrated, null, 2) + '\n'], { type: 'application/json' }),
      annotationCount: Array.isArray(migrated.annotations) ? migrated.annotations.length : 0,
    };
  } catch (err) {
    throw new Error(`settings.json 校验未通过：${err?.message || '字段不符合 SuperSplat 规范'}`);
  }
}

async function encodeJpeg(source, edge, quality) {
  const scale = Math.min(1, edge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法分配图像内存。');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('浏览器无法生成 JPEG。');
    return { blob, width, height };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function processCoverImage(file, settings = defaults) {
  validateCoverSettings(settings);
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('封面图请选择 JPEG、PNG 或 WebP 格式。');
  }
  if (file.size > 100 * 1024 * 1024) {
    throw new Error('单张封面原图超过 100 MiB，请先在本地缩小后重试。');
  }
  if (!globalThis.createImageBitmap) {
    throw new Error('当前浏览器不支持此图像处理方式，请使用新版 Chrome、Edge 或 Safari。');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return await encodeJpeg(bitmap, settings.thumbEdge, settings.thumbQuality);
  } catch (error) {
    throw new Error(`封面处理失败，可能是格式不支持或解码内存不足。${error.message === '浏览器无法生成 JPEG。' ? error.message : ''}`);
  } finally {
    bitmap?.close();
  }
}
