import { chunkKey, splitSerifChunks, validateSerifTiming } from './serif-chunks.js';
import { displayGroups, TIMING_DEFAULTS } from './serif-align.js';

export function cueGroups(cues) {
  const groups = [];
  cues.forEach((cue, index) => {
    const last = groups.at(-1);
    if (last && last.start === cue.start && last.end === cue.end) {
      last.indices.push(index);
    } else {
      groups.push({ indices: [index], start: cue.start, end: cue.end });
    }
  });
  return groups;
}

// いまの cue から、発話区間ごとに属するかたまりの番号を戻す。重なりは「始まり〜終わりから tailSec を引いた所」
// （言っている所の目安）で測り、0.15 秒以上重なる表示はすべて入れる。かたまりの頭が区間の中にあれば、重なりが短くても
// 入れる（区間の終わり際から言い始め、次の区間へ続く所。0.15 秒未満だと落ちて、作り直すと頭が次の区間まで遅れる）。
export function assignmentFromCues(cues, regions, tailSec = TIMING_DEFAULTS.tailSec) {
  const groups = cueGroups(cues);
  return regions.map((region) => groups.flatMap((group) => {
    const speechEnd = Math.max(group.start, group.end - tailSec);
    const overlap = Math.min(region.end, speechEnd) - Math.max(region.start, group.start);
    const startsInside = group.start >= region.start && group.start < region.end;
    return overlap >= 0.15 - 1e-9 || (startsInside && overlap > 1e-9) ? group.indices : [];
  }));
}

// 対応の並びが正しいか。区間ごとの番号は連続し、空でない区間を順に見て、最初の番号も最後の番号も減らない
// （一緒に出すかたまりが 2 つの区間にまたがる [4,5],[4,5] や、1 つのかたまりが続く [0,1],[1,2] は正しい）。
export function isAssignmentOrdered(assignment, chunkCount) {
  let previous = null;
  for (const indices of assignment) {
    if (!Array.isArray(indices)) {
      return false;
    }
    for (const [k, index] of indices.entries()) {
      if (!Number.isInteger(index) || index < 0 || index >= chunkCount || (k > 0 && index !== indices[k - 1] + 1)) {
        return false;
      }
    }
    if (!indices.length) {
      continue;
    }
    if (previous && (indices[0] < previous[0] || indices.at(-1) < previous.at(-1))) {
      return false;
    }
    previous = indices;
  }
  return true;
}

function weights(serif) {
  return splitSerifChunks(serif).map((text) => Math.max(1, [...chunkKey(text)].length));
}

export function defaultAssignment(serif, regions) {
  const lengths = weights(serif);
  const totalChars = lengths.reduce((sum, length) => sum + length, 0);
  const totalTime = regions.reduce((sum, region) => sum + region.end - region.start, 0);
  let elapsed = 0;
  return regions.map((region) => {
    const start = elapsed;
    elapsed += region.end - region.start;
    let used = 0;
    return lengths.flatMap((length, index) => {
      const from = used / totalChars * totalTime;
      used += length;
      const to = used / totalChars * totalTime;
      return Math.min(elapsed, to) - Math.max(start, from) > 1e-9 ? [index] : [];
    });
  });
}

// 対応から cue を作る。options.hints（いまの cue）があれば、対応を変えていない所はいまの時刻を保つ。
// - 対応を変えていない区間（assignmentFromCues(hints) と同じ番号）では、各かたまりの範囲を「区間」と「いまの表示の
//   始まり〜終わりから tailSec を引いた所」の重なりにする。変えた区間は文字数の比で分ける。
// - 属する区間の組がいまと同じで、その区間がどれも変わっていないかたまりは、いまの範囲をそのまま使う（区間の外から
//   言い始めた頭や、一緒に出している表示を保つ）。何も変えずに作り直したとき、時刻が変わらないようにするため。
// - いまの時刻を使った結果が並ばなければ（変えた所と食い違うとき）、hints を使わずに作り直す。
export function timingFromAssignment({ serif, regions, assignment, duration, options = {} }) {
  const { hints, ...rest } = options;
  const settings = { ...TIMING_DEFAULTS, ...rest };
  const usable = Array.isArray(hints) && validateSerifTiming(serif, { cues: hints }, duration);
  if (usable) {
    try {
      return buildTiming({ serif, regions, assignment, duration, settings, hints });
    } catch {
      // いまの時刻と変えた所が食い違うときは、下で hints を使わずに作り直す。
    }
  }
  return buildTiming({ serif, regions, assignment, duration, settings, hints: null });
}

function buildTiming({ serif, regions, assignment, duration, settings, hints }) {
  const chunks = splitSerifChunks(serif);
  const lengths = weights(serif);
  if (!Number.isFinite(duration) || duration <= 0 || !chunks.length
      || !Number.isFinite(settings.minShowSec) || settings.minShowSec <= 0
      || !Number.isFinite(settings.tailSec) || settings.tailSec < 0
      || !Number.isFinite(settings.bridgeSec) || settings.bridgeSec < 0
      || !Array.isArray(assignment) || assignment.length !== regions.length) {
    throw new Error('対応とクリップの長さを確認してください。');
  }
  regions.forEach((region, r) => {
    if (!Number.isFinite(region.start) || !Number.isFinite(region.end)
        || region.start < 0 || region.end > duration || region.end <= region.start
        || (r > 0 && regions[r - 1].end > region.start)) {
      throw new Error('発話区間が不正です。');
    }
  });
  if (!isAssignmentOrdered(assignment, chunks.length)) {
    throw new Error('かたまりの対応は連続した番号を順番に指定してください。');
  }
  const derived = hints ? assignmentFromCues(hints, regions, settings.tailSec) : null;
  const same = (a, b) => a.length === b.length && a.every((value, k) => value === b[k]);
  const unchangedRegion = assignment.map((indices, r) => !!derived && same(indices, derived[r]));
  const regionsOf = (table, index) => table.flatMap((indices, r) => indices.includes(index) ? [r] : []);
  const hintSpan = (index) => ({ start: hints[index].start,
    end: Math.max(hints[index].start, hints[index].end - settings.tailSec) });
  const spans = chunks.map(() => null);
  const others = [];
  regions.forEach((region, r) => {
    const indices = assignment[r];
    if (!indices.length) {
      others.push(region);
      return;
    }
    const hinted = unchangedRegion[r] ? indices.map((index) => {
      const span = hintSpan(index);
      const start = Math.max(region.start, span.start);
      const end = Math.min(region.end, span.end);
      return end > start ? { start, end } : null;
    }) : [];
    const total = indices.reduce((sum, index) => sum + lengths[index], 0);
    let used = 0;
    for (const [k, index] of indices.entries()) {
      let start = region.start + (region.end - region.start) * used / total;
      used += lengths[index];
      let end = region.start + (region.end - region.start) * used / total;
      if (unchangedRegion[r]) {
        if (!hinted[k]) {
          continue;
        }
        ({ start, end } = hinted[k]);
      }
      spans[index] = { start: Math.min(spans[index]?.start ?? start, start), end: Math.max(spans[index]?.end ?? end, end) };
    }
  });
  const kept = chunks.map((_, index) => {
    const now = regionsOf(assignment, index);
    return !!derived && now.length > 0 && same(now, regionsOf(derived, index)) && now.every((r) => unchangedRegion[r]);
  });
  kept.forEach((keep, index) => {
    if (keep) {
      spans[index] = hintSpan(index);
    }
  });
  // いまの表示の中（言い終えた後の tailSec など）で始まる台本外の区間では、保ったかたまりの表示を切らない。
  // 推定は whisper の文字で台本外を決めるので、音量だけの区間で切ると何も変えなくても終わりが早まる。
  const cutters = others.filter((region) => !kept.some((keep, index) => keep
    && region.start >= hints[index].start && region.start < hints[index].end));
  if (!spans.some(Boolean)) {
    throw new Error('少なくとも1つのかたまりを発話区間に対応させてください。');
  }
  for (let i = 1; i < spans.length; i++) {
    const before = spans.slice(0, i).filter(Boolean).at(-1);
    if (spans[i] && before && spans[i].start < before.start - 1e-9) {
      throw new Error('かたまりの範囲が前後で入れ替わりました。');
    }
  }
  const cues = new Array(chunks.length);
  for (const group of displayGroups(spans, duration, settings, cutters)) {
    for (const index of group.indices) {
      cues[index] = { text: chunks[index], start: Math.min(duration, Math.round(group.showStart * 1e6) / 1e6),
        end: Math.min(duration, Math.round(group.showEnd * 1e6) / 1e6) };
    }
  }
  const timing = { source: 'manual', cues };
  if (!validateSerifTiming(serif, timing, duration)) {
    throw new Error('表示区間を作れません。対応を確認してください。');
  }
  return timing;
}

export function moveGroupEdge(cues, groupIndex, edge, time, duration) {
  const groups = cueGroups(cues);
  const group = groups[groupIndex];
  if (!group || !['start', 'end'].includes(edge) || !Number.isFinite(time)
      || !Number.isFinite(duration) || duration <= 0) {
    return cues;
  }
  const lower = edge === 'start' ? groups[groupIndex - 1]?.end ?? 0 : group.start + 0.1;
  const upper = edge === 'start' ? group.end - 0.1 : Math.min(duration, groups[groupIndex + 1]?.start ?? duration);
  // 丸めた後にも隣との重なりと最短表示時間を守る。
  const min = Math.ceil((lower - 1e-9) * 100);
  const max = Math.floor((upper + 1e-9) * 100);
  if (min > max) {
    return cues;
  }
  const value = Math.max(0, Math.max(min, Math.min(max, Math.round(time * 100)))) / 100;
  return cues.map((cue, index) => group.indices.includes(index) ? { ...cue, [edge]: value } : { ...cue });
}

export function joinGroups(cues, groupIndex) {
  const groups = cueGroups(cues);
  const previous = groups[groupIndex - 1];
  const group = groups[groupIndex];
  if (!previous || !group) {
    return cues;
  }
  const indices = new Set([...previous.indices, ...group.indices]);
  return cues.map((cue, index) => indices.has(index)
    ? { ...cue, start: previous.start, end: group.end } : { ...cue });
}

export function splitGroup(cues, groupIndex, boundary, {
  serif, regions = [], tailSec = TIMING_DEFAULTS.tailSec, bridgeSec = TIMING_DEFAULTS.bridgeSec,
}) {
  const group = cueGroups(cues)[groupIndex];
  if (!group || !group.indices.includes(boundary) || !group.indices.includes(boundary + 1)
      || !Number.isFinite(tailSec) || tailSec < 0 || !Number.isFinite(bridgeSec) || bridgeSec < 0) {
    return cues;
  }
  const lengths = weights(serif);
  if (lengths.length !== cues.length) {
    return cues;
  }
  const total = group.indices.reduce((sum, index) => sum + lengths[index], 0);
  const left = group.indices.filter((index) => index <= boundary);
  const fraction = left.reduce((sum, index) => sum + lengths[index], 0) / total;
  const target = group.start + (group.end - group.start) * fraction;
  // 文字数の境目から無音区間までの距離が最短の切れ目を選ぶ。同距離なら先の切れ目。
  let nearest;
  let distance = Infinity;
  for (let i = 0; i + 1 < regions.length; i++) {
    const start = regions[i].end;
    const end = regions[i + 1].start;
    if (start < group.start || end > group.end || start >= end) {
      continue;
    }
    const delta = Math.max(start - target, target - end, 0);
    if (delta < distance) {
      nearest = { start, end };
      distance = delta;
    }
  }
  let leftEnd = target;
  let rightStart = target;
  if (nearest) {
    rightStart = nearest.end;
    leftEnd = Math.min(rightStart, nearest.start + tailSec);
    if (rightStart - leftEnd < bridgeSec - 1e-9) {
      leftEnd = rightStart;
    }
  }
  leftEnd = Math.round(leftEnd * 100) / 100;
  rightStart = Math.round(rightStart * 100) / 100;
  if (leftEnd - group.start < 0.1 - 1e-9 || group.end - rightStart < 0.1 - 1e-9) {
    return cues;
  }
  return cues.map((cue, index) => {
    if (!group.indices.includes(index)) {
      return { ...cue };
    }
    return index <= boundary ? { ...cue, end: leftEnd } : { ...cue, start: rightStart };
  });
}

export function normalizeManualSerifTiming(timing, serif, duration) {
  if (!timing || !Array.isArray(timing.cues) || !timing.cues.length
      || timing.cues.some((cue) => !cue || typeof cue.text !== 'string'
        || !Number.isFinite(cue.start) || !Number.isFinite(cue.end))) {
    return null;
  }
  const result = { source: 'manual', cues: timing.cues.map(({ text, start, end }) => ({ text,
    start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 })) };
  return validateSerifTiming(serif, result, duration) ? result : null;
}
