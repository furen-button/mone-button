import { ALIGN, assOverrideColor, rgbToAssBgr } from './config.js';
import { bigDialogues } from './big-text.js';
import { motionSteps } from './motion.js';
import { SHAKE_STYLES, shakeSteps } from './shake.js';
import { parseEmphasis } from './emphasis.js';

// 強調記法はブラウザ（サムネイル）でも使うので import の無い emphasis.js に置き、ここから再 export する。
export { EMPHASIS_PATTERN, parseEmphasis } from './emphasis.js';

// ボックス高さ算出とフォント自動縮小で共有する行送り係数。
const LINE_HEIGHT = 1.25;
// libass で Hiragino を描いたときの全角 1 字の実測幅（fs 比。W9 の 6 字で 0.65、card.js の endscreen も 0.66）。
// 行ごとに幅へ合わせる space-lines だけが使う。既存の矩形推定は QC 向けに広め（1 字 = fs）のまま。
const GLYPH_RATIO = 0.66;
const KINSOKU_BACKTRACK_LIMIT = 4;
const KINSOKU_MIN_TAIL_UNITS = 6;
const KINSOKU_TAIL_MOVE_LIMIT = 6;

const LINE_START_KINSOKU_CHARS = new Set([
  ...'、。，．・：；？！‼⁉ゝゞヽヾ々ー〜）〕］｝〉》」』】〙〗〟\'"｠»%‰℃°',
  ...'ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ',
  ...',.:;?!)]}｡｣､･ｰﾞﾟ',
]);
const RAW_LINE_END_KINSOKU_CHARS = [
  ...'（〔［｛〈《「『【〘〖〝\'"｟«([{｢',
];
// 行頭禁則と行末禁則の実運用集合は必ず素集合に保つ。
// ASCII の引用符は開き/閉じの文脈を持てないため、重複回避として行頭側で扱う。
const LINE_END_KINSOKU_CHARS = new Set(
  RAW_LINE_END_KINSOKU_CHARS.filter((ch) => !LINE_START_KINSOKU_CHARS.has(ch)),
);
for (const ch of LINE_END_KINSOKU_CHARS) {
  if (LINE_START_KINSOKU_CHARS.has(ch)) {
    throw new Error(`禁則集合が重複しています: ${ch}`);
  }
}

export function formatDate(dateStr) {
  if (!dateStr || dateStr.length !== 8) {
    return dateStr || '';
  }
  return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`;
}

export function formatTimestamp(seconds) {
  const total = Math.floor(Number(seconds) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function stripEmoji(text) {
  if (!text) {
    return '';
  }
  return text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[️‍\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/[^\S\r\n]{2,}/g, ' ')
    .replace(/[^\S\r\n]*\r?\n[^\S\r\n]*/g, '\n')
    .trim();
}

export function charWidth(ch) {
  const c = ch.codePointAt(0);
  if (c <= 0x2ff) return 0.5;
  if (c >= 0xff61 && c <= 0xff9f) return 0.5;
  return 1;
}

export function wrapText(text, maxUnits, { kinsoku = true } = {}) {
  const input = String(text);
  if (maxUnits <= 0) {
    return normalizeWrappedLines(input.split(/\r?\n/)).join('\n');
  }

  const out = [];
  for (const segment of input.split(/\r?\n/)) {
    if (segment === '') {
      out.push('');
      continue;
    }
    out.push(...wrapSegment(segment, maxUnits, { kinsoku }));
  }
  return normalizeWrappedLines(out).join('\n');
}

function wrapSegment(segment, maxUnits, { kinsoku }) {
  if (kinsoku && maxUnits >= 4) {
    const legacy = wrapSegmentLegacy(segment, maxUnits);
    const wrapped = wrapSegmentWithKinsoku(segment, maxUnits);
    // 行数が増えるくらいなら禁則は諦める。その legacy 側にも空白が残りうるので採用後にトリムする。
    return trimLineEdges(wrapped.length <= legacy.length ? wrapped : legacy);
  }
  return wrapSegmentLegacy(segment, maxUnits);
}

function wrapSegmentLegacy(segment, maxUnits) {
  const out = [];
  let line = '';
  let width = 0;
  let lastSpace = -1;
  const flush = () => {
    out.push(line);
    line = '';
    width = 0;
    lastSpace = -1;
  };

  for (const ch of String(segment)) {
    line += ch;
    width += charWidth(ch);
    if (ch === ' ') {
      lastSpace = line.length - 1;
    }
    if (width >= maxUnits) {
      if (shouldBreakAtSpace(line, lastSpace)) {
        const rest = line.slice(lastSpace + 1);
        out.push(line.slice(0, lastSpace));
        line = rest;
        width = [...line].reduce((sum, c2) => sum + charWidth(c2), 0);
        lastSpace = -1;
      } else {
        flush();
      }
    }
  }
  if (line) out.push(line);
  return out;
}

function wrapSegmentWithKinsoku(segment, maxUnits) {
  const chars = [...String(segment)];
  const out = [];
  let start = 0;
  // 最後の折り返しが空白の位置だったか。短い最終行の再調整で語を割らないために使う。
  let tailAfterSpace = false;
  while (start < chars.length) {
    const br = measureBreak(chars, start, maxUnits);
    if (br.cut >= chars.length) {
      out.push(chars.slice(start).join(''));
      break;
    }

    let cut = br.cut;
    let nextStart = br.nextStart;
    if (!br.bySpace) {
      cut = adjustKinsokuBreak(chars, start, cut);
      nextStart = cut;
    }
    if (cut <= start) {
      cut = br.cut;
      nextStart = br.nextStart;
    }

    out.push(chars.slice(start, cut).join(''));
    tailAfterSpace = chars[nextStart - 1] === ' ' || chars[nextStart] === ' ';
    start = nextStart;
  }
  return rebalanceShortTail(out, maxUnits, { tailAfterSpace });
}

// \an5 の中央寄せでは行頭・行末の空白がその行だけ中心をずらすため、折り返し後に落とす。
// 禁則の後退や短い最終行の再調整で、区切りに使った空白が行端に残ることがある。
function trimLineEdges(lines) {
  return lines.map((line) => line.replace(/^[ \u3000]+|[ \u3000]+$/g, ''));
}

function measureBreak(chars, start, maxUnits) {
  let width = 0;
  let lastSpace = -1;
  for (let i = start; i < chars.length; i++) {
    const ch = chars[i];
    width += charWidth(ch);
    if (ch === ' ') {
      lastSpace = i;
    }
    if (width >= maxUnits) {
      if (lastSpace > start && lastSpace < i) {
        return { cut: lastSpace, nextStart: lastSpace + 1, bySpace: true };
      }
      return { cut: i + 1, nextStart: i + 1, bySpace: false };
    }
  }
  return { cut: chars.length, nextStart: chars.length, bySpace: false };
}

function adjustKinsokuBreak(chars, start, cut) {
  if (!violatesKinsoku(chars, cut)) {
    return cut;
  }
  for (let back = 1; back <= KINSOKU_BACKTRACK_LIMIT; back++) {
    const candidate = cut - back;
    if (candidate <= start) {
      break;
    }
    if (!violatesKinsoku(chars, candidate)) {
      return candidate;
    }
  }
  return cut;
}

function violatesKinsoku(chars, cut) {
  return (
    LINE_END_KINSOKU_CHARS.has(chars[cut - 1]) ||
    (cut < chars.length && LINE_START_KINSOKU_CHARS.has(chars[cut]))
  );
}

function rebalanceShortTail(lines, maxUnits, { tailAfterSpace = false } = {}) {
  if (lines.length < 2) {
    return lines;
  }
  const minTail = Math.min(KINSOKU_MIN_TAIL_UNITS, maxUnits);
  const tail = lines.at(-1);
  if (measureWidth(tail) >= minTail) {
    return lines;
  }
  if (tailAfterSpace) {
    return rebalanceShortTailByWord(lines, maxUnits, minTail);
  }

  const prev = lines.at(-2);
  const prevChars = [...prev];
  const tailChars = [...tail];
  for (let move = 1; move <= KINSOKU_TAIL_MOVE_LIMIT; move++) {
    const cut = prevChars.length - move;
    if (cut <= 0) {
      break;
    }
    const nextTail = [...prevChars.slice(cut), ...tailChars];
    if (measureWidth(nextTail.join('')) > maxUnits) {
      continue;
    }
    if (violatesKinsoku([...prevChars, ...tailChars], cut)) {
      continue;
    }
    if (measureWidth(nextTail.join('')) >= minTail) {
      return [
        ...lines.slice(0, -2),
        prevChars.slice(0, cut).join(''),
        nextTail.join(''),
      ];
    }
  }
  return lines;
}

// 空白で折った最終行は、前の行の末尾から空白区切りの語ごと送る。serif の半角空白は折り返し位置の
// 指定として書かれるので、1 文字ずつ送って語の途中で割ったり区切りの空白を詰めたりしない。
// 送った結果、前の行が短くなる（短い行が上へ移るだけの）場合と、どの語を送っても収まらない場合は、
// 短い最終行のまま残す。
function rebalanceShortTailByWord(lines, maxUnits, minTail) {
  const prevWords = lines.at(-2).replace(/ +$/, '').split(' ');
  const tail = lines.at(-1).replace(/^ +/, '');
  for (let move = 1; move < prevWords.length; move++) {
    const head = prevWords.slice(0, -move).join(' ');
    const nextTail = [...prevWords.slice(-move), tail].join(' ');
    if (measureWidth(nextTail) > maxUnits || measureWidth(head) < minTail) {
      break;
    }
    if (violatesKinsoku([...head, ...nextTail], [...head].length)) {
      continue;
    }
    if (measureWidth(nextTail) >= minTail) {
      return [...lines.slice(0, -2), head, nextTail];
    }
  }
  return lines;
}

export function measureWidth(text) {
  return [...String(text)].reduce((sum, ch) => sum + charWidth(ch), 0);
}

function shouldBreakAtSpace(line, lastSpace) {
  return lastSpace > 0 && lastSpace < line.length - 1;
}

function normalizeWrappedLines(lines) {
  const out = [];
  for (const line of lines) {
    if (line === '' && out.at(-1) === '') {
      continue;
    }
    out.push(line);
  }
  while (out[0] === '') {
    out.shift();
  }
  while (out.at(-1) === '') {
    out.pop();
  }
  return out;
}

export function maxUnitsFor(width, marginL, marginR, size) {
  return Math.floor(((width - marginL - marginR) / size) * 0.97);
}

export function boxHeightFor(lines, fs, pad, border) {
  return Math.round(lines * fs * LINE_HEIGHT + pad * 2 + border * 2);
}

export function countLines(text) {
  return String(text || '').split(/\r?\n|\\N/).length;
}

// telops.title.format の {date}（YYYY/MM/DD）と {title} を埋める。改行は 1 行帯に向かないので空白にする。
export function formatTitleLine(format, { date, title }) {
  const slashDate = formatDate(date).replaceAll('-', '/');
  return stripEmoji(String(format).replaceAll('{date}', slashDate).replaceAll('{title}', String(title ?? '')))
    .replace(/\s*\r?\n\s*/g, ' ');
}

// 1 行タイトル帯。左右マージン（marginH）の内側に 1 行で収まるよう、size から minSize まで整数で縮める。
// それでも入らなければタイトル部分の末尾を「…」で省く（日付など書式の残りは削らない）。
export function fitSingleLineTitle({ format, date, title, style, width, height }) {
  const marginH = Math.round(width * (style.marginH ?? 0.035));
  const baseFs = fontSize(style.size, height);
  const minFs = Math.min(baseFs, fontSize(style.minSize ?? 0.02, height));
  // wrapText は幅が maxUnits に達した時点で折るので、未満に収める。
  const fits = (text, fs) => measureWidth(text) < maxUnitsFor(width, marginH, marginH, fs);
  const full = formatTitleLine(format, { date, title });
  for (let fs = baseFs; fs >= minFs; fs--) {
    if (fits(full, fs)) {
      return { text: full, size: fs, truncated: false };
    }
  }
  const chars = [...stripEmoji(String(title ?? '')).replace(/\s*\r?\n\s*/g, ' ')];
  let text = full;
  for (let keep = chars.length - 1; keep >= 0; keep--) {
    text = formatTitleLine(format, { date, title: `${chars.slice(0, keep).join('').trimEnd()}…` });
    if (fits(text, minFs)) {
      break;
    }
  }
  return { text, size: minFs, truncated: true };
}

const SHORTS_TITLE_UNITS = 20;

// 半角の英字・数字（ラテン文字の語を作る文字）。Shorts タイトルではこの並びの途中で折らない。
function isLatinWordChar(ch) {
  return ch !== undefined && ch.codePointAt(0) <= 0x2ff && /[\p{L}\p{N}]/u.test(ch);
}

// 幅（charWidth: 全角 1・半角 0.5）が units を超えない範囲で text の先頭を取る。
function takeUnits(text, units) {
  let out = '';
  let width = 0;
  for (const ch of text) {
    if (width + charWidth(ch) > units) {
      break;
    }
    out += ch;
    width += charWidth(ch);
  }
  return out;
}

// Shorts タイトルの 1 行の切れ目（chars の添字）。幅 units に収まるところまで詰め、
// 英数字の語の途中や行頭禁則の文字（】など）の前に当たったら、行内の最後の空白で折る。
// 空白が無ければ、そのどちらにも当たらない位置まで 1 字ずつ戻す。
function shortsTitleBreak(chars, units) {
  let width = 0;
  let cut = 0;
  while (cut < chars.length && width + charWidth(chars[cut]) <= units) {
    width += charWidth(chars[cut]);
    cut++;
  }
  if (cut === 0) {
    return 1;
  }
  const badBreak = (at) => (isLatinWordChar(chars[at - 1]) && isLatinWordChar(chars[at]))
    || LINE_START_KINSOKU_CHARS.has(chars[at]);
  if (cut >= chars.length || !badBreak(cut)) {
    return cut;
  }
  for (let at = cut - 1; at > 0; at--) {
    if (chars[at] === ' ' && !LINE_START_KINSOKU_CHARS.has(chars[at + 1])) {
      return at;
    }
  }
  for (let at = cut - 1; at > 0; at--) {
    if (!badBreak(at)) {
      return at;
    }
  }
  return cut;
}

// Shorts はタイトル幅20（全角20文字）×最大2行 + 最下行に日付。末尾の演者表記は chapterLabelFor と同じ規則。
export function fitShortsTitle({ title, date, style, width }) {
  const text = stripEmoji(String(title || ''))
    .replace(/\s*(?:【[^】]*】|『[^』]*』)\s*$/, '').trim()
    .replace(/\s*\r?\n\s*/g, ' ');
  const parts = text.replaceAll('【', '\n【').replaceAll('】', '】\n').split('\n').map((part) => part.trim()).filter(Boolean);
  const titleLines = [];
  for (const part of parts) {
    let chars = [...part];
    while (chars.length > 0) {
      const cut = shortsTitleBreak(chars, SHORTS_TITLE_UNITS);
      const line = chars.slice(0, cut).join('').trim();
      if (line) {
        titleLines.push(line);
      }
      chars = chars.slice(cut);
      while (chars[0] === ' ') {
        chars.shift();
      }
    }
  }
  if (titleLines.length > 2) {
    titleLines[1] = `${takeUnits(titleLines[1], SHORTS_TITLE_UNITS - 1).trimEnd()}…`;
  }
  const marginH = Math.round(width * (style.marginH ?? 0.035));
  const size = Math.max(1, Math.floor((width - 2 * marginH) * 0.97 / 20));
  // 帯は動画の最下部に置くので、日付は帯の最下行（＝動画の最下部）にする（ユーザー指定）。
  const dateLine = formatDate(date).replaceAll('-', '/');
  return { text: [...titleLines.slice(0, 2), dateLine].join('\n'), size };
}

export function resolveTitleText({ clip, config, titleOverride }) {
  const meta = clip?.meta || {};
  const videoId = clip?.videoId || clip?.data?.videoId || meta.videoId;
  if (titleOverride) {
    return titleOverride;
  }
  const override = videoId ? config.telops.title.overrides?.[videoId] : null;
  if (override) {
    return override;
  }
  if (config.telops.title.text) {
    return config.telops.title.text;
  }
  if (clip?.data?.title) {
    return clip.data.title;
  }
  return stripEmoji(meta.title || '');
}

export function escapeAssText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .replace(/\r?\n/g, '\\N');
}

// テロップ以外（概要欄・固定コメント・一覧など）で serif を出すときは記号だけを落とす。
export function stripEmphasis(text) {
  return parseEmphasis(text).plain;
}

// 折り返し後の各文字が、記号を除いた本文のどの位置に当たるかを返す（改行は -1）。
// 折り返しで落ちるのは区切りの空白と改行だけなので、本文を先頭から照合すれば位置がずれない。
function mapWrappedToPlain(wrapped, plain) {
  const plainChars = [...plain];
  const out = [];
  let cursor = 0;
  for (const ch of wrapped) {
    if (ch === '\n') {
      out.push(-1);
      continue;
    }
    while (cursor < plainChars.length && plainChars[cursor] !== ch) {
      cursor++;
    }
    out.push(cursor < plainChars.length ? cursor : -1);
    cursor++;
  }
  return out;
}

// 折り返し済みの本文に強調色を当てた ASS 本文を作る。ASS の色指定は \N をまたいで続くので、
// 強調区間が行をまたいでもそのまま続け、区間の終わりで基本色へ戻す。
function emphasizedAssText(el) {
  const chars = [...String(el.text)];
  const positions = mapWrappedToPlain(el.text, el.emphasis.plain);
  const baseColor = el.color || 'FFFFFF';
  let current = null;
  let out = '';
  for (const [index, ch] of chars.entries()) {
    if (ch === '\n') {
      out += '\\N';
      continue;
    }
    const span = el.emphasis.spans.find((item) => positions[index] >= item.start && positions[index] < item.end);
    const color = span ? (span.color || el.emphasis.color) : null;
    if (color !== current) {
      out += `{\\1c${assOverrideColor(color || baseColor)}}`;
      current = color;
    }
    out += escapeAssText(ch);
  }
  return out;
}

export function escapeFilterPath(p) {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function buildAss(elements, { width, height, font }) {
  const lines = [];
  lines.push('[Script Info]');
  lines.push('ScriptType: v4.00+');
  lines.push(`PlayResX: ${width}`);
  lines.push(`PlayResY: ${height}`);
  lines.push('WrapStyle: 0');
  lines.push('ScaledBorderAndShadow: yes');
  lines.push('');
  lines.push('[V4+ Styles]');
  lines.push('Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding');
  lines.push(`Style: Default,${font},48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,3,1,2,40,40,40,1`);
  lines.push('');
  lines.push('[Events]');
  lines.push('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');

  for (const el of elements.filter((item) => item && item.text !== false)) {
    for (const drawing of el.drawings || []) {
      const alpha = Math.round((1 - drawing.opacity) * 255).toString(16).padStart(2, '0');
      // move: [x1, y1, x2, y2, t1(ms), t2(ms)]（パスを平行移動するアニメーション）、fade: [in(ms), out(ms)]。無ければ従来どおり。
      const place = drawing.move ? `\\move(${drawing.move.join(',')})` : '\\pos(0,0)';
      const fade = drawing.fade ? `\\fad(${Number(drawing.fade[0] || 0)},${Number(drawing.fade[1] || 0)})` : '';
      const blur = drawing.blur ? `\\blur${Number(drawing.blur)}` : '';
      // tags は追加の上書きタグ（開演の星のまたたきの \\t など）。無ければ従来どおり。
      lines.push(dialogue({ layer: drawing.layer ?? 2, start: drawing.start ?? el.start ?? 0, end: drawing.end ?? el.end ?? el.duration,
        text: `{\\an7${place}${fade}${blur}\\bord0\\shad0\\1c${assOverrideColor(drawing.color)}\\1a&H${alpha}&${drawing.tags || ''}\\p1}${drawing.path}{\\p0}` }));
    }
    if (el.drawings && !el.text) {
      continue;
    }
    // shapes は本文を持たない図形（エンドスクリーンの枠線など）。塗りの矩形を背面に描く。
    for (const shape of el.shapes || []) {
      lines.push(dialogue(shapeDialogue(el, shape.x, shape.y, shape.width, shape.height, shape.color, 0)));
    }
    if (el.shapes && !el.text) {
      continue;
    }
    for (const box of boxDialogues(el, width, height)) {
      lines.push(dialogue(box));
    }
    for (const text of textDialogues(el, width, height)) {
      lines.push(dialogue(text));
    }
    if (el.progress?.bar) {
      for (const bar of progressBarDialogues(el, width, height)) {
        lines.push(dialogue(bar));
      }
    }
  }

  return lines.join('\n') + '\n';
}

function dialogue({ layer = 1, start = '0:00:00.00', end = '9:59:59.99', text }) {
  return `Dialogue: ${layer},${assEventTime(start)},${assEventTime(end)},Default,,0,0,0,,${text}`;
}

// 既存の ASS 時刻文字列を保ち、秒数で渡された要素だけ centisecond へ変換する。
function assEventTime(value) {
  if (typeof value !== 'number') {
    return value;
  }
  const cs = Math.max(0, Math.round(value * 100));
  const hours = Math.floor(cs / 360000);
  const minutes = String(Math.floor(cs / 6000) % 60).padStart(2, '0');
  const seconds = String(Math.floor(cs / 100) % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}.${String(cs % 100).padStart(2, '0')}`;
}

// outlines（内側→外側の縁取り）があれば、外側ほど太い \bord を持つ同じ本文を外側から順に重ねる。
// 同じ Layer の Dialogue は記述順に描かれるので、内側（本文の塗りが最後に乗る）を最後に出す。
// 影は最外層だけに付ける。outlines が無ければ従来どおり 1 行だけ出す。
function textDialogues(el, width, height) {
  if (el.big) {
    return bigDialogues(el, width, height);
  }
  if (el.shake && !el.shakeStep) {
    return shakeDialogues(el, width, height);
  }
  if (el.motion) {
    return motionDialogues(el, width, height);
  }
  if (el.lineSizes) {
    return variableLineLayout(el, width, height).flatMap((line, index) => textDialogues({
      ...el,
      text: line.text,
      size: line.size,
      lineSizes: null,
      align: 'center',
      textPos: { x: line.x + line.width / 2, y: line.y + line.height / 2 },
      box: { enabled: false },
      emphasis: lineEmphasis(el, index),
    }, width, height));
  }
  const outlines = normalizeOutlines(el.outlines);
  if (outlines.length === 0) {
    return [textDialogue(el, width, height)];
  }
  const out = [];
  for (let k = outlines.length - 1; k >= 0; k--) {
    const border = outlines.slice(0, k + 1).reduce((sum, item) => sum + item.width, 0);
    const outermost = k === outlines.length - 1;
    out.push(textDialogue({
      ...el,
      outline: border,
      outlineColor: outlines[k].color,
      shadow: outermost ? el.shadow : 0,
      shadowColor: outermost ? el.shadowColor : undefined,
    }, width, height));
  }
  return out;
}

// 叫びのセリフの揺れ（el.shake = { style, ghostColor, ... }。SHAKE_STYLES）。stepSec ごとに位置と角度を替えた
// 同じ本文を並べ、前の位置に残像（縁を ghostColor にした半透明の本文）を重ねる。gag-short と同じ揺れ。
// 回転の中心は揺らす前の文字の位置。フェードは最初と最後のコマだけに残す。
function shakeDialogues(el, width, height) {
  const from = el.start ?? 0;
  const to = el.end ?? el.duration;
  const steps = shakeSteps(from, to, el.shake);
  const shake = { ...SHAKE_STYLES[el.shake.style ?? 'jitter'], ...el.shake };
  const base = el.textPos || alignedPosition(el.align, width, height, el.marginH, el.marginV);
  const org = `\\org(${Math.round(base.x)},${Math.round(base.y)})`;
  const firstAlpha = shake.ghostAlpha ?? 0x50;
  const out = [];
  steps.forEach((step, i) => {
    const fade = Array.isArray(el.fade) ? [i === 0 ? el.fade[0] : 0, i === steps.length - 1 ? el.fade[1] : 0] : undefined;
    const common = { ...el, shakeStep: true, start: step.from, end: step.to, fade, box: { enabled: false } };
    const ghosts = step.ghosts ?? [];
    for (let j = ghosts.length - 1; j >= 0; j--) {
      const g = ghosts[j];
      const alpha = Math.min(0xE0, firstAlpha + j * 0x28).toString(16).toUpperCase().padStart(2, '0');
      out.push(textDialogue({
        ...common,
        layer: (el.layer ?? 5) - 1,
        outline: normalizeOutlines(el.outlines).reduce((sum, item) => sum + item.width, 0) || el.outline,
        outlineColor: shake.ghostColor || el.outlineColor,
        shadow: 0,
        shadowColor: undefined,
        posOffset: { dx: g.dx, dy: g.dy },
        tags: `${org}\\frz${g.deg}\\blur${Math.round((1 + j * 0.8) * 10) / 10}\\alpha&H${alpha}&${el.tags || ''}`,
      }, width, height));
    }
    const blur = step.blur ? `\\blur${step.blur}` : '';
    out.push(...textDialogues({ ...common, posOffset: { dx: step.dx, dy: step.dy }, tags: `${org}\\frz${step.deg}${blur}${el.tags || ''}` }, width, height));
  });
  return out;
}

// セリフの登場・退場（el.motion = { in, out }。motion.js）。止まっている間は従来と同じ 1 組の Dialogue で、
// 出入りの間だけ 1/30 秒ごとに切り抜き・ずれ・拡大を替えた本文を並べる。
function motionDialogues(el, width, height) {
  const outlines = normalizeOutlines(el.outlines);
  const border = outlines.reduce((sum, item) => sum + item.width, 0) || Number(el.outline || 0);
  const fs = fontSize(el.size, height);
  const block = elementTextRect(el, width, height);
  // 矩形は行送り 1.25 の見積もりなので、縁取り・影と、行送りの広いフォントの分を外側に足す。
  const pad = border + Number(el.shadow || 0) + fs * 0.12;
  // 幅は 1 字 = fs の広めの見積もりなので、実測（0.66 前後）に余裕を足した 0.78 へ、揃えの側を残して縮める。
  const slack = block.w * 0.22;
  const anchor = el.box?.enabled ? ALIGN.center : alignCode(el.align);
  const left = [7, 4, 1].includes(anchor) ? 0 : [9, 6, 3].includes(anchor) ? slack : slack / 2;
  const rect = { x1: block.x + left - pad, y1: block.y - pad - fs * 0.2, x2: block.x + block.w - (slack - left) + pad, y2: block.y + block.h + pad };
  const out = [];
  for (const step of motionSteps({ from: el.start ?? 0, to: el.end ?? el.duration, motion: el.motion, rect, fs })) {
    if (step.to - step.from < 0.005) {
      continue;
    }
    // 登場・退場の無い側は、従来のフェードをそのまま残す。
    const fade = step.hold && Array.isArray(el.fade) ? [el.motion.in ? 0 : el.fade[0], el.motion.out ? 0 : el.fade[1]] : undefined;
    const common = { ...el, motion: null, start: step.from, end: step.to, fade };
    for (const layer of step.layers) {
      const moved = { ...common, tags: `${layer.tags || ''}${el.tags || ''}` || undefined,
        ...(layer.dx || layer.dy ? { posOffset: { dx: layer.dx || 0, dy: layer.dy || 0 } } : {}) };
      out.push(...(layer.tint
        ? [textDialogue({ ...moved, color: layer.tint, emphasis: null, outline: border, outlineColor: layer.tint, shadow: 0, shadowColor: undefined }, width, height)]
        : textDialogues(moved, width, height)));
    }
    for (const shape of step.shapes || []) {
      const alpha = Math.round((1 - shape.opacity) * 255).toString(16).toUpperCase().padStart(2, '0');
      out.push({ layer: el.layer ?? 5, start: step.from, end: step.to,
        text: `{\\an7\\pos(0,0)\\bord0\\shad0\\1c${assOverrideColor(el.color || 'FFFFFF')}\\1a&H${alpha}&\\p1}${shape.path}{\\p0}` });
    }
  }
  return out;
}

function normalizeOutlines(outlines) {
  if (!Array.isArray(outlines)) {
    return [];
  }
  return outlines
    .filter((item) => item && Number(item.width) > 0 && item.color)
    .map((item) => ({ width: Number(item.width), color: item.color }));
}

function textDialogue(el, width, height) {
  const fs = fontSize(el.size, height);
  // 登場の弾みは描画時だけ矩形の中心へ置き直す。要素自体の align・矩形は QC・manifest 用に保つ。
  // space-lines は textDialogues で行ごとの中心に配置済み。
  const rect = el.popIn && !el.box?.enabled && alignCode(el.align) !== ALIGN.center
    ? elementTextRect(el, width, height) : null;
  const pos = rect ? { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
    : el.textPos || alignedPosition(el.align, width, height, el.marginH, el.marginV);
  // ボックス内テキスト（title バー・serif ボックス）は textPos がボックス中心なので、
  // 中央アンカー(\an5)にしてボックス内で水平・垂直とも中央寄せする。
  // それ以外は要素の align どおりに配置する。
  const anchor = rect || el.box?.enabled ? ALIGN.center : alignCode(el.align);
  // posOffset は揺れのずれ（px、小数 1 桁まで）。無ければ従来どおり整数の位置。
  const at = el.posOffset
    ? { x: Math.round((pos.x + el.posOffset.dx) * 10) / 10, y: Math.round((pos.y + el.posOffset.dy) * 10) / 10 }
    : { x: Math.round(pos.x), y: Math.round(pos.y) };
  const overrides = [
    `\\an${anchor}`,
    // move: [x1, y1, x2, y2] は表示区間いっぱいで動かす（長い歌の曲名がタグへ縮む動き）。
    el.move ? `\\move(${el.move.join(',')})` : `\\pos(${at.x},${at.y})`,
    `\\fs${fs}`,
    `\\1c${assOverrideColor(el.color || 'FFFFFF')}`,
  ];

  if (el.layout === 'space-lines' || el.layout === 'date-title') {
    overrides.push('\\q2');
  }
  if (el.font) {
    overrides.push(`\\fn${el.font}`);
  }
  if (el.bold) overrides.push('\\b1');
  if (el.outline !== undefined) overrides.push(`\\bord${Number(el.outline)}`);
  if (el.outlineColor) overrides.push(`\\3c${assOverrideColor(el.outlineColor)}`);
  if (el.shadow !== undefined) overrides.push(`\\shad${Number(el.shadow)}`);
  if (el.shadowColor) overrides.push(`\\4c${assOverrideColor(el.shadowColor, shadowAlpha(el.shadowColor))}`);
  if (el.fade) overrides.push(`\\fad(${Number(el.fade[0] || 0)},${Number(el.fade[1] || 0)})`);
  // tags は追加の上書きタグ（やられの瞬間に弾ませる \\t、揺れの \\org / \\frz など）。
  if (el.tags) overrides.push(el.tags);

  let escaped;
  if (el.karaokeParts) {
    // かたまりごとの長さ（1/100 秒）で塗る歌詞。塗る前の色は secondaryColor。
    overrides.push(`\\2c${assOverrideColor(el.secondaryColor || 'FFFFFF')}`);
    escaped = el.karaokeParts.map((part) => `{\\kf${part.cs}}${escapeAssText(part.text)}`).join('');
  } else if (el.karaoke) {
    escaped = karaokeText(el.text, el.duration);
  } else if (el.emphasis?.spans?.length) {
    escaped = emphasizedAssText(el);
  } else {
    escaped = escapeAssText(el.text);
  }
  return {
    layer: el.layer ?? 5,
    start: el.start,
    end: el.end,
    text: `{${overrides.join('')}}${escaped}`,
  };
}

function shadowAlpha(value) {
  return String(value).length === 8 ? String(value).slice(0, 2) : '80';
}

function boxDialogues(el, width, height) {
  if (!el.box?.enabled) return [];
  if (el.name === 'title') return [titleBar(el, width, height)];

  const rect = el.boxRect || textBoxRect(el, width, height);
  const borderWidth = Number(el.box.borderWidth || 0);
  const radius = Number(el.box.radius || 0);
  const alpha = boxAlpha(el.box);
  if (el.box.fit && el.tags) {
    return centeredBoxDialogues(el, rect, borderWidth, radius, alpha);
  }
  const boxes = [];
  if (el.box.border && borderWidth > 0) {
    boxes.push(shapeDialogue(el, rect.x, rect.y, rect.width, rect.height, el.box.border, 0, radius, alpha));
  }
  boxes.push(shapeDialogue(
    el,
    rect.x + borderWidth,
    rect.y + borderWidth,
    Math.max(1, rect.width - borderWidth * 2),
    Math.max(1, rect.height - borderWidth * 2),
    el.box.fill || 'FFFFFF',
    1,
    Math.max(0, radius - borderWidth),
    alpha
  ));
  return boxes;
}

// 弾む文字（tags に \\t の拡大）と一緒に膨らむ箱。\\an5 で箱の中心に置くので、拡大も中心から。
function centeredBoxDialogues(el, rect, borderWidth, radius, alpha) {
  const cx = Math.round(rect.x + rect.width / 2);
  const cy = Math.round(rect.y + rect.height / 2);
  const alphaTag = alpha ? `\\1a&H${alpha}&` : '';
  const shape = (w, h, fill, r, layer) => ({
    layer: el.boxLayer ?? layer,
    start: el.start,
    end: el.end,
    text: `{\\an5\\pos(${cx},${cy})\\p1\\1c${assOverrideColor(fill)}${alphaTag}\\bord0\\shad0${el.boxTags ?? el.tags}}${roundedRectShape(Math.round(w), Math.round(h), r)}{\\p0}`,
  });
  const out = [];
  if (el.box.border && borderWidth > 0) {
    out.push(shape(rect.width, rect.height, el.box.border, radius, 0));
  }
  out.push(shape(Math.max(1, rect.width - borderWidth * 2), Math.max(1, rect.height - borderWidth * 2), el.box.fill || 'FFFFFF',
    Math.max(0, radius - borderWidth), 1));
  return out;
}

function titleBar(el, width, height) {
  const rect = titleBarRect(el, width, height);
  return shapeDialogue(el, rect.x, rect.y, rect.width, rect.height, el.box.fill || '000000', 0, 0, boxAlpha(el.box));
}

function titleBarRect(el, width, height) {
  const fs = fontSize(el.size, height);
  const pad = Number(el.box.pad || 0);
  const border = Number(el.box.borderWidth || 0);
  // 最低高さ（画面高さ比、既定 0.07）。1 行の細い帯にしたいプリセットは box.minHeight で下げる。
  const minHeight = Number(el.box.minHeight ?? 0.07);
  const boxHeight = Math.max(boxHeightFor(countLines(el.text), fs, pad, border), Math.round(height * minHeight));
  const offset = Math.round(height * (Number(el.box.offsetY) || 0));
  const y = el.box.anchor === 'bottom' ? height - boxHeight - offset : offset;
  el.textPos = { x: width / 2, y: y + boxHeight / 2 };
  return { x: 0, y, width, height: boxHeight };
}

export function textBoxRect(el, width, height) {
  const fs = fontSize(el.size, height);
  const pad = Number(el.box.pad || 0);
  const border = Number(el.box.borderWidth || 0);
  const lines = countLines(el.text);
  const marginH = el.marginH || Math.round(width * 0.08);
  const marginV = el.marginV || Math.round(height * 0.045);
  // 顔を避けて左右非対称にした場合はマージンがそのままボックスの左右端になる。
  const asymmetric = el.marginL !== undefined && el.marginR !== undefined
    && (el.marginL !== marginH || el.marginR !== marginH);
  // fit は文字の幅に合わせた小さな箱（やられ回数など）。左右の余白は padX（既定 pad の 2 倍）。
  const fitWidth = el.box.fit
    ? Math.round(Math.max(...String(el.text || '').split(/\r?\n|\\N/).map((line) => measureWidth(line))) * fs * (el.box.glyphRatio ?? GLYPH_RATIO)
      + 2 * (Number(el.box.padX ?? pad * 2) + border))
    : null;
  const boxWidth = el.box.width || fitWidth
    || (asymmetric ? Math.round(width - el.marginL - el.marginR) : Math.round(width - marginH * 2));
  const textHeight = el.lineSizes ? el.lineSizes.reduce((sum, size) => sum + size * (el.lineHeight ?? LINE_HEIGHT), 0) : lines * fs * LINE_HEIGHT;
  const boxHeight = el.box.height || (el.lineSizes ? textHeight + 2 * (pad + border) : boxHeightFor(lines, fs, pad, border));
  const align = el.align || 'bottom-center';
  let x = marginH;
  let y = height - marginV - boxHeight;

  if (align.includes('top')) y = marginV;
  if (align.includes('middle') || align === 'center') y = Math.round((height - boxHeight) / 2);
  if (align.endsWith('left')) x = marginH;
  if (align.endsWith('right')) x = width - marginH - boxWidth;
  if (align.endsWith('center') || align === 'center') x = Math.round((width - boxWidth) / 2);
  if (asymmetric) x = el.marginL;
  // 弾ませるため中心に置き直した要素（textPos あり）は、その中心に箱を置く。
  if (el.box.fit && el.textPos) {
    return { x: el.textPos.x - boxWidth / 2, y: el.textPos.y - boxHeight / 2, width: boxWidth, height: boxHeight };
  }

  el.textPos = {
    x: x + boxWidth / 2,
    y: y + boxHeight / 2,
  };
  return { x, y, width: boxWidth, height: boxHeight };
}

export function elementRect(el, width, height) {
  if (!el) return null;
  if (el.box?.enabled) {
    return rectForOutput(el.name === 'title' ? titleBarRect(el, width, height) : textBoxRect(el, width, height));
  }
  return elementTextRect(el, width, height);
}

export function elementTextRect(el, width, height) {
  if (el?.drawingRect) {
    return { ...el.drawingRect };
  }
  if (!el) {
    return null;
  }
  if (el.lineSizes) {
    const lines = variableLineLayout(el, width, height);
    const rect = lines.reduce((block, line) => block ? unionRects(block, line) : line, null);
    return rect ? rectForOutput(rect) : null;
  }
  if (el.box?.enabled && !el.textPos) {
    if (el.name === 'title') {
      titleBarRect(el, width, height);
    } else {
      textBoxRect(el, width, height);
    }
  }

  const fs = fontSize(el.size, height);
  const lines = String(el.text || '').split(/\r?\n|\\N/);
  const textWidth = Math.max(1, Math.round(Math.max(...lines.map((line) => measureWidth(line))) * fs / 0.97));
  const textHeight = Math.max(1, Math.round(lines.length * fs * LINE_HEIGHT));
  const pos = el.textPos || alignedPosition(el.align, width, height, el.marginH, el.marginV);
  const anchor = el.box?.enabled ? ALIGN.center : alignCode(el.align);
  let x = pos.x;
  let y = pos.y;

  if ([8, 5, 2].includes(anchor)) x -= textWidth / 2;
  if ([9, 6, 3].includes(anchor)) x -= textWidth;
  if ([4, 5, 6].includes(anchor)) y -= textHeight / 2;
  if ([1, 2, 3].includes(anchor)) y -= textHeight;

  let rect = { x, y, width: textWidth, height: textHeight };
  if (el.progress?.bar) {
    rect = unionRects(rect, progressBarRect(el, width, height));
  }
  return rectForOutput(rect);
}

// 行ごとの文字矩形を返す。複数行テロップをブロックの外接矩形で扱うと、
// 幅の広い行と、相手に重なる y 帯にある行が別物でも重なったと誤判定する
// （3 行 serif の 2 行目が最も広く、time に近いのは短い 3 行目という実例があった）。
// ASS の中央寄せ（\an5）は行ごとに中央へ寄せるため、行単位の矩形が実際の描画と一致する。
export function elementTextLineRects(el, width, height) {
  if (el?.drawingRect) {
    return [{ ...el.drawingRect }];
  }
  if (el?.lineSizes) {
    return variableLineLayout(el, width, height).map((line) => rectForOutput({
      ...line,
      y: line.y + (line.height - line.size) / 2,
      height: line.size,
    }));
  }
  const block = elementTextRect(el, width, height);
  if (!block) {
    return [];
  }

  const lines = String(el.text || '').split(/\r?\n|\\N/);
  const fs = fontSize(el.size, height);
  const lineHeight = fs * LINE_HEIGHT;
  // 行送りの余白（LINE_HEIGHT が 1 を超える分）は字が乗らないので、上下から差し引く。
  // これを含めたままだと、上下に並べただけのテロップ（config-mone の title と date）が
  // 字が離れているのに矩形だけ重なって衝突扱いになる。
  const leading = (LINE_HEIGHT - 1) * fs / 2;
  const blockWidth = Math.max(...lines.map((line) => measureWidth(line))) * fs / 0.97;
  const anchor = el.box?.enabled ? ALIGN.center : alignCode(el.align);
  const rects = [];

  for (const [index, line] of lines.entries()) {
    const lineWidth = Math.max(1, Math.round(measureWidth(line) * fs / 0.97));
    let x = block.x;
    if ([8, 5, 2].includes(anchor)) {
      x = block.x + (blockWidth - lineWidth) / 2;
    } else if ([9, 6, 3].includes(anchor)) {
      x = block.x + (blockWidth - lineWidth);
    }
    rects.push(rectForOutput({
      x,
      y: block.y + index * lineHeight + leading,
      width: lineWidth,
      height: Math.max(1, Math.round(lineHeight - leading * 2)),
    }));
  }

  if (el.progress?.bar) {
    rects.push(rectForOutput(progressBarRect(el, width, height)));
  }
  return rects;
}

// 行サイズと位置は描画・QC・stillの矩形で共有する。各行を独立した中央アンカーで描く。
function variableLineLayout(el, width, height) {
  if (el.box?.enabled && !el.textPos) {
    textBoxRect(el, width, height);
  }
  const texts = String(el.text).split('\n');
  // 行送りの倍率は space-lines だけ telops.serif.lineHeight で変えられる（既定 LINE_HEIGHT）。
  const lineHeight = el.lineHeight ?? LINE_HEIGHT;
  const blockHeight = el.lineSizes.reduce((sum, size) => sum + size * lineHeight, 0);
  const pos = el.textPos || alignedPosition(el.align, width, height, el.marginH, el.marginV);
  const anchor = el.box?.enabled ? ALIGN.center : alignCode(el.align);
  let y = pos.y;
  if ([4, 5, 6].includes(anchor)) {
    y -= blockHeight / 2;
  } else if ([1, 2, 3].includes(anchor)) {
    y -= blockHeight;
  }
  return texts.map((text, index) => {
    const size = el.lineSizes[index];
    const lineWidth = Math.max(1, measureWidth(text) * size * GLYPH_RATIO / 0.97);
    let x = pos.x;
    if ([8, 5, 2].includes(anchor)) {
      x -= lineWidth / 2;
    } else if ([9, 6, 3].includes(anchor)) {
      x -= lineWidth;
    }
    const line = { text, size, x, y, width: lineWidth, height: size * lineHeight };
    y += line.height;
    return line;
  });
}

// 元本文の強調区間を各行へ写す。半角スペースを落とした箇所や同じ語の再登場も元位置で区別する。
function lineEmphasis(el, index) {
  if (!el.emphasis?.spans?.length) {
    return null;
  }
  const lines = el.text.split('\n');
  const start = lines.slice(0, index).reduce((sum, line) => sum + [...line].length + 1, 0);
  const positions = mapWrappedToPlain(el.text, el.emphasis.plain).slice(start, start + [...lines[index]].length);
  const spans = [];
  for (const [offset, position] of positions.entries()) {
    const span = el.emphasis.spans.find((entry) => position >= entry.start && position < entry.end);
    if (span) {
      spans.push({ start: offset, end: offset + 1, color: span.color });
    }
  }
  return { ...el.emphasis, plain: lines[index], spans };
}

function fitSpaceLines(text, { baseFs, width, marginL, marginR, budget, lineHeight = LINE_HEIGHT }) {
  const lines = text.split(/[ \r\n]+/).filter(Boolean);
  const available = Math.max(1, width - marginL - marginR);
  // 同じ画面のセリフは全行を同じ大きさにする（ユーザー指定）。最も長い行が幅に収まる大きさに揃え、
  // 合計の高さが範囲を超えたら全行を同じだけ縮める。
  const widest = Math.max(0.5, ...lines.map((line) => measureWidth(line)));
  const byWidth = Math.floor(available * 0.97 / (widest * GLYPH_RATIO));
  const byHeight = Math.floor(budget / (lines.length * lineHeight));
  const size = Math.max(1, Math.min(baseFs, byWidth, byHeight));
  return { text: lines.join('\n'), sizes: lines.map(() => size) };
}

export function lineBreakViolations(text) {
  const lines = String(text || '').split(/\r?\n|\\N/).filter(Boolean);
  const violations = [];
  for (const [index, line] of lines.entries()) {
    const chars = [...line];
    const head = chars[0];
    const tail = chars.at(-1);
    if (head && LINE_START_KINSOKU_CHARS.has(head)) {
      violations.push({ line: index + 1, side: 'start', char: head });
    }
    if (tail && LINE_END_KINSOKU_CHARS.has(tail)) {
      violations.push({ line: index + 1, side: 'end', char: tail });
    }
  }
  return violations;
}

function shapeDialogue(el, x, y, width, height, fill, layerOffset, radius = 0, alpha = '') {
  const w = Math.round(width);
  const h = Math.round(height);
  const shape = radius > 0 ? roundedRectShape(w, h, radius) : `m 0 0 l ${w} 0 ${w} ${h} 0 ${h}`;
  // \1c はアルファを無視するため、透明度は専用の \1a タグで指定する。
  const alphaTag = alpha ? `\\1a&H${alpha}&` : '';
  return {
    layer: el.boxLayer ?? layerOffset,
    start: el.start,
    end: el.end,
    text: `{\\an7\\pos(${Math.round(x)},${Math.round(y)})\\p1\\1c${assOverrideColor(fill)}${alphaTag}\\bord0\\shad0}${shape}{\\p0}`,
  };
}

// box.opacity(0=透明〜1=不透明) を ASS のアルファ 2 桁 hex(00=不透明〜FF=透明) に変換する。
// 不透明(未指定 or >=1)のときは空文字を返し、\1a を出力しない（後方互換）。
function boxAlpha(box) {
  const opacity = box?.opacity;
  if (opacity === undefined || opacity === null || Number(opacity) >= 1) {
    return '';
  }
  const aa = Math.max(0, Math.min(255, Math.round((1 - Number(opacity)) * 255)));
  return aa.toString(16).padStart(2, '0').toUpperCase();
}

// 角丸矩形の ASS drawing パス。四隅をベジェ曲線で丸める。
function roundedRectShape(w, h, radius) {
  const r = Math.round(Math.max(0, Math.min(radius, w / 2, h / 2)));
  if (r <= 0) {
    return `m 0 0 l ${w} 0 ${w} ${h} 0 ${h}`;
  }
  return [
    `m ${r} 0`,
    `l ${w - r} 0`,
    `b ${w} 0 ${w} 0 ${w} ${r}`,
    `l ${w} ${h - r}`,
    `b ${w} ${h} ${w} ${h} ${w - r} ${h}`,
    `l ${r} ${h}`,
    `b 0 ${h} 0 ${h} 0 ${h - r}`,
    `l 0 ${r}`,
    `b 0 0 0 0 ${r} 0`,
  ].join(' ');
}

function progressBarDialogues(el, width, height) {
  const rect = progressBarRect(el, width, height);
  return [
    shapeDialogue({ ...el, boxLayer: 0 }, rect.x, rect.y, rect.width, rect.height, 'FFFFFF', 0),
    shapeDialogue({ ...el, boxLayer: 1 }, rect.x, rect.y, rect.filled, rect.height, el.color || 'FFFFFF', 1),
  ];
}

function progressBarRect(el, width, height) {
  const totalWidth = Math.round(width * 0.18);
  const filled = Math.max(0, Math.min(totalWidth, Math.round(totalWidth * (el.progress.index / el.progress.total))));
  const barHeight = Math.max(5, Math.round(height * 0.009));
  const pos = alignedPosition(el.align, width, height, el.marginH, el.marginV);
  const y = pos.y + fontSize(el.size, height) * 0.8;
  return { x: pos.x, y, width: totalWidth, height: barHeight, filled };
}

function alignedPosition(align, width, height, marginH = Math.round(width * 0.035), marginV = Math.round(height * 0.045)) {
  const name = align || 'center';
  let x = width / 2;
  let y = height / 2;
  if (name.endsWith('left')) x = marginH;
  if (name.endsWith('right')) x = width - marginH;
  if (name.endsWith('center') || name === 'center') x = width / 2;
  if (name.startsWith('top')) y = marginV;
  if (name.startsWith('bottom')) y = height - marginV;
  if (name.startsWith('middle') || name === 'center') y = height / 2;
  return { x, y };
}

function alignCode(align) {
  return ALIGN[align] || ALIGN.center;
}

export function fontSize(value, height) {
  const numeric = Number(value);
  return Math.max(1, Math.round(numeric > 0 && numeric <= 1 ? height * numeric : numeric));
}

function karaokeText(text, duration) {
  const chars = [...String(text)];
  const visibleChars = chars.filter((ch) => ch !== '\n').length || 1;
  const centiseconds = Math.max(1, Math.round(((duration || 2) * 100) / visibleChars));
  return chars
    .map((ch) => {
      if (ch === '\n') return '\\N';
      return `{\\kf${centiseconds}}${escapeAssText(ch)}`;
    })
    .join('');
}

// keepLines は手動改行の無い文も「改行した所以外では折らない」大きさを優先する（serifTiming のかたまり。
// 語の途中で折らないよう、かたまり全体を 1 行に収める）。serif だけに効く。
export function makeTextElement({ name, text, style, width, height, duration, index, total, overrides = {}, keepLines = false }) {
  if (!style?.enabled || !text) {
    return null;
  }
  const baseFs = fontSize(style.size, height);
  const defaultMarginH = name === 'serif' ? 0.08 : 0.035;
  const marginH = overrides.marginH ?? Math.round(width * (style.marginH ?? defaultMarginH));
  // marginH と同じく config からも指定できるようにする（schema は以前から marginV を宣言していた）。
  const marginV = overrides.marginV ?? Math.round(height * (style.marginV ?? 0.045));
  // 顔を避けるときだけ左右非対称になる。折り返し幅とボックス幅の両方がこれに従う。
  const marginL = overrides.marginL ?? marginH;
  const marginR = overrides.marginR ?? marginH;
  let fs = baseFs;
  // serif だけ強調記法（{語} / {語|RRGGBB}）を解く。折り返し・縮小・矩形の計測は記号を除いた本文で行う。
  const cleaned = name === 'serif' && style.layout === 'space-lines'
    ? String(text).replace(/\p{Extended_Pictographic}/gu, '').replace(/[️‍\u{1F3FB}-\u{1F3FF}]/gu, '')
    : stripEmoji(text);
  const emphasis = name === 'serif' ? parseEmphasis(cleaned) : null;
  const stripped = emphasis ? emphasis.plain : cleaned;
  const spaceLines = name === 'serif' && style.layout === 'space-lines'
    ? fitSpaceLines(stripped, { baseFs, width, marginL, marginR, budget: Math.round(height * (overrides.maxHeight ?? style.maxHeight ?? 0.3)),
      lineHeight: style.lineHeight ?? LINE_HEIGHT })
    : null;
  if (spaceLines && spaceLines.sizes.length === 0) {
    return null;
  }
  const fixedLines = name === 'title' && style.layout === 'date-title';
  let wrapped = spaceLines?.text ?? (fixedLines ? stripped : wrapText(stripped, maxUnitsFor(width, marginL, marginR, fs)));

  // 高さ上限に収める自動縮小。実際の折り返し結果を測り、収まる最大の整数 fs を選ぶ。
  // ボックスが無い場合は余白・枠を 0 として行数×行送りだけで測る。
  if (style.autoShrink && !spaceLines && !fixedLines) {
    const lines = countLines(wrapped);
    if (lines > 1) {
      const minFs = Math.min(baseFs, fontSize(style.minSize ?? 0.05, height));
      const budget = Math.round(height * (style.maxHeight ?? 0.3));
      ({ fs, wrapped } = fitTextToBoxHeight({
        text: stripped,
        width,
        marginL,
        marginR,
        minFs,
        baseFs,
        budget,
        box: style.box?.enabled ? style.box : {},
        keepManualLines: name === 'serif',
        keepLines: name === 'serif' && keepLines,
      }));
    }
  }

  const fade = Array.isArray(style.fade) ? clampFade(style.fade, duration) : undefined;
  const element = {
    name,
    text: wrapped,
    align: style.align,
    size: fs,
    font: style.font,
    color: style.color,
    bold: style.bold,
    shadow: style.shadow,
    shadowColor: '000000',
    fade,
    box: style.box,
    marginH,
    marginV,
    marginL,
    marginR,
    duration,
    karaoke: Boolean(style.karaoke),
    ...overrides,
  };
  if (spaceLines) {
    element.layout = 'space-lines';
    element.karaoke = false;
    element.lineSizes = spaceLines.sizes;
    if (style.lineHeight != null) {
      element.lineHeight = style.lineHeight;
    }
  } else if (fixedLines) {
    element.layout = 'date-title';
  }
  if (Array.isArray(style.outlines) && element.outlines === undefined) {
    element.outlines = style.outlines;
  }
  if (emphasis?.spans.length) {
    element.emphasis = {
      plain: stripped,
      spans: emphasis.spans,
      color: style.emphasis?.color || 'FFD800',
    };
  }
  if (index !== undefined && total !== undefined) {
    element.progress = { index, total, bar: Boolean(style.bar) };
  }
  return element;
}

function fitTextToBoxHeight({ text, width, marginL, marginR, minFs, baseFs, budget, box, keepManualLines = false, keepLines = false }) {
  const pad = Number(box.pad || 0);
  const border = Number(box.borderWidth || 0);
  const wrapAt = (fs) => wrapText(text, maxUnitsFor(width, marginL, marginR, fs));
  const fits = (fs, wrapped) => boxHeightFor(countLines(wrapped), fs, pad, border) <= budget;

  // 手動改行は「ここで折る」だけでなく「ほかでは折らない」の指定として扱う。大きさを優先すると、
  // 2 行で小さく出すより行の中の空白で折った 3 行のほうが大きく出せて選ばれてしまうため。
  // 最小サイズでも行の中で折れるときだけ、下の大きさ優先の探索に任せる。
  if (keepManualLines && (keepLines || /\r?\n/u.test(text))) {
    const manualLines = countLines(wrapText(text, 0));
    const kept = largestFs(minFs, baseFs, wrapAt, (fs, wrapped) => countLines(wrapped) === manualLines && fits(fs, wrapped));
    if (kept) {
      return kept;
    }
  }

  return largestFs(minFs, baseFs, wrapAt, fits) ?? { fs: minFs, wrapped: wrapAt(minFs) };
}

// ok は fs が小さいほど満たしやすい（単調）前提で、ok を満たす最大の整数 fs を二分探索する。
function largestFs(lo, hi, wrapAt, ok) {
  let best = null;
  while (lo <= hi) {
    const fs = Math.floor((lo + hi) / 2);
    const wrapped = wrapAt(fs);
    if (ok(fs, wrapped)) {
      best = { fs, wrapped };
      lo = fs + 1;
    } else {
      hi = fs - 1;
    }
  }
  return best;
}

function clampFade(fade, duration) {
  const maxMs = Math.max(0, Math.floor((Number(duration) || 0) * 1000) - 50);
  if (maxMs <= 0) return [0, 0];
  return [Math.min(Number(fade[0] || 0), maxMs), Math.min(Number(fade[1] || 0), maxMs)];
}

function rectForOutput(rect) {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  };
}

function unionRects(a, b) {
  const x1 = Math.min(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.width, b.x + b.width);
  const y2 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export { rgbToAssBgr };
