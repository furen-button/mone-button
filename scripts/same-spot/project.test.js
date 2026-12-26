import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { projectRoot } from '../create-video/config.js';
import { applyEdit, listProjects, readProject } from './project.js';

const project = {
  title: 't', work: 'w', output: 'o', colors: { 甲: '000000', 乙: '111111' }, bgm: { 曲: { fast: 'f', slow: 's' } },
  clips: Object.fromEntries(['a', 'b', 'c'].map((key) => [key, { who: '甲', video: 'v', from: 0, face: [0, 0, 400], game: [0, 0, 100, 100], death: 5 }])),
  scenes: [
    { id: 's1', type: 'trio', bgm: '曲', panes: ['a', 'b', 'c'].map((clip) => ({ clip, start: 1 })), tail: 1, caption: '', subs: [{ pane: null, from: 0, to: 1, text: 'あ' }] },
    { id: 's2', type: 'solo', bgm: '曲', clip: 'a', cuts: [[1, 4], [5, 6]], subs: [{ who: '乙', from: 1, to: 2, text: 'い\nう', style: 'big' }], label: '', zooms: [[1, 2]] },
  ],
};
const edit = (change) => { const body = structuredClone({ clips: project.clips, scenes: project.scenes }); change(body); return applyEdit(project, body); };

test('直していない設定は、同梱の物もそのまま返る', () => {
  assert.deepEqual(edit(() => {}), project);
  for (const name of listProjects()) {
    const real = readProject(name);
    assert.deepEqual(applyEdit(real, { clips: real.clips, scenes: real.scenes }), real, name);
  }
});

test('字幕の命令・重なり・画面の外・止め絵より後ろの始まりは断る', () => {
  const bad = [
    (b) => { b.scenes[0].subs[0].text = '{\\b1}'; },
    (b) => { b.scenes[1].cuts = [[1, 4], [3, 6]]; },
    (b) => { b.scenes[1].cuts = [[4, 1]]; },
    (b) => { b.scenes[1].clip = 'constructor'; },
    (b) => { b.scenes[1].subs[0].who = '丙'; },
    (b) => { b.clips.a.face = [1700, 0, 400]; },
    (b) => { b.scenes[0].panes[0].start = 5; },
    (b) => { b.scenes[1].id = 's1'; },
    (b) => { b.scenes.shift(); },
    (b) => { b.scenes[1].shouts = [{ from: 1, to: 2, kind: 'x' }]; },
    (b) => { b.scenes[1].replay = 'zz'; },
    (b) => { b.clips.a.spot = [10, 2000]; },
    (b) => { b.clips.a.cause = '{x}'; },
  ];
  bad.forEach((change, i) => assert.throws(() => edit(change), { status: 400 }, `例 ${i}`));
});

test('画面から直せない項目は受け取らない', () => {
  const next = edit((b) => { b.clips.a.video = 'x'; b.clips.a.death = 4.12345; b.work = '/etc'; b.scenes[0].file = 'x'; });
  assert.deepEqual([next.clips.a.video, next.clips.a.death, next.work, next.scenes[0].file], ['v', 4.123, 'w', undefined]);
});

test('大声の演出・小窓・やられた場所・原因を直せる', () => {
  const next = edit((b) => { Object.assign(b.scenes[1], { shouts: [{ from: 1, to: 2, kind: 'face' }], replay: '', replayLabel: 'x' }); b.scenes[1].subs[0].style = 'yell'; b.scenes[0].subs[0] = { pane: 0, from: 1, to: 2, text: 'あ', style: 'yell' }; Object.assign(b.clips.a, { spot: [10.4, 20], cause: 'トゲ', miss: '落下！', ring: 100 }); });
  assert.deepEqual([next.scenes[1].shouts, next.scenes[1].replay, next.scenes[1].replayLabel, next.scenes[1].subs[0].style, next.scenes[0].subs[0].style], [[{ from: 1, to: 2, kind: 'face' }], '', 'x', 'yell', 'yell']);
  assert.deepEqual([next.clips.a.spot, next.clips.a.cause, next.clips.a.miss, next.clips.a.ring], [[10, 20], 'トゲ', '落下！', 100]);
});

test('同梱の設定の曲名は、書き出しが読むフォルダの形になっている', () => {
  for (const name of listProjects()) {
    const real = readProject(name);
    assert.ok(real.work.startsWith('cache/') && real.output.startsWith('output/'), name);
    const dir = path.join(projectRoot, 'assets/create-video/bgm');
    if (fs.existsSync(dir)) Object.values(real.bgm).flatMap((x) => [x.fast, x.slow]).forEach((file) => assert.ok(fs.existsSync(path.join(dir, file)), file));
  }
});
