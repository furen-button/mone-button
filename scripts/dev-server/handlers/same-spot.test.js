import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projectTag } from '../../same-spot/project.js';
import { matchRoute } from './index.js';
import { createSameSpotRoutes } from './same-spot.js';

const project = {
  title: 't', work: 'cache/same-spot-test-none', output: 'output/same-spot-test-none/a.mp4', colors: { 甲: '000000' }, bgm: { 曲: {} },
  clips: Object.fromEntries(['a', 'b', 'c'].map((key) => [key, { who: '甲', video: 'v', from: 0, face: [0, 0, 400], game: [0, 0, 9, 9], death: 5 }])),
  scenes: [{ id: 's1', type: 'trio', bgm: '曲', panes: ['a', 'b', 'c'].map((clip) => ({ clip, start: 1 })), tail: 1, caption: '', subs: [] }],
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'same-spot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'test.json');
  fs.writeFileSync(file, JSON.stringify(project));
  const routes = createSameSpotRoutes({ projects: dir, keys: async () => ({ scenes: [] }) });
  const call = async (method, url, body) => {
    const match = matchRoute(routes, method, url);
    return match ? match.route.handler({ headers: {}, body }, match.params) : null;
  };
  return { call, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('保存は印が合うときだけ書き、おかしな値は何も書かない', async (t) => {
  const { call, read } = setup(t);
  const body = { clips: { ...project.clips, a: { ...project.clips.a, death: 4.5 } }, scenes: project.scenes, tag: projectTag(project) };
  await assert.rejects(call('POST', '/same-spot/test/save', { ...body, scenes: [] }), { status: 400 });
  assert.deepEqual(read(), project);
  const ok = await call('POST', '/same-spot/test/save', body);
  assert.equal(ok.status, 200);
  assert.equal(read().clips.a.death, 4.5);
  assert.equal(ok.json.tag, projectTag(read()));
  assert.equal((await call('POST', '/same-spot/test/save', body)).status, 409);
});

test('軽い映像が無ければ作り方を出し、知らない名前や場面は断る', async (t) => {
  const { call } = setup(t);
  assert.equal((await call('GET', '/same-spot/test/review')).status, 409);
  assert.equal((await call('GET', '/same-spot/nothing/review')).status, 404);
  assert.equal((await call('POST', '/same-spot/test/render', { scene: 9 })).status, 400);
  assert.equal(await call('GET', '/same-spot/test/proxy/..%2Fa.mp4'), null);
  assert.deepEqual((await call('GET', '/same-spot/projects')).json, { projects: ['test'] });
});
