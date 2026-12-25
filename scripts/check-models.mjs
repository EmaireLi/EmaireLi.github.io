import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  emptyData,
  validateData,
  visibleModels,
  repoAssetPaths,
  summarizeChanges,
  formatBytes,
  splatFormatLabel,
} from '../models/model.mjs';
import { createClient, loadRemote, publish } from '../models/admin/github.mjs';
import {
  defaults,
  validateCoverSettings,
  normalizeSplatFilename,
  validateSplatFile,
  parseExperienceSettings,
  MAX_SINGLE_SPLAT_BYTES,
} from '../models/admin/assets.mjs';
import { defaultSettings } from '../assets/vendor/supersplat-viewer/settings.mjs';

const makeModel = (id, overrides = {}) => ({
  id,
  categoryId: 'cat-gunpla',
  title: 'RX-93 ν Gundam <script>',
  subtitle: '机动战士高达 逆袭的夏亚',
  scale: 'RG 1/144',
  maker: 'BANDAI SPIRITS',
  craft: '素组 · 水贴消光',
  splatMeta: '30k steps · 420k splats',
  description: '浮游炮骨架补色与消光保护漆。',
  thumb: `assets/models/${id}/thumb.jpg`,
  width: 1200,
  height: 900,
  splat: `assets/models/${id}/scene.sog`,
  splatBytes: 7340032,
  settings: `assets/models/${id}/settings.json`,
  backdrop: 'dark',
  ...overrides,
});

const sampleData = {
  schemaVersion: 1,
  categories: [{ id: 'cat-gunpla', name: '高达 · 拼装' }],
  models: [
    makeModel('m1'),
    makeModel('m2', {
      splat: 'https://cdn.example.com/models/m2/scene.compressed.ply',
      backdrop: 'gray',
    }),
  ],
};
delete sampleData.models[1].settings;

const baseline = { head: 'old', data: emptyData() };

function mockApi({ heads = ['old', 'old'], patchError = false, compareStatus = '' } = {}) {
  const calls = [];
  let reads = 0;
  const api = async (path, method = 'GET', body) => {
    calls.push({ path, method, body });
    if (path.startsWith('/git/ref/')) return { object: { sha: heads[Math.min(reads++, heads.length - 1)] } };
    if (path.startsWith('/compare/')) {
      if (!compareStatus) throw new Error('compare failed');
      return { status: compareStatus };
    }
    if (path === '/git/commits/old') return { tree: { sha: 'base-tree' } };
    if (path === '/git/blobs') return { sha: 'blob-sha' };
    if (path === '/git/trees') return { sha: 'tree-sha' };
    if (path === '/git/commits') return { sha: 'new-head' };
    if (path.startsWith('/git/refs/')) {
      if (patchError) throw new Error('network');
      return {};
    }
    throw new Error(`unexpected ${path}`);
  };
  return { api, calls };
}

const makePending = () =>
  new Map([...repoAssetPaths(sampleData)].map(p => [p, new Blob(['binary-payload'])]));

test('schema, nameplate fields, local/HTTPS splat paths, and ordering summary', () => {
  validateData(sampleData);
  assert.deepEqual(visibleModels(sampleData, 'cat-gunpla'), sampleData.models);
  assert.equal(visibleModels(sampleData, 'missing').length, 0);
  assert.equal(formatBytes(7340032), '7.0 MB');
  assert.equal(splatFormatLabel('assets/models/m1/scene.sog'), 'SOG');
  assert.equal(splatFormatLabel('https://cdn.example.com/a/scene.compressed.ply?v=1'), 'C-PLY');

  // External R2/HTTPS splat URLs must NOT be added to Git repoAssetPaths.
  const tracked = repoAssetPaths(sampleData);
  assert.deepEqual(
    [...tracked].sort(),
    [
      'assets/models/m1/scene.sog',
      'assets/models/m1/settings.json',
      'assets/models/m1/thumb.jpg',
      'assets/models/m2/thumb.jpg',
    ]
  );

  const invalidMutations = [
    d => { d.models[0].thumb = '../secret.jpg'; },
    d => { d.models[0].thumb = 'assets/models/m2/thumb.jpg'; },
    d => { d.models[0].categoryId = 'unknown'; },
    d => { d.models[0].splat = 'javascript:alert(1)'; },
    d => { d.models[0].splat = 'http://insecure.example.com/scene.sog'; },
    d => { d.models[0].splat = 'https://cdn.example.com/scene.exe'; },
    d => { d.models[0].splat = 'assets/models/m2/scene.sog'; },
    d => { d.models[0].settings = 'assets/models/m1/evil.json'; },
    d => { d.models[0].backdrop = 'neon'; },
    d => { d.models[0].scale = 'RG\n1/144'; },
    d => { d.models[0].splatBytes = -5; },
    d => { d.models.push(structuredClone(d.models[0])); },
  ];

  for (const mutate of invalidMutations) {
    const draft = structuredClone(sampleData);
    mutate(draft);
    assert.throws(() => validateData(draft));
  }

  const reordered = structuredClone(sampleData);
  reordered.models.reverse();
  assert(summarizeChanges(sampleData, reordered).includes('调整模玩顺序'));

  validateCoverSettings(defaults);
  assert.throws(() => validateCoverSettings({ ...defaults, thumbEdge: 99999 }));
});

test('splat extension normalization, size bounds, and SuperSplat settings.json validation', async () => {
  assert.equal(normalizeSplatFilename('NuGundam_30k.SOG'), 'scene.sog');
  assert.equal(normalizeSplatFilename('barbatos.compressed.ply'), 'scene.compressed.ply');
  assert.equal(normalizeSplatFilename('arisu.ply'), 'scene.ply');
  assert.throws(() => normalizeSplatFilename('archive.zip'), /不支持的 3D 模型后缀/);

  assert.equal(validateSplatFile({ name: 'rx93.sog', size: 8 * 1024 * 1024 }), 'scene.sog');
  assert.throws(
    () => validateSplatFile({ name: 'raw_30k.ply', size: MAX_SINGLE_SPLAT_BYTES + 1 }),
    /超过 95 MiB/
  );

  const validSettings = defaultSettings('object');
  validSettings.annotations.push({
    position: [0, 0.5, 0],
    title: '头部火神炮与天线',
    text: '天线锐化改造与荧光绿监视器补色',
    camera: {
      initial: {
        position: [0, 0.6, 0.8],
        target: [0, 0.5, 0],
        fov: 45,
      },
    },
  });
  const parsed = await parseExperienceSettings(JSON.stringify(validSettings));
  assert.equal(parsed.annotationCount, 1);
  assert(parsed.normalizedText.includes('头部火神炮与天线'));

  await assert.rejects(parseExperienceSettings('{bad json'), /不是合法的 JSON/);
  await assert.rejects(parseExperienceSettings(JSON.stringify({ version: 999 })), /校验未通过/);
});

test('single atomic Git commit for cover + .sog + settings.json; external HTTPS model untouched in tree', async () => {
  const { api, calls } = mockApi();
  const result = await publish(api, baseline, sampleData, makePending());
  assert.equal(result.head, 'new-head');
  assert.equal(calls.filter(x => x.path === '/git/commits').length, 1);
  const updates = calls.filter(x => x.method === 'PATCH');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].body.force, false);

  const tree = calls.find(x => x.path === '/git/trees').body;
  assert.equal(tree.base_tree, 'base-tree');
  // 4 repo assets + 1 models/data.json = 5 tree entries
  assert.equal(tree.tree.length, 5);
  assert(tree.tree.every(x => x.path === 'models/data.json' || x.path.startsWith('assets/models/')));
});

test('conflict guard before and during upload; atomic deletion; lost PATCH reconciliation', async () => {
  for (const heads of [['other'], ['old', 'other']]) {
    const { api, calls } = mockApi({ heads });
    await assert.rejects(publish(api, baseline, sampleData, makePending()), /远端分支已有变化/);
    assert(!calls.some(x => x.method === 'PATCH'));
  }

  await assert.rejects(publish(mockApi().api, baseline, sampleData, new Map()), /缺少待上传资源/);

  const delMock = mockApi();
  await publish(delMock.api, { head: 'old', data: sampleData }, emptyData(), new Map());
  assert.equal(
    delMock.calls.find(x => x.path === '/git/trees').body.tree.filter(x => x.sha === null).length,
    4
  );

  assert.equal(
    (await publish(mockApi({ heads: ['old', 'old', 'new-head'], patchError: true }).api, baseline, sampleData, makePending())).head,
    'new-head'
  );
  const ahead = await publish(
    mockApi({ heads: ['old', 'old', 'other-head'], patchError: true, compareStatus: 'ahead' }).api,
    baseline,
    sampleData,
    makePending()
  );
  assert.equal(ahead.head, 'other-head');
  assert.equal(ahead.reconciledAhead, true);
  await assert.rejects(
    publish(mockApi({ heads: ['old', 'old', 'other'], patchError: true, compareStatus: 'diverged' }).api, baseline, sampleData, makePending()),
    /核对提交/
  );
});

test('rate-limit / auth classification and UTF-8 remote JSON decoding', async () => {
  for (const [status, headers, pattern] of [
    [429, { 'retry-after': '15' }, /限流.*15/],
    [401, {}, /Token 无效/],
    [422, {}, /拒绝更新/],
  ]) {
    const api = createClient(() => 'tok', async () => new Response('SECRET_BODY', { status, headers }));
    await assert.rejects(api('/git/blobs'), err => {
      assert.match(err.message, pattern);
      assert(!err.message.includes('SECRET_BODY'));
      return true;
    });
  }

  const paths = [];
  const remote = await loadRemote(async p => {
    paths.push(p);
    return p.startsWith('/git/ref/')
      ? { object: { sha: 'commit-1' } }
      : { encoding: 'base64', content: Buffer.from(JSON.stringify(sampleData)).toString('base64') };
  });
  assert.equal(remote.data.categories[0].name, '高达 · 拼装');
  assert(paths[1].endsWith('?ref=commit-1'));
});

test('no persistence, no external scripts, self-hosted 3DGS vendor files, and build script integration', () => {
  for (const file of ['models/admin/admin.mjs', 'models/admin/github.mjs', 'models/admin/assets.mjs']) {
    const source = fs.readFileSync(file, 'utf8');
    assert(!/localStorage|sessionStorage|indexedDB|document\.cookie|console\./.test(source), `${file} must not persist or log secrets`);
  }
  const adminHtml = fs.readFileSync('models/admin/index.html', 'utf8');
  assert(adminHtml.includes('Content-Security-Policy'));
  assert(adminHtml.includes('data-1p-ignore'));
  assert(!/<script[^>]+src="https?:/i.test(adminHtml));

  const publicHtml = fs.readFileSync('models/index.html', 'utf8');
  assert(!/<script[^>]+src="https?:/i.test(publicHtml));

  for (const vendorFile of [
    'assets/vendor/supersplat-viewer/viewer.min.mjs',
    'assets/vendor/supersplat-viewer/settings.mjs',
    'assets/vendor/supersplat-viewer/gsaf-decoder.wasm',
    'assets/vendor/supersplat-viewer/zstd-decoder.wasm',
    'assets/vendor/supersplat-viewer/LICENSE',
  ]) {
    assert(fs.existsSync(vendorFile), `missing vendor file: ${vendorFile}`);
  }

  const buildScript = fs.readFileSync('scripts/build-site.sh', 'utf8');
  assert(/\bmodels\b/.test(buildScript), 'scripts/build-site.sh must sync models/');

  validateData(JSON.parse(fs.readFileSync('models/data.json', 'utf8')));
});
