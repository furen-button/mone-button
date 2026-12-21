import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { findFades, findDeaths, findScreams, chatReaction, rollingMedian } from './signals.js';
import { buildStreamCandidates, scoreOf } from './candidates.js';
import { collapseRepeats } from './transcribe.js';
import { parseElapsed, gameAreaCrop, readMetadataSeries } from './scan.js';
import { applyReviewChanges, validateSelection, draftSerif, draftSelection } from './selection.js';
import { clipBase, clipGain, clipJson, cutSpec, cutState, formatQuietProposals, gatedLoudness, MIX_SHORT_MAX_BOOST_DB, momentaryBlocks, planMix, quietProposals, streamGains, trashedDataBases, writeCutRecord } from './export.js';
import { joinStreamAttempts, measureSurvival, restartRuns, survivalFor, survivalMaxSec, survivalStreams } from './survival.js';
import { buildMix, shortRange } from './mix.js';
import { buildReviewRows } from './review.js';
import { exportSerifTiming, selectedTimingValid, timingTargets } from './serif-timing.js';

/** 10Hz の等間隔の列を作る。fn(秒) が値。 */
function series(sec, fn, hz = 10) {
  const n = Math.round(sec * hz);
  const t = new Float64Array(n);
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = i / hz;
    v[i] = fn(i / hz);
  }
  return { t, v };
}

const PROJECT = {
  death: { blackLuma: 20, minSec: 1.05, maxSec: 1.4, isolationSec: 4, fadeInFrames: [1, 3] },
  scream: { baselineSec: 60, riseLu: 10, minLufs: -16, mergeSec: 3 },
  chat: { delaySec: [1, 15], words: ['おしい', '草'] },
};

/** やられの暗転: t0 の 0.2 秒前から 2 サンプルかけて暗くなり、sec 秒黒い。 */
const deathFade = (t, t0, sec, level = 60) => {
  if (t >= t0 - 0.2 && t < t0) {
    return level * (t < t0 - 0.1 ? 0.75 : 0.45);
  }
  return t >= t0 && t < t0 + sec ? 16 : null;
};

describe('findFades', () => {
  it('長さが範囲内の暗転だけを返す', () => {
    // 10〜11.2 秒（1.2 秒）＝やられ、30〜32.2 秒（2.2 秒）＝入り直し、50〜50.3 秒＝短すぎ
    const yavg = series(60, (t) => deathFade(t, 10, 1.2) ?? ((t >= 30 && t < 32.2) || (t >= 50 && t < 50.3) ? 16 : 60));
    const fades = findFades(yavg, PROJECT.death);
    assert.equal(fades.length, 1);
    assert.equal(fades[0].fadeIn, 2);
    assert.ok(Math.abs(fades[0].start - 10) < 0.05);
    assert.ok(Math.abs(fades[0].sec - 1.2) < 0.05);
  });

  it('リセット（数秒おきに続く暗転）の 2 回目以降は外す', () => {
    const yavg = series(60, (t) => deathFade(t, 12.3, 1.2) ?? (t >= 10 && t < 11 ? 16 : 60));
    assert.equal(findFades(yavg, PROJECT.death).length, 0);
  });

  it('一時停止からの瞬時の暗転・1 秒かけたゆっくりの暗転（ステージを抜けた）は外す', () => {
    const instant = series(60, (t) => (t >= 10 && t < 11.2 ? 16 : 60));
    assert.equal(findFades(instant, PROJECT.death).length, 0);
    const slow = series(60, (t) => {
      if (t >= 9 && t < 10) {
        return 60 - (t - 9) * 40;
      }
      return t >= 10 && t < 11.2 ? 16 : 60;
    });
    assert.equal(findFades(slow, PROJECT.death).length, 0);
  });
});

describe('findDeaths', () => {
  const death = { ...PROJECT.death, gameOver: { minSec: 2.2, maxSec: 2.7, afterMaxLuma: 35 } };

  it('明けた後が暗い長い暗転はゲームオーバー、明るい（ステージに入り直す）ものは外す', () => {
    // 10 秒: やられ（明けるとマップ 119）、30 秒: ゲームオーバー（明けると GAME OVER 24）、
    // 50 秒: 入り直し（同じ長さで明けるとステージ 60）
    const yavg = series(70, (t) => {
      const fade = deathFade(t, 10, 1.2) ?? deathFade(t, 30, 2.5) ?? deathFade(t, 50, 2.5);
      if (fade !== null) {
        return fade;
      }
      if (t >= 11.2 && t < 14) {
        return 119;
      }
      return t >= 32.5 && t < 40 ? 24 : 60;
    });
    const deaths = findDeaths(yavg, death);
    assert.deepEqual(deaths.map((d) => [Math.round(d.start), d.type]), [[10, 'death'], [30, 'gameOver']]);
    assert.ok(deaths[1].afterLuma <= 25);
  });

  it('手で足した時刻の暗転は条件に合わなくても入れ、暗転が無ければ止める', () => {
    // 20 秒からの 1 秒かけたゆっくりの暗転（掃除機に吸い込まれたやられ）
    const yavg = series(60, (t) => {
      if (t >= 19 && t < 20) {
        return 60 - (t - 19) * 40;
      }
      return t >= 20 && t < 21.3 ? 16 : 60;
    });
    assert.equal(findDeaths(yavg, death).length, 0);
    const deaths = findDeaths(yavg, death, [20.1]);
    assert.equal(deaths.length, 1);
    assert.equal(deaths[0].type, 'manual');
    assert.throws(() => findDeaths(yavg, death, [40]), /暗転がありません/);
  });
});

describe('findScreams', () => {
  it('周囲より大きく -16 LUFS を超える山を、前後の声の区間つきで返す', () => {
    // 普段は -38 LUFS、20.0〜21.0 秒に -9 LUFS の叫び、その前後 0.5 秒は -20 LUFS
    const loud = series(120, (t) => {
      if (t >= 20 && t < 21) {
        return -9;
      }
      if (t >= 19.5 && t < 21.5) {
        return -20;
      }
      return -38;
    });
    const screams = findScreams(loud, PROJECT.scream);
    assert.equal(screams.length, 1);
    const s = screams[0];
    assert.equal(s.peakLufs, -9);
    assert.ok(s.riseLu >= 28);
    assert.ok(s.onset <= 19.6 && s.onset >= 19.4, `onset ${s.onset}`);
    assert.ok(s.offset >= 21.3, `offset ${s.offset}`);
  });

  it('普段の声の大きさ（-16 LUFS 未満）は拾わない', () => {
    const loud = series(120, (t) => (t >= 20 && t < 21 ? -18 : -40));
    assert.equal(findScreams(loud, PROJECT.scream).length, 0);
  });
});

describe('rollingMedian', () => {
  it('窓の中央値を返す', () => {
    const v = Float32Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 0 : 10));
    const m = rollingMedian(v, 20, 1, 1);
    assert.ok(m[50] === 0 || m[50] === 10);
  });
});

describe('chatReaction', () => {
  it('遅れの窓の中で反応語を書いた人数を数える', () => {
    const messages = [
      { t: 9, author: 'a', text: '草' },
      { t: 12, author: 'b', text: 'おしい！' },
      { t: 13, author: 'b', text: 'おしい' },
      { t: 14, author: 'c', text: 'こんばんは' },
      { t: 40, author: 'd', text: '草' },
    ];
    const r = chatReaction(messages, 10, PROJECT.chat);
    assert.equal(r.users, 2);
    assert.equal(r.reactUsers, 1);
  });
});

describe('buildStreamCandidates', () => {
  const stream = { videoId: 'abcdefghijk' };
  const yavg = series(200, (t) => deathFade(t, 50, 1.2) ?? deathFade(t, 150, 1.2) ?? 60);
  // 48 秒に叫び（50 秒のやられの 2 秒前）、100 秒にやられと無関係の叫び。150 秒のやられは静か。
  const loudness = series(200, (t) => {
    if ((t >= 48 && t < 49) || (t >= 100 && t < 101)) {
      return -9;
    }
    return -38;
  });
  const chat = { messages: [{ t: 52, author: 'a', text: 'おしい' }] };

  it('やられ＋叫び・静かなやられ・叫びだけに分け、範囲を付ける', () => {
    const list = buildStreamCandidates({ stream, yavg, loudness, chat, project: PROJECT });
    assert.deepEqual(list.map((c) => c.kind), ['death+scream', 'scream', 'death']);
    const [ds, sc, quiet] = list;
    assert.ok(ds.range.start <= 47.9 && ds.range.start >= 45, `start ${ds.range.start}`);
    assert.ok(ds.range.end >= 50 && ds.range.end <= 51.2, `end ${ds.range.end}`);
    assert.equal(ds.chat.reactUsers, 1);
    assert.ok(sc.range.start < 100 && sc.range.end > 101);
    assert.ok(Math.abs(quiet.range.end - 150.1) < 0.05);
    assert.ok(ds.score > quiet.score);
  });

  it('映像の信号が無ければ叫びだけで作る', () => {
    const list = buildStreamCandidates({ stream, yavg: null, loudness, chat: null, project: PROJECT });
    assert.deepEqual(list.map((c) => c.kind), ['scream', 'scream']);
  });
});

describe('scoreOf', () => {
  it('叫びの大きさ・チャット・やられを足す', () => {
    assert.equal(scoreOf({ kind: 'death', scream: null, reaction: { reactUsers: 0 } }), 0.3);
    assert.equal(scoreOf({ kind: 'scream', scream: { peakLufs: -8 }, reaction: { reactUsers: 5 } }), 1.5);
  });
});

describe('collapseRepeats', () => {
  it('Whisper の繰り返しを詰める', () => {
    assert.equal(collapseRepeats('あ'.repeat(40)), 'あ'.repeat(10));
    assert.equal(collapseRepeats(`うわ${'来た'.repeat(30)}!`), `うわ${'来た'.repeat(5)}!`);
    assert.equal(collapseRepeats('逆逆逆逆だから逆だ'), '逆逆逆逆だから逆だ');
  });
});

describe('scan の補助', () => {
  it('parseElapsed は時:分:秒・分:秒・負を読む', () => {
    assert.equal(parseElapsed('1:02:03'), 3723);
    assert.equal(parseElapsed('2:03'), 123);
    assert.equal(parseElapsed('-0:05'), -5);
    assert.equal(parseElapsed('abc'), null);
  });

  it('gameAreaCrop は偶数 px で画面内に収める', () => {
    assert.deepEqual(gameAreaCrop({ x: 0, y: 0, w: 0.7, h: 1 }), { w: 336, h: 270, x: 0, y: 0 });
    const c = gameAreaCrop({ x: 0.9, y: 0, w: 0.5, h: 1 });
    assert.ok(c.x + c.w <= 480 && c.w % 2 === 0);
  });

  it('readMetadataSeries は metadata=print の出力を読む', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-'));
    const file = path.join(dir, 'm.txt');
    fs.writeFileSync(file, [
      'frame:0    pts:0       pts_time:0',
      'lavfi.r128.M=-120.7',
      'frame:1    pts:4800    pts_time:0.1',
      'lavfi.r128.M=-inf',
      'frame:2    pts:9600    pts_time:0.2',
      'lavfi.r128.M=-23.5',
      '',
    ].join('\n'));
    const s = readMetadataSeries(file, 'lavfi.r128.M');
    assert.deepEqual(Array.from(s.t), [0, 0.1, 0.2]);
    assert.deepEqual(Array.from(s.v), [-120.69999694824219, -120, -23.5]);
  });
});

describe('validateSelection', () => {
  it('参照切れ・重複・外したものの混入・範囲を検出する', () => {
    const ok = { videoId: 'abcdefghijk', start: 1, end: 3 };
    const problems = validateSelection({
      clips: { a: ok, b: { ...ok, end: 1.2 } },
      all: ['a', 'a', 'x'],
      best: ['b'],
      promote: [],
      rejected: { b: '雑談' },
    });
    assert.equal(problems.length, 4);
  });
});

describe('clipBase', () => {
  it('public/data と同じ規則で名前を付ける', () => {
    assert.equal(clipBase({ uploadDate: '2026-01-25', videoId: 'r9nast8PwPA' }, { start: 3707.4, end: 3712.9 }),
      '2026-01-25-r9nast8PwPA-003707-003712');
  });
});

describe('draftSerif', () => {
  it('定型文を消し、！？を全角にして区切り、長ければ後ろ側を残す', () => {
    assert.equal(draftSerif('ご視聴ありがとうございました'), '');
    assert.equal(draftSerif('あれぇぇ!?うぅぅ'), 'あれぇぇ！？ うぅぅ');
    assert.equal(draftSerif('あ、あ、あ、あ、きたきたきたきたきた!うわぁ!そこで!うわぁ!うわぁ!'), 'うわぁ！ そこで！ うわぁ！ うわぁ！');
  });
});

describe('draftSelection', () => {
  it('全部版はやられ全部、厳選版は離れた高得点を時系列に並べる', () => {
    const c = (id, kind, at, score, deathNo) => ({
      id, videoId: 'abcdefghijk', kind, at, score, range: { start: at - 4, end: at + 0.1 }, ...(deathNo ? { deathNo, death: {} } : {}),
    });
    const candidates = [c('a', 'death+scream', 100, 2, 1), c('b', 'scream', 120, 3), c('d', 'death', 300, 0.3, 2), c('e', 'scream', 500, 1)];
    const s = draftSelection({ candidates, transcriptOf: () => 'うわー', bestCount: 2, gapSec: 60 });
    assert.deepEqual(s.all, ['a', 'd']);
    assert.deepEqual(s.best, ['b', 'e']);
    assert.equal(s.clips.a.deathNo, 1);
    assert.deepEqual(validateSelection(s), []);
  });

  it('外した候補は全部版にも厳選版にも入れず、理由を引き継ぐ', () => {
    const c = (id, kind, at, score, deathNo) => ({
      id, videoId: 'abcdefghijk', kind, at, score, range: { start: at - 4, end: at + 0.1 }, ...(deathNo ? { deathNo, death: {} } : {}),
    });
    const candidates = [c('a', 'death+scream', 100, 2, 1), c('b', 'scream', 120, 3), c('d', 'death', 300, 0.3, 2)];
    const rejected = { a: 'お店の出入り', b: 'ゲームの音' };
    const s = draftSelection({ candidates, transcriptOf: () => '', bestCount: 2, rejected });
    assert.deepEqual(s.all, ['d']);
    assert.equal(s.clips.d.deathNo, 1);
    assert.deepEqual(s.best, []);
    assert.deepEqual(s.rejected, rejected);
    assert.deepEqual(validateSelection(s), []);
  });
});

describe('shortRange', () => {
  const death = (start, fadeIn = 2) => ({ start, sec: 1.2, fadeIn, type: 'death' });
  it('静かなやられは暗くなり始める前の 1.5 秒から暗転の頭まで', () => {
    assert.deepEqual(shortRange({ id: 'a', death: death(100, 2), scream: null }), { start: 98.3, end: 100.1 });
    // ゆっくり暗くなるやられ（入り方 6 = 0.6 秒）は、その分だけ前から。
    assert.deepEqual(shortRange({ id: 'a', death: death(100, 6), scream: null }), { start: 97.9, end: 100.1 });
  });
  it('叫びがあれば叫びの頭から。長ければ 3 秒、短ければ 1 秒に収める', () => {
    const scream = (onset, peakAt) => ({ onset, peakAt, offset: peakAt + 1, peakLufs: -9 });
    assert.deepEqual(shortRange({ id: 'a', death: death(100), scream: scream(98.5, 99.2) }), { start: 98.3, end: 100.1 });
    assert.deepEqual(shortRange({ id: 'a', death: death(100), scream: scream(93, 96) }), { start: 97.1, end: 100.1 });
    assert.deepEqual(shortRange({ id: 'a', death: death(100), scream: scream(99.8, 99.9) }), { start: 99.1, end: 100.1 });
  });
  it('叫びの山が暗転の後なら、山の少し後まで（黒は 1.3 秒まで）', () => {
    const scream = { onset: 99.5, peakAt: 100.4, offset: 101.5, peakLufs: -8 };
    assert.deepEqual(shortRange({ id: 'a', death: death(100), scream }), { start: 99.3, end: 100.9 });
    const late = { onset: 99.5, peakAt: 101.2, offset: 102, peakLufs: -8 };
    assert.deepEqual(shortRange({ id: 'a', death: death(100), scream: late }), { start: 99.3, end: 101.3 });
  });
  it('やられでない候補には作れない', () => {
    assert.throws(() => shortRange({ id: 'x', death: null, scream: {} }), /やられではない/);
  });
});

describe('buildMix', () => {
  const v1 = 'aaaaaaaaaaa';
  const v2 = 'bbbbbbbbbbb';
  const clip = (videoId, start, end, extra = {}) => ({ videoId, start, end, serif: 'セリフ', kind: 'death', ...extra });
  const selection = () => ({
    clips: {
      d1: clip(v1, 10, 18, { short: { start: 16, end: 18 } }),
      d2: clip(v1, 40, 48, { serif: '厳選のやられ' }),
      s1: clip(v1, 60, 69, { kind: 'scream', serif: '厳選の叫び' }),
      d3: clip(v1, 61, 66, { short: { start: 63.5, end: 65.6 } }),
      d4: clip(v1, 68, 74, { short: { start: 68.5, end: 70.6 } }),
      d5: clip(v2, 5, 9, { short: { start: 7, end: 9 } }),
    },
    all: ['d1', 'd2', 'd3', 'd4', 'd5'],
    best: ['d2', 's1'],
    promote: [],
    rejected: {},
  });

  it('厳選は選択の範囲とセリフ、ほかは短い範囲でセリフ無し。やられだけを時系列で数える', () => {
    const { segments, warnings } = buildMix(selection(), [v1, v2]);
    assert.deepEqual(segments.map((s) => [s.id, s.start, s.end, s.serif]), [
      ['d1', 16, 18, ''],
      ['d2', 40, 48, '厳選のやられ'],
      ['s1', 60, 69, '厳選の叫び'],
      ['d4', 69, 70.6, ''],
      ['d5', 7, 9, ''],
    ]);
    // d3 のやられの瞬間（65.6 秒）は厳選の叫び s1 の中なので、s1 をその回として数える。
    assert.deepEqual(segments.map((s) => s.progress), [
      { index: 1, total: 5 }, { index: 2, total: 5 }, { index: 3, total: 5 }, { index: 4, total: 5 }, { index: 5, total: 5 },
    ]);
    // d4 は s1 と重なる頭だけ詰める。
    assert.equal(warnings.length, 2);
  });

  it('やられと重ならない厳選の叫びは数えず、カウンターを出さない', () => {
    const s = selection();
    s.clips.d3.short = { start: 50, end: 52 };
    s.clips.d3.start = 47;
    const { segments } = buildMix(s, [v1, v2]);
    const s1 = segments.find((x) => x.id === 's1');
    assert.equal(s1.progress, false);
    assert.deepEqual(segments.filter((x) => x.progress).map((x) => x.progress.index), [1, 2, 3, 4, 5]);
  });

  it('短い範囲が無いやられがあれば止まる', () => {
    const s = selection();
    delete s.clips.d1.short;
    assert.throws(() => buildMix(s, [v1, v2]), /短い範囲がありません/);
  });

  it('各やられの 1 本に数えたやられの id を持たせ、厳選の叫びが数え直したときはそのやられの id にする', () => {
    const { segments } = buildMix(selection(), [v1, v2]);
    assert.deepEqual(segments.map((s) => [s.id, s.deathId]), [['d1', 'd1'], ['d2', 'd2'], ['s1', 'd3'], ['d4', 'd4'], ['d5', 'd5']]);
  });

  it('videos を渡すとその配信だけで作り、番号も 1 から数える', () => {
    const { segments } = buildMix(selection(), [v1, v2], { videos: [v2] });
    assert.deepEqual(segments.map((s) => [s.id, s.progress]), [['d5', { index: 1, total: 1 }]]);
  });
});

describe('生存時間（measureSurvival・survivalFor）', () => {
  // 黒（輝度 5）: 配信の頭 0〜1 秒、やられ 30〜31.2 秒、マップからアリーナへの暗転 35〜36 秒、やられ 80〜81.2 秒、暗転 85〜86 秒。
  const black = [[0, 1], [30, 31.2], [35, 36], [80, 81.2], [85, 86]];
  const yavg = series(130, (t) => (black.some(([a, b]) => t >= a - 1e-9 && t < b - 1e-9) ? 5 : 60));
  const deaths = [{ id: 'd1', start: 30, sec: 1.2 }, { id: 'd2', start: 80, sec: 1.2 }];

  it('開始は前のやられの後で最後の暗転が明けた所（マップの時間は数えない）、終わりはやられの暗転の頭', () => {
    const attempts = measureSurvival(yavg, deaths, { clearAt: 120 });
    assert.deepEqual(attempts.map((a) => [a.n, a.deathId, a.start, a.end, a.sec, a.clear, a.fallback]), [
      [1, 'd1', 1, 30, 29, false, false],
      [2, 'd2', 36, 80, 44, false, false],
      [3, null, 86, 120, 34, true, false],
    ]);
  });

  it('暗転が見つからなければ前のやられの暗転明けから測り、fallback を付ける', () => {
    const bright = series(130, (t) => (t >= 30 && t < 31.2 ? 5 : 60));
    const attempts = measureSurvival(bright, [{ id: 'd1', start: 30, sec: 1.2 }, { id: 'd2', start: 50, sec: 1.2 }]);
    assert.deepEqual(attempts.map((a) => [a.start, a.sec, a.fallback]), [[0, 30, true], [31.2, 18.8, true]]);
  });

  it('入り直す画面（マップ）が終わった時刻があれば、暗転より優先して挑戦の開始にする', () => {
    // 城の中の扉の暗転（40 秒）があっても、マップが終わった 32 秒から測る。
    const doors = series(130, (t) => ((t >= 30 && t < 31.2) || (t >= 40 && t < 40.5) ? 5 : 60));
    const attempts = measureSurvival(doors, [{ id: 'd1', start: 30, sec: 1.2 }, { id: 'd2', start: 60, sec: null }],
      { restartEnds: [10, 32] });
    assert.deepEqual(attempts.map((a) => [a.start, a.sec, a.fallback]), [[10, 20, false], [32, 28, false]]);
  });

  it('入り直す画面は目印の色が minSec 以上続いた区間', () => {
    const pts = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75].map((t, i) => ({ t, y: [180, 180, 180, 50, 180, 50, 50, 50][i], v: 134 }));
    assert.deepEqual(restartRuns(pts, { y: [175, 192], v: [130, 138], minSec: 0.5 }), [{ start: 0, end: 0.75 }]);
  });

  it('倒した秒が最後のやられより前なら止まる', () => {
    assert.throws(() => measureSurvival(yavg, deaths, { clearAt: 70 }), /最後のやられ/);
  });

  it('クリップ JSON の survival はその回までの履歴と、全体で共通の縦軸の上限を持つ', () => {
    const attempts = measureSurvival(yavg, deaths, { clearAt: 120 });
    assert.equal(survivalMaxSec(attempts), 60);
    assert.deepEqual(survivalFor(attempts, 2), { index: 2, total: 3, sec: 44, clear: false, elapsedSec: 79, history: [29, 44], maxSec: 60 });
    assert.deepEqual(survivalFor(attempts, 3), { index: 3, total: 3, sec: 34, clear: true, elapsedSec: 119, history: [29, 44, 34], maxSec: 60 });
    assert.equal(survivalMaxSec([{ sec: 232.5 }]), 240);
  });

  it('配信をまたぐ挑戦は通しの番号にし、かかった時間は配信ごとのプレイ時間を足す', () => {
    const a = [{ n: 1, deathId: 'x1', start: 100, end: 130, sec: 30, clear: false, fallback: false },
      { n: 2, deathId: 'x2', start: 140, end: 160, sec: 20, clear: false, fallback: false }];
    const b = [{ n: 1, deathId: 'y1', start: 10, end: 25, sec: 15, clear: false, fallback: false },
      { n: 2, deathId: null, start: 30, end: 70, sec: 40, clear: true, fallback: false }];
    const joined = joinStreamAttempts([{ videoId: 'A', attempts: a }, { videoId: 'B', attempts: b }, { videoId: 'C', attempts: [] }]);
    assert.deepEqual(joined.map((x) => [x.n, x.videoId, x.elapsedSec]), [[1, 'A', 30], [2, 'A', 60], [3, 'B', 75], [4, 'B', 120]]);
    assert.deepEqual(survivalFor(joined, 4), { index: 4, total: 4, sec: 40, clear: true, elapsedSec: 120, history: [30, 20, 15, 40], maxSec: 60 });
  });

  it('survival の配信は videoId 1 本でも streams でも同じ形にする', () => {
    assert.deepEqual(survivalStreams({ videoId: 'A', clearAt: 9, restart: { from: 5 } }), [{ videoId: 'A', clearAt: 9, from: 5 }]);
    assert.deepEqual(survivalStreams({ streams: [{ videoId: 'A', from: 3 }, { videoId: 'B', clearAt: 9 }], restart: { from: 5 } }),
      [{ videoId: 'A', clearAt: null, from: 3 }, { videoId: 'B', clearAt: 9, from: null }]);
    assert.deepEqual(survivalStreams({ streams: [{ videoId: 'A', restart: { y: [150, 160] } }] }),
      [{ videoId: 'A', clearAt: null, from: null, restart: { y: [150, 160] } }]);
    assert.deepEqual(survivalStreams({}), []);
  });
});

describe('生存時間付きの mix（planMix）', () => {
  const v1 = 'aaaaaaaaaaa';
  const v2 = 'bbbbbbbbbbb';
  const clip = (videoId, start, end, extra = {}) => ({ videoId, start, end, serif: 'セリフ', kind: 'death', ...extra });
  const selection = () => ({
    clips: {
      x1: clip(v1, 5, 9, { short: { start: 7, end: 9 } }),
      d1: clip(v2, 10, 18, { short: { start: 16, end: 18 } }),
      d2: clip(v2, 40, 48, { serif: '厳選のやられ' }),
      win: clip(v2, 125, 130, { kind: 'scream', serif: '倒した！' }),
    },
    all: ['x1', 'd1', 'd2'],
    best: ['d2', 'win'],
    promote: [],
    rejected: {},
  });
  const survivalData = {
    videoId: v2,
    attempts: [
      { n: 1, deathId: 'd1', start: 1, end: 18, sec: 17, clear: false },
      { n: 2, deathId: 'd2', start: 20, end: 47, sec: 27, clear: false },
      { n: 3, deathId: null, start: 50, end: 120, sec: 70, clear: true },
    ],
  };
  const spec = { name: 'mix-test', videos: [v2], survival: true };

  it('やられに挑戦の番号と生存時間を付け、倒した回は倒した後の場面のクリップに付ける', () => {
    const { segments, warnings } = planMix(selection(), [v1, v2], spec, survivalData);
    assert.deepEqual(segments.map((s) => [s.id, s.progress, s.survival?.index ?? null, s.survival?.clear ?? null]), [
      ['d1', { index: 1, total: 2 }, 1, false],
      ['d2', { index: 2, total: 2 }, 2, false],
      ['win', false, 3, true],
    ]);
    assert.deepEqual(segments[1].survival, { index: 2, total: 3, sec: 27, clear: false, elapsedSec: 46, history: [17, 27], maxSec: 120 });
    assert.deepEqual(warnings, []);
  });

  it('生存時間が無い・配信が違う・生存時間に無いやられがあれば止まる', () => {
    assert.throws(() => planMix(selection(), [v1, v2], spec, null), /生存時間がありません/);
    assert.throws(() => planMix(selection(), [v1, v2], { ...spec, videos: [v1] }, survivalData), /videos にありません/);
    const other = { ...survivalData, attempts: survivalData.attempts.filter((a) => a.deathId !== 'd2') };
    assert.throws(() => planMix(selection(), [v1, v2], spec, other), /生存時間に無いやられ/);
  });

  it('survival の無い mix は今までどおり（全配信・通し番号・生存時間なし）', () => {
    const { segments } = planMix(selection(), [v1, v2]);
    assert.deepEqual(segments.map((s) => [s.id, s.progress, s.survival]), [
      ['x1', { index: 1, total: 3 }, undefined],
      ['d1', { index: 2, total: 3 }, undefined],
      ['d2', { index: 3, total: 3 }, undefined],
      ['win', false, undefined],
    ]);
  });
});

describe('短くつないだ版の音量（clipGain）', () => {
  it('既定はクリップ自身を -23 LUFS に揃え、上げるときはピークで止める', () => {
    assert.deepEqual(clipGain({ integrated: -31, truePeak: -8.9 }), { gainDb: 6.9, reason: 'peak' });
    assert.deepEqual(clipGain({ integrated: -20, truePeak: -1 }), { gainDb: -3, reason: 'target' });
  });

  it('短い所は上げる幅を +3 dB までにし、下げる方は -23 LUFS まで下げる', () => {
    assert.equal(MIX_SHORT_MAX_BOOST_DB, 3);
    // #19 の 4184 秒: 本体 -31 LUFS。そのまま揃えると +6.9 dB だが、+3 dB で止める。
    assert.deepEqual(clipGain({ integrated: -31, truePeak: -8.9 }, 3), { gainDb: 3, reason: 'boost-cap' });
    // ピークの方が先に効くならピークで止める。
    assert.deepEqual(clipGain({ integrated: -26, truePeak: -3.5 }, 3), { gainDb: 1.5, reason: 'peak' });
    // 叫びは今までどおり -23 まで下げる。
    assert.deepEqual(clipGain({ integrated: -12, truePeak: -1 }, 3), { gainDb: -11, reason: 'target' });
    // 測れない（無音）なら触らない。
    assert.deepEqual(clipGain({ integrated: -Infinity, truePeak: -Infinity }, 3), { gainDb: 0, reason: 'unmeasurable' });
  });
});

describe('セリフの表示区間（serifTiming）', () => {
  // 範囲 100〜110 秒、セリフ 3 かたまり。推定した範囲を range に持つ。
  const timed = () => ({
    videoId: 'AAAAAAAAAAA', start: 100, end: 110, serif: 'あ！ ドンキー！ お前動けたんかい！',
    serifTiming: { range: { start: 100, end: 110 }, source: 'auto', method: 'speech', confidence: 1, cues: [
      { text: 'あ！', start: 3, end: 5 }, { text: 'ドンキー！', start: 3, end: 5 }, { text: 'お前動けたんかい！', start: 6, end: 10 },
    ] },
  });

  it('今の範囲・セリフで推定したものだけ有効にする', () => {
    assert.equal(selectedTimingValid(timed()), true);
    assert.equal(selectedTimingValid({ ...timed(), start: 98 }), false);
    assert.equal(selectedTimingValid({ ...timed(), serif: 'あ！ ドンキー！' }), false);
    assert.equal(selectedTimingValid({ ...timed(), serifTiming: undefined }), false);
  });

  it('推定するのは厳選の 2 かたまり以上で、推定済み・手で直したものは除く（force で推定済みも）', () => {
    const selection = {
      best: ['done', 'stale', 'single', 'manual', 'new'],
      clips: {
        done: timed(),
        stale: { ...timed(), end: 112 },
        single: { videoId: 'AAAAAAAAAAA', start: 0, end: 5, serif: 'あああ' },
        manual: { ...timed(), start: 90, serifTiming: { ...timed().serifTiming, source: 'manual' } },
        new: { videoId: 'BBBBBBBBBBB', start: 0, end: 5, serif: 'えっ ああ' },
      },
    };
    assert.deepEqual(timingTargets(selection), ['stale', 'new']);
    assert.deepEqual(timingTargets(selection, { force: true }), ['done', 'stale', 'new']);
    assert.deepEqual(timingTargets(selection, { video: 'AAAAAAAAAAA' }), ['stale']);
    assert.deepEqual(timingTargets(selection, { only: ['new'] }), ['new']);
    assert.throws(() => timingTargets(selection, { only: ['nothing'] }), /clips に無い id/);
  });

  it('書き出しは range を外して渡し、mix で頭を詰めた分だけずらす。古い・セリフ無しは付けない', () => {
    const c = timed();
    const same = exportSerifTiming(c, { ...c });
    assert.equal(same.range, undefined);
    assert.deepEqual(same.cues.map((x) => [x.start, x.end]), [[3, 5], [3, 5], [6, 10]]);
    const trimmed = exportSerifTiming(c, { ...c, start: 102 });
    assert.deepEqual(trimmed.cues.map((x) => [x.start, x.end]), [[1, 3], [1, 3], [4, 8]]);
    assert.equal(exportSerifTiming({ ...c, start: 98 }, { ...c, start: 98 }), null);
    // mix の短い所はセリフ無し。
    assert.equal(exportSerifTiming(c, { ...c, start: 108, serif: '' }), null);
  });
});

describe('applyReviewChanges', () => {
  const base = () => ({
    clips: {
      a: { videoId: 'v', start: 10, end: 14, serif: 'あ' },
      b: { videoId: 'v', start: 5, end: 9, serif: '' },
    },
    all: ['a'], best: [], promote: [], rejected: {},
  });

  it('印・セリフ・出る時刻を当て、時刻は新しいセリフと照らす', () => {
    const text = [
      'timing a {"cues":[{"text":"え","start":0.5,"end":1.5},{"text":"お","start":1.5,"end":4}]}',
      'serif a "え お"',
      '+all b',
      '+best a',
      '# コメント',
    ].join('\n');
    const { selection, errors } = applyReviewChanges(base(), text);
    assert.deepEqual(errors, []);
    assert.deepEqual(selection.all, ['b', 'a']);
    assert.deepEqual(selection.best, ['a']);
    assert.equal(selection.clips.a.serif, 'え お');
    assert.deepEqual(selection.clips.a.serifTiming, { range: { start: 10, end: 14 }, source: 'manual', cues: [
      { text: 'え', start: 0.5, end: 1.5 }, { text: 'お', start: 1.5, end: 4 }] });
  });

  it('確認した（ok）と、直したクリップに checked を付ける。一覧の出し入れだけでは付けない', () => {
    const { selection, errors, applied } = applyReviewChanges(base(), 'ok b\nserif a "い"\n+best a');
    assert.deepEqual(errors, []);
    assert.equal(selection.clips.a.checked, true);
    assert.equal(selection.clips.b.checked, true);
    assert.ok(applied.includes('ok b'));
    const listOnly = applyReviewChanges(base(), '+best a').selection;
    assert.equal(listOnly.clips.a.checked, undefined);
  });

  it('範囲を先に当て、時刻は新しい範囲の長さと照らす', () => {
    const text = [
      'timing a {"cues":[{"text":"あ","start":0,"end":5.5}]}',
      'range a {"start":9,"end":15}',
    ].join('\n');
    const { selection, errors } = applyReviewChanges(base(), text);
    assert.deepEqual(errors, []);
    assert.deepEqual([selection.clips.a.start, selection.clips.a.end], [9, 15]);
    assert.deepEqual(selection.clips.a.serifTiming.range, { start: 9, end: 15 });
    assert.equal(applyReviewChanges(base(), 'range a {"start":10,"end":10.2}').errors.length, 1);
  });

  it('合わない時刻・読めない行は誤りにして、元の選択は変えない', () => {
    const original = base();
    const { errors } = applyReviewChanges(original, 'timing a {"cues":[{"text":"い","start":0,"end":1}]}\nhello\n-all z');
    assert.equal(errors.length, 3);
    assert.equal(original.clips.a.serifTiming, undefined);
  });
});


describe('テロップの演出（telopEffects）', () => {
  it('やられの秒は暗転の頭から deathLeadSec 戻し、叫びは表示区間の音量で決め、手書きを優先する', async () => {
    const { telopEffects } = await import('./export.js');
    const loudness = { t: Float64Array.from([100, 100.5, 101, 101.5, 102]), v: Float32Array.from([-30, -10, -30, -30, -20]) };
    const timing = { cues: [{ start: 0, end: 0.8 }, { start: 1.2, end: 2 }] };
    const clip = { start: 100, end: 102, serif: 'うわー！ そっか' };
    assert.deepEqual(telopEffects({ id: 'v-104.0', clip, timing, loudness, deathLeadSec: 3 }), { deathAt: 1, serifBig: [0] });
    assert.deepEqual(telopEffects({ id: 'v-104.0', clip: { ...clip, serif: '「ゲーム」 そっか' }, timing, loudness }), { deathAt: 4 });
    assert.deepEqual(telopEffects({ id: 'v-104.0', clip: { ...clip, serif: 'うわー' }, loudness }), { deathAt: 4, serifBig: true });
    assert.deepEqual(telopEffects({ id: 'v-104.0', clip: { ...clip, deathAt: 101.5, serifBig: false }, timing, loudness }), { deathAt: 1.5 });
    assert.deepEqual(telopEffects({ id: 'v-200.0', clip: { ...clip, kind: 'clear', announce: '39 回目' }, timing, loudness, bigLufs: -5 }),
      { announce: '39 回目' });
  });
});

describe('区間の音量・やられ以外の場面', () => {
  it('audioGain は区間だけを持ち上げ、端をなめらかにつなぐ volume の式になる', async () => {
    const { sectionGainFilter } = await import('./export.js');
    assert.equal(sectionGainFilter(undefined), null);
    assert.equal(sectionGainFilter([{ start: 0, end: 6.2, db: 0 }]), null);
    assert.equal(sectionGainFilter([{ start: 0, end: 6.2, db: 6 }]),
      "volume='(1+0.995*clip(min((t-(-0.15))/0.15,(6.35-t)/0.15),0,1))':eval=frame");
  });

  it('場面（kind: scene）にはやられスタンプを付けず、予告とセリフの揺れは付ける', async () => {
    const { telopEffects } = await import('./export.js');
    const loudness = { t: Float64Array.from([100.5]), v: Float32Array.from([-10]) };
    assert.deepEqual(telopEffects({ id: 'v-101.0', clip: { start: 100, end: 102, kind: 'scene', serif: '行くぞー！', announce: 'ボス戦' }, loudness }),
      { serifBig: true, announce: 'ボス戦' });
  });
});

describe('サイトに置くクリップ（promote）', () => {
  const stream = { videoId: 'os5nL_EGbFg', title: 't', uploadDate: '2026-12-12' };
  const clip = { videoId: 'os5nL_EGbFg', start: 10816.2, end: 10821.4, serif: '' };

  it('自動生成の印を付ける（全部版などの書き出しには付けない）', async () => {
    const promoted = await clipJson({ stream, clip, id: 'os5nL_EGbFg-10823.1', project: 'mario-morton', durationSec: 20000,
      category: 'やられ', generatedAt: '2026-12-15T00:00:00.000Z' });
    assert.deepEqual(promoted.autoGenerated, { by: 'yarare', at: '2026-12-15T00:00:00.000Z', source: 'mario-morton os5nL_EGbFg-10823.1' });
    const listed = await clipJson({ stream, clip, id: 'x', project: 'p', durationSec: 20000, category: 'やられ' });
    assert.equal(listed.autoGenerated, undefined);
  });

  it('dev で削除して trash/data に退避したクリップ名を集める', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-trash-'));
    for (const f of ['2026-12-12-a-000001-000002.json', '2026-12-12-b-000003-000004.1765700000000.json', 'x.mp4']) {
      fs.writeFileSync(path.join(dir, f), '{}');
    }
    assert.deepEqual([...trashedDataBases(dir)].sort(), ['2026-12-12-a-000001-000002', '2026-12-12-b-000003-000004']);
    assert.equal(trashedDataBases(path.join(dir, 'none')).size, 0);
  });
});

describe('確認ページの並び（buildReviewRows）', () => {
  it('やられは配信の順（プロジェクトの streams）→ 配信の中の秒に並べる', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-review-'));
    const ctx = { project: { streams: [{ videoId: 'first' }, { videoId: 'second' }] }, signalDir: () => dir };
    const cand = (videoId, at) => ({ id: `${videoId}-${at}`, videoId, kind: 'death', range: { start: at - 4, end: at }, death: { start: at, sec: 1.2 } });
    const candidates = [cand('second', 100), cand('first', 500), cand('second', 50), cand('first', 900)];
    const clip = (c) => ({ videoId: c.videoId, start: c.range.start, end: c.range.end, serif: '', kind: 'death' });
    const selection = { clips: Object.fromEntries(candidates.map((c) => [c.id, clip(c)])), all: candidates.map((c) => c.id), best: [], promote: [], rejected: {} };
    selection.clips['second-300'] = { videoId: 'second', start: 296, end: 300, serif: '', kind: 'death' };
    selection.all.push('second-300');
    const { deaths } = buildReviewRows({ ctx, candidates, selection, picked: true });
    assert.deepEqual(deaths.map((r) => r.id), ['first-500', 'first-900', 'second-50', 'second-100', 'second-300']);
  });
});

describe('高画質キャッシュの切り出しの記録', () => {
  it('範囲を 1 秒未満動かしても（ファイル名が同じでも）切り直しにする', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-cut-'));
    const hq = path.join(dir, '2026-12-13-v-008815-008823.mp4');
    const spec = cutSpec({ src: '/src.mp4', start: 8815.2, end: 8822.5, maxBoostDb: undefined, audioGain: undefined });
    assert.equal(cutState(hq, spec), 'missing');
    fs.writeFileSync(hq, 'x');
    assert.equal(cutState(hq, spec), 'unknown');
    writeCutRecord(hq, spec);
    assert.equal(cutState(hq, spec), 'current');
    assert.equal(cutState(hq, cutSpec({ src: '/src.mp4', start: 8815.2, end: 8823.21 })), 'stale');
    assert.equal(cutState(hq, cutSpec({ src: '/src.mp4', start: 8815.2, end: 8822.5, audioGain: [{ start: 0, end: 1, db: 6 }] })), 'stale');
    // ファイルを別の手段で書き換えたら（fixCacheAudio など）切り直す。
    fs.writeFileSync(hq, 'xy');
    assert.equal(cutState(hq, spec), 'stale');
  });
});

describe('配信をまたぐかかった時間の時間帯（elapsed）', () => {
  it('クリアの回のかかった時間だけ、配信ごとの [from, to] の合計にする（ほかの回・生存時間は変えない）', () => {
    const joined = joinStreamAttempts([
      { videoId: 'a', elapsed: { from: 8760, to: 19438 }, attempts: [{ start: 8800, end: 8850, sec: 50, clear: false }] },
      { videoId: 'b', elapsed: { from: 0, to: 18900 }, attempts: [
        { start: 100, end: 160, sec: 60, clear: false },
        { start: 18670, end: 18858, sec: 188, clear: true },
      ] },
    ]);
    assert.deepEqual(joined.map((a) => a.elapsedSec), [50, 50 + 60, 29578]);
    assert.deepEqual(joined.map((a) => a.sec), [50, 60, 188]);
    assert.deepEqual(survivalStreams({ streams: [{ videoId: 'a', elapsed: [8760, 19438] }] })[0].elapsed, { from: 8760, to: 19438 });
    assert.throws(() => survivalStreams({ streams: [{ videoId: 'a', elapsed: [10, 5] }] }));
  });
});

describe('配信ごとの音量（loudness.mode: stream）', () => {
  // 10Hz の momentary。from〜to 秒を v LUFS にした系列。
  const series = (parts, end = 30) => {
    const t = [];
    const v = [];
    for (let i = 4; i <= end * 10; i++) {
      const sec = i / 10;
      t.push(sec);
      v.push(parts.find((p) => sec > p.from && sec <= p.to)?.v ?? -120);
    }
    return { t: Float64Array.from(t), v: Float32Array.from(v) };
  };

  it('ゲートは絶対 -70・相対 -10 で、同じ値なら integrated はその値', () => {
    assert.equal(gatedLoudness([-120, -80]), null);
    assert.ok(Math.abs(gatedLoudness([-20, -20, -20, -120]) - -20) < 1e-9);
    // 相対ゲート（-20 の平均の 10 LU 下）より小さい -40 は数えない
    assert.ok(Math.abs(gatedLoudness([-20, -20, -40]) - -20) < 1e-9);
  });

  it('momentary の窓は範囲に丸ごと入るものだけ', () => {
    const s = series([{ from: 0, to: 30, v: -20 }]);
    assert.equal(momentaryBlocks(s, 1, 2).length, 7); // 終わりが 1.4〜2.0 の窓
    assert.deepEqual(momentaryBlocks(null, 1, 2), []);
  });

  it('配信ごとに選んだ範囲をつないだ音が -23 LUFS になるゲインを 0.5 dB に丸める', () => {
    const a = series([{ from: 0, to: 30, v: -17.3 }]);
    const b = series([{ from: 0, to: 30, v: -25 }]);
    const gains = streamGains([
      { videoId: 'A', start: 1, end: 5 }, { videoId: 'A', start: 10, end: 12 }, { videoId: 'B', start: 1, end: 3 },
    ], (id) => ({ A: a, B: b })[id]);
    assert.deepEqual(gains.get('A'), { integrated: -17.3, gainDb: -5.5 });
    assert.deepEqual(gains.get('B'), { integrated: -25, gainDb: 2 });
    assert.throws(() => streamGains([{ videoId: 'C', start: 1, end: 3 }], () => null), /loudness\.txt/);
  });

  it('切り出しの記録は配信ごとのゲインのときだけ gainDb を持つ', () => {
    assert.equal('gainDb' in cutSpec({ src: '/s.mp4', start: 1, end: 2 }), false);
    assert.equal(cutSpec({ src: '/s.mp4', start: 1, end: 2, gainDb: -5.5 }).gainDb, -5.5);
  });

  it('小さい声の提案はセリフのあるクリップのかたまりだけで、audioGain 済み・注釈・同じ区間は見ない', () => {
    const s = series([{ from: 10, to: 12, v: -20 }, { from: 12, to: 14, v: -32 }]);
    const cues = [{ text: '来た！', start: 0, end: 2 }, { text: 'なんだこれ', start: 2, end: 4 }, { text: 'まじで', start: 2, end: 4 },
      { text: '（泣）', start: 2, end: 4 }];
    const selection = {
      clips: {
        quiet: { videoId: 'A', start: 10, end: 14, serif: '来た！ なんだこれ まじで （泣）', serifTiming: { range: { start: 10, end: 14 }, cues } },
        silent: { videoId: 'A', start: 12, end: 14, serif: '' },
        done: { videoId: 'A', start: 12, end: 14, serif: 'なんだこれ', audioGain: [{ start: 0, end: 2, db: 10 }] },
        whole: { videoId: 'A', start: 12, end: 14, serif: 'なんだこれ' },
        loudEnough: { videoId: 'A', start: 10, end: 14, serif: '来た！' },
      },
    };
    const proposals = quietProposals({ selection, ids: ['quiet', 'silent', 'done', 'whole', 'loudEnough'], seriesOf: () => s, gainOf: () => -3 });
    assert.deepEqual(proposals.map((p) => [p.id, p.n]), [['quiet', 1], ['whole', 4]]);
    assert.deepEqual(proposals[0].sections, [{ start: 2, end: 4, text: 'なんだこれ', lufs: -35, db: 13 }]);
    assert.deepEqual(proposals[1].sections.map((x) => [x.start, x.end, x.db]), [[0, 2, 13]]);
    const text = formatQuietProposals(proposals, new Map([['A', { integrated: -20, gainDb: -3 }]]));
    assert.match(text, /1 回目 quiet/);
    assert.match(text, /"audioGain": \[\{"start":2,"end":4,"db":13\}\]/);
  });
});
