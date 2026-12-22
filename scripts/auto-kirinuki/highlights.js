// 配信 1 本の時系列（チャット・声の大きさ）から、盛り上がった所（切り抜きの候補）を探す。
// どれも純粋な関数で、時刻はすべて配信の秒（YouTube の再生位置）。
import { rollingMedian } from '../yarare/signals.js';

// チャットの反応語。カテゴリは編集方針の言葉（笑いどころ・驚き…）にも使う。
// YouTube の絵文字は runs の shortcuts（:face-with-tears-of-joy: など）か、チャンネルのカスタム絵文字（:_kusa: など）で入る。
export const REACTIONS = {
  laugh: { label: '笑い', re: /草|kusa|[wｗ]{2,}|(?:^|[^a-zA-Zａ-ｚ])[wｗ]$|笑|わろ|ワロ|🤣|😂|tears-of-joy|rolling-on-the-floor|lol/i },
  surprise: { label: '驚き', re: /[!！][?？]|[?？][!！]|えっ|えぇ|ええ[!！?？]|まじ[?？！!で]|マジ|は[?？]|うそ[!！?？]|嘘[!！?？]|😱|😳|🫨|[!！]{3,}/ },
  cute: { label: 'かわいい', re: /かわい|可愛|かーわ|kawai|てぇてぇ|てえてえ|尊い|💕|❤|💗|🥰|😍|heart/i },
  praise: { label: 'すごい', re: /天才|すご|凄|上手|うまい|888|８８８|👏|clapping|ナイス|nice|ｇｇ|\bgg\b|神[!！回]/i },
  fear: { label: 'こわい', re: /こわ|怖|ひぇ|ヒェ|ひえ|ぎゃ|😨|😰|ホラー/ },
};

// 挨拶・締めのチャット。配信の頭と終わりに大量に流れるが盛り上がりではないので数えない。
const GREETING = /こんばん|こんもね|こんにち|おはよ|はじめまして|初見です|待機|たいき|おつ|お疲れ|おやすみ|またね|ばいばい|バイバイ|^乙/;

const LAUGH_HEAVY = /草{2,}|[wｗ]{4,}/;

/** yt-dlp の live_chat.json（1 行 1 JSON）を { t, author, type, text } の時刻順の列にする。 */
export function parseLiveChatJsonl(text) {
  const messages = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) {
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const replay = obj.replayChatItemAction;
    if (!replay) {
      continue;
    }
    const t = Number(replay.videoOffsetTimeMsec) / 1000;
    if (!Number.isFinite(t)) {
      continue;
    }
    for (const action of replay.actions ?? []) {
      const item = action.addChatItemAction?.item;
      if (!item) {
        continue;
      }
      const [kind, r] = Object.entries(item)[0] ?? [];
      const type = {
        liveChatTextMessageRenderer: 'text',
        liveChatPaidMessageRenderer: 'paid',
        liveChatPaidStickerRenderer: 'sticker',
        liveChatMembershipItemRenderer: 'member',
      }[kind];
      if (!type || !r) {
        continue;
      }
      messages.push({
        t,
        author: r.authorExternalChannelId ?? r.authorName?.simpleText ?? '',
        type,
        text: runsText(r.message?.runs ?? []),
      });
    }
  }
  return messages.sort((a, b) => a.t - b.t);
}

function runsText(runs) {
  return runs.map((run) => run.text ?? (run.emoji ? (run.emoji.shortcuts?.[0] ?? run.emoji.emojiId ?? '') : '')).join('');
}

/** チャット 1 件の反応語のカテゴリ（複数可）。 */
export function reactionKinds(text) {
  return Object.entries(REACTIONS).filter(([, r]) => r.re.test(text)).map(([kind]) => kind);
}

export function isGreeting(text) {
  return GREETING.test(text);
}

/** 並びの p 分位（0〜1）。 */
export function quantile(values, p) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return 0;
  }
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
}

function movingAverage(values, half) {
  const out = new Float32Array(values.length);
  let sum = 0;
  let n = 0;
  for (let i = -half; i < values.length; i++) {
    const add = i + half;
    if (add < values.length) {
      sum += values[add];
      n++;
    }
    const drop = i - half - 1;
    if (drop >= 0) {
      sum -= values[drop];
      n--;
    }
    if (i >= 0) {
      out[i] = n > 0 ? sum / n : 0;
    }
  }
  return out;
}

/**
 * 1 秒ごとの時系列を作る。
 *   chatRate   … 挨拶を除いたチャットの毎秒の件数（前後 5 秒の平均。スーパーチャットは 3 件ぶん）
 *   chatLift   … chatRate ÷ 前後 150 秒の中央値（配信の前半・後半で見ている人の数が違っても比べられる）
 *   reactUsers … 前後 5 秒に反応語を書いた人の数（カテゴリ別の人数 byKind も持つ）
 *   loud       … その秒の momentary loudness の最大
 *   loudLift   … 前後 2 秒の loud の最大 − 前後 30 秒の中央値（叫び・大笑いで大きくなる）
 *   speech     … 前後 3 秒に文字起こしの語があれば 1
 * チャットは出来事より遅れて書かれるので、chatDelaySec 秒だけ前へずらして数える。
 */
export function buildTimeline({ start, end, messages = [], loudness = null, words = [], chatDelaySec = 4 }) {
  const n = Math.max(1, Math.ceil(end - start));
  const idx = (t) => Math.floor(t - start);
  const chat = new Float32Array(n);
  const reactAt = Array.from({ length: n }, () => []);
  for (const m of messages) {
    const i = idx(m.t - chatDelaySec);
    if (i < 0 || i >= n || isGreeting(m.text)) {
      continue;
    }
    chat[i] += m.type === 'paid' || m.type === 'sticker' ? 3 : 1;
    const kinds = reactionKinds(m.text);
    if (kinds.length > 0) {
      reactAt[i].push({ author: m.author, kinds, heavy: LAUGH_HEAVY.test(m.text) });
    }
  }
  const chatRate = movingAverage(chat, 5);
  const base = rollingMedian(chatRate, 150);
  const chatLift = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    chatLift[i] = chatRate[i] / Math.max(base[i], 0.2);
  }

  const reactUsers = new Float32Array(n);
  const byKind = Object.fromEntries(Object.keys(REACTIONS).map((k) => [k, new Float32Array(n)]));
  for (let i = 0; i < n; i++) {
    const all = new Set();
    const kinds = Object.fromEntries(Object.keys(REACTIONS).map((k) => [k, new Set()]));
    for (let k = Math.max(0, i - 5); k < Math.min(n, i + 5); k++) {
      for (const r of reactAt[k]) {
        all.add(r.author);
        for (const kind of r.kinds) {
          kinds[kind].add(r.author);
        }
      }
    }
    reactUsers[i] = all.size;
    for (const kind of Object.keys(REACTIONS)) {
      byKind[kind][i] = kinds[kind].size;
    }
  }

  const loud = new Float32Array(n).fill(-70);
  if (loudness) {
    for (let k = 0; k < loudness.t.length; k++) {
      const i = idx(loudness.t[k]);
      if (i >= 0 && i < n && loudness.v[k] > loud[i]) {
        loud[i] = loudness.v[k];
      }
    }
  }
  const loudBase = rollingMedian(loud, 30, 5, 2);
  const loudLift = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let peak = -70;
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) {
      peak = Math.max(peak, loud[k]);
    }
    loudLift[i] = Math.max(0, peak - loudBase[i]);
  }

  const speechRaw = new Float32Array(n);
  for (const w of words) {
    const i = idx(w.start);
    if (i >= 0 && i < n) {
      speechRaw[i] = 1;
    }
  }
  const speech = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) {
      if (speechRaw[k]) {
        speech[i] = 1;
        break;
      }
    }
  }
  return { start, n, chatRate, chatLift, reactUsers, byKind, loud, loudLift, speech, hasChat: messages.length > 0, hasLoudness: Boolean(loudness) };
}

/**
 * 盛り上がりの点数（1 秒ごと、前後 3 秒の平均）。各信号を配信全体の上位 5% の値で割って足す
 * （どれも「この配信の上位 5% くらい」で 1 になる）。チャットが無ければ声の大きさだけで見る。
 */
export function scoreTimeline(tl, weights = { chatLift: 1, reactUsers: 1.4, loudLift: 0.6 }) {
  const norm = (arr, floor) => {
    const p95 = Math.max(quantile(arr, 0.95), floor);
    return (i) => Math.min(arr[i] / p95, 3);
  };
  const lift = norm(tl.chatLift, 1.5);
  const react = norm(tl.reactUsers, 2);
  const loud = norm(tl.loudLift, 6);
  const raw = new Float32Array(tl.n);
  for (let i = 0; i < tl.n; i++) {
    let s = tl.hasChat ? weights.chatLift * lift(i) + weights.reactUsers * react(i) + weights.loudLift * loud(i) : loud(i) * 2;
    if (!tl.speech[i]) {
      s *= 0.3;
    }
    raw[i] = s;
  }
  return movingAverage(raw, 3);
}

/**
 * 点数の山を高い順に count 個選ぶ（選んだ山の前後 minGapSec 秒は使わない）。
 * 配信の頭 skipHeadSec 秒と終わり skipTailSec 秒（待機画面・締めの挨拶）は選ばない。
 */
export function pickPeaks(score, { start = 0, count = 12, minGapSec = 90, skipHeadSec = 90, skipTailSec = 60, minScore = 0.6 } = {}) {
  const used = new Uint8Array(score.length);
  for (let i = 0; i < Math.min(score.length, skipHeadSec); i++) {
    used[i] = 1;
  }
  for (let i = Math.max(0, score.length - skipTailSec); i < score.length; i++) {
    used[i] = 1;
  }
  const peaks = [];
  while (peaks.length < count) {
    let best = -1;
    for (let i = 0; i < score.length; i++) {
      if (!used[i] && (best < 0 || score[i] > score[best])) {
        best = i;
      }
    }
    if (best < 0 || score[best] < minScore) {
      break;
    }
    peaks.push({ at: start + best, score: round(score[best], 2) });
    for (let i = Math.max(0, best - minGapSec); i < Math.min(score.length, best + minGapSec); i++) {
      used[i] = 1;
    }
  }
  return peaks;
}

/** 山の周りの信号をまとめる（候補の説明・編集方針・確認ページに使う）。 */
export function describePeak(tl, at, messages = [], { chatDelaySec = 4, windowSec = 8 } = {}) {
  const i0 = Math.max(0, Math.floor(at - tl.start) - windowSec);
  const i1 = Math.min(tl.n - 1, Math.floor(at - tl.start) + windowSec);
  let lift = 0;
  let rate = 0;
  let users = 0;
  let loud = -70;
  let loudLift = 0;
  const kinds = Object.fromEntries(Object.keys(REACTIONS).map((k) => [k, 0]));
  for (let i = i0; i <= i1; i++) {
    lift = Math.max(lift, tl.chatLift[i]);
    rate = Math.max(rate, tl.chatRate[i]);
    users = Math.max(users, tl.reactUsers[i]);
    loud = Math.max(loud, tl.loud[i]);
    loudLift = Math.max(loudLift, tl.loudLift[i]);
    for (const k of Object.keys(kinds)) {
      kinds[k] = Math.max(kinds[k], tl.byKind[k][i]);
    }
  }
  const from = at - windowSec + chatDelaySec;
  const to = at + windowSec + chatDelaySec;
  const nearby = messages.filter((m) => m.t >= from && m.t <= to && m.text.trim() && !isGreeting(m.text));
  const samples = pickChatSamples(nearby, 8);
  const top = Object.entries(kinds).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  return {
    chatLift: round(lift, 1),
    chatPerMin: round(rate * 60, 0),
    reactUsers: users,
    reactions: Object.fromEntries(top),
    mainReaction: top[0]?.[0] ?? null,
    loudPeakLufs: round(loud, 1),
    loudLift: round(loudLift, 1),
    topic: chatTopic(nearby),
    chatSamples: samples,
  };
}

/**
 * チャットで何人もが書いた語（話題）。反応語・記号・絵文字を除いた 2〜6 字の並びを、書いた件数で数え、
 * 3 件以上かつ全体の 8% 以上のうち「件数 × √字数」が一番大きいものを返す（無ければ null）。
 * ひらがなだけの並び（これ・かもしれ…）は語の切れ端になりやすいので話題にしない。
 */
export function chatTopic(messages) {
  const counts = new Map();
  for (const m of messages) {
    const cleaned = m.text
      .replace(/:[^:\s]+:/g, ' ')
      .replace(/[wｗ草笑!?！？。、，,.…・~〜\s「」『』()（）]+/g, ' ');
    const grams = new Set();
    for (const part of cleaned.split(' ')) {
      const chars = [...part];
      for (let n = 2; n <= 6; n++) {
        for (let i = 0; i + n <= chars.length; i++) {
          grams.add(chars.slice(i, i + n).join(''));
        }
      }
    }
    for (const g of grams) {
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
  }
  const min = Math.max(3, messages.length * 0.08);
  let best = null;
  let bestScore = 0;
  for (const [g, n] of counts) {
    if (n < min || /^[ぁ-ゖー]+$/.test(g) || /^[ー〜ｰ\d]+$/.test(g) || reactionKinds(g).length || isGreeting(g)) {
      continue;
    }
    const score = n * Math.sqrt([...g].length);
    if (score > bestScore) {
      bestScore = score;
      best = g;
    }
  }
  return best;
}

// 反応語を含むものを先に、同じ文面はまとめて、短めのものを選ぶ。
function pickChatSamples(messages, count) {
  const seen = new Map();
  for (const m of messages) {
    const text = m.text.trim().slice(0, 40);
    const entry = seen.get(text) ?? { text, n: 0, react: reactionKinds(text).length > 0 };
    entry.n++;
    seen.set(text, entry);
  }
  return [...seen.values()]
    .sort((a, b) => Number(b.react) - Number(a.react) || b.n - a.n || a.text.length - b.text.length)
    .slice(0, count)
    .map((e) => (e.n > 1 ? `${e.text}（×${e.n}）` : e.text));
}

export function round(value, digits = 2) {
  const k = 10 ** digits;
  return Math.round(value * k) / k;
}
