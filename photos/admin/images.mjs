export const defaults = { thumbEdge: 960, viewEdge: 3200, thumbQuality: 0.86, viewQuality: 0.90 };
export const MAX_PENDING_BYTES = 100 * 1024 * 1024;
export function validateSettings(s) {
  if (!Number.isInteger(s.thumbEdge) || s.thumbEdge < 320 || s.thumbEdge > 1600 || !Number.isInteger(s.viewEdge) || s.viewEdge < 1600 || s.viewEdge > 4800 || s.thumbEdge > s.viewEdge ||
    ![s.thumbQuality, s.viewQuality].every(q => Number.isFinite(q) && q >= 0.6 && q <= 0.98)) throw new Error('压缩参数超出范围：缩略长边 320–1600、查看长边 1600–4800、JPEG 质量 0.60–0.98。');
}
const EXIF_SCAN_BYTES = 128 * 1024;

function readOpticalDirectory(tiff) {
  const order = tiff.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return '';
  const little = order === 0x4949;
  const short = offset => tiff.getUint16(offset, little);
  const long = offset => tiff.getUint32(offset, little);
  if (short(2) !== 42) return '';

  // Offsets are relative to this segment's TIFF header.
  function checkRange(offset, size) {
    if (offset < 8 || size > tiff.byteLength - offset) throw new RangeError('Invalid TIFF offset');
  }
  function directory(offset, visit) {
    checkRange(offset, 2);
    const count = short(offset);
    checkRange(offset + 2, count * 12 + 4);
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      visit(short(entry), entry);
    }
  }
  function ascii(entry, limit = 240) {
    if (short(entry + 2) !== 2) return '';
    const size = long(entry + 4);
    const offset = size <= 4 ? entry + 8 : long(entry + 8);
    checkRange(offset, size);
    let text = '';
    for (let i = 0; i < Math.min(size, limit); i++) {
      const code = tiff.getUint8(offset + i);
      if (!code) break;
      text += code >= 32 && code < 127 ? String.fromCharCode(code) : ' ';
    }
    return text.replace(/\s+/g, ' ').trim();
  }
  function rational(entry) {
    if (short(entry + 2) !== 5 || long(entry + 4) !== 1) return null;
    const offset = long(entry + 8);
    checkRange(offset, 8);
    const numerator = long(offset), denominator = long(offset + 4);
    return numerator && denominator ? [numerator, denominator] : null;
  }
  function decimal(value) {
    return String(Number(value.toFixed(3)));
  }
  function exposure([numerator, denominator]) {
    if (numerator >= denominator) return decimal(numerator / denominator) + 's';
    let a = numerator, b = denominator;
    while (b) [a, b] = [b, a % b];
    return `${numerator / a}/${denominator / a}s`;
  }

  let make = '', model = '', lens = '', focal = '', aperture = '', shutter = '', iso = '', month = '';
  let opticalOffset = 0;
  const primaryOffset = long(4);
  directory(primaryOffset, (tag, entry) => {
    if (tag === 0x010f) make = ascii(entry);
    if (tag === 0x0110) model = ascii(entry);
    if (tag === 0x8769 && short(entry + 2) === 4 && long(entry + 4) === 1) opticalOffset = long(entry + 8);
  });
  if (opticalOffset) {
    if (opticalOffset === primaryOffset) return '';
    directory(opticalOffset, (tag, entry) => {
      switch (tag) {
        case 0xa434:
          lens = ascii(entry);
          break;
        case 0x920a:
        case 0x829d:
        case 0x829a: {
          const pair = rational(entry);
          if (!pair) break;
          if (tag === 0x920a) focal = decimal(pair[0] / pair[1]) + 'mm';
          if (tag === 0x829d) aperture = 'f/' + decimal(pair[0] / pair[1]);
          if (tag === 0x829a) shutter = exposure(pair);
          break;
        }
        case 0x8827: {
          const count = long(entry + 4);
          if (short(entry + 2) !== 3 || !count) break;
          const offset = count <= 2 ? entry + 8 : long(entry + 8);
          checkRange(offset, count * 2);
          const speed = short(offset);
          if (speed) iso = 'ISO ' + speed;
          break;
        }
        case 0x9003: {
          const date = ascii(entry, 7);
          if (/^\d{4}:(?:0[1-9]|1[012])$/.test(date)) month = date.replace(':', '.');
          break;
        }
      }
    });
  }
  const camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : [make, model].filter(Boolean).join(' ');
  return [camera, lens, focal, aperture, shutter, iso, month].filter(Boolean).join(' · ').slice(0, 240).trim();
}

export async function extractOpticalExif(bufferOrFile) {
  try {
    let bytes;
    if (bufferOrFile instanceof Uint8Array) bytes = bufferOrFile.subarray(0, EXIF_SCAN_BYTES);
    else if (bufferOrFile instanceof ArrayBuffer) bytes = new Uint8Array(bufferOrFile, 0, Math.min(bufferOrFile.byteLength, EXIF_SCAN_BYTES));
    else bytes = new Uint8Array(await bufferOrFile.slice(0, EXIF_SCAN_BYTES).arrayBuffer());
    const jpeg = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (jpeg.getUint16(0) !== 0xffd8) return '';
    let offset = 2;
    while (offset + 1 < bytes.length) {
      if (bytes[offset++] !== 0xff) return '';
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || marker === 0x00) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = jpeg.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) return '';
      if (marker === 0xe1 && length >= 16 && jpeg.getUint32(offset + 2) === 0x45786966 && jpeg.getUint16(offset + 6) === 0) {
        const tiff = new DataView(bytes.buffer, bytes.byteOffset + offset + 8, length - 8);
        return readOpticalDirectory(tiff);
      }
      offset += length;
    }
  } catch {
    // Optional metadata must never prevent a valid image from being imported.
  }
  return '';
}

async function encode(source, edge, quality) {
  const scale = Math.min(1, edge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  try {
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('无法分配图像内存。');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('浏览器无法生成 JPEG。');
    return { blob, width, height };
  } finally { canvas.width = canvas.height = 1; }
}
export async function processPhoto(file, settings = defaults) {
  validateSettings(settings);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPEG、PNG 或 WebP；RAW/HEIC 请先在本地导出 JPEG。');
  if (file.size > 100 * 1024 * 1024) throw new Error('单张文件超过 100 MiB，请先在本地导出较小 JPEG。');
  if (!globalThis.createImageBitmap) throw new Error('当前浏览器不支持此图像处理方式，请使用新版 Chrome、Edge 或 Safari。');
  let bitmap;
  try {
    const exif = file.type === 'image/jpeg' ? await extractOpticalExif(file) : '';
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const thumb = await encode(bitmap, settings.thumbEdge, settings.thumbQuality);
    const view = await encode(bitmap, settings.viewEdge, settings.viewQuality);
    return { thumb, view, exif };
  } catch (error) {
    throw new Error(`图片处理失败，可能是格式不支持或解码内存不足。可减少批次或先在本地缩小后重试。${error.message === '浏览器无法生成 JPEG。' ? error.message : ''}`);
  } finally { bitmap?.close(); }
}
