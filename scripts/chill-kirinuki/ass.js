// チルな横の切り抜き（chill-kirinuki）のテロップ（ASS）。時刻はすべて出力の秒。
//
// クソマロ 1 通 = 「前振り（左下に 1 文字ずつ浮かぶ）」→「オチの単語（右に大きく縦に、ぼけから焦点が合う）」→「返し（前振りの下に手書き風）」。
// オチは言った瞬間に出し、それまでは出さない（前振りだけを読ませる）。元の慣用句と解説は画面に出さず、字幕ファイル（subs.js）に書く。
// 背景には淡い光の玉（ぼけ）をゆっくり漂わせ、右上に出典を小さく置く。頭はタイトル、終わりは終了画面の枠。
import { assColor, assTime } from '../gag-short/ass.js';
import { roundRectDrawing } from '../talk-short/ass.js';

export const CANVAS = { width: 1920, height: 1080 };

export const FONTS = {
  soft: 'Kiwi Maru',
  hand: 'Hachi Maru Pop',
  mincho: 'Shippori Mincho B1 ExtraBold',
};

const COLORS = {
  white: 'FFFFFF',
  cream: 'FFF6EC',
  pink: 'FF9EC8',
  pinkDeep: 'E46A9F',
  lavender: 'B9A2E8',
  reply: 'FFD6E8',
  ink: '3A2550',
};

const BOKEH_COLORS = ['FFE3F0', 'E8DCFF', 'FFF1C9', 'D9F0FF'];

function ms(sec) {
  return Math.max(0, Math.round(sec * 1000));
}

function r1(value) {
  return Math.round(value * 10) / 10;
}

function clean(text) {
  return String(text).replace(/\\/g, '＼').replace(/\{/g, '｛').replace(/\}/g, '｝');
}

// 再現できる乱数（ぼけの配置を毎回同じにする）。
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function dialogue(layer, from, to, style, text) {
  return `Dialogue: ${layer},${assTime(from)},${assTime(to)},${style},,0,0,0,,${text}`;
}

function circleDrawing(r) {
  const k = r * 0.5523;
  return `m 0 ${-r} b ${k} ${-r} ${r} ${-k} ${r} 0 b ${r} ${k} ${k} ${r} 0 ${r} b ${-k} ${r} ${-r} ${k} ${-r} 0 b ${-r} ${-k} ${-k} ${-r} 0 ${-r}`;
}

// 前振り: 1 文字ずつ、言っている間に順に浮かべる（各字 0.32 秒でふわっと）。
function typewriter(text, from, to) {
  const chars = [...text];
  const span = Math.max(0.3, to - from);
  const step = chars.length > 1 ? span / chars.length : 0;
  return chars.map((ch, i) => {
    const t = ms(i * step);
    if (ch === '\n') {
      return '\\N';
    }
    return `{\\alpha&HFF&\\t(${t},${t + 320},\\alpha&H00&)}${clean(ch)}`;
  }).join('');
}

// オチの単語の大きさ。縦に積むので字数で決める。
export function punchSize(text) {
  const n = [...text].length;
  return n >= 3 ? 260 : n === 2 ? 340 : 420;
}

export const PUNCH_CENTER = { x: 1585, y: 430 };
const SETUP_POS = { x: 120, y: 850 };
const REPLY_POS = { x: 132, y: 1005 };
const SETUP_SIZE = 125;
const REPLY_SIZE = 115;
const SETUP_MAX_CHARS = 11;

// 長い前振りは「、」の後ろで 2 行に分ける（左下から上へ積む）。
export function setupLines(text) {
  const chars = [...text];
  const comma = text.indexOf('、');
  if (chars.length <= SETUP_MAX_CHARS || comma < 0) {
    return text;
  }
  return `${text.slice(0, comma + 1)}\n${text.slice(comma + 1)}`;
}

// 左下のテロップの後ろに敷く、うすい背景（ぼかした角丸の板）。読みやすさを優先して姿にも重ねる。幅は文字数から見積もる。
const PANEL_COLOR = '2A1838';
function textWidth(text, size, spacing) {
  return Math.max(...String(text).split('\n').map((line) => [...line].length * (size + spacing)));
}
function panelLine(from, to, top, width) {
  const x = SETUP_POS.x - 50;
  const w = Math.round(width + 100);
  const h = Math.round(CANVAS.height - 30 - top);
  return dialogue(5, from, to, 'Panel',
    `{\\an7\\pos(${x},${Math.round(top)})\\p1\\bord0\\shad0\\1c${assColor(PANEL_COLOR)}\\alpha&H68&\\blur28\\fad(500,600)}${roundRectDrawing(w, h, 40)}{\\p0}`);
}

function maroLines(m) {
  const lines = [];
  const fadeOut = 600;
  const end = m.end;
  // 前振り（オチが出たら少し沈める）。
  const dim = ms(m.punchAt - m.setupFrom);
  const setupText = setupLines(m.setup);
  const setupRows = setupText.split('\n').length;
  const labelY = Math.round(SETUP_POS.y - 30 - SETUP_SIZE * 1.1 * setupRows);
  const width = Math.max(textWidth(setupText, SETUP_SIZE, 3), m.reply ? textWidth(m.reply, REPLY_SIZE, 2) : 0);
  lines.push(panelLine(m.setupFrom, Math.max(end, m.reply ? m.replyTo + 0.3 : end), labelY + 10, width));
  lines.push(dialogue(10, m.setupFrom, end, 'Setup',
    `{\\an1\\pos(${SETUP_POS.x},${SETUP_POS.y})\\blur1.2\\fad(0,${fadeOut})\\t(${dim},${dim + 500},\\1a&H50&\\3a&HB0&)}${typewriter(setupLines(m.setup), m.setupFrom, m.setupTo)}`));
  // 前振りの上の小さな見出し。
  lines.push(dialogue(10, m.setupFrom, end, 'Label',
    `{\\an1\\pos(${SETUP_POS.x + 6},${labelY})\\fad(500,${fadeOut})}KuSoMaRo  No.${String(m.no).padStart(2, '0')}`));

  // オチの単語: 右に縦に大きく。ぼけて大きい所から焦点が合って収まる。後ろに桃色の光。
  const size = punchSize(m.punch);
  const vertical = [...m.punch].map(clean).join('\\N');
  const n = [...m.punch].length;
  const lineH = size * 1.12;
  const cy = n >= 3 ? PUNCH_CENTER.y + 40 : PUNCH_CENTER.y;
  const pos = `\\an5\\pos(${PUNCH_CENTER.x},${cy})`;
  const settle = 750;
  lines.push(dialogue(20, m.punchAt, end, 'PunchGlow',
    `{${pos}\\fs${size}\\fsp0\\fscx150\\fscy150\\alpha&HFF&\\blur30\\t(0,${settle},0.5,\\fscx104\\fscy104\\alpha&H70&\\blur22)\\fad(0,${fadeOut})}${vertical}`));
  lines.push(dialogue(21, m.punchAt, end, 'Punch',
    `{${pos}\\fs${size}\\fscx135\\fscy135\\alpha&HFF&\\blur14\\t(0,${settle},0.5,\\fscx100\\fscy100\\alpha&H00&\\blur0.8)\\fad(0,${fadeOut})}${vertical}`));
  // オチのまわりで小さな星がまたたく。
  const rand = rng(m.no * 7919);
  for (let i = 0; i < 4; i++) {
    const angle = rand() * Math.PI * 2;
    const rx = size * 0.9 + rand() * 60;
    const ry = (n * lineH) / 2 + rand() * 40;
    const x = Math.round(PUNCH_CENTER.x + Math.cos(angle) * rx);
    const y = Math.round(cy + Math.sin(angle) * ry);
    const delay = ms(0.35 + i * 0.22 + rand() * 0.2);
    const s = Math.round(26 + rand() * 22);
    lines.push(dialogue(22, m.punchAt, end, 'Star',
      `{\\an5\\pos(${x},${y})\\fs${s}\\alpha&HFF&\\fscx40\\fscy40\\t(${delay},${delay + 400},\\alpha&H20&\\fscx100\\fscy100)\\t(${delay + 400},${delay + 1600},\\alpha&HB0&\\fscx70\\fscy70)\\fad(0,${fadeOut})}✦`));
  }
  // 返し（手書き風）。
  if (m.reply) {
    lines.push(dialogue(10, m.replyFrom, Math.max(end, m.replyTo + 0.3), 'Reply',
      `{\\an1\\pos(${REPLY_POS.x},${REPLY_POS.y})\\blur1.2\\fad(350,${fadeOut})\\frz2}${clean(m.reply)}`));
  }
  return lines;
}

function asideLines(a) {
  return [panelLine(a.from, a.to + 0.4, REPLY_POS.y - REPLY_SIZE - 60, textWidth(a.text, REPLY_SIZE, 2)), dialogue(10, a.from, a.to + 0.4, 'Reply', `{\\an1\\pos(${REPLY_POS.x},${REPLY_POS.y})\\blur1.2\\fad(350,600)\\frz2}${clean(a.text)}`)];
}

// 淡い光の玉。顔のある真ん中は避けて左右に置き、ゆっくり上へ漂わせる。
function bokehLines(from, to) {
  const lines = [];
  const rand = rng(20250629);
  const life = 11;
  for (let t = from - life * 0.6; t < to; t += 0.9) {
    const left = rand() < 0.5;
    const x = Math.round(left ? 40 + rand() * 640 : 1240 + rand() * 640);
    const y = Math.round(160 + rand() * 860);
    const rad = Math.round(18 + rand() * 58);
    const color = BOKEH_COLORS[Math.floor(rand() * BOKEH_COLORS.length)];
    const alpha = Math.round(0xB0 + rand() * 0x30).toString(16).toUpperCase();
    const dur = life * (0.8 + rand() * 0.4);
    const start = Math.max(from, t);
    const endT = Math.min(to, t + dur);
    if (endT - start < 1) {
      continue;
    }
    const dy = Math.round(60 + rand() * 120);
    const dx = Math.round((rand() - 0.5) * 60);
    const p0 = (start - t) / dur;
    const p1 = (endT - t) / dur;
    const x0 = Math.round(x + dx * p0);
    const y0 = Math.round(y - dy * p0);
    const x1 = Math.round(x + dx * p1);
    const y1 = Math.round(y - dy * p1);
    const blur = Math.round(10 + rad * 0.35);
    lines.push(dialogue(2, start, endT, 'Bokeh',
      `{\\an7\\move(${x0},${y0},${x1},${y1})\\p1\\1c${assColor(color)}\\alpha&H${alpha}&\\blur${blur}\\fad(1800,1800)}${circleDrawing(rad)}{\\p0}`));
  }
  return lines;
}

function introLines(intro) {
  const end = intro.sec;
  return [
    dialogue(30, 0.3, end, 'Title', `{\\an5\\pos(960,520)\\fad(900,700)\\blur0.6}${clean(intro.title)}`),
    dialogue(29, 0.3, end, 'Line', `{\\an5\\pos(960,650)\\p1\\fad(900,700)\\blur1}m 0 0 l 420 0 l 420 2 l 0 2{\\p0}`),
  ];
}

function endscreenLines(from, to, es) {
  const m = 64;
  const w = CANVAS.width - m * 2;
  const h = CANVAS.height - m * 2;
  return [
    dialogue(30, from, to, 'Frame', `{\\an7\\pos(${m},${m})\\p1\\fad(900,0)\\bord0\\1a&HFF&\\3a&H40&\\bord3}${roundRectDrawing(w, h, 36)}{\\p0}`),
    dialogue(31, from + 0.4, to, 'EndLabel', `{\\an7\\pos(${m + 60},${m - 34})\\fad(900,0)}${clean(es.top)}`),
    dialogue(31, from + 0.4, to, 'EndLabel', `{\\an3\\pos(${CANVAS.width - m - 60},${CANVAS.height - m + 34})\\fad(900,0)}${clean(es.bottom)}`),
    dialogue(31, from + 0.8, to, 'Thanks', `{\\an5\\pos(960,540)\\fad(1200,0)}おやすみなさい`),
  ];
}

export function buildAss(plan) {
  const st = (name, font, size, color, { outline = 0, outlineColor = COLORS.ink, shadow = 0, bord = 0, spacing = 0, alpha = '00' } = {}) =>
    `Style: ${name},${font},${size},&H${alpha}${assColor(color).slice(2, -1)},&H000000FF,${assColor(outlineColor)},&H96000000,0,0,0,0,100,100,${spacing},0,1,${bord || outline},${shadow},5,0,0,0,1`;
  const styles = [
    st('Setup', FONTS.soft, SETUP_SIZE, COLORS.white, { bord: 7, outlineColor: COLORS.lavender, spacing: 3 }),
    st('Label', FONTS.mincho, 50, COLORS.cream, { bord: 2, outlineColor: COLORS.ink, spacing: 8, alpha: '20' }),
    st('PunchGlow', FONTS.mincho, 340, COLORS.pink, { bord: 16, outlineColor: COLORS.pink }),
    st('Punch', FONTS.mincho, 340, COLORS.cream, { bord: 6, outlineColor: COLORS.pinkDeep }),
    st('Star', FONTS.soft, 40, 'FFF3B8', { bord: 2, outlineColor: 'FFC86B' }),
    st('Reply', FONTS.hand, REPLY_SIZE, COLORS.reply, { bord: 8, outlineColor: COLORS.ink, spacing: 2 }),
    st('Bokeh', FONTS.soft, 10, COLORS.white),
    st('Panel', FONTS.soft, 10, COLORS.white),
    st('Credit', FONTS.soft, 34, COLORS.white, { bord: 2, outlineColor: COLORS.ink, spacing: 2, alpha: '60' }),
    st('Title', FONTS.mincho, 200, COLORS.cream, { bord: 6, outlineColor: COLORS.pinkDeep, spacing: 10 }),
    st('Line', FONTS.soft, 10, COLORS.reply),
    st('Frame', FONTS.soft, 10, COLORS.white, { outlineColor: COLORS.white }),
    st('EndLabel', FONTS.soft, 78, COLORS.white, { bord: 5, outlineColor: COLORS.ink, spacing: 4 }),
    st('Thanks', FONTS.mincho, 150, COLORS.cream, { bord: 5, outlineColor: COLORS.pinkDeep, spacing: 16 }),
  ];
  const events = [
    ...bokehLines(0, plan.contentEnd),
    ...introLines(plan.intro),
    ...(plan.credit ? [dialogue(5, plan.intro.sec, plan.contentEnd, 'Credit', `{\\an9\\pos(1880,40)\\fad(1500,800)}${clean(plan.credit)}`)] : []),
    ...plan.maros.flatMap(maroLines),
    ...plan.asides.flatMap(asideLines),
    ...endscreenLines(plan.contentEnd, plan.duration, plan.endscreen),
  ];
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${CANVAS.width}`,
    `PlayResY: ${CANVAS.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
