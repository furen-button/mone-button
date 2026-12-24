import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { alignChars, charTimes, tidyChars } from './align.js';
import { fetchSpans, keyGreen } from './index.js';
import { applyTiming, formatProject, timingErrors, withTiming } from './project.js';

test('緑幕は透明、立ち絵の色はそのまま、縁の緑は残さない', () => {
  const out = keyGreen(Buffer.from([18, 255, 8, 255, 240, 120, 180, 255, 129, 188, 94, 255]));
  assert.equal(out[3], 0);
  assert.deepEqual([...out.subarray(4, 8)], [240, 120, 180, 255]);
  assert.ok(out[11] > 0 && out[11] < 255);
  assert.ok(out[9] <= Math.max(out[8], out[10]));
});

test('プロジェクトの場面・テロップは時刻順で、使う立ち絵がある', () => {
  const dir = new URL('./projects/', import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    const p = withTiming(JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8')));
    assert.deepEqual(timingErrors(p), [], file);
    assert.deepEqual(JSON.parse(formatProject(p)), p);
  }
});

test('segments から頭の時刻と尺が決まり、近い区間は 1 回で取る', () => {
  const segments = [[100, 101.5], [130, 132], [900, 901]];
  const p = withTiming({ segments });
  assert.equal(p.start, 100);
  assert.equal(p.duration, 4.5);
  assert.deepEqual(fetchSpans(segments), [[100, 132], [900, 901]]);
  assert.deepEqual(withTiming({ start: 5, duration: 2 }), { start: 5, duration: 2 });
});

test('文字ごとの時刻は、声の語に合わせ、合わない文字は間を等分する', () => {
  const telop = { from: 10, to: 12, speak: 1, lines: ['お客さんに', '勧めて'] };
  assert.deepEqual(charTimes({ ...telop, lines: ['あい'] }), [0, 0.5]);
  const words = [[10.2, 10.4, 'お'], [10.4, 10.8, '客'], [10.8, 11, 'さん'], [11, 11.2, 'に'], [11.2, 11.4, '進'], [11.4, 11.8, 'めて']];
  assert.deepEqual(alignChars(telop, words), [0.2, 0.4, 0.8, 0.9, 1, 1.2, 1.4, 1.6]);
  assert.equal(alignChars(telop, [[10, 11, 'ねこ']]), null);
  assert.deepEqual(tidyChars([0.5, 0.3, 9], 2), [0.5, 0.5, 1.97]);
});

test('調整の取り込みは知っている項目だけ変え、おかしな時刻は断る', () => {
  const project = {
    duration: 5, images: { a: {}, b: {} }, upload: { tags: ['x'] },
    telops: [{ from: 0, to: 1, speak: 0.5, lines: ['ab'], heart: true }], scenes: [{ at: 0, image: 'a', bg: 'pink' }], sounds: [{ at: 0, file: 'x.mp3', volume: 1 }],
  };
  const body = { telops: [{ from: 0.2, to: 1, lines: ['ab'], chars: [0, 0.3] }], scenes: [{ at: 0, image: 'b' }], sounds: [{ at: 1, volume: 0.5, file: '../../secret' }], upload: {} };
  const next = applyTiming(project, body);
  assert.deepEqual(next.telops, [{ from: 0.2, to: 1, lines: ['ab'], heart: true, chars: [0, 0.3] }]);
  assert.deepEqual(next.sounds, [{ at: 1, file: 'x.mp3', volume: 0.5 }]);
  assert.deepEqual(next.upload, project.upload);
  assert.throws(() => applyTiming(project, { ...body, telops: [{ ...body.telops[0], chars: [0] }] }), /文字ごとの時刻/);
  assert.throws(() => applyTiming(project, { ...body, scenes: [] }), /数が合いません/);
});
