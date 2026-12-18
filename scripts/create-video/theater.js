import { seAudioFilters } from './start-se.js';
// OP の「開演」レイアウト（endcaps.opening.layout: theater）。
//
// 幕が閉じた舞台に題名が浮かび、開演ブザーが鳴った後、幕が左右に開いて最初のクリップの 1 枚目が現れる。
// 背景は最初のクリップの先頭フレーム（静止）なので、幕が開ききった所から本編へ素のカットで繋がる。
// 幕・上の飾り幕（バランス）・題名に当てるスポットライトは ASS の図形で描き、幕は \move で動かす。
// 音は SE の一覧（開演ブザー・歓声と拍手など）を時刻をずらして重ねる。最後は fadeOut で絞って本編へ渡す。
// 本番（card.js の renderCard）と still は同じ planCardRender / buildCardVideoGraph を通る。

import { fontSize, makeTextElement } from './ass.js';
import { optionalAsset } from './assets.js';
import { decoratedLineElements, estimateLineWidth, sparkleDrawings, titleLineStyle } from './theater-title.js';

const coord = (value) => Math.round(value * 100) / 100;
const rect = (x, y, w, h) => `m ${coord(x)} ${coord(y)} l ${coord(x + w)} ${coord(y)} l ${coord(x + w)} ${coord(y + h)} l ${coord(x)} ${coord(y + h)}`;

export function isTheater(config) {
  return config.endcaps.opening?.layout === 'theater';
}

// 片側の幕。cw 幅を folds 本のひだに分け、ひだごとに影・地・光の縦縞を重ねて布のうねりに見せる。
// 下端は画面の外まで伸ばす（裾の弧の間から背景が見えないように）。x0 は幕の左端。
function curtainDrawings({ x0, cw, height, folds, colors }) {
  const fw = cw / folds;
  const hem = -4;
  const base = [];
  let path = `m ${coord(x0)} 0 l ${coord(x0 + cw)} 0 l ${coord(x0 + cw)} ${coord(height - hem)}`;
  for (let k = folds - 1; k >= 0; k--) {
    const a = x0 + (k + 1) * fw;
    const b = x0 + k * fw;
    path += ` b ${coord(a - fw * 0.25)} ${coord(height + 16)} ${coord(b + fw * 0.25)} ${coord(height + 16)} ${coord(b)} ${coord(height - hem)}`;
  }
  base.push({ color: colors.base, opacity: 1, path });
  const shade = [];
  const light = [];
  const glint = [];
  for (let k = 0; k < folds; k++) {
    const x = x0 + k * fw;
    shade.push(rect(x, 0, fw * 0.16, height - hem), rect(x + fw * 0.86, 0, fw * 0.14, height - hem));
    light.push(rect(x + fw * 0.34, 0, fw * 0.32, height - hem));
    glint.push(rect(x + fw * 0.46, 0, fw * 0.08, height - hem));
  }
  return [
    ...base,
    { color: colors.shade, opacity: 0.85, path: shade.join(' ') },
    { color: colors.light, opacity: 0.55, path: light.join(' ') },
    { color: colors.light, opacity: 0.45, path: glint.join(' ') },
  ];
}

// 上の飾り幕。金の縁取りの上に、波形（扇形の連なり）の裾を持つ濃い色の帯を重ねる。
function valanceDrawings({ width, height, colors, scallops }) {
  const h = height * 0.11;
  const depth = height * 0.045;
  const sw = width / scallops;
  const scallopPath = (bottom, d) => {
    let p = `m 0 0 l ${coord(width)} 0 l ${coord(width)} ${coord(bottom)}`;
    for (let k = scallops - 1; k >= 0; k--) {
      const a = (k + 1) * sw;
      const b = k * sw;
      p += ` b ${coord(a)} ${coord(bottom + d)} ${coord(b)} ${coord(bottom + d)} ${coord(b)} ${coord(bottom)}`;
    }
    return p;
  };
  const trim = height * 0.012;
  return [
    { color: colors.trim, opacity: 1, path: scallopPath(h, depth) },
    { color: colors.valance, opacity: 1, path: scallopPath(h - trim, depth - trim * 0.6) },
    { color: colors.trim, opacity: 1, path: rect(0, h * 0.5, width, trim * 0.7) },
  ];
}

// 楕円（スポットライト）。
function ellipse(cx, cy, rx, ry) {
  const k = 0.5523;
  return [
    `m ${coord(cx)} ${coord(cy - ry)}`,
    `b ${coord(cx + rx * k)} ${coord(cy - ry)} ${coord(cx + rx)} ${coord(cy - ry * k)} ${coord(cx + rx)} ${coord(cy)}`,
    `b ${coord(cx + rx)} ${coord(cy + ry * k)} ${coord(cx + rx * k)} ${coord(cy + ry)} ${coord(cx)} ${coord(cy + ry)}`,
    `b ${coord(cx - rx * k)} ${coord(cy + ry)} ${coord(cx - rx)} ${coord(cy + ry * k)} ${coord(cx - rx)} ${coord(cy)}`,
    `b ${coord(cx - rx)} ${coord(cy - ry * k)} ${coord(cx - rx * k)} ${coord(cy - ry)} ${coord(cx)} ${coord(cy - ry)}`,
  ].join(' ');
}

/**
 * 開演の画面の要素。幕は openAt 秒から openSec 秒かけて左右へ開ききり、題名は開く少し前に消える。
 * 飾り幕は最後の fadeOut 秒で消えて、本編の 1 枚目だけが残る。
 */
export function buildTheaterElements({ config, size, duration, title, subtitle }) {
  const spec = config.endcaps.opening.theater;
  const { width, height } = size;
  const ms = (sec) => Math.round(sec * 1000);
  const openAt = Math.min(spec.openAt, duration);
  const openEnd = Math.min(duration, openAt + spec.openSec);
  const colors = spec.colors;
  const cw = width * 0.52;
  const folds = spec.folds;
  const left = curtainDrawings({ x0: 0, cw, height, folds, colors })
    .map((d) => ({ ...d, move: [0, 0, -Math.ceil(cw + 2), 0, ms(openAt), ms(openEnd)], layer: 3 }));
  const right = curtainDrawings({ x0: width - cw, cw, height, folds, colors })
    .map((d) => ({ ...d, move: [0, 0, Math.ceil(cw + 2), 0, ms(openAt), ms(openEnd)], layer: 3 }));
  const fadeOut = ms(Math.min(spec.valanceFadeOut, Math.max(0, duration - openEnd)));
  const valance = valanceDrawings({ width, height, colors, scallops: spec.scallops })
    .map((d) => ({ ...d, layer: 5, fade: [0, fadeOut] }));
  const titleEnd = Math.round(Math.max(0.2, openAt - 0.05) * 1000) / 1000;
  // スポットライトはぼかした楕円を 2 重に重ね、中心ほど明るくする。
  const spot = [
    { color: colors.spot, opacity: 0.16, path: ellipse(width / 2, height * 0.52, width * 0.34, height * 0.28), blur: 40 },
    { color: colors.spot, opacity: 0.2, path: ellipse(width / 2, height * 0.52, width * 0.24, height * 0.19), blur: 50 },
  ].map((d) => ({ ...d, layer: 4, fade: [ms(0.4), ms(0.35)] }));
  const font = config.endcaps.opening.font;
  const titleStyle = { enabled: true, align: 'center', size: spec.titleSize, color: colors.title, font,
    outlines: [{ width: 4, color: colors.titleOutline }, { width: 10, color: '000000' }] };
  const subStyle = { ...titleStyle, size: spec.titleSize * 0.5, outlines: [{ width: 3, color: colors.titleOutline }, { width: 7, color: '000000' }] };
  const titleEls = titleLineElements({ spec, title, titleStyle, width, height, duration: titleEnd })
    ?? [makeTextElement({ name: 'opening-title', text: title, style: titleStyle, width, height, duration: titleEnd,
      overrides: { marginV: 0, marginH: Math.round(width * 0.14) } })];
  const subEl = subtitle ? makeTextElement({ name: 'opening-subtitle', text: subtitle, style: { ...subStyle, align: 'bottom-center' },
    width, height, duration: titleEnd, overrides: { marginV: Math.round(height * 0.2), marginH: Math.round(width * 0.14) } }) : null;
  const timed = (el) => (el ? { ...el, start: 0, end: titleEnd, fade: [ms(0.35), ms(0.3)], layer: el.layer ?? 6,
    drawings: el.drawings?.map((d) => ({ ...d, fade: d.fade ?? [ms(0.35), ms(0.3)] })) } : null);
  return [
    { name: 'theater-curtain', text: '', drawings: [...left, ...right], drawingRect: { x: 0, y: 0, width, height }, duration },
    { name: 'theater-spot', text: '', drawings: spot, drawingRect: { x: width * 0.17, y: height * 0.26, width: width * 0.66, height: height * 0.52 },
      start: 0, end: titleEnd, duration: titleEnd },
    { name: 'theater-valance', text: '', drawings: valance, drawingRect: { x: 0, y: 0, width, height: height * 0.16 }, duration },
    ...titleEls.map(timed),
    timed(subEl),
  ].filter(Boolean).map((el) => ({ ...el, size: el.size ?? fontSize(spec.titleSize, height) }));
}

/**
 * lineSizes / lineColors があるとき、題名を行ごとの要素にして、スポットライトの中心（高さ 0.52）を中心に縦に積む。
 * 縁取りは行の大きさに比例して太くする（titleSize のときの 4 / 10px が基準）。
 */
function titleLineElements({ spec, title, titleStyle, width, height, duration }) {
  if (!spec.lineSizes?.length && !spec.lineColors?.length && !spec.lineStyles?.length) return null;
  const lines = String(title || '').split(/\r?\n|\\N/).filter((line) => line.trim());
  if (!lines.length) return [];
  const pick = (list, i, fallback) => (list?.length ? list[Math.min(i, list.length - 1)] : fallback);
  const sizes = lines.map((_, i) => pick(spec.lineSizes, i, spec.titleSize));
  const gap = 0.18;
  const styles = lines.map((_, i) => titleLineStyle(spec, i));
  // プレートは文字より上下に広いので、その分だけ行の高さを取る。
  const boxH = (i) => sizes[i] * height * (styles[i] === 'plate' ? 1.5 : 1);
  const total = sizes.reduce((sum, s, i) => sum + boxH(i) + (i ? s * height * gap : 0), 0);
  let y = height * 0.52 - total / 2;
  const block = { x: width, y, width: 0, height: total };
  const out = lines.flatMap((text, i) => {
    const fs = sizes[i] * height;
    if (i) y += fs * gap;
    const k = sizes[i] / spec.titleSize;
    const style = { ...titleStyle, size: sizes[i], color: pick(spec.lineColors, i, titleStyle.color),
      outlines: titleStyle.outlines.map((o) => ({ ...o, width: Math.round(o.width * k) })) };
    const el = makeTextElement({ name: 'opening-title', text, style, width, height, duration, overrides: { marginV: 0, marginH: 0 } });
    el.align = 'center';
    el.textPos = { x: width / 2, y: y + boxH(i) / 2 };
    y += boxH(i);
    if (styles[i] === 'gold' || !block.width) {
      // 星は主役（gold）の行のまわり。無ければ最初の行。
      const w = estimateLineWidth(text, fs, spec);
      Object.assign(block, { x: width / 2 - w / 2, y: el.textPos.y - fs / 2, width: w, height: fs });
    }
    return decoratedLineElements({ base: el, styleName: styles[i], fs, width, spec });
  });
  const sparkles = sparkleDrawings({ block, count: spec.sparkles ?? 0, duration, seedSize: block.height * 0.22 });
  if (sparkles.length) {
    out.push({ name: 'opening-sparkles', text: '', drawings: sparkles, drawingRect: { x: block.x, y: block.y, width: block.width, height: block.height } });
  }
  return out;
}

/**
 * 開演の音。SE の一覧（{ file, at, volume }）を時刻をずらして無音の上に重ね、最後の fadeOut 秒で絞る。
 * 見つからない SE は飛ばす（警告は optionalAsset が出す）。audioIndex は最初の音声入力の番号。
 */
export function theaterAudioGraph({ config, duration, audioIndex, extraSe = [] }) {
  const spec = config.endcaps.opening.theater;
  return seMixAudioGraph({ se: spec.se, fadeOut: spec.audioFadeOut, duration, audioIndex, extraSe, label: '開演の SE' });
}

/**
 * SE の一覧（{ file, at, volume }）を時刻をずらして無音の上に重ね、最後の fadeOut 秒で絞る音声グラフ。
 * 開演の OP と生存時間のエンドカード（endcaps.survival.se）が使う。見つからない SE は飛ばす。
 */
export function seMixAudioGraph({ se, fadeOut: fadeOutSec = 0, duration, audioIndex, extraSe = [], label = 'SE' }) {
  const ses = [...(se || []), ...extraSe]
    .map((item) => ({ ...item, path: item.file ? optionalAsset(item.file, label) : null }))
    .filter((se) => se.path);
  const inputs = ['-f', 'lavfi', '-t', String(duration), '-i', 'anullsrc=r=44100:cl=stereo',
    ...ses.flatMap((se) => ['-i', se.path])];
  const fmt = 'aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo';
  const parts = [`[${audioIndex}:a]${fmt}[tb]`];
  ses.forEach((se, i) => {
    if (se.fadeOut > 0) {
      parts.push(`[${audioIndex + 1 + i}:a]${seAudioFilters(se)}[ts${i}]`);
      return;
    }
    const delay = Math.max(0, Math.round(Number(se.at || 0) * 1000));
    parts.push(`[${audioIndex + 1 + i}:a]${fmt},volume=${Number(se.volume ?? 1)},adelay=${delay}|${delay}[ts${i}]`);
  });
  const refs = ['[tb]', ...ses.map((_, i) => `[ts${i}]`)].join('');
  const fadeOut = Math.min(Number(fadeOutSec ?? 0), duration);
  const tail = fadeOut > 0 ? `,afade=t=out:st=${(duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}` : '';
  parts.push(`${refs}amix=inputs=${1 + ses.length}:duration=first:dropout_transition=0:normalize=0,atrim=0:${duration}${tail},apad,atrim=0:${duration}[a]`);
  return { inputs, filter: parts.join(';'), ses: ses.map(({ file, at, volume }) => ({ file, at, volume })) };
}

// 最初のクリップの先頭フレームを duration 秒の静止画にする（幕が開いた先に本編の 1 枚目が見える）。
export function firstFrameBackgroundFilter({ size, duration }) {
  return [
    'trim=end_frame=1',
    'setpts=PTS-STARTPTS',
    `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease`,
    `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`,
    'setsar=1',
    `tpad=stop_mode=clone:stop_duration=${duration}`,
    `fps=${size.fps}`,
    `trim=duration=${duration}`,
  ].join(',');
}
