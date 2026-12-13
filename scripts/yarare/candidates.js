import { findDeaths, findScreams, chatReaction, round } from './signals.js';

// やられ（暗転）と叫び（声の山）を突き合わせて候補にし、範囲と点数を付ける。
//   death+scream … 暗転の screamBeforeSec 秒前〜screamAfterSec 秒後に山がある。本命
//   death        … 静かなやられ（雑談中など）
//   scream       … やられの無い叫び（1 匹だけやられた・危なかった・笑い）。minLufs 以上だけ残す

export const DEFAULT_PAIRING = {
  screamBeforeSec: 7,
  screamAfterSec: 1,
  deathPreSec: 4.5,
  screamPreSec: 1.5,
  screamOnlyPreSec: 2.5,
  screamOnlyPostSec: 0.8,
  screamOnlyMinLufs: -12,
  // やられの近くの山でも、これより小さいものは雑談とみなして「静かなやられ」にする（-14 LUFS 前後の普通の声を除く）。
  deathScreamMinLufs: -12,
  maxSec: 10,
  screamOnlyBeforePeakSec: 5,
  screamOnlyAfterPeakSec: 4,
};

/** 1 配信ぶんの候補を作る。 */
export function buildStreamCandidates({ stream, yavg, loudness, chat, project }) {
  const pairing = { ...DEFAULT_PAIRING, ...(project.pairing ?? {}) };
  const fades = yavg ? findDeaths(yavg, project.death, stream.extraDeaths ?? []) : [];
  const screams = findScreams(loudness, project.scream);
  const used = new Set();
  const out = [];

  for (const fade of fades) {
    const near = screams
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.peakAt >= fade.start - pairing.screamBeforeSec && s.peakAt <= fade.start + pairing.screamAfterSec)
      .filter(({ s }) => s.peakLufs >= pairing.deathScreamMinLufs);
    const best = near.sort((a, b) => b.s.peakLufs - a.s.peakLufs)[0];
    if (best) {
      used.add(best.i);
    }
    const scream = best?.s ?? null;
    // 暗転（真っ黒）の頭で切る。暗転中も叫んでいれば、暗転が明けるまでは伸ばす。
    const start = Math.min(fade.start - pairing.deathPreSec, scream ? scream.onset - pairing.screamPreSec : Infinity);
    const end = scream
      ? Math.min(Math.max(fade.start + 0.1, scream.offset + 0.3), fade.end)
      : fade.start + 0.1;
    out.push(candidate({
      stream, kind: scream ? 'death+scream' : 'death', death: fade, scream,
      start: Math.max(start, end - pairing.maxSec), end, chat, project,
    }));
  }

  screams.forEach((s, i) => {
    if (used.has(i) || s.peakLufs < pairing.screamOnlyMinLufs) {
      return;
    }
    // やられの範囲に入っている山（やられの直前の 2 つ目の山など）は別の候補にしない。
    if (out.some((c) => c.death && s.peakAt >= c.range.start && s.peakAt <= c.range.end)) {
      return;
    }
    let start = s.onset - pairing.screamOnlyPreSec;
    let end = s.offset + pairing.screamOnlyPostSec;
    // 大きい声が長く続く（盛り上がった雑談など）ときは、山の前後だけにする。
    if (end - start > pairing.maxSec) {
      start = Math.max(start, s.peakAt - pairing.screamOnlyBeforePeakSec);
      end = Math.min(end, s.peakAt + pairing.screamOnlyAfterPeakSec);
    }
    out.push(candidate({ stream, kind: 'scream', death: null, scream: s, start, end, chat, project }));
  });

  return out.sort((a, b) => a.range.start - b.range.start);
}

function candidate({ stream, kind, death, scream, start, end, chat, project }) {
  const at = death ? death.start : scream.peakAt;
  const reaction = chat ? chatReaction(chat.messages, at, project.chat) : { users: 0, reactUsers: 0, samples: [] };
  const s = Math.max(0, start);
  return {
    id: `${stream.videoId}-${at.toFixed(1)}`,
    videoId: stream.videoId,
    kind,
    at: round(at, 2),
    range: { start: round(s, 2), end: round(end, 2), sec: round(end - s, 2) },
    death: death ? { start: round(death.start, 2), sec: death.sec, fadeIn: death.fadeIn, type: death.type ?? 'death' } : null,
    scream,
    chat: reaction,
    score: scoreOf({ kind, scream, reaction }),
  };
}

/** 叫びの大きさ（-16 LUFS で 0、-8 LUFS で 1）＋チャットで反応した人数 / 10 ＋やられなら 0.3。 */
export function scoreOf({ kind, scream, reaction }) {
  const loud = scream ? clamp((scream.peakLufs + 16) / 8, 0, 1.5) : 0;
  const crowd = clamp(reaction.reactUsers / 10, 0, 1.5);
  const death = kind.startsWith('death') ? 0.3 : 0;
  return round(loud + crowd + death, 3);
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
