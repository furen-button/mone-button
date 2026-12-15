// 1 ネタの縦 Shorts（gag-short）のテロップを ASS で組み立てる。
// 画面は 1080x1920。上にタイトル帯、その下に配信画面（16:9 を横幅いっぱい）、セリフは配信画面の下の黒地に出す
// （動画の上には重ねない）。顔へ寄った後は縦に長い枠に替わり、セリフもその下へ下がる。
// Shorts の画面下（チャンネル名・説明）と右（ボタン）に隠れないよう、全体を上寄りに置く。
// 時刻はすべて出力の先頭からの秒。

import { SHAKE_STYLES, shakeSteps } from '../create-video/shake.js';

export const CANVAS = { width: 1080, height: 1920 };
// 配信画面（16:9 を横幅 1080 に縮めた 1080x608）を置く位置。
export const FRAME = { x: 0, y: 440, width: 1080, height: 608 };
// 顔へ寄った後の枠。上端は配信画面と揃え、下へ伸ばす。
export const FACE_FRAME = { x: 0, y: 440, width: 1080, height: 760 };

export const DEFAULT_STYLE = {
  font: 'Hiragino Sans W9',
  // タイトル帯。参考にした Shorts と同じく赤地に白文字、強調語だけ緑。
  band: { x: 54, y: 170, width: 972, height: 230, color: 'E0284F' },
  title: { size: 92, color: 'FFFFFF', emphasis: '3BE03B', outline: '3A0A14', bord: 5, shadow: 4 },
  // タイトル帯の左上に貼る小さな札（白地に赤文字）。
  tag: { size: 40, color: 'E0284F', box: 'FFFFFF', rotate: 6 },
  // セリフ。白文字に赤い縁取り、枠の下端から gap だけ下に上端を合わせる。
  serif: { size: 84, maxWidth: 1000, color: 'FFFFFF', outline: 'D21E4B', bord: 9, shadow: 4, gap: 40 },
  // 大声の反応（serif の big: true）。出ている間ずっと揺らす。揺らし方は shake.style（SHAKE_STYLES）。
  serifBig: { size: 150, maxWidth: 1000, color: 'FFFFFF', outline: 'D21E4B', bord: 13, shadow: 6, gap: 44,
    shake: { style: 'echo', ghostColor: 'FF7AC8' } },
  // 白黒に止める瞬間の白い光（配信画面の枠だけ）。
  flash: { color: 'FFFFFF', alpha: 0x40, fadeMs: 160 },
  // 止め絵の一言。
  punch: { size: 300, maxWidth: 960, color: 'FFFFFF', outline: 'D21E4B', bord: 16, shadow: 6, rotate: 8 },
};

// RGB hex（RRGGBB）を ASS の &HBBGGRR& にする。
export function assColor(hex) {
  const value = hex.replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(value)) {
    throw new Error(`色は RRGGBB で書いてください: ${hex}`);
  }
  return `&H${value.slice(4, 6)}${value.slice(2, 4)}${value.slice(0, 2)}&`;
}

export function assTime(sec) {
  const total = Math.max(0, Math.round(sec * 100));
  const cs = total % 100;
  const s = Math.floor(total / 100) % 60;
  const m = Math.floor(total / 6000) % 60;
  const h = Math.floor(total / 360000);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeText(text) {
  return text.replace(/\\/g, '＼').replace(/\{/g, '｛').replace(/\}/g, '｝');
}

// 全角 1・半角 0.5 で数えた文字幅。Hiragino W9 の全角は文字サイズとほぼ同じ幅。
export function textUnits(text) {
  let units = 0;
  for (const ch of text) {
    units += /[ -~｡-ﾟ]/.test(ch) ? 0.5 : 1;
  }
  return units;
}

// `{語}` を強調色にした ASS の本文。改行は \N。
export function emphasisText(text, baseColor, emphasisColor) {
  const parts = [];
  const pattern = /\{([^{}]+)\}/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(escapeText(text.slice(last, match.index)));
    parts.push(`{\\1c${assColor(emphasisColor)}}${escapeText(match[1])}{\\1c${assColor(baseColor)}}`);
    last = match.index + match[0].length;
  }
  parts.push(escapeText(text.slice(last)));
  return parts.join('').replace(/\n/g, '\\N');
}

export function stripEmphasis(text) {
  return text.replace(/\{([^{}]+)\}/g, '$1');
}

// 一番長い行が maxWidth に収まる大きさ（上限 size）。
export function fitSize(text, size, maxWidth) {
  const longest = Math.max(...stripEmphasis(text).split('\n').map(textUnits), 1);
  return Math.min(size, Math.floor(maxWidth / longest));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

// 揺らし方（SHAKE_STYLES）と 1 コマずつの揺れ（shakeSteps）は createVideo の叫びのセリフと共有する（create-video/shake.js）。
export { SHAKE_STYLES, shakeSteps } from '../create-video/shake.js';

function rectDrawing(width, height) {
  return `m 0 0 l ${width} 0 l ${width} ${height} l 0 ${height}`;
}

// 1 本分の ASS。plan は { duration, title, tag, faceAt, freeze, serifs: [{ from, to, text, big }], punch: { at, hold, text } }。
export function buildAss(plan, style = DEFAULT_STYLE) {
  const s = style;
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${CANVAS.width}`,
    `PlayResY: ${CANVAS.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${s.font},80,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = [];
  const dialogue = (layer, from, to, text) => {
    events.push(`Dialogue: ${layer},${assTime(from)},${assTime(to)},Default,,0,0,0,,${text}`);
  };
  const end = plan.duration;

  // タイトル帯（全編。Shorts は終わりから頭へくり返すので、フェードせずに出しっぱなし）。
  const band = s.band;
  dialogue(0, 0, end, `{\\an7\\pos(${band.x},${band.y})\\bord0\\shad0\\1c${assColor(band.color)}\\p1}${rectDrawing(band.width, band.height)}`);
  if (plan.title) {
    const t = s.title;
    const size = fitSize(plan.title, t.size, band.width - 60);
    const body = emphasisText(plan.title, t.color, t.emphasis);
    dialogue(1, 0, end, `{\\an5\\pos(${CANVAS.width / 2},${band.y + band.height / 2})\\fs${size}\\fsp2\\1c${assColor(t.color)}\\3c${assColor(t.outline)}\\4c&H000000&\\4a&H60&\\bord${t.bord}\\shad${t.shadow}}${body}`);
  }

  // タイトル帯の左上の角に、少し傾けて貼る札。
  if (plan.tag) {
    const g = s.tag;
    const padX = 18;
    const width = Math.round(textUnits(plan.tag) * g.size + padX * 2);
    const height = Math.round(g.size * 1.5);
    // 帯の上辺に半分かかる位置。四角と文字は同じ中心（\\org）で回す。
    const x = band.x - 8;
    const y = band.y - height / 2;
    const cx = x + width / 2;
    const cy = y + height / 2;
    const tilt = `\\org(${cx},${cy})\\frz${g.rotate}`;
    dialogue(2, 0, end, `{\\an7\\pos(${x},${y})${tilt}\\bord0\\shad3\\4c&H000000&\\4a&H80&\\1c${assColor(g.box)}\\p1}${rectDrawing(width, height)}`);
    dialogue(3, 0, end, `{\\an5\\pos(${cx},${cy})${tilt}\\fs${g.size}\\1c${assColor(g.color)}\\bord0\\shad0}${escapeText(plan.tag)}`);
  }

  // 白黒に止める瞬間の白い光。配信画面の枠だけを覆ってすぐ消える。
  if (plan.freeze && plan.punch) {
    const f = s.flash;
    const alpha = f.alpha.toString(16).toUpperCase().padStart(2, '0');
    dialogue(4, plan.punch.at, plan.punch.at + f.fadeMs / 1000, `{\\an7\\pos(${FRAME.x},${FRAME.y})\\bord0\\shad0\\1c${assColor(f.color)}\\1a&H${alpha}&\\fad(0,${f.fadeMs})\\p1}${rectDrawing(FRAME.width, FRAME.height)}`);
  }

  // セリフ。普通のセリフは動かさずに出す。big は大声の反応で、出ている間ずっと揺らす。
  for (const serif of plan.serifs ?? []) {
    if (serif.to <= serif.from) {
      continue;
    }
    const sf = serif.big ? s.serifBig : s.serif;
    const size = fitSize(serif.text, sf.size, sf.maxWidth);
    const body = emphasisText(serif.text, sf.color, sf.color);
    // 枠の下の黒地に、上端を揃えて出す。顔へ寄った後まで残るセリフは、縦に長い顔の枠の下へ置く。
    const frame = plan.faceAt !== undefined && serif.to > plan.faceAt ? FACE_FRAME : FRAME;
    const anchor = '\\an8';
    const y = frame.y + frame.height + sf.gap;
    const look = `\\fs${size}\\1c${assColor(sf.color)}\\3c${assColor(sf.outline)}\\4c&H000000&\\4a&H70&\\bord${sf.bord}\\shad${sf.shadow}`;
    const cx = CANVAS.width / 2;
    if (!serif.big) {
      dialogue(5, serif.from, serif.to, `{${anchor}\\pos(${cx},${y})${look}}${body}`);
      continue;
    }
    // 揺れは stepSec ごとに位置と角度を替えた Dialogue を並べて作る（\\t の補間ではなく、コマ単位で跳ねる揺れ）。
    // 回転の中心は文字の中ほど。残像は一つ前の位置に薄く重ねる。
    const lineCount = serif.text.split('\n').length;
    const cy = y + (lineCount * size) / 2;
    for (const step of shakeSteps(serif.from, serif.to, sf.shake)) {
      // 古い残像から先に描き、新しいものほど上・濃く・くっきりにする。
      const ghosts = step.ghosts ?? [];
      const shake = { ...SHAKE_STYLES[sf.shake?.style ?? 'jitter'], ...sf.shake };
      const ghostColor = shake.ghostColor ? `\\3c${assColor(shake.ghostColor)}` : '';
      const firstAlpha = shake.ghostAlpha ?? 0x50;
      for (let j = ghosts.length - 1; j >= 0; j--) {
        const g = ghosts[j];
        const alpha = Math.min(0xE0, firstAlpha + j * 0x28).toString(16).toUpperCase().padStart(2, '0');
        dialogue(4, step.from, step.to, `{${anchor}\\pos(${round1(cx + g.dx)},${round1(y + g.dy)})\\org(${cx},${cy})\\frz${g.deg}${look}${ghostColor}\\shad0\\blur${round1(1 + j * 0.8)}\\alpha&H${alpha}&}${body}`);
      }
      const blur = step.blur ? `\\blur${step.blur}` : '';
      dialogue(5, step.from, step.to, `{${anchor}\\pos(${round1(cx + step.dx)},${round1(y + step.dy)})\\org(${cx},${cy})\\frz${step.deg}${look}${blur}}${body}`);
    }
  }

  // 止め絵の一言。大きく出てから少し縮んで止まる。
  if (plan.punch?.text) {
    const p = s.punch;
    const size = fitSize(plan.punch.text, p.size, p.maxWidth);
    const cx = CANVAS.width / 2;
    // 下のセリフと重ならないよう、配信画面の中央より少し上に置く。
    const cy = Math.round(FRAME.y + FRAME.height * 0.42);
    dialogue(6, plan.punch.at, plan.punch.at + plan.punch.hold, `{\\an5\\pos(${cx},${cy})\\frz${p.rotate}\\fs${size}\\1c${assColor(p.color)}\\3c${assColor(p.outline)}\\4c&H000000&\\4a&H60&\\bord${p.bord}\\shad${p.shadow}\\fscx160\\fscy160\\t(0,140,\\fscx95\\fscy95)\\t(140,220,\\fscx100\\fscy100)}${escapeText(plan.punch.text).replace(/\n/g, '\\N')}`);
  }

  return `${header.join('\n')}\n${events.join('\n')}\n`;
}
