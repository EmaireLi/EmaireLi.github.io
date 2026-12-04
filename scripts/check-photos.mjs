import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { emptyData, validateData, visiblePhotos, summarizeChanges } from '../photos/model.mjs';
import { createClient, loadRemote, publish } from '../photos/admin/github.mjs';
import { validateSettings, defaults, extractOpticalExif } from '../photos/admin/images.mjs';
const photo = id => ({ id, albumId: 'a', title: '中文 <script>', description: '', thumb: `assets/photos/${id}/thumb.jpg`, view: `assets/photos/${id}/view.jpg`, width: 2400, height: 1600 });
const data = { schemaVersion: 1, albums: [{ id: 'a', name: '旅行' }], photos: [photo('p1'), photo('p2')] };
const baseline = { head: 'old', data: emptyData() };
function mock({ heads = ['old', 'old'], patchError = false, compareStatus = '' } = {}) {
  const calls = []; let reads = 0;
  const api = async (path, method = 'GET', body) => {
    calls.push({ path, method, body });
    if (path.startsWith('/git/ref/')) return { object: { sha: heads[Math.min(reads++, heads.length - 1)] } };
    if (path.startsWith('/compare/')) { if (!compareStatus) throw new Error('compare failed'); return { status: compareStatus }; }
    if (path === '/git/commits/old') return { tree: { sha: 'base-tree' } };
    if (path === '/git/blobs') return { sha: 'blob' };
    if (path === '/git/trees') return { sha: 'tree' };
    if (path === '/git/commits') return { sha: 'new' };
    if (path.startsWith('/git/refs/')) { if (patchError) throw new Error('network'); return {}; }
    throw new Error(`unexpected ${path}`);
  };
  return { api, calls };
}
const pending = () => new Map(data.photos.flatMap(p => [p.thumb, p.view]).map(p => [p, new Blob(['jpeg'])]));
test('schema, safe local paths, albums and stable ordering', () => {
  validateData(data); assert.deepEqual(visiblePhotos(data, 'a'), data.photos); assert.equal(visiblePhotos(data, 'missing').length, 0);
  for (const mutate of [d => d.photos[0].thumb = '../secret', d => d.photos[0].albumId = 'bad', d => d.photos[0].originalUrl = 'javascript:alert(1)', d => d.photos.push(d.photos[0]), d => d.photos[0].width = -1]) { const d = structuredClone(data); mutate(d); assert.throws(() => validateData(d)); }
  const reversed = structuredClone(data); reversed.photos.reverse(); assert(summarizeChanges(data, reversed).includes('调整照片顺序'));
  validateSettings(defaults); assert.throws(() => validateSettings({ ...defaults, viewEdge: 100000 }));
});
test('one commit/ref update for multiple images; no unrelated tree edits', async () => {
  const { api, calls } = mock(); const result = await publish(api, baseline, data, pending());
  assert.equal(result.head, 'new'); assert.equal(calls.filter(x => x.path === '/git/commits').length, 1);
  const updates = calls.filter(x => x.method === 'PATCH'); assert.equal(updates.length, 1); assert.equal(updates[0].body.force, false);
  const tree = calls.find(x => x.path === '/git/trees').body; assert.equal(tree.base_tree, 'base-tree'); assert.equal(tree.tree.length, 5);
  assert(tree.tree.every(x => x.path === 'photos/data.json' || x.path.startsWith('assets/photos/')));
});
test('remote changes before upload or during upload never update ref', async () => {
  for (const heads of [['other'], ['old', 'other']]) { const { api, calls } = mock({ heads }); await assert.rejects(publish(api, baseline, data, pending()), /远端分支已有变化/); assert(!calls.some(x => x.method === 'PATCH')); }
});
test('missing blobs rejected; removed files deleted atomically', async () => {
  await assert.rejects(publish(mock().api, baseline, data, new Map()), /缺少展示图/);
  const { api, calls } = mock(); await publish(api, { head: 'old', data }, emptyData(), new Map());
  assert.equal(calls.find(x => x.path === '/git/trees').body.tree.filter(x => x.sha === null).length, 4);
});
test('lost PATCH response reconciled only when exact commit is head or ahead on main', async () => {
  assert.equal((await publish(mock({ heads: ['old', 'old', 'new'], patchError: true }).api, baseline, data, pending())).head, 'new');
  const aheadResult = await publish(mock({ heads: ['old', 'old', 'other'], patchError: true, compareStatus: 'ahead' }).api, baseline, data, pending());
  assert.equal(aheadResult.head, 'other');
  assert.equal(aheadResult.reconciledAhead, true);
  await assert.rejects(publish(mock({ heads: ['old', 'old', 'other'], patchError: true, compareStatus: 'diverged' }).api, baseline, data, pending()), /核对提交/);
  await assert.rejects(publish(mock({ patchError: true }).api, baseline, data, pending()), /核对提交/);
  const m = mock({ patchError: true }); let reads = 0;
  await assert.rejects(publish(async (...args) => { if (args[0].startsWith('/git/ref/') && ++reads === 3) throw new Error(); return m.api(...args); }, baseline, data, pending()), /结果暂时无法确认/);
});
test('failed blob upload cannot commit or move branch', async () => {
  const { api, calls } = mock(); await assert.rejects(publish((...args) => args[0] === '/git/blobs' ? Promise.reject(new Error('network')) : api(...args), baseline, data, pending()));
  assert(!calls.some(x => x.method === 'PATCH' || x.path === '/git/commits'));
});
test('API classifies rate limits, permissions, network; never exposes response bodies', async () => {
  for (const [status, headers, pattern] of [[429, { 'retry-after': '30' }, /限流.*30/], [403, { 'x-ratelimit-remaining': '0' }, /限流/], [401, {}, /Token 无效/], [422, {}, /拒绝更新/]]) {
    const api = createClient(() => 'test-only', async () => new Response('SECRET_RESPONSE', { status, headers }));
    await assert.rejects(api('/git/blobs'), err => {
      assert.match(err.message, pattern);
      assert.equal(err.status, status);
      return true;
    });
  }
  await assert.rejects(createClient(() => 'test', async () => { throw new Error('SECRET'); })('/git/blobs'), /网络连接失败/);
  let called = false; await assert.rejects(createClient(() => '', async () => { called = true; })('/git/blobs')); assert.equal(called, false);
});
test('remote JSON read uses immutable commit and decodes Chinese', async () => {
  const paths = []; const remote = await loadRemote(async path => { paths.push(path); return path.startsWith('/git/ref/') ? { object: { sha: 'exact' } } : { encoding: 'base64', content: Buffer.from(JSON.stringify(data)).toString('base64') }; });
  assert.equal(remote.data.albums[0].name, '旅行'); assert(paths[1].endsWith('?ref=exact'));
});
test('no persistence or third party scripts in admin; deployed files included', () => {
  for (const file of ['photos/admin/admin.mjs', 'photos/admin/github.mjs', 'photos/admin/images.mjs']) {
    const source = fs.readFileSync(file, 'utf8'); assert(!/localStorage|sessionStorage|indexedDB|document\.cookie|console\./.test(source));
  }
  const html = fs.readFileSync('photos/admin/index.html', 'utf8'); assert(html.includes('Content-Security-Policy')); assert(html.includes('data-1p-ignore')); assert(!/<script[^>]+src="https?:/.test(html));
  assert(fs.readFileSync('.github/workflows/deploy.yml', 'utf8').includes('projects photos scripts'));
  assert(fs.readFileSync('.gitignore', 'utf8').split('\n').includes('/assets/local-image/'));
  assert(fs.readFileSync('.github/workflows/deploy.yml', 'utf8').includes("--exclude='/local-image/'"));
  validateData(JSON.parse(fs.readFileSync('photos/data.json', 'utf8')));
});

function opticalJpeg(littleEndian, exposure = [1, 640]) {
  const tiff = Buffer.alloc(1024);
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const short = (at, value) => view.setUint16(at, value, littleEndian);
  const long = (at, value) => view.setUint32(at, value, littleEndian);
  tiff.write(littleEndian ? 'II' : 'MM');
  short(2, 42);
  long(4, 8);

  // Allocate three disjoint IFD tables; larger values follow the last table.
  const exif = 8 + 2 + 4 * 12 + 4;
  const gps = exif + 2 + 8 * 12 + 4;
  let tail = gps + 2 + 2 * 12 + 4;
  function directory(offset, entries) {
    short(offset, entries.length);
    entries.forEach(([tag, type, value], i) => {
      const entry = offset + 2 + i * 12;
      short(entry, tag);
      short(entry + 2, type);
      if (type === 2) {
        const bytes = Buffer.from(value + '\0', 'ascii');
        long(entry + 4, bytes.length);
        if (bytes.length <= 4) bytes.copy(tiff, entry + 8);
        else {
          long(entry + 8, tail);
          bytes.copy(tiff, tail);
          tail += bytes.length + bytes.length % 2;
        }
      } else if (type === 5) {
        long(entry + 4, value.length / 2);
        long(entry + 8, tail);
        for (const n of value) { long(tail, n); tail += 4; }
      } else {
        long(entry + 4, 1);
        if (type === 3) short(entry + 8, value);
        else long(entry + 8, value);
      }
    });
  }
  directory(8, [
    [0x010f, 2, 'Panasonic'], [0x0110, 2, 'Panasonic DC-S5M2'],
    [0x8769, 4, exif], [0x8825, 4, gps],
  ]);
  directory(exif, [
    [0x829a, 5, exposure], [0x829d, 5, [18, 10]], [0x8827, 3, 100],
    [0x9003, 2, '2026:10:19 23:42:57'], [0x920a, 5, [50, 1]],
    [0x927c, 2, 'PRIVATE-MAKER-NOTE'], [0xa431, 2, 'PRIVATE-SERIAL'], [0xa434, 2, 'LUMIX S 50'],
  ]);
  directory(gps, [[1, 2, 'N'], [2, 5, [30, 1, 39, 1, 314159, 10000]]]);
  const marker = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(2 + 6 + tail, 4);
  return Buffer.concat([marker, Buffer.from('Exif\0\0'), tiff.subarray(0, tail), Buffer.from([0xff, 0xd9])]);
}

for (const [byteOrder, little] of [['II', true], ['MM', false]]) {
  test('optical EXIF ' + byteOrder + ': camera, lens, exposure and month only', async () => {
    const jpeg = opticalJpeg(little);
    const input = little ? jpeg : Uint8Array.from(jpeg).buffer;
    const label = await extractOpticalExif(input);
    const parts = label.split(' · ');
    assert.match(parts.shift(), /^(Panasonic|LUMIX) DC-S5M2$/);
    assert.deepEqual(parts.sort(), ['50mm', 'f/1.8', '1/640s', 'ISO 100', 'LUMIX S 50', '2026.10'].sort());
    assert.match(await extractOpticalExif(new Blob([opticalJpeg(little, [3, 2])])), / · 1\.5s · /);
  });
}
test('file metadata reads one bounded slice and skips private offsets', async () => {
  const jpeg = opticalJpeg(true);
  const expected = await extractOpticalExif(jpeg);
  // Poison the GPS, MakerNote and serial payload offsets while keeping the optical data valid.
  const ifd0 = 12 + 8;
  const optical = 12 + jpeg.readUInt32LE(ifd0 + 2 + 2 * 12 + 8);
  for (const [directory, entry] of [[ifd0, 3], [optical, 5], [optical, 6]]) {
    jpeg.writeUInt32LE(0xffffffff, directory + 2 + entry * 12 + 8);
  }
  const calls = [];
  const file = { slice(start, end) {
    calls.push([start, end]);
    return new Blob([jpeg.subarray(start, end)]);
  } };
  assert.equal(await extractOpticalExif(file), expected);
  assert.deepEqual(calls, [[0, 131072]]);
});
test('EXIF skips missing metadata and safely rejects truncated or invalid directories', async () => {
  const jpeg = opticalJpeg(true);
  const corrupt = Buffer.from(jpeg);
  corrupt.writeUInt32LE(0xfffffff0, 12 + 4);
  for (const input of [new Uint8Array(), Uint8Array.of(0x89, 0x50, 0x4e, 0x47),
    Uint8Array.of(0xff, 0xd8, 0xff, 0xd9), jpeg.subarray(0, 28), corrupt]) {
    assert.equal(await extractOpticalExif(input), '');
  }
});
test('optional exhibition labels and internal stories validate without changing schema v1', () => {
  const check = extra => validateData({ ...data, photos: [{ ...photo('p1'), ...extra }] });
  for (const storyUrl of ['../posts/articles/川大.html', '../posts/xhs/日记.html', '../projects/yomii.html']) {
    check({ exif: 'ISO 100 · 胶片 .cube', storyUrl, storyTitle: '背后的故事' });
  }
  for (const extra of [
    { exif: '字'.repeat(241) }, { exif: 'a\nb' }, { exif: 'a\u0001b' }, { exif: 42 },
    { storyUrl: 'javascript:alert(1)' }, { storyUrl: 'https://evil.example' }, { storyUrl: '//evil.example' },
    { storyUrl: '../projects/../admin-guestbook.html' }, { storyUrl: '../projects/%2e%2e%2fadmin.html' },
    { storyUrl: '../posts/xhs/' + 'a'.repeat(300) + '.html' },
    { storyTitle: '缺少路径' }, { storyUrl: '../projects/yomii.html', storyTitle: 'a'.repeat(121) },
  ]) assert.throws(() => check(extra));
});
