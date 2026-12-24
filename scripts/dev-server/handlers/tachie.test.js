import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { reviewKey } from '../../tachie-short/index.js';
import { projectTag } from '../../tachie-short/project.js';
import { matchRoute } from './index.js';
import { createTachieRoutes } from './tachie.js';

const project = {
  title: 'あ</script>', videoId: 'aaaaaaaaaaa', start: 1, duration: 3, images: { a: { file: 'a', face: [0, 0] } },
  telops: [{ from: 0, to: 1, speak: 0.5, lines: ['ab'] }], scenes: [{ at: 0, image: 'a', bg: 'pink' }], sounds: [],
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tachie-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'test.json');
  fs.writeFileSync(file, JSON.stringify(project));
  const routes = createTachieRoutes({ projects: dir, workDir: () => dir });
  const call = async (method, url, body) => {
    const match = matchRoute(routes, method, url);
    return match ? match.route.handler({ headers: {}, body }, match.params) : null;
  };
  return { dir, call, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('保存は印が合うときだけ書き、おかしな時刻は何も書かない', async (t) => {
  const { call, read } = setup(t);
  const body = { telops: [{ from: 0, to: 1, lines: ['ab'], chars: [0, 0.4] }], scenes: project.scenes, sounds: [], tag: projectTag(project) };
  await assert.rejects(call('POST', '/tachie/test/save', { ...body, telops: [{ ...body.telops[0], to: 9 }] }), { status: 400 });
  assert.deepEqual(read(), project);
  const ok = await call('POST', '/tachie/test/save', body);
  assert.equal(ok.status, 200);
  assert.deepEqual(read().telops[0].chars, [0, 0.4]);
  assert.equal(ok.json.tag, projectTag(read()));
  assert.equal((await call('POST', '/tachie/test/save', body)).status, 409);
});

test('素材が無い・区間が違うときは作り方を出し、決めたファイル以外は返さない', async (t) => {
  const { dir, call } = setup(t);
  assert.equal((await call('GET', '/tachie/test/review')).status, 409);
  fs.mkdirSync(path.join(dir, 'review'));
  fs.writeFileSync(path.join(dir, 'review/review.json'), JSON.stringify({ key: reviewKey(project), masterDb: 0, words: null }));
  const page = await call('GET', '/tachie/test/review');
  assert.equal(page.status, 200);
  let html = '';
  for await (const chunk of page.stream) html += chunk;
  assert.doesNotMatch(html, /あ<\/script>/u);
  assert.equal((await call('GET', '/tachie/index.js')).status, 404);
  assert.equal(await call('GET', '/tachie/../x/review'), null);
});
