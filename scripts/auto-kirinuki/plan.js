// 盛り上がりの候補と、編集の正本 plan.json（output/auto-kirinuki/<id>/plan.json）。
// plan.json の clips は配信の秒で書く。cuts / telops / zooms を書かなければ文字起こしと声の大きさから自動で作り、
// 書けばそれを使う（AI・人が直す所）。描画の前に出力の秒へ直す（materializeClip）。
import { describePeak, pickPeaks, round, scoreTimeline } from './highlights.js';
import {
  autoCuts, autoTelops, autoZooms, chooseRange, describeReason, draftPolicy, draftTitle,
  layoutCuts, mapToOutput, outputTime, snap, wordsIn,
} from './edit.js';

export const PLAN_VERSION = 1;

/** 時系列から候補を count 個（点数の高い順）。範囲・信号・理由を付ける。 */
export function findCandidates({ timeline, messages, segments, count, origin, duration, chatDelaySec = 4 }) {
  const score = scoreTimeline(timeline);
  const peaks = pickPeaks(score, { start: origin, count });
  const candidates = peaks.map((p, i) => {
    const signals = describePeak(timeline, p.at, messages, { chatDelaySec });
    const range = chooseRange(p.at, segments, { duration, origin });
    return { rank: i + 1, peak: p.at, score: p.score, range, signals, reason: describeReason(signals, timeline.hasChat) };
  });
  return { score, candidates };
}

/** 候補の上位 count 本を、自動の編集で plan にする。 */
export function draftPlan({ state, info, candidates, count, segments, loudness, focus, chat, segmenter }) {
  const picked = candidates.slice(0, count).sort((a, b) => a.peak - b.peak);
  const clips = picked.map((c, i) => {
    const range = { start: c.range.start, end: c.range.end };
    const words = wordsIn(segments, range.start, range.end);
    const telops = autoTelops({ range, segments, loudness, segmenter });
    const cuts = autoCuts({ range, words, loudness });
    const keptSec = cuts.reduce((sum, x) => sum + x.to - x.from, 0);
    return {
      id: String(i + 1).padStart(2, '0'),
      title: draftTitle({ peak: c.peak, telops, topic: c.signals.topic }),
      start: range.start,
      end: range.end,
      peak: c.peak,
      rank: c.rank,
      score: c.score,
      reason: c.reason,
      topic: c.signals.topic,
      policy: draftPolicy({ signals: c.signals, rangeSec: range.end - range.start, keptSec, cutCount: Math.max(0, cuts.length - 1), telops }),
      chatSamples: c.signals.chatSamples,
    };
  });
  return {
    version: PLAN_VERSION,
    id: state.id,
    videoId: state.videoId,
    streamTitle: info.title,
    uploadDate: info.uploadDate,
    url: info.url,
    source: state.source,
    offset: state.offset,
    focus,
    chat,
    generatedBy: 'auto',
    generatedAt: new Date().toISOString(),
    clips,
  };
}

function checkRanges(id, name, list) {
  for (const [i, x] of (list ?? []).entries()) {
    if (!(Number.isFinite(x.from) && Number.isFinite(x.to) && x.to > x.from)) {
      throw new Error(`${id}: ${name}[${i}] は { from, to }（配信の秒、from < to）で書いてください`);
    }
  }
}

/**
 * plan の 1 本を、描画できる形（出力の秒）にする。
 *   cuts   … 書いてあればそれ（配信の秒の残す区間）、無ければ autoCuts（drop を引く）
 *   telops … 書いてあればそれ、無ければ autoTelops（replace で文言を直す）
 *   zooms  … 書いてあればそれ（zoom / x / y は省略可）、無ければ叫びのテロップで寄る（顔が分かったときだけ）
 *   notes  … 上の補足の帯（配信の秒）
 */
export function materializeClip({ clip, segments, loudness, focus, segmenter, title = clip.title }) {
  const range = { start: clip.start, end: clip.end };
  if (!(range.end > range.start)) {
    throw new Error(`${clip.id}: start < end にしてください`);
  }
  for (const name of ['cuts', 'drop', 'telops', 'notes', 'zooms']) {
    checkRanges(clip.id, name, clip[name]);
  }
  const words = wordsIn(segments, range.start, range.end);
  const srcCuts = clip.cuts
    ? [...clip.cuts].sort((a, b) => a.from - b.from).map((c) => ({ from: snap(c.from), to: snap(c.to) }))
    : autoCuts({ range, words, loudness, drop: clip.drop ?? [] });
  const cuts = layoutCuts(clip.id, srcCuts.filter((c) => c.to > c.from));
  const srcTelops = clip.telops ?? autoTelops({ range, segments, loudness, replace: clip.replace ?? [], segmenter });
  const telops = mapToOutput(cuts, srcTelops.map((t) => ({ style: 'normal', ...t })));
  const notes = mapToOutput(cuts, clip.notes ?? []);
  const srcZooms = clip.zooms ?? (focus ? autoZooms(srcTelops.map((t) => ({ style: 'normal', ...t }))) : []);
  const zooms = mapToOutput(cuts, srcZooms).map((z) => ({
    from: z.from, to: z.to, zoom: z.zoom ?? 1.35, x: z.x ?? focus?.x ?? 0.5, y: z.y ?? focus?.y ?? 0.5,
  }));
  const duration = cuts.at(-1).end;
  return {
    id: clip.id,
    title,
    start: range.start,
    end: range.end,
    duration: round(duration, 3),
    cuts: cuts.map(({ from, to, start, end }) => ({ from, to, start, end })),
    telops,
    notes,
    zooms,
    posterAt: round(Math.min(duration - 0.1, outputTime(cuts, clip.peak ?? range.start, 'start') + 0.5), 2),
    auto: { cuts: !clip.cuts, telops: !clip.telops, zooms: !clip.zooms },
  };
}
