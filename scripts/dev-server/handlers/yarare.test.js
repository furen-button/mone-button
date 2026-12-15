import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { matchRoute } from './index.js';
import { createYarareRoutes, listProjects } from './yarare.js';

const routes = createYarareRoutes();
const call = (method, url, { body, headers = {} } = {}) => {
  const m = matchRoute(routes, method, url);
  assert.ok(m, `経路がある: ${method} ${url}`);
  return m.route.handler({ method, path: url, query: new URLSearchParams(), body, headers, signal: new AbortController().signal }, m.params);
};

test('確認ページを作れるのは設定と選択の両方があるプロジェクトだけ', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-projects-'));
  for (const f of ['a.json', 'a.selection.json', 'b.json', 'c.selection.json']) {
    fs.writeFileSync(path.join(dir, f), '{}');
  }
  assert.deepEqual(listProjects(dir), ['a']);
});

test('プロジェクト名とメディア名は決まった字だけを受ける', async () => {
  assert.equal(matchRoute(routes, 'GET', '/yarare/../x/review'), null);
  const project = listProjects()[0];
  if (!project) {
    return;
  }
  assert.equal((await call('GET', `/yarare/${project}/media/x.txt`)).status, 400);
  assert.equal((await call('GET', `/yarare/${project}/media/..x.mp4`)).status, 404);
});

test('保存は読めない行があれば 400 で何も書かない', async () => {
  const project = listProjects()[0];
  if (!project) {
    return;
  }
  const file = path.join('scripts/yarare/projects', `${project}.selection.json`);
  const before = fs.readFileSync(file, 'utf8');
  const res = await call('POST', `/yarare/${project}/apply`, { body: { text: 'serif x "a"\nこれは読めない' } });
  assert.equal(res.status, 400);
  assert.equal(res.json.ok, false);
  assert.ok(res.json.errors.some((e) => e.includes('読めない行')));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal((await call('POST', `/yarare/${project}/apply`, { body: {} })).status, 400);
});

test('選択の無いプロジェクトは 404', async () => {
  await assert.rejects(call('GET', '/yarare/no-such-project/review'), (e) => e.status === 404);
});
