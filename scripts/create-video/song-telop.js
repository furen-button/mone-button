// 長い歌のテロップ（telops.song）。曲名を頭だけ大きく出し、左上の「♪ 曲名」のタグ（歌の残りの線付き）へ縮める。
// clips[<base>] があれば、歌に合わせて塗る歌詞（mode: lyrics）か、歌うたびに増える数（mode: count）を下に足す。
// 時刻はどれもクリップの先頭からの秒なので、トリムを変えたら直す（song-telop-review.js の確認ページ）。設定の説明は config.schema.json。
import { elementTextRect, fontSize, makeTextElement, measureWidth, stripEmphasis } from './ass.js';

const SHRINK_SEC = 0.35;
const FILL_TAIL_SEC = 0.25;

export function songSpec(clip, config, duration) {
  const spec = config.telops.song;
  if (!spec?.enabled || !config.telops.serif.enabled || !clip.data?.serif) {
    return null;
  }
  const own = spec.clips?.[clip.base];
  if (own?.mode === 'off' || (!own && duration < spec.minSec)) {
    return null;
  }
  const introSec = Math.min(own?.introSec ?? spec.introSec, Math.max(0, duration - 1));
  return { spec, own: own ?? { mode: 'tag' }, introSec };
}

/** serifElement は普段の見た目で作ったセリフ（曲名）の要素。 */
export function buildSongElements({ song, serifElement, title, config, size, duration }) {
  const { spec, own, introSec } = song;
  const { width, height } = size;
  const serif = config.telops.serif;
  const tag = tagLayout({ text: stripEmphasis(title).replace(/ ?\r?\n/gu, (m) => (m.startsWith(' ') ? ' ' : '')), spec, width, height });
  const rect = elementTextRect(serifElement, width, height);
  const from = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const fadeIn = Array.isArray(serif.fade) ? serif.fade[0] : 0;
  const tagAt = introSec + SHRINK_SEC - 0.05;
  const scale = Math.max(5, Math.round((tag.fs / fontSize(serifElement.size, height)) * 100));
  const elements = [
    { ...serifElement, start: 0, end: introSec, fade: [fadeIn, 0] },
    {
      ...serifElement, name: 'song-shrink', align: 'center', textPos: from, start: introSec, end: introSec + SHRINK_SEC, fade: undefined,
      move: [from.x, from.y, tag.x + tag.w / 2, tag.y + tag.h / 2].map(Math.round),
      tags: `\\t(\\fscx${scale}\\fscy${scale})`,
    },
    ...tagElements({ tag, spec, tagAt, duration, serif, height }),
  ];
  if (own.mode === 'lyrics') {
    elements.push(...lyricElements({ own, spec, serif, size, duration, from: introSec + SHRINK_SEC }));
  } else if (own.mode === 'count') {
    elements.push(...countElements({ own, serif, size, duration, from: introSec + SHRINK_SEC }));
  }
  return elements.filter(Boolean);
}

function tagLayout({ text, spec, width, height }) {
  const label = `♪ ${text}`;
  const pad = Math.round(height * 0.022);
  const maxW = width * spec.tag.maxWidth;
  const base = fontSize(spec.tag.size, height);
  const fs = Math.min(base, Math.floor((maxW - pad * 2) / measureWidth(label)));
  return {
    label, fs, pad, x: Math.round(width * spec.tag.x), y: Math.round(height * spec.tag.y),
    w: Math.round(measureWidth(label) * fs + pad * 2), h: Math.round(fs * 1.55),
  };
}

function tagElements({ tag, spec, tagAt, duration, serif, height }) {
  const { x, y, w, h, pad, fs } = tag;
  const border = Math.max(2, Math.round(height * 0.0037));
  const barH = Math.max(3, Math.round(height * 0.0065));
  const barY = y + h - barH - Math.round(height * 0.006);
  const barW = w - pad * 2;
  const ms = Math.round((duration - tagAt) * 1000);
  const p0 = Math.round((tagAt / duration) * 100);
  const fade = [100, 0];
  const rect = { x, y, w, h };
  return [
    {
      name: 'song-tag', drawingRect: rect,
      drawings: [
        { layer: 4, fade, color: 'FFFFFF', opacity: 1, path: rounded(x - border, y - border, w + border * 2, h + border * 2, h * 0.24) },
        { layer: 4, fade, color: spec.tag.fill, opacity: 1, path: rounded(x, y, w, h, h * 0.2) },
        { layer: 4, fade, color: spec.tag.barBack, opacity: 1, path: box(x + pad, barY, barW, barH) },
        // 進みの線は左端を原点に置き、横の倍率だけを歌の終わりまでに 100% へ伸ばす。
        { layer: 4, fade, color: spec.tag.bar, opacity: 1, path: box(0, 0, barW, barH),
          move: [x + pad, barY, x + pad, barY, 0, 1], tags: `\\fscx${p0}\\t(0,${ms},\\fscx100)` },
      ],
      text: tag.label, align: 'center', textPos: { x: x + w / 2, y: y + h / 2 - Math.round(height * 0.004) },
      size: fs, font: serif.font, color: 'FFFFFF', bold: false, outline: 3, outlineColor: spec.tag.barBack, shadow: 0,
      fade, start: tagAt, end: duration, duration: duration - tagAt, layer: 5, box: { enabled: false },
    },
  ];
}

// 歌詞は 1 行に収める。serif と同じ縁取りで、まだ歌っていない字は spec.lyrics.unsung の色。
function lyricElements({ own, spec, serif, size, duration, from }) {
  const cues = own.lines.map((line) => ({ ...line, end: Math.min(line.end, duration) })).filter((line) => line.end > Math.max(from, line.parts[0].at) + 0.2);
  return cues.map((line) => {
    const start = Math.max(from, line.parts[0].at);
    const text = line.parts.map((part) => part.text).join('');
    const fillEnd = Math.max(line.parts.at(-1).at + 0.1, line.end - FILL_TAIL_SEC);
    // 表示の開始から数えた \kf。表示より前に歌い終わったかたまりは 0（塗り終わった状態）になる。
    let cursor = start;
    const karaokeParts = line.parts.map((part, i) => {
      const end = Math.max(cursor, line.parts[i + 1]?.at ?? fillEnd);
      const cs = Math.round((end - cursor) * 100);
      cursor = end;
      return { text: part.text, cs };
    });
    return bottomText({
      name: 'song-lyrics', text, serif, size, start, end: line.end, maxSize: spec.lyrics.size,
      extra: { karaokeParts, secondaryColor: spec.lyrics.unsung },
    });
  });
}

function countElements({ own, serif, size, duration, from }) {
  const out = [];
  own.times.forEach((at, i) => {
    const start = Math.max(at, from);
    const end = Math.min(own.times[i + 1] ?? duration, duration);
    if (end - start < 0.1) {
      return;
    }
    // 弾むのは歌った瞬間だけ。曲名が縮んだ後から途中で出すときは弾ませない。
    const tags = start === at ? '\\fscx118\\fscy118\\t(0,120,\\fscx100\\fscy100)' : '';
    out.push(bottomText({ name: 'song-count', text: `${own.word} ×${i + 1}`, serif, size, start, end, maxSize: serif.size, extra: { tags } }));
  });
  return out;
}

function bottomText({ name, text, serif, size, start, end, maxSize, extra }) {
  const { width, height } = size;
  const fs = Math.min(fontSize(maxSize, height), Math.floor((width * (1 - (serif.marginH ?? 0.08) * 2) * 0.97) / (measureWidth(text) + 0.5)));
  const element = makeTextElement({
    name, text, width, height, duration: end - start,
    style: { ...serif, layout: 'wrap', size: fs, autoShrink: false, karaoke: false, fade: undefined, box: { enabled: false } },
    overrides: {
      start, end, layer: 6, align: 'center',
      textPos: { x: width / 2, y: Math.round(height * (1 - (serif.marginV ?? 0.045)) - fs * 0.625) }, ...extra,
    },
  });
  // 大きさは 1 行に収まるように決めたので、折り返しの推定で入った改行は使わない。
  return { ...element, text };
}

function box(x, y, w, h) {
  return `m ${x} ${y} l ${x + w} ${y} ${x + w} ${y + h} ${x} ${y + h}`;
}

function rounded(x, y, w, h, radius) {
  const r = Math.round(radius);
  const [a, b, c, d] = [x, y, x + w, y + h].map(Math.round);
  return `m ${a + r} ${b} l ${c - r} ${b} b ${c} ${b} ${c} ${b} ${c} ${b + r} l ${c} ${d - r} b ${c} ${d} ${c} ${d} ${c - r} ${d} `
    + `l ${a + r} ${d} b ${a} ${d} ${a} ${d} ${a} ${d - r} l ${a} ${b + r} b ${a} ${b} ${a} ${b} ${a + r} ${b}`;
}

/** 設定の検査。誤りの文の配列を返す。 */
export function songConfigErrors(song) {
  const errors = [];
  if (!song?.enabled) {
    return errors;
  }
  for (const key of ['minSec', 'introSec']) {
    if (!Number.isFinite(song[key]) || song[key] <= 0) {
      errors.push(`telops.song.${key} は正の秒数で指定してください。`);
    }
  }
  for (const [base, clip] of Object.entries(song.clips ?? {})) {
    errors.push(...songClipErrors(clip).map((message) => `telops.song.clips.${base}: ${message}`));
  }
  return errors;
}

export function songClipErrors(clip) {
  const rising = (times) => times.every((t, i) => Number.isFinite(t) && t >= 0 && (i === 0 || t > times[i - 1]));
  if (!clip || !['tag', 'lyrics', 'count', 'off'].includes(clip.mode)) {
    return ['mode は tag / lyrics / count / off で指定してください。'];
  }
  const errors = [];
  if (clip.introSec !== undefined && (!Number.isFinite(clip.introSec) || clip.introSec < 0)) {
    errors.push('introSec は 0 以上の秒数で指定してください。');
  }
  if (clip.mode === 'count' && (!clip.word || !Array.isArray(clip.times) || clip.times.length === 0 || !rising(clip.times))) {
    errors.push('count には word と、増えていく times（秒の配列）が必要です。');
  }
  if (clip.mode === 'lyrics') {
    if (!Array.isArray(clip.lines) || clip.lines.length === 0) {
      return [...errors, 'lyrics には lines が必要です。'];
    }
    clip.lines.forEach((line, i) => {
      const parts = line?.parts;
      if (!Array.isArray(parts) || parts.length === 0 || !parts.every((p) => typeof p?.text === 'string' && p.text) || !rising(parts.map((p) => p.at))
        || !Number.isFinite(line.end) || line.end <= parts.at(-1).at) {
        errors.push(`lines[${i}] は parts（text と増えていく at）と、最後の at より後の end が必要です。`);
      } else if (i > 0 && clip.lines[i - 1]?.end > parts[0].at) {
        errors.push(`lines[${i}] が前の行の end より前に始まっています。`);
      }
    });
  }
  return errors;
}
