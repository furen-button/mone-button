import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { Script } from 'node:vm';
import { createVideoEditorPlugin } from '../../../plugins/vite-plugin-create-video.ts';
import { punchCacheKey } from '../../create-video/punch-fx.js';
import {
  buildPunchReview, effectivePunch, listPunchPresets, punchPartNeedsRebuild,
  punchReviewSource, readPunchPreset, savePunchOverrides,
} from '../../create-video/punch-review.js';
import { buildPunchReviewPage } from '../../create-video/punch-review-page.js';
import { matchRoute } from './index.js';
import { createPeaksReader, createPunchRoutes } from './punch.js';
import { pcmPeaks } from '../../yarare/review.js';

const PRESET = 'config-test.json';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mone-punch-review-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, data) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`);
    return file;
  };
  for (const [base, videoId, duration] of [['a', 'v1', 4], ['b', 'v1', 5], ['c', 'v2', 7], ['d', 'v3', 8]]) {
    write(`public/data/${base}.json`, {
      videoId, serif: `前半 ${base}のオチ`, trimming: { startTime: 10, endTime: 10 + duration, duration },
    });
    write(`public/videos/${base}.mp4`, '0123456789');
  }
  const raw = {
    select: { mode: 'files', files: ['d', 'b', 'a', 'c'], order: 'as-listed', exclude: ['b'] },
    effects: { zoom: { enabled: false }, punchFx: { enabled: true, overrides: { a: { punch: 2 }, d: { punch: 3 } } } },
    output: { name: 'output/shorts/テスト.mp4', split: { by: 'stream', minSec: 0 } },
    source: 'cache', transitions: { mode: 'all', duration: 0.5 }, cards: { enabled: false },
    memo: { value: 'そのまま保持' },
  };
  const file = write(`scripts/create-video/${PRESET}`, raw);
  const load = () => readPunchPreset(PRESET, root);
  const durationOf = (source) => ({ a: 4, b: 5, c: 7, d: 8 })[path.basename(source, '.mp4')];
  const routes = createPunchRoutes({ projectRoot: root, durationOf });
  return { root, write, raw, file, load, durationOf, routes };
}

async function call(routes, method, url, body, headers = {}) {
  const matched = matchRoute(routes, method, url);
  assert.ok(matched, `${method} ${url} の経路がある`);
  return matched.route.handler({
    method, path: url, query: new URLSearchParams(), body, headers, signal: new AbortController().signal,
  }, matched.params);
}

async function readBody(result) {
  const chunks = [];
  for await (const chunk of result.stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

test('プリセットは config-*.json かつ punchFx が明示的に有効なものだけ', (t) => {
  const f = fixture(t);
  for (const [name, data] of [
    ['config.json', f.raw], ['config-off.json', { effects: { punchFx: { enabled: false } } }],
    ['config-none.json', {}], ['other.json', f.raw], ['config-broken.json', '{'],
  ]) {
    f.write(`scripts/create-video/${name}`, data);
  }
  assert.deepEqual(listPunchPresets(f.root), [PRESET]);
  for (const name of ['config.json', '../config-test.json', 'config-a/b.json', 'config-a.JSON', 'config-..json', 'config-a.json%2f..']) {
    assert.throws(() => readPunchPreset(name, f.root), (error) => error.status === 400);
  }
  assert.throws(() => readPunchPreset('config-missing.json', f.root), (error) => error.status === 404);
});

test('保存は不正な base・秒数を全件検証し、1 件でも不正なら一切書かない', async (t) => {
  const f = fixture(t);
  const before = fs.readFileSync(f.file, 'utf8');
  for (const overrides of [
    { outside: { punch: 1 }, a: { punch: 1 } }, { b: { punch: 1 } },
    { '../a': { punch: 1 } }, JSON.parse('{"__proto__":{"punch":1}}'),
    { a: { punch: -0.01 } }, { a: { punch: 4 } }, { a: { punch: Infinity } },
    { a: { punch: NaN } }, { a: { punch: '1' } }, { a: { punch: 1, punchEnd: 0.5 } },
    { a: { punch: 1, punchEnd: Infinity } }, { a: { punch: 1, punchEnd: null } },
    { a: { punch: 1, other: true } }, { a: {} }, { a: [] }, { a: false },
  ]) {
    const result = savePunchOverrides(f.load(), { overrides }, f.durationOf);
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assert.ok(result.errors.length > 0);
    assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  }
  for (const body of [null, {}, { overrides: [] }, { overrides: null }, { overrides: {}, other: 1 }]) {
    const result = await call(f.routes, 'POST', `/punch/${PRESET}/save`, body);
    assert.equal(result.status, 400);
    assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  }
});

test('変更分を保存し、他の項目・既存キー順・2 スペースと末尾改行を保つ', async (t) => {
  const f = fixture(t);
  const expected = structuredClone(f.raw);
  expected.effects.punchFx.overrides.a = { punch: 0, punchEnd: 0 };
  expected.effects.punchFx.overrides.c = { punch: 6.99, punchEnd: 7.5 };
  const result = await call(f.routes, 'POST', `/punch/${PRESET}/save`, {
    overrides: { a: { punch: 0, punchEnd: 0 }, c: { punch: 6.99, punchEnd: 7.5 } },
  });
  assert.deepEqual(result, { status: 200, json: { ok: true, applied: 2, parts: [2, 3] } });
  assert.equal(fs.readFileSync(f.file, 'utf8'), `${JSON.stringify(expected, null, 2)}\n`);
  const before = fs.statSync(f.file).mtimeMs;
  assert.deepEqual(savePunchOverrides(f.load(), { overrides: { a: { punch: 0, punchEnd: 0 } } }, f.durationOf),
    { ok: true, applied: 0, parts: [] });
  assert.equal(fs.statSync(f.file).mtimeMs, before);
});

test('null で削除し、空になったら overrides 自体を消す。再削除は変更なし', (t) => {
  const f = fixture(t);
  assert.deepEqual(savePunchOverrides(f.load(), { overrides: { a: null } }, f.durationOf),
    { ok: true, applied: 1, parts: [2] });
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file)).effects.punchFx.overrides, { d: { punch: 3 } });
  assert.equal(savePunchOverrides(f.load(), { overrides: { d: null, c: null } }, f.durationOf).applied, 1);
  const expected = structuredClone(f.raw);
  delete expected.effects.punchFx.overrides;
  assert.equal(fs.readFileSync(f.file, 'utf8'), `${JSON.stringify(expected, null, 2)}\n`);
  assert.deepEqual(savePunchOverrides(f.load(), { overrides: { a: null } }, f.durationOf),
    { ok: true, applied: 0, parts: [] });
});

test('punchEnd の省略で推定へ戻せ、同じ base の演出設定は保持する', (t) => {
  const f = fixture(t);
  f.raw.effects.punchFx.overrides.a = { punch: 2, punchEnd: 3, focusY: 0.4, se: false };
  f.write(`scripts/create-video/${PRESET}`, f.raw);
  savePunchOverrides(f.load(), { overrides: { a: { punch: 1 } } }, f.durationOf);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file)).effects.punchFx.overrides.a,
    { punch: 1, focusY: 0.4, se: false });
});

test('ソースは createVideo と同じく cache 優先、無ければ public。選択外は配らない', (t) => {
  const f = fixture(t);
  const existing = path.join(f.root, 'public/videos/a.mp4');
  assert.equal(punchReviewSource(f.load(), 'a'), existing);
  const cached = f.write('cache/createVideo/v1/a.mp4', 'cached');
  assert.equal(punchReviewSource(f.load(), 'a'), cached);
  const ctx = f.load();
  ctx.config.source = 'existing';
  assert.equal(punchReviewSource(ctx, 'a'), existing);
  assert.equal(punchReviewSource(ctx, 'b'), null);
  assert.equal(punchReviewSource(ctx, '../a'), null);
});

test('保存時にソースが無ければ時刻の更新を拒否し、削除だけはできる', (t) => {
  const f = fixture(t);
  fs.rmSync(path.join(f.root, 'public/videos/a.mp4'));
  assert.equal(savePunchOverrides(f.load(), { overrides: { a: { punch: 1 } } }, f.durationOf).ok, false);
  assert.equal(savePunchOverrides(f.load(), { overrides: { a: null } }, f.durationOf).ok, true);
});

test('選択・除外・順番・split を本体と共有し、各パート内だけでトランジションを決める', (t) => {
  const f = fixture(t);
  const model = buildPunchReview(f.load(), f.durationOf);
  assert.deepEqual(model.parts.map((part) => part.rows.map((row) => row.base)), [['d'], ['a'], ['c']]);
  assert.deepEqual(model.parts.map((part) => part.duration), [8, 4, 7]);
  assert.equal(model.parts[1].output, 'output/shorts/テスト-02.mp4');
  assert.equal(model.parts[1].rows[0].transition.out, null);
  f.raw.output.split = { by: 'stream', minSec: 12, targetSec: 20, maxSec: 30 };
  f.write(`scripts/create-video/${PRESET}`, f.raw);
  const merged = buildPunchReview(f.load(), f.durationOf);
  assert.equal(merged.parts.length, 1);
  assert.equal(merged.parts[0].duration, 19);
  assert.equal(merged.parts[0].rows[0].transition.out.start, 7.75);
  assert.equal(merged.parts[0].rows[1].transition.in.end, 0.25);
  assert.equal(merged.parts[0].rows.at(-1).transition.out, null);
});

test('推定キャッシュは本体と同じキーのものだけを表示し、古いキーでは未推定にする', (t) => {
  const f = fixture(t);
  const ctx = f.load();
  const clip = ctx.clips.find((item) => item.base === 'a');
  const key = punchCacheKey({ clip, sourceMp4: punchReviewSource(ctx, 'a'), duration: 4 });
  const estimate = { key, punch: 2.1, punchEnd: 3.1, method: 'whisper:test' };
  f.write('cache/createVideo/punch/a.json', estimate);
  assert.deepEqual(buildPunchReview(ctx, f.durationOf).parts[1].rows[0].estimate, estimate);
  f.write('cache/createVideo/punch/a.json', { ...estimate, key: '古いキー' });
  assert.equal(buildPunchReview(ctx, f.durationOf).parts[1].rows[0].estimate, null);
  f.write('cache/createVideo/punch/a.json', estimate);
  clip.data.serif = '違うセリフ';
  assert.equal(buildPunchReview(ctx, f.durationOf).parts[1].rows[0].estimate, null);
});

test('render.json の時刻・base・クリップ数との相違で要作り直しを判定する', (t) => {
  const f = fixture(t);
  const ctx = f.load();
  const model = buildPunchReview(ctx, f.durationOf);
  const rows = model.parts[1].rows;
  const setting = model.setting;
  const event = effectivePunch(rows[0], setting);
  const manifest = { segments: [{ kind: 'clip', base: 'a', punchFx: { punch: event.punch, punchEnd: event.punchEnd } }] };
  assert.equal(punchPartNeedsRebuild(rows, manifest, setting), false);
  const output = path.join(f.root, model.parts[1].output);
  f.write(model.parts[1].output, '完成動画');
  f.write(path.relative(f.root, output.replace(/\.mp4$/u, '.render.json')), manifest);
  const part = buildPunchReview(ctx, f.durationOf).parts[1];
  assert.equal(part.rebuild, false);
  assert.ok(part.generatedAt);
  assert.equal(punchPartNeedsRebuild(rows, null, setting), true);
  assert.equal(punchPartNeedsRebuild(rows, { segments: [] }, setting), true);
  manifest.segments[0].punchFx.punch = 2.01;
  assert.equal(punchPartNeedsRebuild(rows, manifest, setting), true);
  manifest.segments[0].punchFx.punch = event.punch;
  manifest.segments[0].punchFx.punchEnd = 3;
  assert.equal(punchPartNeedsRebuild(rows, manifest, setting), true);
  manifest.segments[0].base = 'd';
  assert.equal(punchPartNeedsRebuild(rows, manifest, setting), true);
  manifest.segments[0] = { kind: 'clip', base: 'a', punchFx: {} };
  assert.equal(punchPartNeedsRebuild(rows, manifest, setting), true);
});

test('確認ページは毎回正本を反映し、入力をエスケープした有効なスクリプトを作る', async (t) => {
  const f = fixture(t);
  f.write('public/data/a.json', {
    videoId: 'v1', serif: '</script><script>危険な文字</script>', trimming: { startTime: 10, endTime: 14, duration: 4 },
  });
  const result = await call(f.routes, 'GET', `/punch/${PRESET}/review`);
  assert.equal(result.status, 200);
  const html = (await readBody(result)).toString();
  assert.ok(html.includes('data-base="a"'));
  assert.ok(html.includes('&lt;/script&gt;'));
  assert.ok(!html.includes('<script>危険な文字'));
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].at(-1)[1];
  assert.doesNotThrow(() => new Script(script));
  assert.ok(html.includes('document.body.dataset.ready'));
  assert.ok(html.includes('beforeunload'));
  savePunchOverrides(f.load(), { overrides: { a: { punch: 1.23 } } }, f.durationOf);
  const next = buildPunchReviewPage(buildPunchReview(f.load(), f.durationOf));
  assert.ok(next.includes('"override":{"punch":1.23}'));
});

test('media・SE は Range / HEAD に対応し、parts は指定した 2 ファイルだけを配る', async (t) => {
  const f = fixture(t);
  const url = `/punch/${PRESET}/media/a.mp4`;
  const full = await call(f.routes, 'GET', url);
  assert.equal(full.headers['Content-Type'], 'video/mp4');
  assert.equal((await readBody(full)).toString(), '0123456789');
  const range = await call(f.routes, 'GET', url, undefined, { range: 'bytes=2-5' });
  assert.equal(range.status, 206);
  assert.equal(range.headers['Content-Range'], 'bytes 2-5/10');
  assert.equal((await readBody(range)).toString(), '2345');
  const head = await call(f.routes, 'HEAD', url);
  assert.equal(head.length, 10);
  head.stream.destroy();
  assert.equal((await call(f.routes, 'GET', url, undefined, { range: 'bytes=50-' })).status, 416);
  assert.equal((await call(f.routes, 'GET', `/punch/${PRESET}/media/b.mp4`)).status, 404);
  f.write('assets/create-video/拍子木1.mp3', '拍子木');
  const se = await call(f.routes, 'GET', `/punch/se/${PRESET}`);
  assert.equal(se.headers['Content-Type'], 'audio/mpeg');
  assert.equal((await readBody(se)).toString(), '拍子木');
  for (const file of ['_canvas/util.js', 'focus-lines/draw.js']) {
    f.write(`parts/${file}`, 'パーツ');
    assert.equal((await readBody(await call(f.routes, 'GET', `/punch/parts/${file}`))).toString(), 'パーツ');
  }
  for (const file of ['_canvas/other.js', '../config.json', 'focus-lines/draw.js/../../config.json']) {
    assert.equal((await call(f.routes, 'GET', `/punch/parts/${file}`)).status, 404);
  }
  for (const preset of ['config.json', '../config-test.json', 'config-test.json%2f..', 'config-..json']) {
    for (const suffix of ['review', 'save', 'media/a.mp4']) {
      assert.equal(matchRoute(f.routes, suffix === 'save' ? 'POST' : 'GET', `/punch/${preset}/${suffix}`), null);
    }
    assert.equal(matchRoute(f.routes, 'GET', `/punch/se/${preset}`), null);
  }
});

test('波形は mtime・size ごとにキャッシュし、同時要求は 1 回だけ作る', async (t) => {
  const f = fixture(t);
  const source = path.join(f.root, 'public/videos/a.mp4');
  let count = 0;
  const peaksOf = createPeaksReader(f.root, async () => {
    count++;
    return Uint8Array.from([0, 127, 255]);
  });
  const [first, second] = await Promise.all([peaksOf(source), peaksOf(source)]);
  assert.equal(first, second);
  assert.equal(count, 1);
  assert.deepEqual([...fs.readFileSync(first)], [0, 127, 255]);
  assert.equal(await peaksOf(source), first);
  assert.equal(count, 1);
  fs.appendFileSync(source, 'x');
  const third = await peaksOf(source);
  assert.notEqual(third, first);
  const stat = fs.statSync(source);
  fs.utimesSync(source, stat.atime, new Date(stat.mtimeMs + 2000));
  assert.notEqual(await peaksOf(source), third);
  assert.equal(count, 3);
  const routes = createPunchRoutes({ projectRoot: f.root, durationOf: f.durationOf, peaksOf });
  const response = await call(routes, 'GET', `/punch/${PRESET}/media/a.peaks`);
  assert.equal(response.headers['Content-Type'], 'application/octet-stream');
  assert.deepEqual([...(await readBody(response))], [0, 127, 255]);
});

test('波形は 8kHz の符号付き PCM を 10ms ごとの最大振幅 0〜255 にする', () => {
  const pcm = Buffer.alloc(80 * 3 * 2);
  pcm.writeInt16LE(-16384, 80 * 2 + 10);
  pcm.writeInt16LE(-32768, 160 * 2 + 20);
  assert.deepEqual([...pcmPeaks(pcm, 8000)], [0, 128, 255]);
});

// Vite の実ミドルウェアへストリームを渡す。ソケットを開かず、ガードを迂回しないことを確かめる。
async function pluginRequest({ method = 'GET', target = '/__cv/punch/presets', remote = '127.0.0.1', headers = {}, body = '' } = {}) {
  let handle;
  const plugin = createVideoEditorPlugin();
  plugin.configureServer({ middlewares: { use: (prefix, fn) => { handle = fn; } } });
  const req = new PassThrough();
  req.method = method;
  req.url = target;
  req.headers = { host: 'localhost:5173', ...headers };
  req.socket = Object.assign(new EventEmitter(), { remoteAddress: remote });
  const chunks = [];
  const res = new Writable({ write: (chunk, encoding, callback) => { chunks.push(chunk); callback(); } });
  res.setHeader = () => undefined;
  const finished = new Promise((resolve, reject) => { res.once('finish', resolve); res.once('error', reject); });
  handle(req, res);
  req.end(body);
  await finished;
  return { status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString()) };
}

test('punch の経路も共通ガードを通り、ループバック・Origin・Sec-Fetch-Site・POST の型を検査する', async () => {
  const allowed = await pluginRequest({ headers: { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' } });
  assert.equal(allowed.status, 200);
  assert.ok(Array.isArray(allowed.json.presets));
  for (const options of [
    { remote: '192.168.1.2' }, { headers: { origin: 'http://evil.example' } },
    { headers: { 'sec-fetch-site': 'cross-site' } }, { headers: { 'sec-fetch-site': 'same-site' } },
    { method: 'POST', target: '/__cv/punch/config-test.json/save', headers: { origin: 'http://evil.example', 'content-type': 'application/json' } },
  ]) {
    assert.equal((await pluginRequest(options)).status, 403);
  }
  assert.equal((await pluginRequest({ method: 'POST', target: '/__cv/punch/config-test.json/save', headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await pluginRequest({ target: '/__cv/punch/config.json/review' })).status, 404);
});
