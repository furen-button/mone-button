// 時系列（輝度・音量）から、やられ（ゲーム画面の暗転）と叫び（声の大きさの山）を取り出す。
// 入力は scan.js の readMetadataSeries の形（t: 秒の列、v: 値の列、等間隔）。

/** 等間隔の列の中央値を、step ごとに間引いた窓で求める（窓の端は列の端で切る）。 */
export function rollingMedian(values, halfWindow, step = 10, sample = 10) {
  const out = new Float32Array(values.length);
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    if (i % step === 0) {
      const lo = Math.max(0, i - halfWindow);
      const hi = Math.min(values.length, i + halfWindow);
      const picked = [];
      for (let k = lo; k < hi; k += sample) {
        picked.push(values[k]);
      }
      picked.sort((a, b) => a - b);
      last = picked[picked.length >> 1];
    }
    out[i] = last;
  }
  return out;
}

/**
 * ゲーム画面が黒い（平均輝度 YAVG が blackLuma 以下）連続区間のうち、やられの暗転らしいものを返す。
 *   - 長さが [minSec, maxSec]（スーパードンキーコング2 のやられは約 1.2 秒）
 *   - 直前 isolationSec 秒に別の暗転が無い（リセットはタイトル → Select Game → マップで暗転が数秒おきに続く）
 *   - 暗転に入る途中の明るさのサンプル数（fadeIn）が fadeInFrames の範囲。やられは約 0.3 秒で暗くなる
 *     （10fps で 1〜2 サンプル）。ステージを抜ける（残機稼ぎ）・マップの場面切り替えも 1.2 秒暗転するが、
 *     一時停止からの瞬時の暗転（0）か、約 1 秒かけたゆっくりの暗転（5 以上）になる。
 * YMAX（最も明るい画素）で見ると、暗転中に残る 1 画素で黒が途切れて取りこぼすので平均を使う。
 * 各暗転には、明けた後（0.3〜1.3 秒後）の平均輝度 afterLuma も付ける。
 */
export function findFades(yavg, { blackLuma, minSec, maxSec, isolationSec = 0, fadeInFrames = null }) {
  const runs = [];
  const { t, v } = yavg;
  const dt = t.length > 1 ? (t[t.length - 1] - t[0]) / (t.length - 1) : 0.1;
  let start = -1;
  for (let i = 0; i <= v.length; i++) {
    const black = i < v.length && v[i] <= blackLuma;
    if (black && start < 0) {
      start = i;
    } else if (!black && start >= 0) {
      const sec = (i - start) * dt;
      runs.push({
        start: t[start], end: t[start] + sec, sec: round(sec, 2),
        fadeIn: fadeInCount(v, start, blackLuma, dt), afterLuma: round(meanBetween(yavg, t[start] + sec + 0.3, t[start] + sec + 1.3), 1),
      });
      start = -1;
    }
  }
  return runs.filter((run, k) => {
    if (run.sec < minSec || run.sec > maxSec) {
      return false;
    }
    if (fadeInFrames && (run.fadeIn < fadeInFrames[0] || run.fadeIn > fadeInFrames[1])) {
      return false;
    }
    const prev = runs[k - 1];
    return !prev || run.start - prev.end > isolationSec;
  });
}

/**
 * やられの暗転をまとめて返す。どれも { start, end, sec, fadeIn, afterLuma } に種類（type）を付ける。
 *   death    … findFades の条件（約 1.2 秒・入り方 1〜3 サンプル）。明けるとマップに戻る
 *   gameOver … 残機 0 のやられ。暗転が長く（約 2.5 秒）、明けると黒地に GAME OVER の文字だけなので暗い。
 *              ステージへ入り直す暗転も 2〜3 秒だが、明けるとステージの画面なので明るさで分ける
 *   manual   … 条件では拾えないやられ（K.ルールの掃除機に吸い込まれるとゆっくり暗くなる）を、
 *              コマで確かめて時刻（暗転の頭の秒）を書いたもの。その時刻から 0.3 秒以内に始まる黒い区間を使う
 */
export function findDeaths(yavg, death, extraStarts = []) {
  const out = findFades(yavg, death).map((run) => ({ ...run, type: 'death' }));
  if (death.gameOver) {
    const g = death.gameOver;
    const runs = findFades(yavg, { ...death, minSec: g.minSec, maxSec: g.maxSec })
      .filter((run) => run.afterLuma <= g.afterMaxLuma);
    out.push(...runs.map((run) => ({ ...run, type: 'gameOver' })));
  }
  if (extraStarts.length > 0) {
    const all = findFades(yavg, { blackLuma: death.blackLuma, minSec: 0.5, maxSec: 5 });
    for (const at of extraStarts) {
      const run = all.find((r) => Math.abs(r.start - at) <= 0.3);
      if (!run) {
        throw new Error(`手で足したやられの時刻に暗転がありません: ${at} 秒`);
      }
      if (!out.some((r) => r.start === run.start)) {
        out.push({ ...run, type: 'manual' });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function meanBetween({ t, v }, from, to) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] >= from && t[i] < to) {
      sum += v[i];
      n++;
    }
  }
  return n > 0 ? sum / n : NaN;
}

/** 黒の直前にある「いつもの明るさ（1.5〜0.5 秒前の中央値）の 9 割未満・黒より明るい」サンプルの数。 */
export function fadeInCount(v, blackIndex, blackLuma, dt) {
  const lo = Math.max(0, blackIndex - Math.round(1.5 / dt));
  const hi = Math.max(lo + 1, blackIndex - Math.round(0.5 / dt));
  const ref = [...v.slice(lo, hi)].sort((a, b) => a - b)[(hi - lo) >> 1] ?? 0;
  let n = 0;
  for (let k = blackIndex - 1; k >= 0 && n < Math.round(2 / dt) && v[k] > blackLuma && v[k] < 0.9 * ref; k--) {
    n++;
  }
  return n;
}

/**
 * 声の大きさの山を探す。momentary loudness が周囲（±baselineSec/2）の中央値より riseLu 以上大きく、
 * かつ minLufs を超えたフレームを山とし、mergeSec 以内の山はまとめる。
 * 各山は、山の前後で「周囲 + riseLu/2」を下回るまでを声の区間（onset〜offset）とする。
 */
export function findScreams(loudness, { baselineSec, riseLu, minLufs, mergeSec }) {
  const { t, v } = loudness;
  const hz = t.length > 1 ? (t.length - 1) / (t[t.length - 1] - t[0]) : 10;
  const base = rollingMedian(v, Math.round((baselineSec * hz) / 2));
  const hot = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] >= minLufs && v[i] - base[i] >= riseLu) {
      hot.push(i);
    }
  }
  const groups = [];
  for (const i of hot) {
    const g = groups.at(-1);
    if (g && t[i] - t[g.last] <= mergeSec) {
      g.last = i;
      if (v[i] > v[g.peak]) {
        g.peak = i;
      }
    } else {
      groups.push({ first: i, last: i, peak: i });
    }
  }
  return groups.map((g) => {
    const edge = (i) => base[i] + riseLu / 2;
    let on = g.first;
    while (on > 0 && v[on - 1] >= edge(on - 1) && t[g.first] - t[on - 1] < 4) {
      on--;
    }
    let off = g.last;
    while (off < v.length - 1 && v[off + 1] >= edge(off + 1) && t[off + 1] - t[g.last] < 4) {
      off++;
    }
    return {
      onset: t[on],
      peakAt: t[g.peak],
      offset: t[off],
      peakLufs: round(v[g.peak], 1),
      riseLu: round(v[g.peak] - base[g.peak], 1),
      loudSec: round((g.last - g.first) / hz, 1),
    };
  });
}

/** 秒 t から [t+from, t+to] に書かれたチャットの数・投稿者数・反応語を数える。 */
export function chatReaction(messages, t, { delaySec, words }) {
  const [from, to] = delaySec;
  const lo = lowerBound(messages, t + from);
  const authors = new Set();
  const reactAuthors = new Set();
  const samples = [];
  for (let i = lo; i < messages.length && messages[i].t <= t + to; i++) {
    const m = messages[i];
    authors.add(m.author);
    if (words.some((w) => m.text.includes(w))) {
      reactAuthors.add(m.author);
      if (samples.length < 6) {
        samples.push(m.text.slice(0, 30));
      }
    }
  }
  return { users: authors.size, reactUsers: reactAuthors.size, samples };
}

function lowerBound(messages, t) {
  let lo = 0;
  let hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (messages[mid].t < t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function round(n, digits = 2) {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
}
