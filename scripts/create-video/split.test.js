import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitClips, partOutputPath, selectParts } from './split.js';
import { loadConfig } from './config.js';
import { collectClips } from './select.js';

const clip = (videoId, duration) => ({ videoId, startTime: 100, endTime: 100 + duration, duration: 999 });
const split = { by: 'stream', minSec: 10 };
const trimmed = (part) => part.reduce((sum, c) => sum + c.endTime - c.startTime, 0);
describe('stream split', () => {
  it('連続する配信をまとめ、短い塊を次へ、短い末尾を直前へ寄せる（duration値ではなくトリム尺）', () => {
    const clips = [clip('a', 3), clip('a', 4), clip('b', 5), clip('c', 11), clip('a', 2), clip('d', 3)];
    assert.deepEqual(splitClips(clips, split), [clips.slice(0, 3), clips.slice(3)]);
    assert.deepEqual(splitClips(clips), [clips]);
    assert.deepEqual(splitClips([], split), []);
    assert.deepEqual(splitClips([clip('a', 2), clip('b', 3)], split).map(p => p.length), [2]);
    assert.deepEqual(splitClips([clip('a', 10), clip('b', 10)], split).map(p => p.length), [1, 1]);
  });
  it('targetSec があると、配信の塊を割らずに各パートを目標の尺に近づける（余りを末尾に溜めない）', () => {
    const clips = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => clip(id, 30)).concat(clip('g', 40));
    // 前から minSec 50 で詰めると、余りの 40 秒が最後の 1 本に溜まる。
    assert.deepEqual(splitClips(clips, { by: 'stream', minSec: 50 }).map(trimmed), [60, 60, 100]);
    const balanced = splitClips(clips, { by: 'stream', minSec: 20, targetSec: 50 });
    assert.deepEqual(balanced.flat(), clips);
    assert.deepEqual(balanced.map(trimmed), [60, 60, 60, 40]);
    // minSec 未満のパートは作らない。
    const strict = splitClips(clips, { by: 'stream', minSec: 45, targetSec: 50 });
    assert.deepEqual(strict.flat(), clips);
    assert.ok(strict.every((part) => trimmed(part) >= 45));
    // 全体が minSec に届かなければ従来どおり 1 本。
    assert.deepEqual(splitClips([clip('a', 10), clip('b', 10)], { by: 'stream', minSec: 50, targetSec: 50 }).map((p) => p.length), [2]);
  });
  it('by: clip は同じ配信の途中でも切り、targetSec に近づける', () => {
    const clips = Array.from({ length: 10 }, () => clip('a', 12));
    assert.equal(splitClips(clips, { by: 'stream', minSec: 20, targetSec: 50 }).length, 1);
    const parts = splitClips(clips, { by: 'clip', minSec: 20, targetSec: 50 });
    assert.deepEqual(parts.flat(), clips);
    assert.deepEqual(parts.map(trimmed), [60, 60]);
  });
  it('maxSec を超えた配信だけクリップ単位にして targetSec の DP で分ける', () => {
    const clips = [25, 4.9, 7.5, 11.2, 11.5].map((sec) => clip('a', sec));
    const settings = { by: 'stream', minSec: 10, targetSec: 20 };
    assert.deepEqual(splitClips(clips, settings), [clips]);
    assert.deepEqual(splitClips(clips, { ...settings, maxSec: null }), [clips]);
    const parts = splitClips(clips, { ...settings, maxSec: 30 });
    assert.deepEqual(parts, [clips.slice(0, 1), clips.slice(1, 3), clips.slice(3)]);
    assert.deepEqual(parts.map((part) => Number(trimmed(part).toFixed(1))), [25, 12.4, 22.7]);
  });
  it('maxSec 以下と同値の塊は保ち、単独で超えるクリップも切らない', () => {
    const clips = [clip('a', 14), clip('a', 15), clip('b', 15), clip('b', 15),
      clip('c', 16), clip('c', 15), clip('d', 40)];
    const expected = [clips.slice(0, 2), clips.slice(2, 4), [clips[4]], [clips[5]], [clips[6]]];
    for (const targetSec of [null, 10]) {
      assert.deepEqual(splitClips(clips, { by: 'stream', minSec: 0, maxSec: 30, targetSec }), expected);
    }
  });
  it('maxSec による分解後も minSec と短い末尾の結合を守る', () => {
    const clips = [clip('a', 12), clip('a', 12), clip('a', 2)];
    const expected = [clips.slice(0, 1), clips.slice(1)];
    for (const targetSec of [null, 10]) {
      assert.deepEqual(splitClips(clips, { by: 'stream', minSec: 10, maxSec: 20, targetSec }), expected);
    }
  });
  it('by: clip では maxSec を無視する', () => {
    const clips = [clip('a', 12), clip('a', 12), clip('b', 12), clip('b', 12)];
    const settings = { by: 'clip', minSec: 10, targetSec: 20 };
    assert.deepEqual(splitClips(clips, { ...settings, maxSec: 1 }), splitClips(clips, settings));
  });
  it('離れて再登場する同じ配信を合体させない', () => {
    assert.equal(splitClips([clip('a', 10), clip('b', 10), clip('a', 10)], split).length, 3);
  });
  it('出力は常に連番、part指定は元の番号を維持し範囲外を拒否', () => {
    assert.equal(partOutputPath('/tmp/name.mp4', 3), '/tmp/name-03.mp4');
    assert.equal(partOutputPath('/tmp/name', 1), '/tmp/name-01.mp4');
    const config = { output: { split }, __meta: { cli: { part: '2' } } };
    const clips = [clip('a', 10), clip('b', 10)];
    assert.deepEqual(selectParts(clips, config), [{ part: 2, clips: [clips[1]] }]);
    for (const value of ['0', '3', 'x', true, '1.5']) {
      assert.throws(() => selectParts(clips, { ...config, __meta: { cli: { part: value } } }), /--part/);
    }
    assert.throws(() => selectParts(clips, { ...config, output: { split: null } }), /--part/);
  });
  // 本数は public/data のクリップ追加で変わるので固定しない（2026-11-01 時点ではやられ 7 本・侍 23 本）。
  it('実データ（やられ・侍）を漏れなく分け、どのパートも minSec 以上になる', () => {
    for (const category of ['やられ', '侍']) {
      const config = loadConfig(['--config', 'scripts/create-video/config-shorts.json', '--category', category]);
      const clips = collectClips(config);
      const result = splitClips(clips, config.output.split);
      assert.deepEqual(result.flat(), clips);
      assert.ok(result.every((part) => part.reduce((sum, c) => sum + c.endTime - c.startTime, 0) >= config.output.split.minSec));
    }
  });
});
