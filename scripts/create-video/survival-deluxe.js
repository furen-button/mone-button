// 生存時間のエンドカードの飾った見た目（endcaps.survival.layout: deluxe）。
//
// クリアの達成感を主役にする: 見出し（「39 回目でクリア！」）は開演の題名と同じ金の立体の文字（theater-title.js の gold）に
// 赤いリボン・王冠・星・紙吹雪を添え、かかった時間は時計のアイコン付きのプレートに乗せる。グラフは金の枠のパネルに入れ、
// 棒は水色 → 紫の縦グラデーション（グラフ全体の高さで帯に切る）+ ぼかした光、クリアの棒は金にして王冠と「CLEAR!」を付ける。
// 左の縦軸には yAxisLabel（既定「生存時間」）を縦書きで置く。
// 描画は ASS の図形と文字だけ。背景（最後のクリップをぼかしたもの）は card.js が敷く。

import { fontSize, makeTextElement } from './ass.js';
import { decoratedLineElements, estimateLineWidth, sparkleDrawings } from './theater-title.js';

const coord = (value) => Math.round(value * 10) / 10;
const rect = (x, y, w, h) => `m ${coord(x)} ${coord(y)} l ${coord(x + w)} ${coord(y)} l ${coord(x + w)} ${coord(y + h)} l ${coord(x)} ${coord(y + h)}`;

export const DELUXE_COLORS = {
  tint: '140A2E',
  panelFill: '120A2A',
  panelBorder: 'E2B04A',
  grid: 'B9A6FF',
  axis: 'E6DDFF',
  axisTitle: 'FFE7A8',
  barTop: '72F2FF',
  barBottom: 'A24BFF',
  barGlow: '7FE8FF',
  clear: 'FFD23F',
  line: 'FF5FB0',
  ribbon: 'D4213F',
  ribbonDark: '7A0C22',
  plateFill: '24123F',
  plateBorder: 'E8B64A',
  label: 'F3E6C8',
  gold: 'FFC83A',
  goldDark: '6B3A05',
};

const CONFETTI = ['FF5FB0', 'FFD23F', '72F2FF', 'B46CFF', 'FFFFFF', '7CFF9E'];

/**
 * deluxe のエンドカードの要素。data は survivalData、texts は { title, subtitle }（差し込み済み）。
 * averages は移動平均（null なら線を引かない）。
 */
export function buildSurvivalDeluxeElements({ data, spec, size, duration, texts, averages, formatTime }) {
  const { width: W, height: H } = size;
  const colors = DELUXE_COLORS;
  const font = spec.font;
  const axisFont = spec.axisFont || font;
  const glyph = { glyphRatio: spec.glyphRatio ?? 0.74 };
  const elements = [];
  const draw = (name, drawings, box = { x: 0, y: 0, width: W, height: H }) =>
    elements.push({ name, text: '', drawingRect: box, drawings, duration, size: 0 });

  // 背景を紫に沈めて、文字とグラフを浮かせる。
  draw('survival-tint', [{ color: colors.tint, opacity: 0.5, path: rect(0, 0, W, H), layer: 1 }]);

  // ---- 見出し（金の立体）+ リボン + 王冠 + 星 + 紙吹雪 ----
  const titleFs = fontSize(spec.titleSize ?? 0.12, H);
  const titleY = H * 0.2;
  const titleW = estimateLineWidth(texts.title, titleFs, glyph);
  // パーツのグラフ（chart.enabled）が紙吹雪を降らせるときは、ここの止まった紙吹雪は描かない。
  const partsChart = Boolean(spec.chart?.enabled);
  if (!(partsChart && spec.chart.confetti !== false)) confetti(W, H, titleY).forEach((d) => draw('survival-confetti', [d]));
  draw('survival-ribbon', ribbon(W / 2, titleY + titleFs * 0.08, titleW + titleFs * 1.4, titleFs * 0.95, colors));
  draw('survival-crown', crown(W / 2, titleY - titleFs * 1.18, titleFs * 0.62, colors));
  const title = textElement({ name: 'survival-title', text: texts.title, size: titleFs, font, W, H, duration, x: W / 2, y: titleY });
  elements.push(...decoratedLineElements({ base: title, styleName: 'gold', fs: titleFs, width: W, spec: glyph }));
  draw('survival-sparkles', sparkleDrawings({ block: { x: W / 2 - titleW / 2, y: titleY - titleFs / 2, width: titleW, height: titleFs },
    count: spec.sparkles ?? 6, duration, seedSize: titleFs * 0.24 }));

  // ---- かかった時間のプレート（時計 + 小さいラベル + 金の数字）----
  if (texts.subtitle) {
    const split = texts.subtitle.lastIndexOf(' ');
    const labelText = split > 0 ? texts.subtitle.slice(0, split) : '';
    const valueText = split > 0 ? texts.subtitle.slice(split + 1) : texts.subtitle;
    const labelFs = fontSize(0.038, H);
    const valueFs = fontSize(spec.subtitleSize ?? 0.065, H);
    const plateY = H * 0.335;
    const icon = valueFs * 0.8;
    const labelW = labelText ? estimateLineWidth(labelText, labelFs, glyph) : 0;
    const valueW = estimateLineWidth(valueText, valueFs, glyph);
    const gap = valueFs * 0.5;
    const plateW = icon + gap + labelW + (labelW ? gap : 0) + valueW + valueFs * 1.2;
    const plateH = valueFs * 1.35;
    const left = W / 2 - plateW / 2;
    draw('survival-plate', [
      { color: colors.plateBorder, opacity: 1, path: rounded(left, plateY - plateH / 2, plateW, plateH, plateH / 2), layer: 6 },
      { color: colors.plateFill, opacity: 0.96, path: rounded(left + 4, plateY - plateH / 2 + 4, plateW - 8, plateH - 8, plateH / 2 - 4), layer: 6 },
      ...clock(left + valueFs * 0.6 + icon / 2, plateY, icon / 2, colors),
    ]);
    let x = left + valueFs * 0.6 + icon + gap;
    if (labelText) {
      elements.push({ ...textElement({ name: 'survival-subtitle', text: labelText, size: labelFs, font, W, H, duration, x: x + labelW / 2, y: plateY,
        color: colors.label }), outlines: [{ width: 3, color: '0E0620' }], layer: 9 });
      x += labelW + gap;
    }
    const value = textElement({ name: 'survival-time', text: valueText, size: valueFs, font, W, H, duration, x: x + valueW / 2, y: plateY });
    elements.push(...decoratedLineElements({ base: value, styleName: 'gold', fs: valueFs, width: W, spec: glyph })
      .map((el) => (el.layer === 6 ? { ...el, layer: 7 } : el)));
  }

  // グラフをパーツ（parts/survival-chart）で重ねるときは、ここまで（見出しとプレート）だけ。
  if (partsChart) return elements;

  // ---- グラフのパネル ----
  const panel = { x: W * 0.06, y: H * 0.405, w: W * 0.88, h: H * 0.565 };
  const g = { x: W * 0.145, y: panel.y + H * 0.06, w: W * 0.76, h: panel.h - H * 0.145 };
  draw('survival-panel', [
    { color: colors.panelBorder, opacity: 1, path: rounded(panel.x, panel.y, panel.w, panel.h, 22), layer: 2 },
    { color: colors.panelFill, opacity: 0.9, path: rounded(panel.x + 5, panel.y + 5, panel.w - 10, panel.h - 10, 18), layer: 2 },
  ]);
  const axisFs = fontSize(0.032, H);
  const grid = [];
  for (let sec = 0; sec <= data.maxSec; sec += 60) {
    const y = g.y + g.h * (1 - sec / data.maxSec);
    grid.push({ color: colors.grid, opacity: 0.18, path: rect(g.x, y - 1, g.w, 2), layer: 3 });
    elements.push({ ...textElement({ name: `survival-y-${sec}`, text: formatTime(sec), size: axisFs, font: axisFont, W, H, duration,
      x: g.x - axisFs * 0.4, y, color: colors.axis }), align: 'middle-right', layer: 5 });
  }
  draw('survival-grid', grid);
  // 縦軸の見出し（縦書き）。
  const axisTitle = spec.yAxisLabel ?? '生存時間';
  if (axisTitle) {
    elements.push({ ...textElement({ name: 'survival-y-label', text: [...axisTitle].join('\n'), size: fontSize(0.044, H), font, W, H, duration,
      x: panel.x + W * 0.028, y: g.y + g.h / 2, color: colors.axisTitle }), outlines: [{ width: 3, color: '0E0620' }], layer: 5 });
  }
  for (const tick of [1, data.total]) {
    const x = g.x + (tick - 0.5) * g.w / data.total;
    elements.push({ ...textElement({ name: `survival-x-${tick}`, text: String(tick), size: axisFs, font: axisFont, W, H, duration,
      x, y: g.y + g.h + axisFs * 0.9, color: colors.axis }), layer: 5 });
  }

  // ---- 棒（縦グラデーション + 光）とクリアの棒 ----
  const step = g.w / data.total;
  const bars = data.history.slice(0, data.index).map((sec, i) => {
    const h = Math.min(1, Math.max(0, sec / data.maxSec)) * g.h;
    return { x: g.x + i * step + step * 0.14, w: step * 0.72, top: g.y + g.h - h, h, clear: data.clear && i + 1 === data.index };
  });
  const normal = bars.filter((b) => !b.clear);
  draw('survival-bar-glow', [{ color: colors.barGlow, opacity: 0.35, blur: 10, layer: 3,
    path: normal.map((b) => rect(b.x, b.top, b.w, b.h)).join(' ') }]);
  const bands = 14;
  const barDrawings = [];
  for (let k = 0; k < bands; k++) {
    const y1 = g.y + (g.h * k) / bands;
    const y2 = g.y + (g.h * (k + 1)) / bands;
    const path = normal.filter((b) => b.top < y2).map((b) => rect(b.x, Math.max(b.top, y1), b.w, y2 - Math.max(b.top, y1) + 0.6)).join(' ');
    if (path) barDrawings.push({ color: mix(colors.barTop, colors.barBottom, (k + 0.5) / bands), opacity: 1, path, layer: 4 });
  }
  draw('survival-bars', barDrawings);
  const clear = bars.find((b) => b.clear);
  if (clear) {
    draw('survival-clear', [
      { color: colors.clear, opacity: 0.7, blur: 14, path: rect(clear.x - 4, clear.top - 4, clear.w + 8, clear.h + 8), layer: 3 },
      { color: colors.clear, opacity: 1, path: rect(clear.x, clear.top, clear.w, clear.h), layer: 4 },
      ...crown(clear.x + clear.w / 2, clear.top - axisFs * 2.3, axisFs * 1.1, colors).map((d) => ({ ...d, layer: 6 })),
    ]);
    elements.push({ ...textElement({ name: 'survival-clear-label', text: 'CLEAR!', size: fontSize(0.026, H), font, W, H, duration,
      x: Math.min(clear.x + clear.w / 2, g.x + g.w - axisFs), y: clear.top - axisFs * 0.75, color: colors.clear }),
    outlines: [{ width: 3, color: '3A1A05' }], layer: 7 });
  }

  // ---- 移動平均の線（光 + 本体）----
  if (averages) {
    const points = averages.map((avg, i) => ({ x: g.x + (i + 0.5) * step, y: g.y + g.h * (1 - Math.min(1, avg / data.maxSec)) }));
    const line = (t) => points.slice(1).map((p, i) => {
      const a = points[i];
      return `m ${coord(a.x)} ${coord(a.y - t)} l ${coord(p.x)} ${coord(p.y - t)} l ${coord(p.x)} ${coord(p.y + t)} l ${coord(a.x)} ${coord(a.y + t)}`;
    }).join(' ');
    draw('survival-average', [
      { color: colors.line, opacity: 0.5, blur: 6, path: line(H * 0.008), layer: 5 },
      { color: colors.line, opacity: 1, path: line(H * 0.0028), layer: 5 },
    ]);
  }
  return elements;
}

function textElement({ name, text, size, font, W, H, duration, x, y, color = 'FFFFFF' }) {
  const el = makeTextElement({ name, text, style: { enabled: true, align: 'center', size, font, color, outlines: [] },
    width: W, height: H, duration, overrides: { marginV: 0, marginH: 0, outline: 0, shadow: 0 } });
  el.size = size;
  el.align = 'center';
  el.textPos = { x, y };
  return el;
}

// 赤いリボン。中央の帯は上下をわずかに弓なりにし、両端の後ろに切れ込みの入った暗い尾を出す。
function ribbon(cx, cy, w, h, colors) {
  const L = cx - w / 2;
  const R = cx + w / 2;
  const T = cy - h / 2;
  const B = cy + h / 2;
  const bow = h * 0.22;
  const tail = h * 1.1;
  const drop = h * 0.28;
  const tailPath = (side) => {
    const edge = side < 0 ? L + h * 0.35 : R - h * 0.35;
    const out = side < 0 ? L - tail : R + tail;
    const notch = side < 0 ? out + tail * 0.35 : out - tail * 0.35;
    return `m ${coord(edge)} ${coord(T + drop)} l ${coord(out)} ${coord(T + drop)} l ${coord(notch)} ${coord(cy + drop)} l ${coord(out)} ${coord(B + drop)} l ${coord(edge)} ${coord(B + drop)}`;
  };
  const body = (inset) => `m ${coord(L + inset)} ${coord(T + inset)} b ${coord(L + w / 3)} ${coord(T - bow + inset)} ${coord(R - w / 3)} ${coord(T - bow + inset)} ${coord(R - inset)} ${coord(T + inset)}`
    + ` l ${coord(R - inset)} ${coord(B - inset)} b ${coord(R - w / 3)} ${coord(B - bow - inset)} ${coord(L + w / 3)} ${coord(B - bow - inset)} ${coord(L + inset)} ${coord(B - inset)}`;
  return [
    { color: colors.ribbonDark, opacity: 1, path: `${tailPath(-1)} ${tailPath(1)}`, layer: 5 },
    { color: colors.gold, opacity: 1, path: body(-4), layer: 5 },
    { color: colors.ribbon, opacity: 1, path: body(2), layer: 5 },
  ];
}

// 王冠（5 つの山 + 帯 + 山の先の玉）。top は山の先の高さ、s は全体の高さ。
function crown(cx, top, s, colors) {
  const w = s * 1.5;
  const L = cx - w / 2;
  const base = top + s * 0.72;
  const peaks = [0, 0.25, 0.5, 0.75, 1].map((f, i) => ({ x: L + w * f, y: top + (i % 2 ? s * 0.28 : 0) + (i === 2 ? -s * 0.08 : 0) }));
  const body = (o) => [`m ${coord(L + o)} ${coord(base)}`, ...peaks.flatMap((p, i) => {
    const valley = i < peaks.length - 1 ? [`l ${coord((p.x + peaks[i + 1].x) / 2)} ${coord(top + s * 0.45)}`] : [];
    return [`l ${coord(p.x)} ${coord(p.y + o)}`, ...valley];
  }), `l ${coord(L + w - o)} ${coord(base)}`].join(' ');
  return [
    { color: colors.gold, opacity: 0.55, blur: Math.round(s * 0.2), path: body(-s * 0.05), layer: 10 },
    { color: colors.goldDark, opacity: 1, path: `${body(-s * 0.06)} ${rect(L - s * 0.06, base - s * 0.02, w + s * 0.12, s * 0.3)}`, layer: 10 },
    { color: colors.gold, opacity: 1, path: `${body(0)} ${rect(L, base, w, s * 0.22)}`, layer: 10 },
    ...peaks.map((p) => ({ color: 'FFF4C2', opacity: 1, path: ellipse(p.x, p.y, s * 0.09, s * 0.09), layer: 10 })),
    { color: 'E0304A', opacity: 1, path: ellipse(cx, base + s * 0.11, s * 0.08, s * 0.07), layer: 10 },
  ];
}

// 時計（金の輪 + 暗い文字盤 + 針）。
function clock(cx, cy, r, colors) {
  const t = r * 0.16;
  return [
    { color: colors.gold, opacity: 1, path: ellipse(cx, cy, r, r), layer: 7 },
    { color: colors.plateFill, opacity: 1, path: ellipse(cx, cy, r - t * 1.3, r - t * 1.3), layer: 7 },
    { color: colors.gold, opacity: 1, path: `${rect(cx - t / 2, cy - r * 0.6, t, r * 0.6)} ${rect(cx, cy - t / 2, r * 0.45, t)}`, layer: 7 },
  ];
}

// 見出しのまわりの紙吹雪。決まった擬似乱数で毎回同じ位置にする（still と本番を揃える）。
function confetti(W, H, titleY) {
  const out = [];
  for (let i = 0; i < 34; i++) {
    const rx = frac(Math.sin(i * 12.9898) * 43758.5453);
    const ry = frac(Math.sin(i * 78.233) * 12345.678);
    const x = W * (0.08 + rx * 0.84);
    const y = H * 0.02 + ry * (titleY + H * 0.1);
    // 見出しの真ん中は避ける。
    if (Math.abs(x - W / 2) < W * 0.27 && Math.abs(y - titleY) < H * 0.1) continue;
    const w = H * (0.006 + rx * 0.006);
    const h = w * 2.2;
    const a = ry * Math.PI;
    const corners = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([dx, dy]) => [x + dx * Math.cos(a) - dy * Math.sin(a), y + dx * Math.sin(a) + dy * Math.cos(a)]);
    out.push({ color: CONFETTI[i % CONFETTI.length], opacity: 0.9, layer: 4,
      path: `m ${coord(corners[0][0])} ${coord(corners[0][1])} ${corners.slice(1).map(([px, py]) => `l ${coord(px)} ${coord(py)}`).join(' ')}` });
  }
  return out;
}

const frac = (v) => v - Math.floor(v);

function ellipse(cx, cy, rx, ry) {
  const k = 0.5523;
  return [`m ${coord(cx)} ${coord(cy - ry)}`,
    `b ${coord(cx + rx * k)} ${coord(cy - ry)} ${coord(cx + rx)} ${coord(cy - ry * k)} ${coord(cx + rx)} ${coord(cy)}`,
    `b ${coord(cx + rx)} ${coord(cy + ry * k)} ${coord(cx + rx * k)} ${coord(cy + ry)} ${coord(cx)} ${coord(cy + ry)}`,
    `b ${coord(cx - rx * k)} ${coord(cy + ry)} ${coord(cx - rx)} ${coord(cy + ry * k)} ${coord(cx - rx)} ${coord(cy)}`,
    `b ${coord(cx - rx)} ${coord(cy - ry * k)} ${coord(cx - rx * k)} ${coord(cy - ry)} ${coord(cx)} ${coord(cy - ry)}`].join(' ');
}

function rounded(x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const [x2, y2] = [x + w, y + h];
  return [`m ${coord(x + r)} ${coord(y)}`, `l ${coord(x2 - r)} ${coord(y)}`, `b ${coord(x2)} ${coord(y)} ${coord(x2)} ${coord(y)} ${coord(x2)} ${coord(y + r)}`,
    `l ${coord(x2)} ${coord(y2 - r)}`, `b ${coord(x2)} ${coord(y2)} ${coord(x2)} ${coord(y2)} ${coord(x2 - r)} ${coord(y2)}`,
    `l ${coord(x + r)} ${coord(y2)}`, `b ${coord(x)} ${coord(y2)} ${coord(x)} ${coord(y2)} ${coord(x)} ${coord(y2 - r)}`,
    `l ${coord(x)} ${coord(y + r)}`, `b ${coord(x)} ${coord(y)} ${coord(x)} ${coord(y)} ${coord(x + r)} ${coord(y)}`].join(' ');
}

function mix(a, b, t) {
  const pa = [0, 2, 4].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [0, 2, 4].map((i) => parseInt(b.slice(i, i + 2), 16));
  return pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
}
