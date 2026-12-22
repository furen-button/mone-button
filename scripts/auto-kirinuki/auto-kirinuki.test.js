import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, chatTopic, parseLiveChatJsonl, pickPeaks, reactionKinds, scoreTimeline } from './highlights.js';
import {
  autoCuts, autoTelops, chooseRange, cleanSegments, draftTitle, json3ToWhisper, layoutCuts, mapToOutput, snap, splitChars, charTimeline,
} from './edit.js';
import { transcriptHtml } from './report.js';
import { selectExpr, zoomCrop } from './render.js';
import { buildAss } from './ass.js';
import { parseArgs } from './index.js';
import { loadSegmenter } from './segmenter.js';

const chatLine = (ms, text, author = 'a') => JSON.stringify({
  replayChatItemAction: {
    videoOffsetTimeMsec: String(ms),
    actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { authorExternalChannelId: author, message: { runs: [{ text }] } } } } }],
  },
});

// 1 字 0.1 秒の語の列（start から）。
const wordsOf = (text, start, step = 0.1) => [...text].map((ch, i) => ({ start: start + i * step, end: start + (i + 1) * step, text: ch }));
const segmentOf = (text, start, step = 0.1) => {
  const words = wordsOf(text, start, step);
  return { start: words[0].start, end: words.at(-1).end, text, words };
};

test('parseLiveChatJsonl はリプレイの行を時刻順に読み、絵文字は shortcut にし、壊れた行と関係ない行は飛ばす', () => {
  const emoji = JSON.stringify({
    replayChatItemAction: {
      videoOffsetTimeMsec: '1500',
      actions: [{ addChatItemAction: { item: { liveChatPaidMessageRenderer: { authorName: { simpleText: 'b' }, message: { runs: [{ text: 'すご' }, { emoji: { shortcuts: [':clapping:'] } }] } } } } }],
    },
  });
  const text = [chatLine(3000, '草'), '{broken', emoji, JSON.stringify({ other: 1 }), ''].join('\n');
  assert.deepEqual(parseLiveChatJsonl(text), [
    { t: 1.5, author: 'b', type: 'paid', text: 'すご:clapping:' },
    { t: 3, author: 'a', type: 'text', text: '草' },
  ]);
});

test('reactionKinds は反応語のカテゴリを返す', () => {
  assert.deepEqual(reactionKinds('草'), ['laugh']);
  assert.deepEqual(reactionKinds('ｗｗｗ'), ['laugh']);
  assert.deepEqual(reactionKinds('え!?'), ['surprise']);
  assert.deepEqual(reactionKinds('かわいい'), ['cute']);
  assert.deepEqual(reactionKinds('こんばんは'), []);
});

test('chatTopic は何人もが書いた語を返し、ひらがなだけの切れ端と反応語は選ばない', () => {
  const messages = ['校長先生草', '校長先生かもしれない', 'かもしれない', '校長先生ｗｗ', 'かもしれん', '草'].map((text, i) => ({ t: i, author: `u${i}`, text }));
  assert.equal(chatTopic(messages), '校長先生');
  assert.equal(chatTopic([{ t: 0, author: 'a', text: '草' }]), null);
});

test('buildTimeline / scoreTimeline / pickPeaks は笑いが集まった秒を山にする', () => {
  const messages = [];
  for (let s = 0; s < 600; s += 10) {
    messages.push({ t: s, author: `bg${s}`, type: 'text', text: 'なるほど' });
  }
  for (let i = 0; i < 30; i++) {
    messages.push({ t: 304 + (i % 3), author: `u${i}`, type: 'text', text: '草' });
  }
  messages.sort((a, b) => a.t - b.t);
  const words = [{ start: 0, end: 600, text: 'あ' }];
  const tl = buildTimeline({ start: 0, end: 600, messages, words });
  const peaks = pickPeaks(scoreTimeline(tl), { count: 3 });
  assert.ok(peaks.length >= 1);
  // チャットは発言より遅れるので、山は書き込みより前（chatDelaySec = 4）に来る。
  assert.ok(Math.abs(peaks[0].at - 301) <= 3, `山 ${peaks[0].at}`);
});

test('pickPeaks は頭と終わりを避け、選んだ山の近くは使わない', () => {
  const score = new Float64Array(600);
  score[30] = 9; // 頭（skipHeadSec）
  score[300] = 5;
  score[330] = 4; // 300 の近く
  score[500] = 3;
  score[580] = 8; // 終わり（skipTailSec）
  assert.deepEqual(pickPeaks(score, { count: 5 }).map((p) => p.at), [300, 500]);
});

test('cleanSegments は幻聴・無音の決まり文句を落とし、語の時刻が無ければ文字数で割り振る', () => {
  const whisper = {
    segments: [
      { start: 0, end: 2, text: 'ご視聴ありがとうございました', words: [] },
      { start: 2, end: 4, text: 'こんにちは。元気？', no_speech_prob: 0.1, avg_logprob: -0.2 },
      { start: 4, end: 5, text: 'あ', no_speech_prob: 0.9, avg_logprob: -1.2 },
    ],
  };
  const segments = cleanSegments(whisper, 100);
  assert.equal(segments.length, 1);
  assert.deepEqual(segments[0].words.map((w) => w.text), ['こんにちは。', '元気？']);
  assert.equal(segments[0].start, 102);
  assert.equal(segments[0].end, 104);
});

test('json3ToWhisper は YouTube の自動字幕の語を並べ直し、文末と間で行にし、注記を落とす', () => {
  const json3 = {
    events: [
      { tStartMs: 0, dDurationMs: 9000000 },
      { tStartMs: 1000, dDurationMs: 4000, segs: [{ utf8: '[音楽]' }, { utf8: 'それっ', tOffsetMs: 100 }, { utf8: 'て', tOffsetMs: 500 }] },
      { tStartMs: 1900, aAppend: 1, segs: [{ utf8: '\n' }] },
      { tStartMs: 2000, dDurationMs: 3000, segs: [{ utf8: '解説' }, { utf8: 'する', tOffsetMs: 400 }, { utf8: '。', tOffsetMs: 700 }, { utf8: 'うん', tOffsetMs: 900 }] },
      { tStartMs: 6000, dDurationMs: 3000, segs: [{ utf8: '素晴らしい' }] },
    ],
  };
  const { segments } = json3ToWhisper(json3);
  assert.deepEqual(segments.map((s) => s.text), ['それって解説する。', 'うん', '素晴らしい']);
  assert.deepEqual(segments[0].words.map((w) => [w.word, w.start, w.end]), [['それっ', 1.1, 1.5], ['て', 1.5, 2], ['解説', 2, 2.4], ['する', 2.4, 2.7], ['。', 2.7, 2.9]]);
  // 行の最後の語は 0.7 秒まで、次の行は 0.8 秒以上の間で分かれる。
  assert.deepEqual([segments[1].end, segments[2].start, segments[2].end], [3.6, 6, 6.7]);
  assert.equal(cleanSegments({ segments }, 0).length, 3);
});

test('transcriptHtml は時刻を YouTube へのリンクにし、切り抜きの範囲の行に番号と飛び先を付ける', () => {
  const html = transcriptHtml({
    segments: [segmentOf('まえ', 10), segmentOf('なか<b>', 20), segmentOf('なかの続き', 25)],
    clips: [{ id: '01', start: 19, end: 30 }],
    url: 'https://www.youtube.com/watch?v=x',
  });
  const lines = html.split('\n');
  assert.match(lines[0], /^<div class="tline"><a href="https:\/\/www\.youtube\.com\/watch\?v=x&amp;t=10s"|^<div class="tline"><a href="https:\/\/www\.youtube\.com\/watch\?v=x&t=10s"/);
  assert.match(lines[1], /class="tline in" id="t-01".*<span class="tnum">01<\/span><span>なか&lt;b&gt;<\/span>/);
  assert.doesNotMatch(lines[2], /id="t-01"/);
});

test('chooseRange は山の前後で発話の間が長い所を頭と終わりにし、1/30 秒に寄せる', () => {
  const segments = [
    segmentOf('まえのはなし', 50),
    segmentOf('ここからはじまる', 64.2), // 前に 8 秒の間
    segmentOf('なかみ', 80),
    segmentOf('やま', 99),
    segmentOf('おち', 110),
    segmentOf('つぎのはなし', 118), // 前に 7.8 秒の間
  ];
  const range = chooseRange(100, segments);
  assert.equal(range.start, snap(64.2 - 0.3));
  assert.equal(range.end, snap(110.2 + 0.8));
  assert.equal(Math.round(range.start * 30), range.start * 30);
});

test('autoCuts は長い無音を詰め、drop を除き、カットの端を 1/30 秒に寄せる', () => {
  const words = [...wordsOf('あいう', 10), ...wordsOf('えお', 13)];
  const cuts = autoCuts({ range: { start: 9.5, end: 15 }, words });
  assert.equal(cuts.length, 2);
  assert.ok(cuts[0].to < 13 && cuts[1].from > 10.3, JSON.stringify(cuts));
  for (const c of cuts) {
    assert.equal(c.from, snap(c.from));
    assert.equal(c.to, snap(c.to));
  }
  const dropped = autoCuts({ range: { start: 9.5, end: 15 }, words, drop: [{ from: 12.5, to: 15 }] });
  assert.equal(dropped.length, 1);
});

test('splitChars は文節の切れ目で同じくらいの長さに分け、語の途中では折らない', async () => {
  const segmenter = await loadSegmenter();
  const text = '学生から見て校長先生はおじさんだからさ仕方がないことなんだよ';
  const chars = charTimeline(wordsOf(text, 0));
  const pieces = splitChars(chars, { maxUnits: 18, segmenter }).map(([a, b]) => text.slice(a, b));
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.every((p) => [...p].length <= 18), pieces.join('／'));
  assert.ok(!pieces.some((p) => p.endsWith('校長') || p.startsWith('先生')), pieces.join('／'));
});

test('autoTelops は相づちを出さず、かけらをつなぎ、叫びは短く大きい順に maxShouts 個まで', () => {
  const segments = [
    segmentOf('えー', 0),
    segmentOf('で', 1.2),
    segmentOf('これがいいんだよ。', 1.35),
    segmentOf('ふつうに話しているところです。', 2.6),
    segmentOf('まだまだ普通の声で話しています。', 4.5),
    segmentOf('うわあ！', 8),
    segmentOf('ぎゃあ！', 10),
    segmentOf('ひえ！', 12),
    segmentOf('この長い叫びはテロップにしない！', 14),
  ];
  // 話し声は -24 LUFS、叫んだ所だけ大きい。
  const loud = [[8, 8.4, -10], [10, 10.4, -12], [12, 12.3, -14], [14, 15.6, -9]];
  const t = Array.from({ length: 170 }, (_, k) => k / 10);
  const v = t.map((x) => loud.find(([a, b]) => x >= a && x < b)?.[2] ?? -24);
  const telops = autoTelops({ range: { start: 0, end: 17 }, segments, loudness: { t, v } });
  assert.deepEqual(telops.map((x) => [x.text, x.style]), [
    ['でこれがいいんだよ', 'normal'],
    ['ふつうに話しているところです', 'normal'],
    ['まだまだ普通の声で話しています', 'normal'],
    ['うわあ！', 'shout'],
    ['ぎゃあ！', 'shout'],
    ['ひえ！', 'normal'],
    ['この長い叫びはテロップにしない！', 'normal'],
  ]);
  for (const [i, x] of telops.entries()) {
    assert.ok(x.to - x.from >= 0.7 - 1e-9 || telops[i + 1]?.from === x.to, JSON.stringify(x));
  }
});

test('mapToOutput は詰めた所に落ちたものを落とし、元の秒を残す', () => {
  const cuts = layoutCuts('t', [{ from: 10, to: 12 }, { from: 15, to: 16 }]);
  assert.deepEqual(mapToOutput(cuts, [{ from: 11, to: 15.5, text: 'a' }, { from: 12.5, to: 14, text: 'b' }]), [
    { from: 1, to: 2.5, text: 'a', srcFrom: 11, srcTo: 15.5 },
  ]);
});

test('draftTitle は話題を含むテロップを選び、短いつなぎ言葉は避ける', () => {
  const telops = [
    { from: 90, to: 91, text: 'それがさ', style: 'shout' },
    { from: 92, to: 94, text: '校長先生はおじさんだから', style: 'normal' },
    { from: 95, to: 96, text: 'なんでそれ持ってるの？', style: 'normal' },
  ];
  assert.equal(draftTitle({ peak: 95, telops, topic: '校長' }), '「校長先生はおじさんだから」');
  assert.equal(draftTitle({ peak: 95, telops }), '「なんでそれ持ってるの？」');
  assert.equal(draftTitle({ peak: 95, telops: [], topic: '路上' }), '「路上」');
});

test('selectExpr は区間の頭からの秒で、半コマずらして端のコマを 1 枚ずつ選ぶ', () => {
  assert.equal(selectExpr([{ from: 10, to: 11 }, { from: 12, to: 12.5 }], 9.8), 'between(t,0.1833,1.1832)+between(t,2.1833,2.6832)');
});

test('zoomCrop は焦点を中心にした枠を元映像の内側に収める', () => {
  assert.deepEqual(zoomCrop({ zoom: 2, x: 0.5, y: 0.5 }, { width: 1280, height: 720 }), { w: 640, h: 360, x: 320, y: 180 });
  assert.deepEqual(zoomCrop({ zoom: 2, x: 0.95, y: 0.95 }, { width: 1280, height: 720 }), { w: 640, h: 360, x: 640, y: 360 });
});

test('buildAss は見出し・セリフ（縁 2 枚）・揺れる叫びを書く', () => {
  const ass = buildAss({
    duration: 10,
    title: '「見出し」',
    telops: [{ from: 0, to: 2, text: 'セリフ', style: 'normal' }, { from: 3, to: 4, text: '叫び！', style: 'shout' }],
    notes: [{ from: 5, to: 6, text: 'メモ' }],
  });
  assert.match(ass, /PlayResX: 1920/);
  assert.match(ass, /,Title,.*見出し/);
  assert.equal((ass.match(/,Serif(?:Outer)?,.*セリフ/g) ?? []).length, 2);
  const shouts = ass.match(/,Shout,.*叫び！/g) ?? [];
  assert.ok(shouts.length > 1);
  assert.match(shouts[0], /\\fscx125/);
  assert.match(ass, /,Note,.*メモ/);
});

test('parseArgs はコマンド・位置引数・フラグを読む', () => {
  assert.deepEqual(parseArgs(['render', '--id', 'abc', '--only', '01, 03']), {
    command: 'render', input: null, id: 'abc', videoId: null, offset: undefined, count: 8, only: ['01', '03'], hd: false, chat: true, chatFile: null, replan: false, transcript: null,
  });
  const run = parseArgs(['video.mp4', '--count', '5', '--offset', '120', '--no-chat', '--hd']);
  assert.equal(run.command, 'run');
  assert.equal(run.input, 'video.mp4');
  assert.equal(run.count, 5);
  assert.equal(run.offset, 120);
  assert.equal(run.chat, false);
  assert.equal(run.hd, true);
  assert.throws(() => parseArgs(['--id']), /値がありません/);
});
