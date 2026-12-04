import { chunkKey, splitSerifChunks } from './serif-chunks.js';

// whisper の offsets はミリ秒。特殊トークンと時刻の無いトークンを除く。
export function whisperTokens(json) {
  return (json.transcription || []).flatMap((segment) => segment.tokens || [])
    .filter((token) => !token.text.startsWith('[_') && Number.isFinite(token.offsets?.from)
      && Number.isFinite(token.offsets?.to) && token.offsets.to >= token.offsets.from)
    .map((token) => ({ text: token.text, start: token.offsets.from / 1000, end: token.offsets.to / 1000 }));
}

// PCM16 mono の RMS（20ms 窓）。短い無音は同じ発話へつなぐ。
export function speechRegions(samples, sampleRate = 16000, { thresholdDb = -40, gapSec = 0.12 } = {}) {
  const window = Math.round(sampleRate * 0.02);
  const regions = [];
  for (let i = 0; i < samples.length; i += window) {
    const count = Math.min(window, samples.length - i);
    let sum = 0;
    for (let j = 0; j < count; j++) {
      sum += samples[i + j] ** 2;
    }
    if (10 * Math.log10(sum / count + 1e-12) < thresholdDb) {
      continue;
    }
    const start = i / sampleRate;
    const end = (i + count) / sampleRate;
    const last = regions.at(-1);
    if (last && start - last.end <= gapSec) {
      last.end = end;
    } else {
      regions.push({ start, end });
    }
  }
  return regions;
}

// Levenshtein DP の逆走で、完全一致した読みの文字だけを対応づける。
export function alignCharacters(expected, actual) {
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

export function snapToSpeech(start, regions, radius = 0.35) {
  const nearest = regions.reduce((best, region) => Math.abs(region.start - start) < Math.abs(best - start) ? region.start : best, Infinity);
  return Math.abs(nearest - start) <= radius ? nearest : start;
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

export async function estimateSerifTiming({ serif, tokens, regions, duration, minCueSec = 0.3, toRuby }) {
  const chunks = splitSerifChunks(serif);
  const latest = duration - 0.1;
  if (!Number.isFinite(duration) || !Number.isFinite(minCueSec) || minCueSec <= 0
      || chunks.length < 2 || latest < (chunks.length - 1) * minCueSec) {
    throw new Error('クリップの長さに minCueSec 以上の開始間隔を収められません。');
  }
  const readings = await Promise.all(chunks.map((text) => toRuby(chunkKey(text))));
  const expected = [...readings.join('')];
  if (readings.some((reading) => !reading.length)) {
    throw new Error('読みが空のかたまりは推定できません。');
  }
  const actual = [];
  const timed = [];
  for (const token of tokens) {
    const chars = [...await toRuby(token.text)];
    for (const [index, char] of chars.entries()) {
      actual.push(char);
      timed.push({ start: token.start + (token.end - token.start) * index / chars.length,
        end: token.start + (token.end - token.start) * (index + 1) / chars.length });
    }
  }
  const matches = alignCharacters(expected, actual);
  const confidence = matches.size / expected.length;
  const method = confidence < 0.5 ? 'proportional' : 'align';
  const speech = regions.filter((region) => region.end > region.start && region.start < duration && region.end > 0)
    .map((region) => ({ start: Math.max(0, region.start), end: Math.min(duration, region.end) }));
  const intervals = speech.length ? speech : [{ start: 0, end: duration }];
  let offset = 0;
  let previous = -minCueSec;
  const cues = readings.map((reading, index) => {
    const length = [...reading].length;
    const mapped = [];
    for (let k = offset; k < offset + length; k++) {
      if (matches.has(k)) {
        mapped.push(timed[matches.get(k)]);
      }
    }
    let start = method === 'align' && mapped.length ? mapped[0].start : speechPosition(intervals, offset / expected.length);
    let end = method === 'align' && mapped.length ? mapped.at(-1).end : speechPosition(intervals, (offset + length) / expected.length, true);
    start = snapToSpeech(start, speech);
    const maxStart = latest - (chunks.length - 1 - index) * minCueSec;
    start = Math.max(previous + minCueSec, Math.min(maxStart, Math.max(0, start)));
    // 小数の丸めで下限間隔を割らないよう、保存はマイクロ秒へ揃える。
    start = Math.round(start * 1e6) / 1e6;
    end = Math.max(start, Math.min(duration, end));
    previous = start;
    offset += length;
    return { text: chunks[index], start, end: Math.round(end * 1e6) / 1e6 };
  });
  return { source: 'auto', method, confidence: Math.round(confidence * 10000) / 10000, cues };
}
