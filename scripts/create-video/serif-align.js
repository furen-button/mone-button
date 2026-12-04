import { chunkKey, splitSerifChunks } from './serif-chunks.js';

// whisper の offsets はミリ秒。特殊トークンと時刻の無いトークンを除く。
// whisper.cpp は to が from より前のトークンを出すことがある（「お知識さ」が from 4200 / to 3220〜3880）。
// 捨てると語が抜けて突き合わせが外れるので、残して終わりを始まりに揃える（時刻は発話区間の選択にしか使わない）。
export function whisperTokens(json) {
  return (json.transcription || []).flatMap((segment) => segment.tokens || [])
    .filter((token) => !token.text.startsWith('[_') && Number.isFinite(token.offsets?.from)
      && Number.isFinite(token.offsets?.to))
    .map((token) => ({ text: token.text, start: token.offsets.from / 1000,
      end: Math.max(token.offsets.from, token.offsets.to) / 1000 }));
}

// 発話検出と表示の既定値。推定時に必要な値だけ上書きできる。
export const TIMING_DEFAULTS = {
  thresholdDb: -40, gapSec: 0.25, minRegionSec: 0.08,
  tailSec: 0.2, bridgeSec: 0.3, minShowSec: 0.7,
  otherMinChars: 4, otherMinSec: 0.5,
  clusterGapChars: 6, repeatRatio: 0.6,
  affine: { mismatch: 1, deletion: 1, insertOpen: 2, insertExtend: 0.1 },
};

// 正規化済み PCM サンプルから20ms窓の RMS（dB）を作る。
export function rmsFromSamples(samples, sampleRate = 16000) {
  const window = Math.max(1, Math.round(sampleRate * 0.02));
  const rms = [];
  for (let i = 0; i < samples.length; i += window) {
    const count = Math.min(window, samples.length - i);
    let sum = 0;
    for (let j = 0; j < count; j++) {
      sum += samples[i + j] ** 2;
    }
    rms.push(10 * Math.log10(sum / count + 1e-12));
  }
  return rms;
}

export function regionsFromRms(rms, options = {}) {
  const { thresholdDb, gapSec, minRegionSec } = { ...TIMING_DEFAULTS, ...options };
  const regions = [];
  for (const [index, db] of rms.entries()) {
    if (db < thresholdDb || Number.isNaN(db)) {
      continue;
    }
    const start = index * 0.02;
    const end = (index + 1) * 0.02;
    const last = regions.at(-1);
    if (last && start - last.end <= gapSec + 1e-9) {
      last.end = end;
    } else {
      regions.push({ start, end });
    }
  }
  return regions.filter((region) => region.end - region.start >= minRegionSec - 1e-9);
}

export function speechRegions(samples, sampleRate = 16000, options = {}) {
  const duration = samples.length / sampleRate;
  return regionsFromRms(rmsFromSamples(samples, sampleRate), options)
    .map((region) => ({ ...region, end: Math.min(duration, region.end) }))
    .filter((region) => region.end - region.start >= (options.minRegionSec ?? TIMING_DEFAULTS.minRegionSec) - 1e-9);
}

export function normalizeReading(text) {
  const small = 'ぁぃぅぇぉっゃゅょゎ';
  const large = 'あいうえおつやゆよわ';
  return [...text.normalize('NFD').replace(/[\u3099\u309A]/gu, '')]
    .map((char) => small.includes(char) ? large[small.indexOf(char)] : char).join('');
}

// 読みの突き合わせ。affine を渡すと、whisper 側の余分な文字（台本外の発話）を「開くのは高く、続けるのは安い」
// 挿入として扱う（Gotoh のアフィンギャップ）。先頭・末尾の余分も途中と同じ 1 つの挿入として数える
// （無料にすると、途中の台本外の発話を飛ばさずに不一致で対応させ、残りを末尾へ捨てるほうが安くなる）。
// 編集距離（線形）では、かたまりを続けて言った所に対応させても、遠くの同じ字へ散らばって対応させても費用が同じになり、
// 逆走が後ろの出現を選ぶことがある（「え？私消される？」の「しょう」が 9 秒後の「このはなしやめようか」へ対応した）。
export function alignCharacters(expected, actual, affine = null) {
  if (affine) {
    return alignAffine(expected, actual, affine);
  }
  const rows = Array.from({ length: expected.length + 1 }, () => new Uint32Array(actual.length + 1));
  for (let i = 0; i <= expected.length; i++) {
    rows[i][0] = i;
  }
  for (let j = 0; j <= actual.length; j++) {
    rows[0][j] = j;
  }
  for (let i = 1; i <= expected.length; i++) {
    for (let j = 1; j <= actual.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (expected[i - 1] === actual[j - 1] ? 0 : 1));
    }
  }
  const matches = new Map();
  let i = expected.length;
  let j = actual.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && rows[i][j] === rows[i - 1][j - 1] + (expected[i - 1] === actual[j - 1] ? 0 : 1)) {
      if (expected[i - 1] === actual[j - 1]) {
        matches.set(i - 1, j - 1);
      }
      i--;
      j--;
    } else if (i > 0 && rows[i][j] === rows[i - 1][j] + 1) {
      i--;
    } else {
      j--;
    }
  }
  return matches;
}

function alignAffine(expected, actual, { mismatch = 1, deletion = 1, insertOpen = 2, insertExtend = 0.1 } = {}) {
  const n = expected.length;
  const m = actual.length;
  const width = m + 1;
  // 状態 0: 対応（一致・不一致）、1: 読みの字を飛ばす、2: whisper の字を飛ばす（挿入）。
  const cost = [0, 1, 2].map(() => new Float64Array((n + 1) * width).fill(Infinity));
  const from = [0, 1, 2].map(() => new Int8Array((n + 1) * width));
  const best = (i, j) => {
    let state = 0;
    for (const s of [1, 2]) {
      if (cost[s][i * width + j] < cost[state][i * width + j] - 1e-12) {
        state = s;
      }
    }
    return state;
  };
  cost[0][0] = 0;
  for (let j = 1; j <= m; j++) {
    cost[2][j] = insertOpen + insertExtend * (j - 1);
    from[2][j] = j === 1 ? 0 : 2;
  }
  for (let i = 1; i <= n; i++) {
    cost[1][i * width] = i * deletion;
    for (let j = 1; j <= m; j++) {
      const at = i * width + j;
      const diagonal = best(i - 1, j - 1);
      cost[0][at] = cost[diagonal][(i - 1) * width + j - 1] + (expected[i - 1] === actual[j - 1] ? 0 : mismatch);
      from[0][at] = diagonal;
      const up = best(i - 1, j);
      cost[1][at] = cost[up][(i - 1) * width + j] + deletion;
      from[1][at] = up;
      const left = i * width + j - 1;
      const open = Math.min(cost[0][left], cost[1][left]) + insertOpen;
      const extend = cost[2][left] + insertExtend;
      cost[2][at] = Math.min(open, extend);
      from[2][at] = extend <= open ? 2 : cost[0][left] <= cost[1][left] ? 0 : 1;
    }
  }
  const matches = new Map();
  let i = n;
  let j = m;
  let state = best(n, m);
  while (i > 0 && j > 0) {
    const previous = from[state][i * width + j];
    if (state === 0) {
      if (expected[i - 1] === actual[j - 1]) {
        matches.set(i - 1, j - 1);
      }
      i--;
      j--;
    } else if (state === 1) {
      i--;
    } else {
      j--;
    }
    state = previous;
  }
  return matches;
}

// 各文字を同じか後の発話区間へ割り当てる。区間外の距離の総和を最小にする。
export function assignRegions(times, regions) {
  if (!times.length || !regions.length) {
    return [];
  }
  const distance = (time, region) => Math.max(region.start - time, time - region.end, 0);
  const from = times.map(() => new Int32Array(regions.length));
  let previous = Float64Array.from(regions, (region) => distance(times[0], region));
  for (let k = 1; k < times.length; k++) {
    const current = new Float64Array(regions.length);
    let best = Infinity;
    let arg = 0;
    for (let r = 0; r < regions.length; r++) {
      if (previous[r] < best) {
        best = previous[r];
        arg = r;
      }
      current[r] = best + distance(times[k], regions[r]);
      from[k][r] = arg;
    }
    previous = current;
  }
  let region = previous.indexOf(Math.min(...previous));
  const assigned = new Array(times.length);
  for (let k = times.length - 1; k >= 0; k--) {
    assigned[k] = region;
    region = from[k][region];
  }
  return assigned;
}

// whisper の時刻は区間の選択だけに使い、区間内は文字数で置き直す。
function retimeCharacters(actual, regions) {
  const assigned = assignRegions(actual.map((char) => char.time), regions);
  const byRegion = regions.map(() => []);
  assigned.forEach((region, index) => byRegion[region].push(index));
  const times = new Array(actual.length);
  byRegion.forEach((indices, r) => {
    const { start, end } = regions[r];
    indices.forEach((index, k) => {
      times[index] = { start: start + (end - start) * k / indices.length,
        end: start + (end - start) * (k + 1) / indices.length };
    });
  });
  return times;
}

function speechPosition(regions, fraction, isEnd = false) {
  const total = regions.reduce((sum, region) => sum + region.end - region.start, 0);
  let remaining = total * fraction;
  for (const region of regions) {
    const length = region.end - region.start;
    if (remaining < length || (isEnd && remaining === length)) {
      return region.start + remaining;
    }
    remaining -= length;
  }
  return regions.at(-1).end;
}

// 未対応の並びを聞き違い・台本外の発話に分ける。
function speechSpans(readings, actual, times, matches, options) {
  const chunkOf = readings.flatMap((reading, index) => [...reading].map(() => index));
  const offsets = readings.map((_, index) => readings.slice(0, index).reduce((sum, reading) => sum + reading.length, 0));
  const mapped = readings.map(() => []);
  for (const [expected, observed] of matches) {
    if (times[observed]) {
      mapped[chunkOf[expected]].push({ expected, observed });
    }
  }
  // 編集距離 DP は同じ字の後ろの出現へも対応できるので、かたまりの対応が遠く離れて散らばることがある
  // （「すべて機関に操作されている」の「きかん」「いる」が、後の台本外の「一度機関に顔を…」へ対応した）。
  // clusterGapChars 字より離れた所で分け、対応のいちばん多い固まりだけを使う。
  const clusters = mapped.map((pairs) => {
    const groups = [];
    for (const pair of pairs.sort((p, q) => p.observed - q.observed)) {
      const last = groups.at(-1);
      if (last && pair.observed - last.at(-1).observed - 1 <= options.clusterGapChars) {
        last.push(pair);
      } else {
        groups.push([pair]);
      }
    }
    return groups.reduce((best, group) => group.length > best.length ? group : best, []);
  });
  const spans = clusters.map((pairs, index) => pairs.length >= Math.max(1, readings[index].length * 0.3)
    ? { a: pairs[0].observed, b: pairs.at(-1).observed } : null);
  // 固まりに入らなかった読みの字数だけ、前後の未対応の文字へ広げる（頭や終わりの聞き違い・遠くへ対応した字）。
  const claimed = new Uint8Array(actual.length);
  for (const span of spans.filter(Boolean)) {
    claimed.fill(1, span.a, span.b + 1);
  }
  spans.forEach((span, index) => {
    if (!span) {
      return;
    }
    let head = clusters[index][0].expected - offsets[index];
    let tail = offsets[index] + readings[index].length - 1 - clusters[index].at(-1).expected;
    while (head > 0 && span.a > 0 && !claimed[span.a - 1]) {
      span.a--;
      claimed[span.a] = 1;
      head--;
    }
    while (tail > 0 && span.b + 1 < actual.length && !claimed[span.b + 1]) {
      span.b++;
      claimed[span.b] = 1;
      tail--;
    }
  });
  const order = spans.map((span, index) => span ? index : null).filter((index) => index !== null);
  const bounds = [
    { from: 0, to: order.length ? spans[order[0]].a : actual.length, next: order[0] },
    ...order.map((index, k) => ({ from: spans[index].b + 1,
      to: k + 1 < order.length ? spans[order[k + 1]].a : actual.length, prev: index, next: order[k + 1] })),
  ];
  const others = [];
  const warnings = [];
  for (const { from, to, prev, next } of bounds) {
    const indices = [];
    for (let k = from; k < to; k++) {
      if (times[k]) {
        indices.push(k);
      }
    }
    if (!indices.length) {
      continue;
    }
    const text = indices.map((k) => actual[k].char).join('');
    // 幻覚は聞き違いとして割り当てる前に除く。他の台本外発話は保持する。
    if (/(.{2,6}?)\1{5,}/u.test(text)) {
      warnings.push(`繰り返し幻覚を無視: ${text.slice(0, 36)}…`);
      continue;
    }
    const missing = [];
    for (let index = (prev ?? -1) + 1; index < (next ?? readings.length); index++) {
      if (!spans[index]) {
        missing.push(index);
      }
    }
    if (missing.length) {
      const total = missing.reduce((sum, index) => sum + readings[index].length, 0);
      let used = 0;
      for (const index of missing) {
        const a = indices[Math.min(indices.length - 1, Math.floor(indices.length * used / total))];
        used += readings[index].length;
        const b = indices[Math.max(0, Math.ceil(indices.length * used / total) - 1)];
        spans[index] = { a, b };
      }
    } else {
      const start = times[indices[0]].start;
      const end = times[indices.at(-1)].end;
      // 最初のかたまりの前で同じ言葉を繰り返している所（「天才！」×5 のセリフで 6 回言った 1 回目）は、
      // テロップに無い発話ではなく最初のかたまりに含める。間・後ろの繰り返しは台本外の続きのことが多いので含めない。
      const repeat = prev === undefined && next !== undefined && indices.length <= readings[next].length
        && alignCharacters(normalizeReading(text), normalizeReading(readings[next])).size / indices.length >= options.repeatRatio;
      if (repeat) {
        spans[next].a = indices[0];
      } else if (indices.length >= options.otherMinChars && end - start >= options.otherMinSec) {
        others.push({ start, end, text });
      } else if (next !== undefined) {
        spans[next].a = indices[0];
      } else if (prev !== undefined) {
        spans[prev].b = indices.at(-1);
      }
    }
  }
  return { spans: spans.map((span) => span ? { start: times[span.a].start, end: times[span.b].end } : null),
    others, warnings };
}

export function displayGroups(spans, duration, options, others) {
  const groups = spans.map((span, index) => ({ indices: [index], start: span?.start, end: span?.end }));
  const merge = (index) => {
    const first = groups[index];
    const second = groups[index + 1];
    first.indices.push(...second.indices);
    first.start = first.start ?? second.start;
    first.end = second.end ?? first.end;
    groups.splice(index + 1, 1);
  };
  for (let i = 0; i < groups.length && groups.length > 1; i++) {
    if (groups[i].start === undefined) {
      merge(i + 1 < groups.length ? i : i - 1);
      i = Math.max(-1, i - 2);
    }
  }
  const finalize = () => {
    groups.forEach((group, index) => {
      // 発話のない音声は表示しない。推定不能な時刻をクリップ全体へ広げない。
      const silent = group.start === undefined;
      group.start ??= 0;
      group.end ??= 0;
      const limit = groups[index + 1]?.start ?? duration;
      group.showStart = index === 0 && group.start < 0.1 ? 0 : group.start;
      group.showEnd = Math.min(limit, group.end + options.tailSec);
      if (limit - group.showEnd < options.bridgeSec - 1e-9) {
        group.showEnd = limit;
      }
      const other = others.find((span) => span.start >= group.end - 1e-9 && span.start < group.showEnd);
      if (other) {
        group.showEnd = Math.max(group.showStart, other.start);
      }
      if (silent) {
        group.showEnd = group.showStart;
      }
    });
  };
  finalize();
  while (groups.length > 1) {
    const i = groups.findIndex((group) => group.showEnd - group.showStart < options.minShowSec - 1e-9);
    if (i < 0) {
      break;
    }
    const next = i + 1 < groups.length && (i === 0
      || groups[i + 1].start - groups[i].end <= groups[i].start - groups[i - 1].end);
    merge(next ? i : i - 1);
    finalize();
  }
  return groups;
}

// whisper のトークンを読みの文字の列（文字ごとの時刻つき）にする。toRubyTokens があれば、トークンをつないだ文を
// 形態素に分けて読む（トークンは「機」「関」のように 1 字ずつの漢字に割れることがあり、単独で読むと「き」「せき」、
// 「操」が「みさお」になって突き合わせが外れる）。形態素の時刻は、その文字位置を含むトークンの始まり〜終わり。
async function whisperCharacters(tokens, { toRuby, toRubyTokens, normalize = (text) => text }) {
  const actual = [];
  if (!toRubyTokens) {
    for (const token of tokens) {
      const chars = [...await toRuby(token.text)];
      chars.forEach((char, index) => actual.push({ char,
        time: token.start + (token.end - token.start) * (index + 0.5) / chars.length }));
    }
    return actual;
  }
  let text = '';
  const owner = [];
  for (const [index, token] of tokens.entries()) {
    const part = normalize(token.text);
    text += part;
    for (let k = 0; k < part.length; k++) {
      owner.push(index);
    }
  }
  for (const morpheme of await toRubyTokens(text)) {
    const chars = [...morpheme.reading];
    if (!chars.length || !morpheme.surface.length) {
      continue;
    }
    const first = tokens[owner[morpheme.position]];
    const last = tokens[owner[Math.min(owner.length - 1, morpheme.position + morpheme.surface.length - 1)]];
    chars.forEach((char, index) => actual.push({ char,
      time: first.start + (last.end - first.start) * (index + 0.5) / chars.length }));
  }
  return actual;
}

export async function estimateSerifTiming({ serif, tokens = [], regions, rms, duration, toRuby, toRubyTokens,
  normalizeText, ...overrides }) {
  const options = { ...TIMING_DEFAULTS, ...overrides };
  const chunks = splitSerifChunks(serif);
  if (!Number.isFinite(duration) || duration <= 0 || chunks.length < 2
      || !Number.isFinite(options.minShowSec) || options.minShowSec <= 0) {
    throw new Error('正の duration・minShowSec と2つ以上のかたまりが必要です。');
  }
  const readings = await Promise.all(chunks.map((text) => toRuby(chunkKey(text))));
  if (readings.some((reading) => !reading.length)) {
    throw new Error('読みが空のかたまりは推定できません。');
  }
  const actual = await whisperCharacters(tokens, { toRuby, toRubyTokens, normalize: normalizeText });
  const expected = [...readings.join('')];
  const matches = alignCharacters(normalizeReading(expected.join('')), normalizeReading(actual.map((char) => char.char).join('')),
    options.affine);
  const confidence = matches.size / expected.length;
  const method = confidence < 0.3 ? 'proportional' : 'speech';
  const speech = (rms ? regionsFromRms(rms, options) : regions ?? [])
    .filter((region) => Number.isFinite(region.start) && Number.isFinite(region.end)
      && region.end > region.start && region.start < duration && region.end > 0)
    .map((region) => ({ start: Math.max(0, region.start), end: Math.min(duration, region.end) }));
  // 発話が 1 つも無いと表示区間を決められない。表示長 0 で黙ってテロップを消さず、推定を失敗させる
  // （データは書かず、createVideo は全文表示に戻り、QC が serif_timing_missing / stale を出す）。
  if (!speech.length) {
    throw new Error('発話区間が見つかりません（音声が無音か小さすぎます）。');
  }
  const times = retimeCharacters(actual, speech);
  const aligned = speechSpans(readings, actual, times, matches, options);
  let spans = aligned.spans;
  if (method === 'proportional') {
    let offset = 0;
    spans = readings.map((reading) => {
      if (!speech.length) {
        return null;
      }
      const start = speechPosition(speech, offset / expected.length);
      offset += reading.length;
      return { start, end: speechPosition(speech, offset / expected.length, true) };
    });
    aligned.others = [];
  }
  const unspoken = chunks.filter((_, index) => !spans[index]);
  const groups = displayGroups(spans, duration, options, aligned.others);
  const cues = new Array(chunks.length);
  for (const group of groups) {
    for (const index of group.indices) {
      cues[index] = { text: chunks[index], start: Math.min(duration, Math.round(group.showStart * 1e6) / 1e6),
        end: Math.min(duration, Math.round(group.showEnd * 1e6) / 1e6) };
    }
  }
  // 診断は CLI と検証用。保存する serifTiming には混ぜない。
  const result = { source: 'auto', method, confidence: Math.round(confidence * 10000) / 10000, cues };
  Object.defineProperty(result, 'diagnostics', { value: { others: aligned.others,
    warnings: aligned.warnings, unspoken } });
  return result;
}
