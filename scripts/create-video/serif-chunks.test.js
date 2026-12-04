import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkKey, splitSerifChunks, validateSerifTiming, planSerifTiming, shiftSerifTiming } from './serif-chunks.js';

test('半角空白と隣接改行だけで区切り、強調と手動改行を保つ', () => {
  assert.deepEqual(splitSerifChunks(' あ\nい \nう\n え　お {か き|FF0000} '), ['あ\nい', 'う', 'え　お', '{か き|FF0000}']);
  assert.equal(chunkKey('{あ\nい|FF0000} '), 'あい');
});

test('時刻の一致・順序・範囲を検証し、表示は次の開始まで残す', () => {
  const timing = { cues: [{ text: 'あ', start: 0.05, end: 0.4 }, { text: 'い', start: 1, end: 1.2 }] };
  assert.equal(validateSerifTiming('あ い', timing, 2), true);
  assert.deepEqual(planSerifTiming('あ い', timing, 2, { enabled: true }).cues, [
    { text: 'あ', start: 0, end: 1 }, { text: 'い', start: 1, end: 2 },
  ]);
  for (const start of [-1, 0.04, 3, NaN]) {
    assert.equal(validateSerifTiming('あ い', { cues: [timing.cues[0], { text: 'い', start }] }, 2), false);
  }
  assert.equal(validateSerifTiming('あ う', timing, 2), false);
  assert.equal(planSerifTiming('あ い', timing, 2).reason, 'disabled');
  assert.equal(planSerifTiming('あ', null, 2, { enabled: true }).reason, 'single-chunk');
  assert.equal(planSerifTiming('あ い', null, 2, { enabled: true }).reason, 'missing');
  assert.equal(planSerifTiming('あ う', timing, 2, { enabled: true }).reason, 'stale');
  assert.equal(planSerifTiming('あ い', timing, 2, { enabled: true }, 'space-lines').reason, 'layout');
});

test('トリム時刻をコピーしてずらし、範囲外を端へ寄せる', () => {
  const timing = { source: 'manual', cues: [{ text: 'あ', start: 1, end: 3 }, { text: 'い', start: 4, end: 6 }] };
  assert.deepEqual(shiftSerifTiming(timing, 2, 3).cues.map(({ start, end }) => [start, end]), [[0, 1], [2, 3]]);
  assert.equal(shiftSerifTiming(timing, -2, 8).cues[0].start, 3);
  assert.equal(timing.cues[0].start, 1);
});

test('端へ寄せた同時刻は順序を保ち、半開区間で表示を切り替える', async () => {
  const { elementVisibleAt } = await import('./serif-chunks.js');
  const timing = { cues: [{ text: 'あ', start: 0, end: 0 }, { text: 'い', start: 0, end: 1 }] };
  assert.equal(validateSerifTiming('あ い', timing, 2), true);
  assert.equal(elementVisibleAt({ start: 0.4, end: 1 }, 0.2), false);
  assert.equal(elementVisibleAt({ start: 0.4, end: 1 }, 0.4), true);
  assert.equal(elementVisibleAt({ start: 0.4, end: 1 }, 1), false);
});
