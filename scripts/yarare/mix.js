// 全部版を短くつないだ版（mix）。厳選のクリップは選択の範囲のまま、ほかのやられは「やられの瞬間」の
// 1〜3 秒にして、2 配信を時系列に全部つなぐ。左上の「やられ N 回目」はやられだけを数える
// （厳選のうち、やられではない叫びは数えず、カウンターも出さない）。
//
// 短い範囲は選択の clips[id].short に持つ（npm run yarare -- short で作り、手で直せる）。

export const SHORT_DEFAULTS = {
  minSec: 1,
  maxSec: 3,
  // 静かなやられは、暗くなり始める前の 1.5 秒を残す。
  quietSec: 1.5,
  // 叫びは立ち上がりの少し前から。
  beforeOnsetSec: 0.2,
  // 暗転（真っ黒）の頭から少しだけ黒を入れて切る。
  afterFadeSec: 0.1,
  // 叫びの山が暗転の後に来るときは、山の少し後まで伸ばす（黒は 1.3 秒まで）。
  afterPeakSec: 0.5,
  maxIntoBlackSec: 1.3,
  // 映像の信号の間隔（暗転の入り方 fadeIn はこの単位のサンプル数）。
  sampleSec: 0.1,
};

// 前のクリップと重なって詰めた結果、これより短くなったら落とす。
const MIN_KEEP_SEC = 0.5;

const round2 = (n) => Math.round(n * 100) / 100;

/** やられの候補から、やられの瞬間の 1〜3 秒の範囲を作る。 */
export function shortRange(candidate, options = {}) {
  const o = { ...SHORT_DEFAULTS, ...options };
  const { death, scream } = candidate;
  if (!death) {
    throw new Error(`${candidate.id}: やられではないので短い範囲を作れません`);
  }
  const fade = death.start;
  let end = fade + o.afterFadeSec;
  if (scream && scream.peakAt > fade) {
    end = Math.max(end, Math.min(scream.peakAt + o.afterPeakSec, fade + o.maxIntoBlackSec));
  }
  const darkening = fade - (death.fadeIn ?? 0) * o.sampleSec;
  let start = scream ? scream.onset - o.beforeOnsetSec : darkening - o.quietSec;
  start = Math.min(start, end - o.minSec);
  start = Math.max(start, end - o.maxSec);
  return { start: round2(Math.max(0, start)), end: round2(end) };
}

/** 全部版のうち厳選に入っていないやられ（短い範囲が要るもの）。 */
export function shortTargets(selection) {
  const best = new Set(selection.best);
  return selection.all.filter((id) => !best.has(id));
}

/**
 * 選択から mix の並びを作る。戻り値の segments は時系列で、各要素は
 *   { id, videoId, start, end, serif, full, death, deathId, progress }
 * full = 厳選（選択の範囲・セリフあり）、deathId = その 1 本が数えるやられの候補 id（やられでなければ null）、
 * progress = クリップ JSON の progress（やられは { index, total }、ほかは false）。
 * videos を渡すと、その配信のクリップだけで作る（キャプテンクルール戦だけの版など。番号も 1 から数え直す）。
 */
export function buildMix(selection, videoOrder, { videos = null } = {}) {
  const wanted = (id) => !videos || videos.includes(selection.clips[id].videoId);
  const best = new Set(selection.best);
  const inAll = new Set(selection.all);
  const segments = [];
  const warnings = [];
  const missing = [];
  for (const id of selection.all.filter(wanted)) {
    const c = selection.clips[id];
    if (best.has(id)) {
      segments.push({ id, videoId: c.videoId, start: c.start, end: c.end, serif: c.serif ?? '', full: true, death: true, deathId: id });
    } else if (c.short) {
      segments.push({
        id, videoId: c.videoId, start: c.short.start, end: c.short.end, serif: '', full: false, death: true, deathId: id,
      });
    } else {
      missing.push(id);
    }
  }
  if (missing.length > 0) {
    throw new Error(`短い範囲がありません（npm run yarare -- short）: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` ほか ${missing.length - 5} 件` : ''}`);
  }
  for (const id of selection.best.filter(wanted)) {
    if (!inAll.has(id)) {
      const c = selection.clips[id];
      segments.push({ id, videoId: c.videoId, start: c.start, end: c.end, serif: c.serif ?? '', full: true, death: false, deathId: null });
    }
  }
  const order = (videoId) => {
    const i = videoOrder.indexOf(videoId);
    return i < 0 ? videoOrder.length : i;
  };
  segments.sort((a, b) => order(a.videoId) - order(b.videoId) || a.start - b.start);

  // 厳選のクリップが短いやられの瞬間（短い範囲の終わり）を含むなら、短い方は流さない（同じ場面を 2 回流さないため。
  // 例: 「それダメなの？」の叫びと、その直後のやられ）。厳選がやられでない叫びなら、その回のやられとして数える。
  const dropped = new Set();
  for (const b of segments.filter((s) => s.full)) {
    for (const d of segments) {
      if (d.full || d.videoId !== b.videoId || dropped.has(d) || !(d.end > b.start && d.end <= b.end)) {
        continue;
      }
      dropped.add(d);
      if (b.death) {
        warnings.push(`${d.id} は ${b.id}（厳選のやられ）の中で起きるので、まとめて 1 回と数えます`);
      } else {
        b.death = true;
        b.deathId = d.id;
        warnings.push(`${d.id} は ${b.id}（厳選）の中で起きるので、厳選の方をやられとして数えます`);
      }
    }
  }

  // それでも前と重なるものは、頭を前の終わりまで詰める（やられの瞬間は後ろにあるので残る）。短くなりすぎたら落とす。
  const out = [];
  for (const s of segments.filter((x) => !dropped.has(x))) {
    const prev = out[out.length - 1];
    if (prev && prev.videoId === s.videoId && s.start < prev.end) {
      s.start = prev.end;
      if (s.end - s.start < MIN_KEEP_SEC) {
        warnings.push(`${s.id} は ${prev.id} と重なるので落としました`);
        continue;
      }
      warnings.push(`${s.id} の頭を ${prev.id} の終わりまで詰めました`);
    }
    out.push(s);
  }

  const total = out.filter((s) => s.death).length;
  let n = 0;
  for (const s of out) {
    s.start = round2(s.start);
    s.end = round2(s.end);
    s.progress = s.death ? { index: ++n, total } : false;
  }
  return { segments: out, warnings };
}
