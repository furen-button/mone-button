import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEditElements, clampCenter, editErrors, editVideoFilter, FX_TYPES, fxDrawings, zoomFilter } from './edits.js';
import { buildAss, makeTextElement } from './ass.js';
import { BIG_STYLES, fitBig, phrases } from './big-text.js';
import { DEFAULTS } from './config.js';
import { outsideFocus } from './qc/checks/fx-windows.js';

const size = { width: 1920, height: 1080, fps: 30 };
const opts = { makeText: makeTextElement, serifStyle: DEFAULTS.telops.serif, size, duration: 5 };

test('正しい編集は通り、間違いは場所つきで返る', () => {
  assert.deepEqual(editErrors({ note: 'x', serif: [null, { in: 'zoom' }, { shake: 'echo' }], subs: [{ start: 0, end: 1, text: 'あ' }],
    fx: [{ type: 'slam', from: 0, to: 1, x: 0.5, y: 0.5, scale: 2 }], se: [{ file: '和太鼓でドン.mp3', at: 0 }] }), []);
  assert.match(editErrors({ fx: [{ type: 'nope', from: 0, to: 1 }] })[0], /fx\[0\]/u);
  assert.match(editErrors({ subs: [{ start: 2, end: 1, text: 'あ' }] })[0], /subs\[0\]/u);
  assert.match(editErrors({ serif: [{ in: 'nope' }] })[0], /nope/u);
  assert.equal(editErrors([]).length, 1);
});

test('効果音は置き場所の外のファイルを指せない', () => {
  for (const file of ['../../secret.mp3', '/etc/x.mp3', 'a\\b.mp3', 'たき火.mp3:Zone.Identifier']) {
    assert.equal(editErrors({ se: [{ file, at: 0 }] }).length, 1, file);
  }
});

test('編集が無ければ要素はそのまま', () => {
  const elements = [{ name: 'serif', text: 'a' }];
  assert.equal(applyEditElements(elements, null, opts), elements);
  assert.equal(editVideoFilter(null, size), '');
  assert.equal(editVideoFilter({ subs: [] }, size), '');
});

test('セリフの演出は表示区間の番号で選び直し、null は自動のまま', () => {
  const auto = { in: 'spread', out: null };
  const elements = [{ name: 'title', text: 't' }, { name: 'serif', text: 'a', motion: auto }, { name: 'serif', text: 'b', motion: auto }, { name: 'serif', text: 'c', motion: auto }];
  const out = applyEditElements(elements, { serif: [null, { shake: 'echo' }, {}] }, opts);
  assert.deepEqual(out[1].motion, auto);
  assert.deepEqual([out[2].motion, out[2].shake], [null, { style: 'echo' }]);
  assert.equal(out[3].motion, null);
});

test('画面全体に出す文字は、どの種類も画面に収まる範囲と崩れない ASS を作る', () => {
  for (const big of Object.keys(BIG_STYLES)) {
    for (const [text, sec] of [['天才', 0.3], ['どうしよう 連れてかれちゃう！', 1.6], ['世界かしこかしこ人間保護団体の者と申しますけれども', 3]]) {
      const [serif, sub] = applyEditElements([{ name: 'serif', text, start: 0, end: 1, duration: 1, font: 'x', motion: { in: 'zoom' } }],
        { serif: [{ big }], subs: [{ start: 1, end: 1 + sec, text, big }] }, opts);
      assert.equal(serif.motion, null, big);
      const { x, y, w, h } = sub.drawingRect;
      assert.ok(x >= 0 && y >= 0 && x + w <= size.width && y + h <= size.height, `${big} ${text}`);
      const lines = buildAss([serif, sub], { ...size, font: 'x' }).split('\n').filter((line) => line.startsWith('Dialogue'));
      assert.ok(lines.length > 0, big);
      assert.doesNotMatch(lines.join('\n'), /NaN|undefined|Infinity/u, big);
      for (const line of lines) {
        const [, start, end] = line.split(',');
        assert.ok(start <= end && end <= '0:00:04.00', `${big}: ${line.slice(0, 60)}`);
      }
    }
  }
  assert.match(editErrors({ subs: [{ start: 0, end: 1, text: 'あ', big: 'nope' }] })[0], /nope/u);
});

test('画面全体に出す文字は、対の無い括弧を落とす', () => {
  const big = (text) => applyEditElements([], { subs: [{ start: 0, end: 1, text, big: 'slam' }] }, opts)[0].text;
  assert.equal(big('気づいたね」'), '気づいたね');
  assert.equal(big('「やめて」'), '「やめて」');
});

test('画面全体に出す文字は、言葉の途中で折らない', () => {
  assert.deepEqual(phrases('恐るべき天才がいるぞってなって'), ['恐るべき', '天才が', 'いるぞってなって']);
  assert.deepEqual(phrases('気づいてしまいましたね'), ['気づいて', 'しまいましたね']);
  assert.deepEqual(phrases('あるだろうがよ'), ['あるだろうがよ']);
  const frame = { boxW: 1804, boxH: 864, maxFs: 670 };
  assert.equal(fitBig('恐るべき天才がいるぞってなって', frame).text, '恐るべき天才が\nいるぞってなって');
  assert.equal(fitBig('どうしよう 連れてかれちゃう', frame).text, 'どうしよう\n連れてかれちゃう');
});

test('追加のテロップはクリップの長さに収め、はみ出すものは出さない', () => {
  const out = applyEditElements([], { subs: [{ start: 4, end: 9, text: 'はみ出す' }, { start: 6, end: 7, text: '外' }] }, opts);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].name, out[0].start, out[0].end], ['sub', 4, 5]);
});

test('時刻の無いセリフは serifAt で出す区間を絞れる', () => {
  const [el] = applyEditElements([{ name: 'serif', text: 'a', duration: 5 }], { serifAt: { start: 1, end: 3 } }, opts);
  assert.deepEqual([el.start, el.end], [1, 3]);
});

test('寄りの中心は切り出しが画面に収まる所へ寄せる', () => {
  assert.deepEqual(clampCenter({ x: 0.95, y: 0.1 }, 2), { x: 0.75, y: 0.25 });
  assert.deepEqual(clampCenter({ x: 0.95, y: 0.1 }, 1), { x: 0.5, y: 0.5 });
});

test('どの加工もフィルタか図形を作り、括弧と引用符がそろう', () => {
  for (const type of Object.keys(FX_TYPES)) {
    const fx = [{ type, from: 1, to: 2, x: 0.8, y: 0.6 }];
    const filter = editVideoFilter({ fx }, size);
    assert.ok(filter || fxDrawings(fx, size, 5).length, type);
    assert.equal((filter.match(/\(/gu) ?? []).length, (filter.match(/\)/gu) ?? []).length, type);
    assert.equal((filter.match(/'/gu) ?? []).length % 2, 0, type);
    assert.doesNotMatch(filter, /NaN|undefined/u, type);
  }
  assert.equal(zoomFilter([{ type: 'flash', from: 0, to: 1 }], size), null);
  assert.equal(editVideoFilter({ fx: [{ type: 'face', from: 0, to: 1 }] }, size, { zoomAvailable: false }), '');
});

test('QC は編集の加工の区間を避けて元と比べる', () => {
  const segment = { edit: { fx: [{ from: 0, to: 1 }, { from: 2, to: 3 }] } };
  assert.equal(outsideFocus(segment, 0.2, 0, 5), 1.05);
  assert.equal(outsideFocus(segment, 1.5, 0, 5), 1.5);
  assert.equal(outsideFocus({ edit: { fx: [{ from: 0, to: 5 }] } }, 0.2, 0, 5), null);
  assert.equal(outsideFocus({}, 0.2, 0, 5), 0.2);
});
