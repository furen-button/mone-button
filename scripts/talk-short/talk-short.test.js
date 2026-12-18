import test from 'node:test';
import assert from 'node:assert/strict';
import { englishSrt, layoutCuts, outputTime, planShort, soundCues } from './index.js';
import { buildAss } from './ass.js';

const cuts = layoutCuts('t', [{ from: 10, to: 12 }, { from: 15, to: 16.5 }]);

test('layoutCuts は出力の秒を積み上げ、重なりを止める', () => {
  assert.deepEqual(cuts.map((c) => [c.start, c.end]), [[0, 2], [2, 3.5]]);
  assert.throws(() => layoutCuts('t', [{ from: 10, to: 12 }, { from: 11, to: 13 }]), /重なって/);
  assert.throws(() => layoutCuts('t', [{ from: 10, to: 9 }]), /to が from より前/);
});

test('outputTime はカットの中を写し、詰めた所は前後のカットの端へ寄せる', () => {
  assert.equal(outputTime(cuts, 11), 1);
  assert.equal(outputTime(cuts, 15.5), 2.5);
  assert.equal(outputTime(cuts, 13, 'start'), 2);
  assert.equal(outputTime(cuts, 13, 'end'), 2);
  assert.equal(outputTime(cuts, 5, 'start'), 0);
  assert.equal(outputTime(cuts, 20, 'end'), 3.5);
});

test('planShort は詰めた所だけのセリフを落とし、効果音を時刻順に並べる', () => {
  const project = { views: { game: { x: 0.36, y: 0.5, zoom: 1 }, face: { x: 0.9, y: 0.5, zoom: 2 } }, se: { pop: {}, punch: {} } };
  const plan = planShort(project, {
    id: 't', title: 'x',
    cuts: [{ from: 10, to: 12 }, { from: 15, to: 16.5, se: 'punch' }],
    serifs: [{ from: 10.5, to: 11.5, text: 'a' }, { from: 13, to: 14, text: '消える' }],
    comments: [{ from: 10, to: 15.5, text: 'c' }],
    impacts: [{ from: 15.2, to: 16, text: 'i', se: 'pop' }],
    chat: [{ at: 15.1, text: 'w' }],
  });
  assert.deepEqual(plan.serifs.map((s) => s.text), ['a']);
  assert.deepEqual(plan.comments[0], { from: 0, to: 2.5, text: 'c' });
  assert.equal(plan.chat[0].at, 2.1);
  assert.deepEqual(soundCues(plan), [{ key: 'pop', at: 0 }, { key: 'punch', at: 2 }, { key: 'pop', at: 2.2 }]);
  assert.throws(() => planShort(project, { id: 't', cuts: [{ from: 0, to: 1, face: 'nope' }] }), /face/);
  assert.match(buildAss(plan), /\\move\(1090,/);
});

test('englishSrt は en のある行を出力の秒で並べ、カードに [Chat] を付ける', () => {
  const srt = englishSrt({
    serifs: [{ from: 1.5, to: 2.25, text: 'あ', en: 'Ah' }, { from: 3, to: 4, text: 'い' }],
    comments: [{ from: 1.5, to: 3, text: 'う', en: 'Hi' }],
    impacts: [{ from: 61.2, to: 62, text: 'え', en: 'Eh' }],
  });
  assert.equal(srt, [
    '1\n00:00:01,500 --> 00:00:03,000\n[Chat] Hi\n',
    '2\n00:00:01,500 --> 00:00:02,250\nAh\n',
    '3\n00:01:01,200 --> 00:01:02,000\nEh\n',
  ].join('\n'));
});
