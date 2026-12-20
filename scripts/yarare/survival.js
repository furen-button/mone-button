// 挑戦ごとの生存時間（キャプテンクルール戦など、同じ場面に何度も挑むボス戦向け）。
//
// 1 回の挑戦 = 前のやられの後に場面へ入り直してから、次のやられ（または倒した瞬間）まで。
//   開始 … 前のやられの暗転が明けた後、次のやられの直前までで最後の暗転（ゲーム画面の平均輝度 ≤ blackLuma）が明けた所。
//          クルール戦では やられ → マップ（「けっせん！キャプテンクルール」）→ 暗転 → アリーナ と進むので、
//          マップで止まっていた時間・休憩は数えない。
//   終わり … やられの暗転の頭（death.start）。倒した回はプロジェクトの survival.clearAt（コマで決めた最後の一撃の秒）。
//   マリオワールドの城のように、やられ → マップ → 入り直す場面では、城の中の扉の暗転を開始と取り違えるので、
//   プロジェクトの survival.restart（マップ画面の目印）で「入り直す画面が終わった時刻」の列（restartEnds）を渡す。
//   そのときの開始は、前のやられの暗転明け〜次のやられの間で最後に入り直す画面が終わった時刻（無ければ暗転で探す）。
// 入力の yavg は scan.js の readMetadataSeries の形（t: 秒、v: 平均輝度、等間隔）。

import { round } from './signals.js';

export const SURVIVAL_DEFAULTS = {
  blackLuma: 20,
  // やられの暗転に入りかけたサンプルを「最後の暗転」と取り違えないよう、やられの頭の少し前までを探す。
  guardSec: 0.3,
  // 暗転の長さが分からないやられ（手で足したもの）の黒の長さ。
  defaultBlackSec: 1.2,
};

/**
 * やられの列（時刻順）と倒した秒から、挑戦ごとの生存時間を求める。
 * deaths: [{ id, start, sec }]（sec = 暗転の長さ）。戻り値は
 *   [{ n, deathId, start, end, sec, clear, fallback }]（fallback = 暗転が見つからず、前のやられの暗転明けを開始にした）
 */
export function measureSurvival(yavg, deaths, { clearAt = null, restartEnds = null, ...options } = {}) {
  const o = { ...SURVIVAL_DEFAULTS, ...options };
  const { t, v } = yavg;
  if (t.length < 2) {
    throw new Error('映像の信号が短すぎます');
  }
  const dt = t[1] - t[0];
  const index = (sec) => Math.max(0, Math.min(t.length - 1, Math.round((sec - t[0]) / dt)));
  const lastBlackEnd = (from, to) => {
    for (let i = index(to); i >= index(from); i--) {
      if (v[i] <= o.blackLuma) {
        return t[i] + dt;
      }
    }
    return null;
  };

  const ends = deaths.map((d) => ({ end: d.start, deathId: d.id, blackSec: d.sec ?? o.defaultBlackSec, clear: false }));
  if (clearAt !== null) {
    const last = deaths.at(-1);
    if (last && clearAt <= last.start) {
      throw new Error(`倒した秒（${clearAt}）が最後のやられ（${last.start}）より前です`);
    }
    ends.push({ end: clearAt, deathId: null, blackSec: 0, clear: true });
  }
  const attempts = [];
  let prevEnd = 0;
  for (const [i, e] of ends.entries()) {
    const restart = restartEnds ? restartEnds.filter((x) => x >= prevEnd && x <= e.end - o.guardSec).at(-1) : undefined;
    const found = restart ?? lastBlackEnd(prevEnd, e.end - o.guardSec);
    const start = found ?? prevEnd;
    attempts.push({
      n: i + 1,
      deathId: e.deathId,
      start: round(start),
      end: round(e.end),
      sec: round(e.end - start),
      clear: e.clear,
      fallback: found === null,
    });
    prevEnd = e.end + e.blackSec;
  }
  return attempts;
}

/**
 * 入り直す画面（マップなど）が出ていた区間を、画面の一部の色（YAVG と VAVG）の列から求める。
 * series: [{ t, y, v }]（等間隔・時刻順）、spec: { y: [lo, hi], v: [lo, hi], minSec }。戻り値は [{ start, end }]。
 */
export function restartRuns(series, spec) {
  const inRange = (x, [lo, hi]) => x >= lo && x <= hi;
  const runs = [];
  let start = null;
  for (const p of series) {
    const hit = inRange(p.y, spec.y) && inRange(p.v, spec.v);
    if (hit && start === null) {
      start = p.t;
    } else if (!hit && start !== null) {
      if (p.t - start >= (spec.minSec ?? 0.5)) {
        runs.push({ start: round(start), end: round(p.t) });
      }
      start = null;
    }
  }
  return runs;
}

/**
 * プロジェクトの survival から、測る配信の列 [{ videoId, clearAt, from }] を作る。
 * 1 配信は { videoId, clearAt, restart.from }、配信をまたぐ挑戦（マリオワールドのレミー城は #2 の終わりから #3 まで）は
 * streams: [{ videoId, clearAt?, from?, restart? }]（時系列。倒した回は最後の配信の clearAt。restart は配信ごとに
 * survival.restart の一部（マップの目印の色 y / v など）を上書きする。配信で画面の明るさが違うため）。
 */
export function survivalStreams(spec) {
  if (Array.isArray(spec?.streams) && spec.streams.length > 0) {
    return spec.streams.map((s) => ({
      videoId: s.videoId, clearAt: s.clearAt ?? null, from: s.from ?? null, ...(s.restart ? { restart: s.restart } : {}),
      ...(s.elapsed ? { elapsed: elapsedWindow(s) } : {}),
    }));
  }
  if (spec?.videoId) {
    return [{ videoId: spec.videoId, clearAt: spec.clearAt ?? null, from: spec.restart?.from ?? null }];
  }
  return [];
}

// streams[i].elapsed: [from, to]（配信の中の秒）。かかった時間として数える時間帯（ユーザーが決めた区切り）。
function elapsedWindow(s) {
  const [from, to] = s.elapsed;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new Error(`${s.videoId}: survival.streams の elapsed は [開始の秒, 終わりの秒] で書いてください`);
  }
  return { from, to };
}

/**
 * 配信ごとに測った挑戦をつなぎ、通しの番号と videoId、かかった時間 elapsedSec を付ける。
 * かかった時間は配信ごとの「最初の挑戦の開始〜その挑戦の終わり」を前の配信の分に足していく（配信の間の日は数えない）。
 * 配信に elapsed（{ from, to }）があれば、クリアの回のかかった時間（グラフに出る合計）だけ、その配信の分を to - from にして数え直す
 * （各挑戦の生存時間と、ほかの回の値は変えない）。レミー城はユーザーの決めた「#2 の 2:26:00〜終わり + #3 の 0:00〜5:15:00」= 8:12:58。
 * perStream: [{ videoId, attempts, elapsed? }]（時系列）。
 */
export function joinStreamAttempts(perStream) {
  const joined = [];
  let offset = 0;
  let windowTotal = 0;
  const windowed = perStream.some((s) => s.elapsed);
  for (const { videoId, attempts, elapsed } of perStream) {
    if (attempts.length === 0) {
      windowTotal += elapsed ? elapsed.to - elapsed.from : 0;
      continue;
    }
    const first = attempts[0].start;
    const span = attempts.at(-1).end - first;
    windowTotal += elapsed ? elapsed.to - elapsed.from : span;
    for (const a of attempts) {
      joined.push({ ...a, n: joined.length + 1, videoId, elapsedSec: round(offset + a.end - first) });
    }
    offset += span;
  }
  const clear = joined.findLast((a) => a.clear);
  if (windowed && clear) {
    clear.elapsedSec = round(windowTotal);
  }
  return joined;
}

/** グラフの縦軸の上限（全挑戦の最長を 60 秒単位に切り上げる）。 */
export function survivalMaxSec(attempts) {
  const longest = Math.max(0, ...attempts.map((a) => a.sec));
  return Math.max(60, Math.ceil(longest / 60) * 60);
}

/**
 * n 本目の挑戦について、クリップ JSON の survival を作る（createVideo の telops.survival / endcaps.survival が読む）。
 *   { index, total, sec, clear, history: 1〜index 本目の生存秒, maxSec }
 */
export function survivalFor(attempts, n, maxSec = survivalMaxSec(attempts)) {
  const a = attempts[n - 1];
  if (!a) {
    throw new Error(`${n} 本目の挑戦がありません（全 ${attempts.length} 本）`);
  }
  return {
    index: n,
    total: attempts.length,
    sec: a.sec,
    clear: a.clear,
    // 最初の挑戦の開始からこの挑戦の終わりまで（休憩・寄り道も含む、かかった時間）。配信をまたぐときは joinStreamAttempts の値。
    elapsedSec: a.elapsedSec ?? round(a.end - attempts[0].start),
    history: attempts.slice(0, n).map((x) => x.sec),
    maxSec,
  };
}
