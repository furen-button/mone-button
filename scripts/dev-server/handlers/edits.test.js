import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULTS } from '../../create-video/config.js';
import { editTag } from '../../clip-edits/page.js';
import { createEditsRoutes } from './edits.js';
import { matchRoute } from './index.js';

const base = '2024-01-01-aaaaaaaaaaa-000010-000020';
const preset = 'config-test.json';

function setup(t, edits = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edits-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const editsFile = path.join(dir, 'edits.json');
  fs.writeFileSync(editsFile, JSON.stringify(edits));
  const clip = { base, videoId: 'aaaaaaaaaaa', startTime: 10, endTime: 20, meta: {}, data: { serif: '天才 </script>' } };
  const load = () => ({ preset, slug: 'test', config: DEFAULTS, clips: [clip], edits: JSON.parse(fs.readFileSync(editsFile, 'utf8')), editsFile, cacheDir: dir });
  const rendered = [];
  const routes = createEditsRoutes({ load, render: async (...args) => rendered.push(args) });
  const call = async (method, url, body) => {
    const match = matchRoute(routes, method, url);
    return match ? match.route.handler({ headers: {}, body }, match.params) : null;
  };
  return { call, rendered, read: () => JSON.parse(fs.readFileSync(editsFile, 'utf8')) };
}

test('保存は印が合うときだけ書き、間違った編集は何も書かない', async (t) => {
  const { call, read } = setup(t);
  const edit = { note: 'a', subs: [{ start: 0, end: 1, text: 'あ' }] };
  const ok = await call('POST', `/edits/${preset}/save`, { base, edit, tag: editTag(undefined) });
  assert.equal(ok.status, 200);
  assert.deepEqual(read()[base], edit);
  assert.equal((await call('POST', `/edits/${preset}/save`, { base, edit: {}, tag: editTag(undefined) })).status, 409);
  await assert.rejects(call('POST', `/edits/${preset}/save`, { base, edit: { fx: [{ type: 'x' }] }, tag: ok.json.tag }), /fx\[0\]/u);
  assert.deepEqual(read()[base], edit);
});

test('選択に無いクリップは保存も描画もしない', async (t) => {
  const { call, rendered } = setup(t);
  assert.equal((await call('POST', `/edits/${preset}/save`, { base: 'x', edit: {} })).status, 404);
  assert.equal((await call('POST', `/edits/${preset}/render`, { base: 'x' })).status, 404);
  assert.deepEqual(rendered, []);
  assert.equal((await call('POST', `/edits/${preset}/render`, { base })).status, 200);
  assert.deepEqual(rendered, [[preset, base]]);
});

test('ページの埋め込みデータは </script> で切れず、効果音は一覧の名前だけ返す', async (t) => {
  const { call } = setup(t);
  const page = await call('GET', `/edits/${preset}/review`);
  let html = '';
  for await (const chunk of page.stream) html += chunk;
  assert.doesNotMatch(html, /天才 <\/script>/u);
  assert.equal((await call('GET', `/edits/se/${encodeURIComponent('../x.mp3')}`)).status, 404);
  assert.equal(await call('GET', '/edits/config-../x.json/review'), null);
});
