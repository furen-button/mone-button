// 開演（theater）の題名の飾り。theater.lineStyles で行ごとに見た目を選ぶ。
//
//   gold   … 主役の行。金の縦グラデーション + 3 重の縁取り（濃い赤・金・焦げ茶）+ 右下へ伸ばした立体の影 + 後ろの光
//   silver … 副題の行。白〜淡い青のグラデーション + 2 重の縁取り + 浅い立体の影
//   plate  … 名前の行。金の縁の濃い赤のプレートに乗せ、両脇に菱形を置く
//   plain  … 従来どおり（lineColors の 1 色 + 2 重の縁取り）
//
// libass は文字の塗りにグラデーションを持たないので、同じ文字を横の帯に \clip で切って帯ごとに色を変えて重ねる。
// 縁取り・影・光はそれぞれ別の Dialogue にして、下から 光 → 影 → 縁 → 塗り の順に重ねる（layer で固定）。
// theater.sparkles（星の数）を足すと、題名のまわりに 4 つ角の星をまたたかせる。
// 大きさの見積もり（プレートの幅・星の位置）は全角 1 字 = 文字サイズ × theater.glyphRatio（既定 0.74、Dela Gothic One）。

import { measureWidth } from './ass.js';

const coord = (value) => Math.round(value * 10) / 10;

export const TITLE_LINE_STYLES = ['plain', 'gold', 'silver', 'plate'];

const STYLE_DEFS = {
  gold: {
    stops: ['FFF9CF', 'FFE45C', 'FFB51F', 'EE7410'],
    // 内側 → 外側。幅は文字サイズ比。
    outlines: [[0.045, '6B0E0E'], [0.03, 'F7C64A'], [0.05, '2A0505']],
    depth: 0.075,
    depthColor: '2A0505',
    glow: { color: 'FFB030', width: 0.16, alpha: '90', blur: 0.12 },
  },
  silver: {
    stops: ['FFFFFF', 'FFFFFF', 'E4EAF7', 'BFCBE4'],
    outlines: [[0.06, '7A1414'], [0.045, '2A0505']],
    depth: 0.05,
    depthColor: '2A0505',
    glow: null,
  },
  plate: {
    stops: null,
    color: 'FFE7A8',
    outlines: [[0.04, '2A0505']],
    depth: 0,
    glow: null,
    plate: { fill: '5A0D14', border: 'E8B64A', inner: '8A1E22' },
  },
};

/** 行ごとの見た目の名前（lineStyles が無い・足りないときは plain / 最後の値）。 */
export function titleLineStyle(spec, index) {
  const list = spec.lineStyles;
  if (!list?.length) return 'plain';
  return list[Math.min(index, list.length - 1)];
}

/**
 * 飾りの付いた題名の 1 行を、ASS の要素（文字の重なりと図形）にする。
 * base は makeTextElement で作った行の要素（textPos・font・size が決まっているもの）。
 */
export function decoratedLineElements({ base, styleName, fs, width, spec }) {
  const def = STYLE_DEFS[styleName];
  if (!def) return [base];
  const { x, y } = base.textPos;
  const ratio = spec.glyphRatio ?? 0.74;
  const textW = measureWidth(base.text) * fs * ratio;
  const px = (r) => Math.max(1, Math.round(fs * r));
  const out = [];
  const common = { ...base, outlines: [], shadow: 0, shadowColor: undefined, decoration: true };

  if (def.plate) {
    const h = fs * 1.5;
    const w = textW + fs * 2.6;
    const border = Math.max(2, fs * 0.09);
    const left = x - w / 2;
    const top = y - h / 2;
    const r = h * 0.32;
    out.push({ name: 'opening-plate', text: '', layer: 6, start: base.start, end: base.end, duration: base.duration,
      drawingRect: { x: left, y: top, width: w, height: h },
      drawings: [
        { color: def.plate.border, opacity: 1, path: roundedRect(left, top, w, h, r), layer: 6 },
        { color: def.plate.fill, opacity: 1, path: roundedRect(left + border, top + border, w - border * 2, h - border * 2, r - border), layer: 6 },
        { color: def.plate.inner, opacity: 0.6, path: roundedRect(left + border * 1.8, top + border * 1.8, w - border * 3.6, (h - border * 3.6) * 0.45, (r - border) * 0.8), layer: 6 },
        diamond(left + fs * 0.75, y, fs * 0.2, def.plate.border),
        diamond(left + w - fs * 0.75, y, fs * 0.2, def.plate.border),
      ] });
  }

  if (def.glow) {
    out.push({ ...common, layer: 6, color: def.glow.color, outline: px(def.glow.width), outlineColor: def.glow.color,
      tags: `\\1a&HFF&\\3a&H${def.glow.alpha}&\\blur${px(def.glow.blur)}` });
  }

  const outerWidth = def.outlines.reduce((sum, [w]) => sum + px(w), 0);
  if (def.depth > 0) {
    // 右下へ 1px ずつずらした焦げ茶の写しを重ねて、厚みのある影にする。
    const depth = px(def.depth);
    const step = Math.max(1, Math.round(depth / 10));
    for (let d = depth; d > 0; d -= step) {
      out.push({ ...common, layer: 7, color: def.depthColor, outline: outerWidth, outlineColor: def.depthColor,
        posOffset: { dx: d * 0.55, dy: d } });
    }
  }

  // 縁取りは外側から内側へ、太い順に重ねる。最後の（いちばん内側の）縁の上に塗りが乗る。
  let remaining = outerWidth;
  for (let k = def.outlines.length - 1; k >= 0; k--) {
    out.push({ ...common, layer: 8, color: def.outlines[k][1], outline: remaining, outlineColor: def.outlines[k][1] });
    remaining -= px(def.outlines[k][0]);
  }

  if (def.stops) {
    // QC（テロップの矩形・衝突）は 1 行につき 1 枚だけ見るので、最初の帯を本体にする（decoration を外す）。
    gradientBands({ y, fs, width, stops: def.stops }).forEach((band, i) => {
      out.push({ ...common, layer: 9, color: band.color, outline: 0, tags: `\\clip(${band.clip.join(',')})`, decoration: i > 0 });
    });
  } else {
    out.push({ ...common, layer: 9, color: def.color, outline: 0, decoration: false });
  }
  return out;
}

/**
 * 縦グラデーションの帯。文字の見える高さ（中心 ±0.4fs）を bands 本に分け、色を stops の間で補間する。
 * 上下の端の帯は画面の外まで伸ばして、はみ出した字形も塗る。帯は上から順に重ね、次の帯と 2px 重ねて境目の線を消す。
 */
export function gradientBands({ y, fs, width, stops, bands = 20 }) {
  const top = y - fs * 0.4;
  const span = fs * 0.8;
  return Array.from({ length: bands }, (_, i) => {
    const y1 = i === 0 ? 0 : Math.round(top + (span * i) / bands);
    // 境目は \clip の端のにじみで下の縁取りが細い線になって見えるので、次の帯へ 2px 重ねる（後の帯が上に乗る）。
    const y2 = i === bands - 1 ? 100000 : Math.round(top + (span * (i + 1)) / bands) + 2;
    return { color: lerpStops(stops, (i + 0.5) / bands), clip: [0, y1, Math.round(width), y2] };
  });
}

function lerpStops(stops, t) {
  const pos = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = hex(stops[i]);
  const b = hex(stops[i + 1]);
  return a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const hex = (color) => [0, 2, 4].map((i) => parseInt(String(color).slice(i, i + 2), 16));

/**
 * 題名のまわりの星。block は題名全体の矩形（x, y, width, height）。count 個を左右交互に、上下に散らして置き、
 * それぞれ時刻をずらして明滅させる（\t で透明度を往復）。
 */
export function sparkleDrawings({ block, count, duration, color = 'FFF4C2', seedSize }) {
  if (!(count > 0)) return [];
  // 左右の外側と、題名の上下の角に寄せた位置（block 比）。count がこれより多ければ繰り返す。
  const spots = [[-0.06, 0.62, 1], [1.05, 0.35, 0.9], [1.02, 0.9, 0.7], [-0.03, 0.12, 0.6],
    [0.9, -0.04, 0.55], [0.12, 1.02, 0.5], [0.55, -0.08, 0.45], [1.08, 0.62, 0.5]];
  const out = [];
  for (let i = 0; i < count; i++) {
    const [fx, fy, scale] = spots[i % spots.length];
    const cx = block.x + block.width * fx;
    const cy = block.y + block.height * fy;
    const r = seedSize * scale;
    const phase = Math.round((i * 370) % 900);
    const twinkle = `\\t(${phase},${phase + 450},\\1a&HB0&)\\t(${phase + 450},${phase + 900},\\1a&H00&)`
      + `\\t(${phase + 900},${phase + 1350},\\1a&HB0&)\\t(${phase + 1350},${phase + 1800},\\1a&H00&)`;
    out.push({ color, opacity: 0.55, path: star(cx, cy, r * 1.25), blur: Math.max(2, Math.round(r * 0.35)), layer: 10 });
    out.push({ color: 'FFFFFF', opacity: 1, path: star(cx, cy, r), layer: 10, tags: twinkle });
  }
  return out.map((d) => ({ ...d, end: duration }));
}

// 4 つ角の星（細いひし形を 2 本重ねた形）。
function star(cx, cy, r) {
  const n = r * 0.18;
  return [`m ${coord(cx)} ${coord(cy - r)}`, `l ${coord(cx + n)} ${coord(cy - n)}`, `l ${coord(cx + r)} ${coord(cy)}`,
    `l ${coord(cx + n)} ${coord(cy + n)}`, `l ${coord(cx)} ${coord(cy + r)}`, `l ${coord(cx - n)} ${coord(cy + n)}`,
    `l ${coord(cx - r)} ${coord(cy)}`, `l ${coord(cx - n)} ${coord(cy - n)}`].join(' ');
}

function diamond(cx, cy, r, color) {
  return { color, opacity: 1, layer: 7,
    path: `m ${coord(cx)} ${coord(cy - r)} l ${coord(cx + r * 0.7)} ${coord(cy)} l ${coord(cx)} ${coord(cy + r)} l ${coord(cx - r * 0.7)} ${coord(cy)}` };
}

function roundedRect(x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const [x2, y2] = [x + w, y + h];
  return [`m ${coord(x + r)} ${coord(y)}`, `l ${coord(x2 - r)} ${coord(y)}`, `b ${coord(x2)} ${coord(y)} ${coord(x2)} ${coord(y)} ${coord(x2)} ${coord(y + r)}`,
    `l ${coord(x2)} ${coord(y2 - r)}`, `b ${coord(x2)} ${coord(y2)} ${coord(x2)} ${coord(y2)} ${coord(x2 - r)} ${coord(y2)}`,
    `l ${coord(x + r)} ${coord(y2)}`, `b ${coord(x)} ${coord(y2)} ${coord(x)} ${coord(y2)} ${coord(x)} ${coord(y2 - r)}`,
    `l ${coord(x)} ${coord(y + r)}`, `b ${coord(x)} ${coord(y)} ${coord(x)} ${coord(y)} ${coord(x + r)} ${coord(y)}`].join(' ');
}

/** 題名の行の幅の見積もり（星の位置などに使う）。 */
export function estimateLineWidth(text, fs, spec) {
  return measureWidth(text) * fs * (spec.glyphRatio ?? 0.74);
}
