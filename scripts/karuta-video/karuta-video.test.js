import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { CHOICES, ROUNDS, candidatesPath, previewStart, readCandidates, saveCandidate, validatePatch } from './candidates.js';
import { SPEECH_COLOR, popStyle } from './pop-text.js';
import { OPENING_SEC, openingSounds, openingTimes } from './opening.js';
import { CARD_H, CARD_W, SUB_W, W, cardX, kanaOf, letterGap, orderCards, readTextLayout, speakerColor, splitSubtitles, subXBeside, subtitleHtml, subtitleText } from './cards.js';
import { boostFilter, cardSpecHash, subtitlePlace, chaptersFor, layoutFor, descriptionText, planCards, readingColumns, sourceCache, subXExpr, zoomKeyframes } from './index.js';
import { endingAss, endingGraph } from './ending.js';
import { cameraRectAt } from '../create-video/camera.js';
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
  for (const side of ['left', 'center', 'right']) {
    const sx = subXBeside(side);
    assert.ok(sx >= 0 && sx + SUB_W <= W);
    const L = layoutFor({ side });
    assert.equal(L.card.x, cardX(side, L.card.w));
    assert.ok(L.card.x >= 0 && L.card.x + L.card.w <= W);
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
  assert.deepEqual(ok.map((c) => c.start), [0, 16, 31]);
  // 10 秒に足りない札は次と、最後は前とまとめる
  const merged = chaptersFor([[3, 'あ'], [15, 'い'], [20, 'う'], [40, 'え'], [60, 'お']].map(([start, label]) => ({ start, label })), 65);
  assert.deepEqual(merged.map((c) => [c.start, c.label]), [[0, 'あ'], [16, 'い ／ う'], [41, 'え ／ お']]);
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

test('札の案は、id が重ならず、クリップか配信の秒を持つ', () => {
  const root = path.resolve(DIR, '../../..');
  const bases = new Set(readAllClips().map((c) => c.base));
  for (const [f] of projects) {
    const { candidates } = readCandidates(root, f.slice(0, -5));
    assert.equal(new Set(candidates.map((c) => c.id)).size, candidates.length);
    for (const c of candidates) {
      assert.match(c.kana, /^\p{Script=Hiragana}$/u);
      assert.ok(ROUNDS.includes(c.round) && CHOICES.includes(c.choice || ''), c.phrase);
      assert.ok(c.clip ? bases.has(c.clip) : c.at >= 0, c.phrase);
    }
  }
});

test('saveCandidate は決めた項目だけを書き、空にした項目を消す', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'karuta-cand-'));
  try {
    const file = candidatesPath(root, 'p');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ candidates: [{ id: 'a-1', kana: 'あ', round: '予備', phrase: 'あ', at: 5 }] }));
    saveCandidate(root, 'p', 'a-1', { choice: '採用', round: '第2回', range: [3, 4.5], memo: 'x' });
    assert.deepEqual(readCandidates(root, 'p').candidates[0], { id: 'a-1', kana: 'あ', round: '第2回', phrase: 'あ', at: 5, choice: '採用', range: [3, 4.5], memo: 'x' });
    saveCandidate(root, 'p', 'a-1', { choice: '', range: null, memo: '' });
    assert.deepEqual(Object.keys(readCandidates(root, 'p').candidates[0]), ['id', 'kana', 'round', 'phrase', 'at']);
    assert.throws(() => saveCandidate(root, 'p', 'zzz', { choice: '採用' }), /案がありません/);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
  for (const wrong of [{ videoId: 'x' }, { round: '第9回' }, { choice: 'ok' }, { phrase: ' ' }, { range: [5, 3] }]) assert.throws(() => validatePatch(wrong));
  assert.equal(previewStart({ at: 4 }), 0);
});

test('概要欄は 5,000 バイトを超えるときだけ出典を 1 行ずつにし、再生リストのリンクを載せる', () => {
  const card = (i) => ({ kana: 'あ', phrase: 'あんよが 馬刺し', clip: { videoId: `video${i}`, title: '長い配信タイトル'.repeat(5), uploadDate: '20250101', startTime: 12.7 } });
  const project = { upload: { intro: '紹介' } };
  const few = descriptionText(project, { cards: [card(1)], chapters: null });
  assert.match(few, /watch\?v=video1&t=12s/u);
  assert.doesNotMatch(few, /再生リスト/u);
  const many = descriptionText(project, { cards: Array.from({ length: 45 }, (_, i) => card(i)), chapters: null, playlistUrl: 'https://www.youtube.com/playlist?list=PL1' });
  assert.ok(Buffer.byteLength(many) <= 5000);
  assert.match(many, /playlist\?list=PL1/u);
  assert.match(many, /あ \/ あんよが馬刺し https:\/\/youtu\.be\/video44\?t=12/u);
});

test('readTextLayout は全部の札の字を紙の中に収める', () => {
  for (const [, project] of projects) {
    for (const c of project.cards) {
      const L = readTextLayout(c.phrase);
      assert.ok(L.size >= 60, `${c.phrase} の字が小さい: ${L.size}`);
      for (const col of L.columns) {
        assert.ok(col.top >= 0 && col.top + col.height <= CARD_H - 44, `${c.phrase}: 縦にはみ出す`);
        assert.ok(col.right >= 162 || col.top >= 152, `${c.phrase}: 赤丸に重なる`);
        assert.ok(col.right >= 0 && col.right + L.size <= CARD_W - 44, `${c.phrase}: 横にはみ出す`);
      }
    }
  }
  assert.equal(readTextLayout('あ い', 90).size, 90);
  assert.ok(letterGap('洗', '脳') > letterGap('脳', 'あ') && letterGap('脳', 'あ') > letterGap('あ', 'い'));
});

test('字幕の話者の色とコメントの吹き出し', () => {
  assert.equal(speakerColor('A', { A: '#112233' }), '#112233');
  assert.equal(speakerColor('#445566'), '#445566');
  assert.throws(() => speakerColor('B', { A: '#112233' }), /speakers に無い/u);
  assert.match(subtitleHtml({ faces: '', text: 'やあ', color: '#112233' }), /class="say"/u);
  assert.match(subtitleHtml({ faces: '', text: 'やあ', comment: true }), /class="cm"/u);
});

test('朗読の表示の台本は、切り替えより後の字幕を 16 字までの列に分ける', () => {
  const cols = readingColumns([
    { start: 1, end: 5, text: '前の 字幕' }, { start: 5, end: 9, text: 'あんたの枕元に 今日の夜 猿がやってくる' }, { start: 6, end: 7, text: 'コメント', comment: true },
  ], 5);
  assert.deepEqual(cols.map((c) => c[1]), ['あんたの枕元に\u3000今日の夜', '猿がやってくる']);
  assert.equal(cols[0][0], 5);
  assert.ok(cols[1][0] > 5 && cols[1][0] < 9);
});

test('配信の区間のキャッシュは、小数だけ範囲を変えても取り直す', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'karuta-cache-'));
  try {
    const scene = { videoId: 'v', base: 'b', startTime: 10.2, endTime: 20 };
    fs.mkdirSync(path.join(root, 'v'));
    fs.writeFileSync(path.join(root, 'v/b.mp4'), '');
    assert.equal(sourceCache(scene, root).fresh, false);
    fs.writeFileSync(path.join(root, 'v/b.range.json'), JSON.stringify({ start: 10.2, end: 20 }));
    assert.equal(sourceCache(scene, root).fresh, true);
    assert.equal(sourceCache({ ...scene, startTime: 10.5 }, root).fresh, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('boostFilter は区間ごとの音量の式を作る', () => {
  assert.equal(boostFilter(undefined), '');
  assert.match(boostFilter([[1, 2.5, 6]]), /^volume='pow\(10,6\*clip\(min\(\(t-1\.000\).*':eval=frame,$/u);
});

test('cardSpecHash はその札で使う話者の色だけで変わる', () => {
  const plain = { phrase: 'あ', subtitles: [[0, 1, 'x']] };
  const withA = { phrase: 'あ', subtitles: [[0, 1, 'x', { speaker: 'A' }]] };
  const one = { speakers: { A: '#111111' } };
  const two = { speakers: { A: '#111111', B: '#222222' } };
  const changed = { speakers: { A: '#333333' } };
  assert.equal(cardSpecHash(plain, one), cardSpecHash(plain, changed));
  assert.equal(cardSpecHash(withA, one), cardSpecHash(withA, two));
  assert.notEqual(cardSpecHash(withA, one), cardSpecHash(withA, changed));
});

test('subtitlePlace は行の位置を優先し、無ければ字幕の帯に置く', () => {
  const L = { sub: { x: 340, y: 796, commentY: 736 } };
  assert.deepEqual(subtitlePlace({}, L), { x: null, y: 796 });
  assert.deepEqual(subtitlePlace({ comment: true }, L), { x: null, y: 736 });
  assert.deepEqual(subtitlePlace({ x: 4, y: 60, icon: 'a.png' }, L), { x: 4, y: 60 });
  assert.deepEqual(subtitlePlace({ icon: 'a.png' }, L), { x: 610, y: 666 });
});

test('cardSpecHash は顔アイコンを使う札だけ、画像の指定でも変わる', () => {
  const card = (opts) => ({ phrase: 'あ', subtitles: [[0, 1, 'x', { speaker: 'A', ...opts }]] });
  const a = { speakers: { A: '#111111' }, speakerIcons: { A: 'a.png' } };
  const b = { speakers: { A: '#111111' }, speakerIcons: { A: 'b.png' } };
  assert.equal(cardSpecHash(card({}), a), cardSpecHash(card({}), b));
  assert.notEqual(cardSpecHash(card({ icon: true }), a), cardSpecHash(card({ icon: true }), b));
});

test('オープニングの動きと効果音は順に並び、尺に収まる', () => {
  const t = openingTimes('もねち', { tachie: true, wink: true });
  const order = [...t.kana, t.sub, t.enter, t.lead, t.wink];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(t.wink + 1 < OPENING_SEC);
  assert.deepEqual(openingSounds(t).map((s) => s.at), [...t.kana, t.sub, t.enter, t.wink]);
  assert.equal(openingSounds(openingTimes('もねち')).length, 4); // 立ち絵なし: 仮名 3 つと「かるた」
});

test('字幕の縁は、本人の淡い色だけ濃い紫を字のすぐ外に置く', () => {
  assert.equal(speakerColor(), SPEECH_COLOR);
  assert.equal(popStyle(SPEECH_COLOR).layers.at(-1)[1], '#4a1f4f');
  const other = popStyle('#2f6fd0');
  assert.equal(other.layers.at(-1)[1], '#ffffff');
  assert.equal(other.lo[0], '#2f6fd0');
  assert.match(other.hi[0], /^#[0-9a-f]{6}$/u);
});

test('寄りは指定の秒から始まり、枠は画面の中に収まる', () => {
  const frames = zoomKeyframes({ from: 9, x: 1440, y: 605, scale: 2 }).map((k) => ({ ease: 'smooth', ...k }));
  const full = { width: 1920, height: 1080 };
  const before = cameraRectAt(frames, 8.9, full, '16:9');
  assert.deepEqual([before.x, before.y, before.w, before.h], [0, 0, 1920, 1080]);
  const after = cameraRectAt(frames, 12, full, '16:9');
  assert.deepEqual([after.x, after.y, after.w, after.h].map(Math.round), [960, 335, 960, 540]);
});

test('エンドカードは左上と右下に一言を置き、曲が無くても長さどおりの音を作る', () => {
  const ass = endingAss('Thank you|チャンネル登録はこちら', 10);
  assert.equal(ass.match(/^Dialogue:/gmu).length, 6);
  assert.match(ass, /\\an7\\pos\(118,92\).*Thank you/u);
  assert.match(ass, /0:00:10\.00.*\\an3\\pos\(1802,984\).*チャンネル登録はこちら/u);
  const base = { sec: 10, fps: 30, ar: 48000, assPath: 'a.ass', fontsDir: 'fonts' };
  assert.match(endingGraph(base), /atrim=0:10\.000\[a\]/u);
  assert.match(endingGraph({ ...base, gainDb: -3 }), /volume=-3\.0dB/u);
});
