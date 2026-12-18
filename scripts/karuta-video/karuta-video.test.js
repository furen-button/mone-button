import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARD_W, SUB_W, W, cardX, kanaOf, orderCards, splitSubtitles, subXBeside, subtitleText } from './cards.js';
import { chaptersFor, layoutFor, planCards, subXExpr } from './index.js';
import { readAllClips } from '../create-video/select.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'projects');
const projects = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'))
  .map((f) => [f, JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]);

test('kanaOf は読みの 1 字目をひらがなの清音にする', () => {
  assert.equal(kanaOf('ぽやぽやのたぬき'), 'ほ');
  assert.equal(kanaOf('ロードしちゃった'), 'ろ');
  assert.equal(kanaOf('ジグザグマ'), 'し');
  assert.equal(kanaOf('ゔぁ'), 'う');
  assert.equal(kanaOf('ぁいう'), 'あ');
});

test('orderCards は五十音順に並べ、同じ仮名の札はエラー', () => {
  const cards = ['わ', 'お', 'ほ', 'く'].map((kana) => ({ kana, phrase: kana }));
  assert.deepEqual(orderCards(cards).map((c) => c.kana), ['お', 'く', 'ほ', 'わ']);
  assert.throws(() => orderCards([{ kana: 'お', phrase: 'a' }, { kana: 'お', phrase: 'b' }]), /重なっている/);
});

test('subtitleText は末尾の（話者）と強調記号を落とす', () => {
  assert.equal(subtitleText('お嫁さんにしてください （梢桃音）'), 'お嫁さんにしてください');
  assert.equal(subtitleText('{ドカン}と 来た'), 'ドカンと 来た');
});

test('splitSubtitles はクリップの尺を隙間なく覆う', () => {
  const subs = splitSubtitles('あいうえおかきくけこさしすせそ たちつてとなにぬねの はひふへほまみむめも', 10, { maxChars: 20 });
  assert.equal(subs.length, 2);
  assert.equal(subs[0].start, 0);
  assert.equal(subs.at(-1).end, 10);
  for (let i = 1; i < subs.length; i += 1) assert.equal(subs[i].start, subs[i - 1].end);
});

test('札と字幕は画面からはみ出さない', () => {
  for (const side of ['left', 'right']) {
    assert.ok(cardX(side) >= 0 && cardX(side) + CARD_W <= W);
    const sx = subXBeside(side);
    assert.ok(sx >= 0 && sx + SUB_W <= W);
    const L = layoutFor({ side });
    assert.equal(L.card.x, cardX(side));
    assert.ok(L.card.y >= 0 && L.card.y + L.card.h <= 1080);
  }
});

test('layoutFor は句ごとの手直し（札の位置・倍率、字幕の位置）を使う', () => {
  const L = layoutFor({ side: 'left', card: { x: 100, y: 20, scale: 0.8 }, sub: { x: 600, y: 700 } });
  assert.deepEqual(L.card, { x: 100, y: 20, w: 496, h: 768, scale: 0.8 });
  assert.equal(L.sub.x, 600);
  assert.equal(L.sub.y, 700);
  assert.match(subXExpr(1.2, 340, 600), /clip\(\(t-1\.200\)\/0\.4/);
  assert.equal(subXExpr(1.2, 600, 600), '600');
});

test('chaptersFor は YouTube の要件を満たさなければ null', () => {
  assert.equal(chaptersFor([{ start: 3 }, { start: 15 }], 40), null);
  assert.equal(chaptersFor([{ start: 3 }, { start: 15 }, { start: 20 }], 40), null);
  const ok = chaptersFor([{ start: 3 }, { start: 15 }, { start: 30 }], 45);
  assert.deepEqual(ok.map((c) => c.start), [0, 15, 30]);
});

const clips = readAllClips();
for (const [file, project] of projects) {
  test(`${file}: 札はクリップがあり、仮名が重ならず、時刻がクリップの中`, () => {
    const cards = planCards(project, clips);
    for (const c of cards) {
      const dur = c.clip.endTime - c.clip.startTime;
      assert.ok(c.at >= 0 && c.at < dur, `${c.kana} の at ${c.at} がクリップ（${dur.toFixed(2)} 秒）の外`);
      for (const [start, end, text] of c.subtitles || []) {
        assert.ok(start >= 0 && start < dur, `${c.kana} の字幕「${text}」の開始が外`);
        if (end != null) assert.ok(end > start && end <= dur + 0.2, `${c.kana} の字幕「${text}」の終わりがおかしい`);
      }
    }
  });
}

test('sceneOf は public/data のクリップと配信の区間（source）を同じ形にする', async () => {
  const { sceneOf, cardName } = await import('./index.js');
  const scene = sceneOf({ phrase: 'よし、いける', source: { videoId: 'quJOz84Ed3k', start: 5014.2, end: 5022, title: 't', uploadDate: '20250327' } }, new Map());
  assert.equal(scene.kind, 'source');
  assert.equal(scene.base, 'karuta-quJOz84Ed3k-005014-005022');
  assert.equal(scene.title, 't');
  assert.throws(() => sceneOf({ phrase: 'x' }, new Map()), /clip も source/u);
  assert.throws(() => sceneOf({ phrase: 'x', clip: 'nope' }, new Map()), /public\/data に無い/u);
  // 名前は五十音の番号（札の並べ替え・追加で変わらない）
  assert.equal(cardName('あ'), '01-あ');
  assert.equal(cardName('お'), '05-お');
  assert.equal(cardName('ん'), '46-ん'); // 「を」の次
});

test('確認ページの API: 札の検証と配るファイルの範囲', async () => {
  const { validateCard, resolveKarutaFile } = await import('../dev-server/handlers/karuta.js');
  const ok = { phrase: 'よし いける', source: { videoId: 'quJOz84Ed3k', start: 1, end: 9 }, at: 1, side: 'right', card: { x: 10, y: 20, scale: 0.8 }, sub: { x: 0, y: 700 }, subtitles: [[0, null, 'よし']] };
  assert.doesNotThrow(() => validateCard(ok));
  assert.throws(() => validateCard({ ...ok, phrase: '' }), /phrase/u);
  assert.throws(() => validateCard({ ...ok, extra: 1 }), /知らない項目/u);
  assert.throws(() => validateCard({ ...ok, side: 'up' }), /side/u);
  assert.throws(() => validateCard({ ...ok, card: { scale: 9 } }), /card.scale/u);
  assert.throws(() => validateCard({ ...ok, source: { videoId: 'quJOz84Ed3k', start: 9, end: 1 } }), /範囲/u);
  assert.throws(() => validateCard({ ...ok, subtitles: [[0, 'x', 'a']] }), /終わり/u);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  assert.equal(resolveKarutaFile(root, 'mone-karuta-2025', 'package.json'), null);
  assert.equal(resolveKarutaFile(root, 'mone-karuta-2025', '../../etc/passwd'), null);
  assert.equal(resolveKarutaFile(root, 'mone-karuta-2025', 'output/karuta/other/x.mp4'), null);
});
