// 切り抜き 1 本の編集（範囲・カット・テロップ・見出し・編集方針）を、文字起こしと声の大きさから決める。
// どれも純粋な関数で、時刻は配信の秒。出力の秒へは talk-short と同じ layoutCuts / outputTime で直す。
import { layoutCuts, outputTime } from '../talk-short/index.js';
import { REACTIONS, round } from './highlights.js';

export { layoutCuts, outputTime };

// 1 コマ（30fps）の格子。カットの端をここへ寄せると、映像と音声の切り口が同じコマ数になる。
export const FPS = 30;
export const snap = (t) => Math.round((Math.round(t * FPS) / FPS) * 10000) / 10000;

// Whisper が無音や BGM で出しがちな幻聴・プロンプトの写し。
const HALLUCINATION = /ご視聴ありがとうございました|チャンネル登録|高評価|字幕|以下は、?日本語|書き起こし|おやすみなさい。?$/;
const FILLER = /^(?:えー*|あー*|うー*ん*|ん+|あの[ー]*|えっと|まあ|なんか|で|うん)[、。…]*$/;

// 辞書を使わない切れ目（どこでも折ってよい）。
const anywhereBreaks = (text) => new Set(Array.from({ length: Math.max(0, [...text].length - 1) }, (_, i) => i + 1));

/**
 * Whisper の JSON（segments[].words[]）を、配信の秒の { start, end, text, words } の列にする。
 * 無音らしい区間（no_speech_prob が高く自信が無い）・同じ語の繰り返し（compression_ratio が高い）・幻聴の決まり文句は落とす。
 */
export function cleanSegments(whisper, offset = 0) {
  const out = [];
  for (const s of whisper.segments ?? []) {
    const text = String(s.text ?? '').trim();
    if (!text || HALLUCINATION.test(text)) {
      continue;
    }
    if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.8) {
      continue;
    }
    if ((s.compression_ratio ?? 0) > 2.6) {
      continue;
    }
    const words = (s.words ?? [])
      .map((w) => ({ start: round(w.start + offset, 3), end: round(w.end + offset, 3), text: String(w.word ?? '').trim() }))
      .filter((w) => w.text && w.end >= w.start);
    if (words.length === 0) {
      words.push(...pseudoWords(text, s.start + offset, s.end + offset));
    }
    out.push({ start: words[0].start, end: words.at(-1).end, text, words });
  }
  return out;
}

/**
 * YouTube の自動字幕（yt-dlp の json3）を Whisper の JSON と同じ形（segments[].words[]）にする。時刻は配信の秒。
 * json3 は表示用のイベント（2〜4 秒ずつ流れる行）の中に語の開始（tOffsetMs）があるので、語を 1 列に並べ直し、
 * 文末（。？！）・0.8 秒以上の間で区切り、40 字を超えたら読点の後か 0.25 秒以上の間（無ければ 70 字）で折って 1 行にする。語の終わりは次の語の始まり（最長 1.5 秒、行の最後は 0.7 秒）。
 * [音楽]・[笑い] などの注記は落とす。
 */
export function json3ToWhisper(json3) {
  const events = (json3.events ?? []).filter((e) => e.segs && e.segs.some((x) => String(x.utf8 ?? '').trim()));
  const words = [];
  events.forEach((e, i) => {
    const next = events[i + 1];
    const eventEnd = Math.min(e.tStartMs + (e.dDurationMs ?? 0), next ? next.tStartMs : Infinity);
    const list = e.segs.map((x) => ({ text: String(x.utf8 ?? '').replace(/\[[^\]]*\]|\s+/g, ''), start: (e.tStartMs + (x.tOffsetMs ?? 0)) / 1000 }));
    list.forEach((w, k) => {
      if (!w.text) {
        return;
      }
      const chars = [...w.text];
      if (chars.length <= 8) {
        const after = list[k + 1]?.start ?? Math.min(eventEnd / 1000, w.start + 0.7);
        words.push({ word: w.text, start: round(w.start, 3), end: round(Math.max(w.start + 0.05, Math.min(after, w.start + 1.5)), 3) });
        return;
      }
      // 語の時刻が無いまま長い文がひと塊で来ることがある。句読点と 6 字ごとに分け、次の語までの時間を字数で割り振る。
      const until = Math.min(list[k + 1]?.start ?? (next ? next.tStartMs / 1000 : Infinity), w.start + chars.length * 0.2);
      const pieces = (w.text.match(/[^。？！?!、]+[。？！?!、]*|[。？！?!、]+/g) ?? [w.text])
        .flatMap((p) => Array.from({ length: Math.ceil([...p].length / 6) }, (_, i) => [...p].slice(i * 6, (i + 1) * 6).join('')));
      const step = (until - w.start) / chars.length;
      let t = w.start;
      for (const piece of pieces) {
        const end = t + step * [...piece].length;
        words.push({ word: piece, start: round(t, 3), end: round(Math.max(end, t + 0.05), 3) });
        t = end;
      }
    });
  });
  const segments = [];
  let cur = [];
  const flush = () => {
    if (cur.length) {
      segments.push({ start: cur[0].start, end: cur.at(-1).end, text: cur.map((w) => w.word).join(''), words: cur });
      cur = [];
    }
  };
  for (const w of words) {
    const last = cur.at(-1);
    const len = [...cur.map((x) => x.word).join('')].length;
    // 長い行は読点の後か少しの間で折る（語の途中では折らない）。どうしても無ければ 70 字で折る。
    if (last && (w.start - last.end >= 0.8 || (len >= 40 && (/[、,]$/.test(last.word) || w.start - last.end >= 0.25)) || len >= 70)) {
      flush();
    }
    cur.push(w);
    if (/[。？！?!]$/.test(w.word)) {
      flush();
    }
  }
  flush();
  return { source: 'youtube', segments };
}

/**
 * 語の時刻が無い文字起こし（--word_timestamps 無し）のための代わり。文を句読点の後ろで区切り、
 * 区間の長さを文字数で割り振る（テロップの区切りとカットの目安になる程度）。
 */
export function pseudoWords(text, start, end) {
  const pieces = (text.match(/[^、。！？!?]+[、。！？!?]*/g) ?? [text]).flatMap((p) => {
    const chars = [...p];
    const n = Math.ceil(chars.length / 18);
    const size = Math.ceil(chars.length / n);
    return Array.from({ length: n }, (_, i) => chars.slice(i * size, (i + 1) * size).join(''));
  });
  const total = pieces.reduce((sum, p) => sum + [...p].length, 0) || 1;
  const words = [];
  let t = start;
  for (const p of pieces) {
    const len = ((end - start) * [...p].length) / total;
    words.push({ start: round(t, 3), end: round(t + len, 3), text: p });
    t += len;
  }
  return words;
}

export function wordsIn(segments, from, to) {
  return segments.flatMap((s) => s.words).filter((w) => w.end > from && w.start < to);
}

/**
 * 山（peak）を含む切り抜きの範囲。話の前振りから入りたいので、頭は peak の lead 秒前あたりで
 * 前の発話との間（ポーズ）が一番長い所、終わりは peak の tail 秒後あたりで後ろの間が一番長い所にする。
 */
export function chooseRange(peak, segments, { lead = 35, tail = 12, minLen = 20, maxLen = 90, duration = Infinity, origin = 0 } = {}) {
  const pauseBefore = (i) => (i === 0 ? 5 : segments[i].start - segments[i - 1].end);
  const pauseAfter = (i) => (i === segments.length - 1 ? 5 : segments[i + 1].start - segments[i].end);
  let start = peak - lead;
  let bestStart = -Infinity;
  segments.forEach((s, i) => {
    if (s.start < peak - lead - 25 || s.start > peak - lead + 20) {
      return;
    }
    // 間の長さ（2.5 秒で頭打ち）を主に、狙いの位置から離れるほど少し減らす。
    const value = Math.min(pauseBefore(i), 2.5) - Math.abs(s.start - (peak - lead)) / 40;
    if (value > bestStart) {
      bestStart = value;
      start = s.start - 0.3;
    }
  });
  let end = peak + tail;
  let bestEnd = -Infinity;
  segments.forEach((s, i) => {
    if (s.end < peak + tail - 6 || s.end > peak + tail + 12) {
      return;
    }
    const value = Math.min(pauseAfter(i), 2.5) - Math.abs(s.end - (peak + tail)) / 40;
    if (value > bestEnd) {
      bestEnd = value;
      end = s.end + 0.8;
    }
  });
  start = Math.max(origin, start);
  end = Math.min(origin + duration, end);
  if (end - start < minLen) {
    end = Math.min(origin + duration, start + minLen);
  }
  if (end - start > maxLen) {
    start = Math.max(start, peak - maxLen * 0.7);
    end = Math.min(end, start + maxLen);
  }
  return { start: snap(start), end: snap(end) };
}

/** 区間の列を時刻順にまとめる（重なり・接したものは 1 つに）。 */
export function mergeIntervals(list, joinGap = 0) {
  const sorted = list.filter((x) => x.to > x.from).sort((a, b) => a.from - b.from);
  const out = [];
  for (const x of sorted) {
    const last = out.at(-1);
    if (last && x.from <= last.to + joinGap) {
      last.to = Math.max(last.to, x.to);
    } else {
      out.push({ from: x.from, to: x.to });
    }
  }
  return out;
}

/** 区間の列から drop の区間を引く。 */
export function subtractIntervals(list, drop) {
  let out = list.map((x) => ({ ...x }));
  for (const d of drop) {
    out = out.flatMap((x) => {
      if (d.to <= x.from || d.from >= x.to) {
        return [x];
      }
      return [{ from: x.from, to: d.from }, { from: d.to, to: x.to }].filter((y) => y.to - y.from > 1e-6);
    });
  }
  return out;
}

/** 区間内の loudness（{ t, v }）の値。 */
function loudnessIn(loudness, from, to) {
  if (!loudness) {
    return [];
  }
  const out = [];
  for (let k = 0; k < loudness.t.length; k++) {
    if (loudness.t[k] >= from && loudness.t[k] < to) {
      out.push({ t: loudness.t[k], v: loudness.v[k] });
    }
  }
  return out;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[sorted.length >> 1] : -70;
}

/** 話している間の momentary loudness の中央値（叫び・笑いのしきい値の基準）。 */
export function speechLevel(loudness, words) {
  const values = [];
  for (const w of words) {
    for (const x of loudnessIn(loudness, w.start, Math.max(w.end, w.start + 0.1))) {
      values.push(x.v);
    }
  }
  return values.length ? median(values) : -24;
}

/**
 * 無音を詰めたカット（残す区間の列）。
 *   - 語の区間（前 0.08 秒・後 0.15 秒の余白付き）と、声の中央値より大きい音（笑い・叫び・効果音）を「音がある所」とする
 *   - 音の無い間が maxGap 秒より長ければ、前後に keepGap/2 秒ずつ残して真ん中を切る
 *   - drop（配信の秒）は丸ごと切る。minKeep 秒より短く残った切れ端は捨てる
 *   - 終わりは最後の音の 0.6 秒後まで（オチの後の反応を残す）
 */
export function autoCuts({ range, words, loudness = null, drop = [], maxGap = 0.6, keepGap = 0.3, minKeep = 0.4 }) {
  const level = speechLevel(loudness, words);
  const sound = [
    ...words.map((w) => ({ from: w.start - 0.08, to: w.end + 0.15 })),
    ...loudnessIn(loudness, range.start, range.end).filter((x) => x.v >= level - 2).map((x) => ({ from: x.t - 0.2, to: x.t + 0.2 })),
  ].map((x) => ({ from: Math.max(range.start, x.from), to: Math.min(range.end, x.to) }));
  const merged = mergeIntervals(sound, maxGap);
  if (merged.length === 0) {
    return [{ from: range.start, to: range.end }];
  }
  const half = keepGap / 2;
  let kept = merged.map((x, i) => ({
    from: i === 0 ? Math.max(range.start, x.from - 0.15) : x.from - half,
    to: i === merged.length - 1 ? Math.min(range.end, x.to + 0.6) : x.to + half,
  }));
  kept = mergeIntervals(kept);
  kept = subtractIntervals(kept, drop);
  kept = kept.map((x) => ({ from: snap(x.from), to: snap(x.to) })).filter((x) => x.to - x.from >= minKeep - 1e-6);
  return mergeIntervals(kept);
}

// テロップ 1 枚の文字の幅（全角 1・半角 0.5）。
export function textUnits(text) {
  let units = 0;
  for (const ch of text) {
    units += /[ -~｡-ﾟ]/.test(ch) ? 0.5 : 1;
  }
  return units;
}

function tidy(text, replace) {
  let out = text.replace(/\s+/g, ' ').trim();
  for (const [from, to] of replace) {
    out = out.split(from).join(to);
  }
  return out.replace(/^[、。,.\s]+/, '').replace(/[、。,.\s]+$/, '');
}

/**
 * 発話のかたまり（語の列）を 1 字ずつの時刻の列にする。語の中の字は語の長さを等分する。
 * 英数字の語どうしは空白でつなぐ（日本語の語は Whisper の区切りのまま詰める）。
 */
export function charTimeline(words) {
  const chars = [];
  for (const w of words) {
    const list = [...w.text];
    if (chars.length && /[A-Za-z0-9]/.test(chars.at(-1).ch) && /^[A-Za-z0-9]/.test(w.text)) {
      chars.push({ ch: ' ', start: w.start, end: w.start });
    }
    list.forEach((ch, i) => {
      const len = (w.end - w.start) / list.length;
      chars.push({ ch, start: w.start + len * i, end: w.start + len * (i + 1) });
    });
  }
  return chars;
}

const unitsOf = (chars, a, b) => textUnits(chars.slice(a, b).map((c) => c.ch).join(''));

/**
 * 1 文（字の列）を maxUnits 字以内のかたまりに分ける。分ける数は ceil(字数 / maxUnits) で、各かたまりが
 * なるべく同じ長さになる所を、文節の切れ目（segmenter）・読点の後・0.4 秒以上の間から選ぶ。
 * 切れ目が無ければ字数で折る。返すのは [開始, 終わり) の字の位置の列。
 */
export function splitChars(chars, { maxUnits, segmenter }) {
  const text = chars.map((c) => c.ch).join('');
  const allowed = segmenter(text);
  for (let i = 1; i < chars.length; i++) {
    if (/[、,，]/.test(chars[i - 1].ch) || chars[i].start - chars[i - 1].end >= 0.4) {
      allowed.add(i);
    }
  }
  const out = [];
  let start = 0;
  while (unitsOf(chars, start, chars.length) > maxUnits) {
    const rest = unitsOf(chars, start, chars.length);
    const ideal = rest / Math.ceil(rest / maxUnits);
    let best = -1;
    let bestScore = -Infinity;
    for (let b = start + 1; b < chars.length; b++) {
      const u = unitsOf(chars, start, b);
      if (u > maxUnits) {
        break;
      }
      if (!allowed.has(b) || u < 4) {
        continue;
      }
      const score = -Math.abs(u - ideal) + (/[、,，]/.test(chars[b - 1].ch) ? 3 : 0) + (chars[b].start - chars[b - 1].end >= 0.4 ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best < 0) {
      best = start + 1;
      while (best < chars.length && unitsOf(chars, start, best + 1) <= maxUnits) {
        best++;
      }
    }
    out.push([start, best]);
    start = best;
  }
  out.push([start, chars.length]);
  return out;
}

/** 区間の中の発話を、0.6 秒以上の間で分けたかたまり（語の列）の列にする。 */
function speechRuns(segments, range) {
  const runs = [];
  for (const s of segments) {
    const words = s.words.filter((w) => w.start >= range.start - 0.05 && w.end <= range.end + 0.3);
    let cur = [];
    for (const w of words) {
      if (cur.length && w.start - cur.at(-1).end >= 0.6) {
        runs.push(cur);
        cur = [];
      }
      cur.push(w);
    }
    if (cur.length) {
      runs.push(cur);
    }
  }
  return runs;
}

/**
 * 発話からテロップ（1 行 maxUnits 字まで）を作る。文末（。！？）で区切り、長い文は文節の切れ目で同じくらいの長さに分ける。
 * 3 字未満のかけら（「で」「え?」）は近い前後のテロップにつなぐ。声が大きい（話し声の中央値 +6 LU 以上、かつ
 * -16 LUFS 以上）・maxShoutUnits 字以内のものを、大きい順に maxShouts 個まで shout にする。中身の無い相づち（えー・あの…）は叫んでいなければ出さない。
 * replace は [誤, 正] の組で文言を直す。segmenter は segmenter.js（無ければどこでも折る）。
 */
export function autoTelops({ range, segments, loudness = null, replace = [], maxUnits = 18, minSec = 0.7, maxShouts = 2, maxShoutUnits = 14, segmenter = anywhereBreaks }) {
  const phrases = [];
  for (const run of speechRuns(segments, range)) {
    const chars = charTimeline(run);
    let start = 0;
    for (let i = 0; i <= chars.length; i++) {
      if (i === chars.length || (/[。！？!?]/.test(chars[i].ch) && !/[。！？!?]/.test(chars[i + 1]?.ch ?? ''))) {
        const sentence = chars.slice(start, Math.min(chars.length, i + 1));
        start = i + 1;
        if (sentence.length === 0) {
          continue;
        }
        for (const [a, b] of splitChars(sentence, { maxUnits, segmenter })) {
          const piece = sentence.slice(a, b);
          phrases.push({ start: piece[0].start, end: piece.at(-1).end, text: piece.map((c) => c.ch).join('') });
        }
      }
    }
  }
  // かけらをつなぐ（後ろが近ければ後ろへ、無ければ前へ）。
  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    if (textUnits(tidy(p.text, [])) >= 3) {
      continue;
    }
    const next = phrases[i + 1];
    const prev = phrases[i - 1];
    if (next && next.start - p.end < 0.6 && textUnits(p.text + next.text) <= maxUnits) {
      next.start = p.start;
      next.text = p.text + next.text;
      phrases.splice(i--, 1);
    } else if (prev && p.start - prev.end < 0.4 && textUnits(prev.text + p.text) <= maxUnits) {
      prev.end = p.end;
      prev.text += p.text;
      phrases.splice(i--, 1);
    }
  }
  const level = speechLevel(loudness, segments.flatMap((s) => s.words).filter((w) => w.start >= range.start && w.end <= range.end));
  const out = [];
  for (const p of phrases) {
    const text = tidy(p.text, replace);
    if (!text) {
      continue;
    }
    const peak = Math.max(-70, ...loudnessIn(loudness, p.start, Math.max(p.end, p.start + 0.2)).map((x) => x.v));
    const loud = Boolean(loudness) && peak >= Math.max(-16, level + 6) && textUnits(text) <= maxShoutUnits;
    if (!loud && FILLER.test(text)) {
      continue;
    }
    out.push({ from: round(p.start, 2), to: round(p.end, 2), text, style: 'normal', loud: loud ? peak : null });
  }
  // 叫びは声の大きい順に maxShouts 個まで（演技などで全体が大きいと、どれも叫びになってしまうため）。
  const shouts = out.filter((t) => t.loud !== null).sort((a, b) => b.loud - a.loud).slice(0, maxShouts);
  for (const t of out) {
    if (shouts.includes(t)) {
      t.style = 'shout';
    }
    delete t.loud;
  }
  // 次のテロップまで、最低 minSec 秒・最大 +0.6 秒残す。
  for (const [i, t] of out.entries()) {
    const next = out[i + 1];
    const want = Math.max(t.to + 0.35, t.from + minSec);
    t.to = round(next ? Math.min(want, Math.max(next.from, t.to)) : Math.min(want, range.end), 2);
  }
  return out;
}

/** 配信の秒の区間（from / to）を出力の秒へ直す。詰めた所に落ちて長さ 0 になったものは落とす。 */
export function mapToOutput(cuts, items) {
  return items.map((item) => {
    const from = outputTime(cuts, item.from, 'start');
    const to = outputTime(cuts, item.to, 'end');
    return to > from + 0.05 ? { ...item, srcFrom: item.from, srcTo: item.to, from, to } : null;
  }).filter(Boolean);
}

/** 叫んだテロップの所で寄る（配信の秒の区間）。 */
export function autoZooms(telops, { zoom = 1.35 } = {}) {
  return mergeIntervals(telops.filter((t) => t.style === 'shout').map((t) => ({ from: t.from - 0.1, to: t.to + 0.2 })), 0.4)
    .map((z) => ({ ...z, zoom }));
}

/**
 * 見出しの下書き: 山の 15 秒前〜4 秒後のテロップから、チャットの話題（topic）を含む・叫んだ・6〜18 字・
 * ？！で終わる・山に近いものを点数で選んで「」で囲む。
 */
export function draftTitle({ peak, telops, topic = null }) {
  const near = telops.filter((t) => t.from <= peak + 4 && t.to >= peak - 15);
  let pick = null;
  let best = -Infinity;
  for (const t of near.length ? near : telops) {
    const units = textUnits(t.text);
    // 「それがさ」のような短いつなぎ言葉は、叫んでいても見出しにしにくい。
    const score = (topic && t.text.includes(topic) ? 3 : 0) + (t.style === 'shout' && units >= 6 ? 1.5 : 0)
      + (units >= 6 && units <= 18 ? 1.5 : units < 4 ? -2 : units < 6 ? -0.5 : 0)
      + (/[？！?!]$/.test(t.text) ? 0.5 : 0) - Math.abs((t.from + t.to) / 2 - peak) / 10;
    if (score > best) {
      best = score;
      pick = t;
    }
  }
  if (!pick) {
    return topic ? `「${topic}」` : '（セリフなし）';
  }
  const text = [...pick.text].length > 22 ? `${[...pick.text].slice(0, 21).join('')}…` : pick.text;
  return `「${text}」`;
}

const POLICY_BY_REACTION = {
  laugh: '笑いどころ。オチの直後は詰めすぎず 0.5〜1 秒残して反応を見せる。チャットの「草」を流すと伝わりやすい',
  surprise: '驚き・ツッコミ。叫んだ所で寄り＋揺れる大テロップ、直前に一瞬の間',
  cute: 'かわいい所。ゆっくり寄って柔らかい書体のテロップ、効果音は控えめに',
  praise: 'すごい所。結果が出る瞬間を見出しにして、前振りは短めに詰める',
  fear: 'こわい・ホラー反応。暗め・青めの色にして叫びで揺れ',
};

/** 編集方針の下書き（理由と、カット・テロップ・演出の提案）。 */
export function draftPolicy({ signals, rangeSec, keptSec, cutCount, telops }) {
  const lines = [];
  if (signals.mainReaction) {
    lines.push(POLICY_BY_REACTION[signals.mainReaction]);
  }
  const shouts = telops.filter((t) => t.style === 'shout');
  if (shouts.length > 0) {
    lines.push(`叫び ${shouts.length} か所（「${shouts[0].text}」など）は大テロップ＋寄りで強調`);
  }
  lines.push(`無音を ${cutCount} か所詰めて ${Math.round(rangeSec)} 秒 → ${Math.round(keptSec)} 秒`);
  if (keptSec <= 58) {
    lines.push('60 秒以内に収まるので縦の Shorts（talk-short）にもできる');
  } else if (keptSec > 75) {
    lines.push('長めなので、前振りをもう一段詰めるか、横の切り抜きとして出す');
  }
  return lines;
}

/** 候補の理由（人が読む 1 行）。 */
export function describeReason(signals, hasChat) {
  const parts = [];
  if (hasChat) {
    parts.push(`チャット ${signals.chatPerMin} 件/分（周りの ${signals.chatLift} 倍）`);
    const kinds = Object.entries(signals.reactions).slice(0, 3).map(([k, v]) => `${REACTIONS[k].label} ${v} 人`);
    if (kinds.length) {
      parts.push(kinds.join('・'));
    }
    if (signals.topic) {
      parts.push(`話題「${signals.topic}」`);
    }
  }
  if (signals.loudLift >= 6) {
    parts.push(`声の山 ${signals.loudPeakLufs} LUFS（周り +${signals.loudLift} LU）`);
  }
  return parts.join('、') || '声の大きさの山';
}
