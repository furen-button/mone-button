// 画面全体を使うテロップの演出（編集 JSON の serif / subs の "big"）。
//
// ふつうのテロップ（下の中央・makeTextElement）とは別に、文字の大きさ・位置・背景をここで決めて Dialogue を直接並べる。
// 動きは ASS の \t / \move / \fad で書くので、揺らす所以外は 1 文字・1 行につき 1 組で済む。
import { assOverrideColor } from './config.js';
import { countLines, escapeAssText, measureWidth, stripEmoji } from './ass.js';
import { parseEmphasis } from './emphasis.js';
import { noise } from './motion.js';
import { shakeSteps } from './shake.js';

// maxHeight は文字が使ってよい高さ、size は文字の大きさの上限（どちらも画面の高さ比）。minSec は動きを見せるのに要る長さ。
export const BIG_STYLES = {
  slam: { label: '中央にドン', about: '画面の真ん中へ特大で叩きつけ、白く光って揺れる', size: 0.62, maxHeight: 0.8, minSec: 0.6 },
  type: { label: '一文字ずつドン', about: '真ん中に 1 文字ずつ打ち付けていく', size: 0.5, maxHeight: 0.78, minSec: 0.8 },
  tate: { label: '縦書きでドン', about: '特大の縦書きが、右の行から順に落ちてくる', size: 0.42, maxHeight: 0.84, minSec: 0.7 },
  approach: { label: '迫ってくる', about: '奥から手前へ、画面からはみ出すまで大きくなる', size: 0.5, maxHeight: 0.6, minSec: 0.8 },
  band: { label: '帯でドン', about: '斜めの帯が画面を横切り、文字が滑り込む', size: 0.36, maxHeight: 0.42, minSec: 0.8 },
  dark: { label: '暗転して一言', about: '画面を黒くして、白い文字だけを静かに出す', size: 0.3, maxHeight: 0.6, minSec: 1 },
  wall: { label: '文字で埋め尽くす', about: '同じ言葉が何段も流れて画面を埋め、真ん中に大きく出る', size: 0.42, maxHeight: 0.55, minSec: 1 },
  rush: { label: '増殖', about: '同じ言葉が次々に貼り付いて増え、最後に真ん中へ出る', size: 0.44, maxHeight: 0.55, minSec: 1.2 },
};

// RocknRoll One の全角 1 字の幅（fs 比）。行の高さは fs そのもの。
const ADVANCE = 0.69;
const PURPLE = '6B3FA0';
const n = (v) => String(Math.round(v * 10) / 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const box = (x1, y1, x2, y2) => `m ${n(x1)} ${n(y1)} l ${n(x2)} ${n(y1)} l ${n(x2)} ${n(y2)} l ${n(x1)} ${n(y2)}`;
const alpha = (opacity) => `&H${Math.round((1 - opacity) * 255).toString(16).toUpperCase().padStart(2, '0')}&`;
// セリフは「」の途中で区切れることがある。一言だけを大きく出すと片方の括弧が目立つので、対の無いものは落とす。
const dropLoneQuotes = (text) => [['「', '」'], ['『', '』']].reduce((out, [open, close]) => (
  out.includes(open) === out.includes(close) ? out : out.replaceAll(open, '').replaceAll(close, '')), text);
const plainOf = (text) => dropLoneQuotes(parseEmphasis(stripEmoji(text)).plain).trim();
const widthOf = (line, fs) => measureWidth(line) * fs * ADVANCE;

// 折ってよい所で分けた言葉。助詞や語尾は前の言葉に付ける。
// 区切り器は活用の途中でも割るので、ひらがなの言葉の前で折るのは、前が助詞などで終わるときだけにする。
const words = new Intl.Segmenter('ja', { granularity: 'word' });
const TAIL = /^(?:[ぁ-んー、。！？!?…」』）]|って|から|まで|より|けど|たち|です|ます|ない|たい|でしょ|かも|ちゃう|ちゃっ|じゃう|じゃっ|てる|れる|られ|なる|する|こと|みたい|よう|ろう)$/u;
export function phrases(text) {
  const out = [];
  for (const { segment } of words.segment(text)) {
    if (out.length && (TAIL.test(segment) || /[「『（]$/u.test(out.at(-1))
      || (/^[ぁ-んー]/u.test(segment) && !/[てでがをにはもとのかよね、]$/u.test(out.at(-1))))) {
      out[out.length - 1] += segment;
    } else {
      out.push(segment);
    }
  }
  return out;
}

// 言葉を割らずに、1 行 limit 字までで詰める。割らないと入らない言葉があれば null。
function pack(parts, limit) {
  const lines = [];
  for (const part of parts) {
    let line = '';
    for (const word of phrases(part)) {
      if (measureWidth(word) > limit) {
        return null;
      }
      if (line && measureWidth(line + word) > limit) {
        lines.push(line);
        line = '';
      }
      line += word;
    }
    lines.push(line);
  }
  return lines;
}
const chop = (parts, limit) => parts.flatMap((part) => {
  const chars = [...part];
  return Array.from({ length: Math.ceil(chars.length / limit) }, (_, i) => chars.slice(i * limit, (i + 1) * limit).join(''));
});

// 並べ方の候補から一番大きく出せるものを選ぶ。書き手の区切り → 言葉の区切り → 字数、の順に good 倍の得がなければ前を取る。
function choose(text, sizeOf, good) {
  const parts = text.split(/[\s　]+/u).filter(Boolean);
  const limits = Array.from({ length: 24 }, (_, i) => i + 2);
  const bestOf = (list) => list.filter(Boolean).map((lines) => ({ lines, fs: sizeOf(lines) })).reduce((a, b) => (b.fs > a.fs ? b : a), { lines: parts, fs: sizeOf(parts) });
  const byWord = bestOf(limits.map((limit) => pack(parts, limit)));
  const byChar = bestOf(limits.map((limit) => chop(parts, limit)));
  const whole = { lines: parts, fs: sizeOf(parts) };
  const kept = byWord.fs > whole.fs * 1.15 ? byWord : whole;
  return byChar.fs > kept.fs * good ? byChar : kept;
}

/** 枠（px）に収まる最大の大きさと折り返し（横書き）。 */
export function fitBig(text, { boxW, boxH, maxFs }) {
  const { lines, fs } = choose(text, (rows) => Math.floor(Math.min(maxFs, boxH / rows.length, boxW / Math.max(...rows.map((line) => measureWidth(line) * ADVANCE)))), 1.8);
  return { fs, text: lines.join('\n') };
}

// 縦書きの行（右から）と文字の大きさ。字送りは字幅に少し足したもの。
function tateLayout(text, { boxW, boxH, maxFs }) {
  const tallOf = (rows) => Math.max(...rows.map((line) => [...line].length));
  const { lines, fs } = choose(text, (rows) => Math.floor(Math.min(maxFs, boxH / (tallOf(rows) * ADVANCE * 1.04), boxW / (rows.length * ADVANCE * 1.2))), 3);
  return { fs, columns: lines.map((line) => [...line]), tall: tallOf(lines) };
}

/** テロップの要素。文字の範囲（drawingRect）は重なりの検査と manifest が使う。 */
export function bigElement(base, { style, text, width, height }) {
  const spec = BIG_STYLES[style];
  const plain = plainOf(text);
  const boxW = width * 0.94;
  const boxH = height * spec.maxHeight;
  const maxFs = height * spec.size;
  const layout = style === 'tate' ? tateLayout(plain, { boxW, boxH, maxFs }) : fitBig(plain, { boxW, boxH, maxFs });
  const w = style === 'tate' ? layout.columns.length * layout.fs * ADVANCE * 1.2 : Math.max(...layout.text.split('\n').map((line) => widthOf(line, layout.fs)));
  const h = style === 'tate' ? layout.tall * layout.fs * ADVANCE * 1.04 : countLines(layout.text) * layout.fs;
  const cy = height * 0.52; // 上の帯の分だけ下げる
  return { ...base, text: layout.text ?? plain.replace(/\s+/gu, ' '), size: layout.fs, align: 'center', layout: undefined, lineSizes: undefined,
    emphasis: null, motion: null, shake: undefined, popIn: undefined, tags: undefined, box: { enabled: false }, big: { style, ...layout },
    drawingRect: { x: Math.round((width - w) / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h) } };
}

/** 演出 1 件ぶんの Dialogue（layer・start・end・text）。 */
export function bigDialogues(el, width, height) {
  const { style, fs } = el.big;
  const from = el.start ?? 0;
  const to = el.end ?? el.duration;
  const sec = to - from;
  const layer = el.layer ?? 6;
  const cx = width / 2;
  const cy = height * 0.52;
  const color = el.color || 'FFFFFF';
  const k = height / 1080;
  const out = [];
  const put = (text, tags, { start = from, end = to, at = layer, x = cx, y = cy, size = fs, fill = color, borders = null } = {}) => {
    if (end - start < 0.005) {
      return;
    }
    // 大きい字に合わせて縁も太くする。外側から順に重ねる。
    const lines = borders ?? [{ width: size * 0.1, color: PURPLE }, { width: size * 0.062, color: 'FFFFFF' }];
    const place = /\\move\(/u.test(tags) ? '' : `\\pos(${n(x)},${n(y)})`;
    for (const line of lines.length ? lines : [{ width: 0, color: fill }]) {
      out.push({ layer: at, start, end, text: `{\\an5${place}\\q2\\fs${Math.round(size)}\\fn${el.font}\\b0\\shad0\\bord${n(line.width)}\\1c${assOverrideColor(fill)}\\3c${assOverrideColor(line.color)}${tags}}${escapeAssText(text)}` });
    }
  };
  const fill = (path, paint, opacity, { start = from, end = to, tags = '', at = layer - 1 } = {}) => out.push({ layer: at, start, end,
    text: `{\\an7${/\\move\(/u.test(tags) ? '' : '\\pos(0,0)'}\\bord0\\shad0\\1c${assOverrideColor(paint)}\\1a${alpha(opacity)}${tags}\\p1}${path}{\\p0}` });
  const screen = box(0, 0, width, height);
  const dim = (opacity) => fill(screen, '000000', opacity, { tags: '\\fad(80,120)' });
  // 叩きつけ: 大きい所から縮み、当たった瞬間に光って画面ごと揺れるように文字を震わせ、最後は少し膨らんで消える。
  const slam = (text, start, { size = fs, y = cy } = {}) => {
    const hit = start + Math.min(0.13, (to - start) * 0.25);
    const rest = Math.min(to, hit + 0.45);
    const leave = Math.max(rest, to - 0.12);
    put(text, `\\fscx260\\fscy260\\alpha&H80&\\t(0,${Math.round((hit - start) * 1000)},0.7,\\fscx94\\fscy94\\alpha&H00&)`, { start, end: hit, size, y });
    fill(screen, 'FFFFFF', 0.75, { start: hit, end: Math.min(to, hit + 0.16), tags: '\\fad(0,160)' });
    for (const step of shakeSteps(hit, rest, { style: 'impact', px: 46 * k, deg: 4 })) {
      const scale = Math.round(100 - 6 * Math.exp(-(step.from - hit) * 14));
      put(text, `\\fscx${scale}\\fscy${scale}\\frz${step.deg}`, { start: step.from, end: step.to, x: cx + step.dx, y: y + step.dy, size });
    }
    put(text, '', { start: rest, end: leave, size, y });
    put(text, `\\fad(0,110)\\t(0,120,\\fscx118\\fscy118)`, { start: leave, end: to, size, y });
  };

  if (style === 'slam') {
    dim(0.35);
    slam(el.text, from);
  } else if (style === 'type') {
    dim(0.35);
    const lines = el.text.split('\n');
    const total = lines.reduce((sum, line) => sum + [...line].length, 0);
    const gap = Math.min(0.14, (sec * 0.6) / total);
    let i = 0;
    lines.forEach((line, row) => {
      let x = cx - widthOf(line, fs) / 2;
      for (const char of line) {
        const w = widthOf(char, fs);
        if (char.trim()) {
          put(char, '\\fscx240\\fscy240\\alpha&H60&\\t(0,90,\\fscx100\\fscy100\\alpha&H00&)\\fad(0,100)', { start: from + i * gap, x: x + w / 2, y: cy + (row - (lines.length - 1) / 2) * fs });
        }
        x += w;
        i += 1;
      }
    });
  } else if (style === 'tate') {
    dim(0.35);
    const { columns } = el.big;
    const stepX = fs * ADVANCE * 1.2;
    const stepY = fs * ADVANCE * 1.04;
    const gap = Math.min(0.16, (sec * 0.45) / columns.length);
    const top = cy - (el.big.tall * stepY) / 2;
    columns.forEach((column, c) => {
      const x = cx + ((columns.length - 1) / 2 - c) * stepX;
      column.forEach((char, r) => {
        const y = top + (r + 0.5) * stepY;
        // 長音や括弧は寝かせる。
        const turn = /[ー〜～…‥（）()「」『』【】\-―]/u.test(char) ? '\\frz-90' : '';
        // 小さい字と句読点は縦書きでは右上に寄る。
        const small = /[ぁぃぅぇぉっゃゅょァィゥェォッャュョ、。]/u.test(char) ? fs * 0.08 : 0;
        put(char, `\\move(${n(x + small)},${n(y - height)},${n(x + small)},${n(y - small)},0,130)${turn}\\fad(0,110)`, { start: from + c * gap });
      });
    });
  } else if (style === 'approach') {
    dim(0.3);
    const ms = Math.round(sec * 1000);
    // 前半は読める大きさでゆっくり、最後に一気に突き抜ける。
    put(el.text, `\\fscx15\\fscy15\\fad(80,90)\\t(0,${Math.round(ms * 0.25)},0.6,\\fscx85\\fscy85)\\t(${Math.round(ms * 0.25)},${Math.round(ms * 0.8)},\\fscx112\\fscy112)\\t(${Math.round(ms * 0.8)},${ms},2.2,\\fscx420\\fscy420)`);
  } else if (style === 'band') {
    const half = Math.max(countLines(el.text) * fs * 0.5 + 30 * k, height * 0.13);
    const lean = '\\frz4';
    const org = `\\org(${n(cx)},${n(cy)})`;
    const bar = (grow, paint, opacity, delay) => {
      const h2 = half + grow;
      const path = box(-width * 0.2, cy - h2, width * 1.2, cy + h2);
      const leave = Math.max(from + delay + 0.2, to - 0.18);
      fill(path, paint, opacity, { start: from + delay, end: leave, tags: `\\move(${-width * 1.5},0,0,0,0,170)${org}${lean}` });
      fill(path, paint, opacity, { start: leave, end: to, tags: `\\move(0,0,${width * 1.5},0,0,180)${org}${lean}` });
    };
    bar(18 * k, 'FFFFFF', 1, 0);
    bar(0, 'FF4FA0', 1, 0.04);
    const leave = Math.max(from + 0.35, to - 0.18);
    const borders = [{ width: fs * 0.07, color: PURPLE }];
    put(el.text, `\\move(${n(cx + width)},${n(cy)},${n(cx)},${n(cy)},60,260)${org}${lean}`, { end: leave, fill: 'FFFFFF', borders });
    put(el.text, `\\move(${n(cx)},${n(cy)},${n(cx - width * 1.3)},${n(cy)},0,180)${org}${lean}`, { start: leave, fill: 'FFFFFF', borders });
  } else if (style === 'dark') {
    fill(screen, '000000', 1, { tags: '\\fad(70,90)' });
    const ms = Math.round(sec * 1000);
    put(el.text, `\\fad(${Math.round(Math.min(350, ms * 0.25))},120)\\blur1\\t(0,${ms},\\fscx107\\fscy107)`, { fill: 'FFFFFF', borders: [] });
  } else if (style === 'wall') {
    dim(0.55);
    const size = height * 0.15;
    const unit = `${el.text.replace(/\n/gu, '')}\u3000`;
    const unitW = widthOf(unit, size);
    const line = unit.repeat(Math.ceil((width * 1.7) / unitW) + 1);
    const lineW = widthOf(line, size);
    const rows = Math.ceil(height / (size * 0.95));
    const travel = Math.min(width * 0.6, 420 * k * sec);
    for (let r = 0; r < rows; r++) {
      const y = (r + 0.5) * size * 0.95;
      const x = cx + (noise(r, 11) - 0.5) * Math.min(unitW, lineW - width - travel);
      const d = (r % 2 ? 1 : -1) * (travel / 2);
      const start = from + Math.min(0.03 * r, sec * 0.3);
      put(line, `\\move(${n(x - d)},${n(y)},${n(x + d)},${n(y)})\\alpha&H50&\\fad(60,120)`, { start, at: layer - 1, size, fill: r % 2 ? 'FFFFFF' : color, borders: [] });
    }
    slam(el.text, from + Math.min(0.3, sec * 0.25));
  } else if (style === 'rush') {
    dim(0.35);
    const count = clamp(Math.round(sec * 14), 10, 26);
    const span = sec * 0.55;
    const word = el.text.replace(/\n/gu, '');
    for (let i = 0; i < count; i++) {
      // 画面を 5×3 のます目に分けて順に埋め、偏らないようにする。
      const cell = (i * 7) % 15;
      const x = ((cell % 5) + 0.5 + (noise(i, 21) - 0.5) * 0.7) / 5 * width;
      const y = (Math.floor(cell / 5) + 0.5 + (noise(i, 22) - 0.5) * 0.7) / 3 * height;
      const size = Math.min(height * (0.11 + noise(i, 23) * 0.09), (width * 0.55) / (measureWidth(word) * ADVANCE));
      // だんだん速く増える。
      put(word, `\\frz${Math.round((noise(i, 24) - 0.5) * 44)}\\fscx30\\fscy30\\t(0,70,\\fscx115\\fscy115)\\t(70,110,\\fscx100\\fscy100)\\fad(0,100)`,
        { start: from + span * Math.sqrt(i / count), x, y, size, fill: i % 3 === 2 ? 'FFFFFF' : color, at: layer - 1, ...(i % 3 === 2 ? { borders: [{ width: size * 0.08, color: PURPLE }] } : {}) });
    }
    slam(el.text, from + span);
  }
  return out;
}
