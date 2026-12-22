import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAss } from './ass.js';
import { buildClipElements } from './clip.js';
import { DEFAULTS } from './config.js';
import { applySongChanges, songReviewPage } from './song-telop-review.js';
import { songClipErrors } from './song-telop.js';

const size = { width: 1920, height: 1080 };
const elementsOf = (song, { duration = 20, serif = 'パンツの歌' } = {}) => {
  const config = structuredClone(DEFAULTS);
  Object.assign(config.telops.song, { enabled: true, ...song });
  const clip = { base: 'b', duration, startTime: 0, endTime: duration, data: { serif }, meta: { title: 't', uploadDate: '20250101' } };
  return buildClipElements({ clip, index: 0, total: 1, config, size });
};
const names = (els) => els.map((el) => el.name);

test('短いクリップと無効のときは、曲名を出したまま', () => {
  for (const els of [elementsOf({}, { duration: 14.9 }), elementsOf({ enabled: false }), elementsOf({ clips: { b: { mode: 'off' } } })]) {
    assert.ok(!names(els).some((name) => name.startsWith('song-')));
    assert.equal(els.find((el) => el.name === 'serif').end, undefined);
  }
});

test('長い歌は曲名をタグへ縮め、タグは終わりまで残る', () => {
  const els = elementsOf({}, { serif: '王立メダル女学園\n校歌斉唱' });
  assert.equal(els.find((el) => el.name === 'serif').end, 2.5);
  const tag = els.find((el) => el.name === 'song-tag');
  assert.equal(tag.text, '♪ 王立メダル女学園校歌斉唱');
  assert.equal(tag.end, 20);
  assert.match(buildAss(els, { ...size, font: 'X' }), /\\move\(/u);
});

test('数えるテロップは歌うたびに増え、曲名が大きい間は出さない', () => {
  const els = elementsOf({ clips: { b: { mode: 'count', introSec: 1.5, word: 'パンツ', times: [0.2, 1, 3, 5] } } });
  const counts = els.filter((el) => el.name === 'song-count');
  assert.deepEqual(counts.map((el) => [el.text, el.start, el.end]), [['パンツ ×2', 1.85, 3], ['パンツ ×3', 3, 5], ['パンツ ×4', 5, 20]]);
});

test('歌詞はかたまりの時刻で塗り、1 行に収まる', () => {
  const lines = [{ parts: [{ text: '梅', at: 4 }, { text: 'ご飯', at: 4.5 }], end: 6 }];
  const els = elementsOf({ clips: { b: { mode: 'lyrics', lines } } });
  const line = els.find((el) => el.name === 'song-lyrics');
  assert.deepEqual(line.karaokeParts, [{ text: '梅', cs: 50 }, { text: 'ご飯', cs: 125 }]);
  assert.ok(!line.text.includes('\n'));
  assert.match(buildAss(els, { ...size, font: 'X' }), /\\2c[^}]*\}\{\\kf50\}梅\{\\kf125\}ご飯/u);
});

test('時刻の誤りを見つける', () => {
  assert.deepEqual(songClipErrors({ mode: 'tag' }), []);
  assert.equal(songClipErrors({ mode: 'count', word: 'a', times: [2, 1] }).length, 1);
  assert.equal(songClipErrors({ mode: 'lyrics', lines: [{ parts: [{ text: 'a', at: 1 }], end: 3 }, { parts: [{ text: 'b', at: 2 }], end: 4 }] }).length, 1);
  assert.equal(songClipErrors({ mode: 'x' }).length, 1);
});

test('確認ページの変更は、正しいときだけプリセットへ重ねる', () => {
  const preset = { telops: { song: { clips: { a: { mode: 'count', word: 'x', times: [1] }, b: { mode: 'tag' } } } } };
  const next = applySongChanges(preset, { a: { mode: 'count', word: 'x', times: [1, 2] } });
  assert.deepEqual(next.telops.song.clips.a.times, [1, 2]);
  assert.deepEqual(preset.telops.song.clips.a.times, [1]);
  assert.throws(() => applySongChanges(preset, { a: { mode: 'count', word: 'x', times: [2, 1] } }), /times/u);
  assert.throws(() => applySongChanges(preset, { zzz: { mode: 'tag' } }), /プリセットに無い/u);
});

test('確認ページは歌詞の中の < を閉じタグとして解釈させない', () => {
  assert.ok(!songReviewPage([{ base: 'a', title: '</script><b>', clip: { mode: 'tag' } }]).includes('</script><b>'));
});
