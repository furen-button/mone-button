// 自動切り抜きの下書きのテロップ（ASS）。座標は 1920x1080 で書き、libass が出力の大きさへ合わせる。
// 見た目は横の切り抜きの定番: 左上に見出しの帯、下にセリフ（白い文字に濃い縁＋ピンクの外縁）、
// 叫びは黄色の大きな文字を揺らす（gag-short / createVideo と同じ shakeSteps）、補足は上の半透明の帯。
// 時刻はすべて出力の先頭からの秒。
import { escapeAssText } from '../create-video/ass.js';
import { assColor, assTime, shakeSteps } from '../gag-short/ass.js';
import { textUnits } from './edit.js';

export const CANVAS = { width: 1920, height: 1080 };

export const DEFAULT_STYLE = {
  font: 'Noto Sans JP Black',
  title: { size: 46, color: 'FFFFFF', box: 'C2306E', x: 36, y: 30, maxUnits: 30 },
  serif: { size: 84, color: 'FFFFFF', inner: '2A1236', innerBord: 7, outer: 'FF5FA2', outerBord: 15, shadow: 3, marginV: 58, maxWidth: 1780 },
  shout: { font: 'Dela Gothic One', size: 124, color: 'FFE14D', outline: 'D21E4B', bord: 13, shadow: 5, y: 905, maxWidth: 1800, shake: { style: 'impact' } },
  note: { size: 50, color: 'FFFFFF', box: '1E1430', alpha: 0x40, y: 128 },
};

function header(style) {
  const c = (hex, alpha = 0) => `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${assColor(hex).slice(2, -1)}`;
  const s = style;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${CANVAS.width}`,
    `PlayResY: ${CANVAS.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Title,${s.font},${s.title.size},${c(s.title.color)},${c(s.title.color)},${c(s.title.box)},${c(s.title.box)},0,0,0,0,100,100,1,0,3,10,0,7,${s.title.x},0,${s.title.y},1`,
    `Style: SerifOuter,${s.font},${s.serif.size},${c(s.serif.color)},${c(s.serif.color)},${c(s.serif.outer)},${c('000000', 0x60)},0,0,0,0,100,100,2,0,1,${s.serif.outerBord},${s.serif.shadow},2,60,60,${s.serif.marginV},1`,
    `Style: Serif,${s.font},${s.serif.size},${c(s.serif.color)},${c(s.serif.color)},${c(s.serif.inner)},${c('000000', 0xFF)},0,0,0,0,100,100,2,0,1,${s.serif.innerBord},0,2,60,60,${s.serif.marginV},1`,
    `Style: Shout,${s.shout.font},${s.shout.size},${c(s.shout.color)},${c(s.shout.color)},${c(s.shout.outline)},${c('000000', 0x50)},0,0,0,0,100,100,2,0,1,${s.shout.bord},${s.shout.shadow},5,40,40,0,1`,
    `Style: Note,${s.font},${s.note.size},${c(s.note.color)},${c(s.note.color)},${c(s.note.box, s.note.alpha)},${c(s.note.box, s.note.alpha)},0,0,0,0,100,100,1,0,3,14,0,8,80,80,${s.note.y},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
}

function dialogue(layer, from, to, styleName, text) {
  return `Dialogue: ${layer},${assTime(from)},${assTime(to)},${styleName},,0,0,0,,${text}`;
}

// 一番長い行が maxWidth に収まる大きさ（上限 size）。全角 1 字 ≒ 文字サイズとして測る。
function fitSize(text, size, maxWidth) {
  const longest = Math.max(...String(text).split('\n').map(textUnits), 1);
  return Math.min(size, Math.floor(maxWidth / longest));
}

/**
 * 1 本分の ASS。plan は出力の秒で { duration, title, telops: [{ from, to, text, style }], notes: [{ from, to, text }] }。
 * style は normal（下のセリフ）/ shout（揺れる大文字）。
 */
export function buildAss(plan, style = DEFAULT_STYLE) {
  const lines = header(style);
  const fade = '{\\fad(150,150)}';
  if (plan.title) {
    const title = [...plan.title].length > style.title.maxUnits ? `${[...plan.title].slice(0, style.title.maxUnits - 1).join('')}…` : plan.title;
    lines.push(dialogue(5, 0, plan.duration, 'Title', `{\\fad(300,0)}${escapeAssText(title)}`));
  }
  for (const note of plan.notes ?? []) {
    lines.push(dialogue(4, note.from, note.to, 'Note', `${fade}${escapeAssText(note.text)}`));
  }
  for (const t of plan.telops ?? []) {
    if (t.style === 'shout') {
      const s = style.shout;
      const size = fitSize(t.text, s.size, s.maxWidth);
      const x = CANVAS.width / 2;
      const steps = shakeSteps(t.from, t.to, s.shake);
      for (const [i, step] of steps.entries()) {
        // 出た瞬間だけ大きく出して縮める（最初のコマ）。
        const pop = i === 0 ? '\\fscx125\\fscy125' : '';
        lines.push(dialogue(3, step.from, step.to, 'Shout', `{\\fs${size}\\pos(${x + step.dx},${s.y + step.dy})\\frz${step.deg}${pop}}${escapeAssText(t.text)}`));
      }
      continue;
    }
    const s = style.serif;
    const size = fitSize(t.text, s.size, s.maxWidth);
    const text = `{\\fs${size}}${fade}${escapeAssText(t.text)}`;
    lines.push(dialogue(1, t.from, t.to, 'SerifOuter', text));
    lines.push(dialogue(2, t.from, t.to, 'Serif', text));
  }
  return `${lines.join('\n')}\n`;
}
