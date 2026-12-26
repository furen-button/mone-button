// クリップごとの編集（config.edits の JSON）。テロップの追加・セリフの演出の選択・映像の加工・効果音をまとめて持つ。
//
// 編集は長さを変えない（止め絵や早回しは入れない）ので、クリップの尺・音声の連結・概要欄の時刻はそのまま。
// クリップの正本（public/data）も変えない。確認ページ（scripts/clip-edits）と描画がこのファイルを共有する。
//
//   { "<base>": {
//       "note": "編集のねらい",
//       "serif": [{ "in": "zoom", "out": null } | { "shake": "echo" } | null, ...],   // 表示区間の順。null は自動
//                                                              // { "big": "slam" } は画面全体を使う出し方（big-text.js の BIG_STYLES）。subs でも使え、in / out / shake より優先
//       "serifAt": { "start": 14.7, "end": 18.8 },                                    // 時刻の無いセリフを出す区間
//       "subs":  [{ "start": 1.2, "end": 2.4, "text": "…", "style": "sub", "in": "pop", "out": null }],   // "check": true は聞き取りに自信が無い印
//       "fx":    [{ "type": "slam", "from": 2.0, "to": 3.5, "x": 0.8, "y": 0.6, "scale": 1.8 }],
//       "se":    [{ "file": "和太鼓でドン.mp3", "at": 2.0, "volume": 0.4 }] } }
import fs from 'node:fs';
import path from 'node:path';
import { BIG_STYLES, bigElement } from './big-text.js';
import { MOTION_EFFECTS, noise } from './motion.js';
import { SHAKE_STYLES } from './shake.js';

export const SE_DIR = 'assets/create-video/se';

// 映像の加工。zoom は寄りの既定の倍率、sec は既定の長さ（秒）、se は一緒に付ける効果音の案。
export const FX_TYPES = {
  face: { label: '顔アップ', zoom: 2, sec: 1.5, se: 'パッ.mp3', about: 'カットで顔に寄る' },
  push: { label: 'じわ寄り', zoom: 1.7, sec: 3, se: null, about: 'ゆっくり顔へ寄っていく' },
  slam: { label: 'ドン寄り', zoom: 2, sec: 1.8, se: '和太鼓でドン.mp3', about: '白く光って一気に寄り、画面が揺れる' },
  steps: { label: '3 段寄り', zoom: 2.4, sec: 1.8, se: '和太鼓でカカッ.mp3', about: 'カッ・カッ・カッと 3 回寄る' },
  shake: { label: '画面揺れ', zoom: 1.08, sec: 0.8, se: null, about: '画面全体が揺れる' },
  lines: { label: '集中線', zoom: 1.35, sec: 1.4, se: '和太鼓でドドン.mp3', about: '顔のまわりに集中線' },
  cutin: { label: '顔カットイン', zoom: 2, sec: 2, se: 'ニュッ1.mp3', about: '画面の横から顔の枠が滑り込む' },
  mono: { label: '白黒', zoom: 1.6, sec: 1.8, se: 'チーン1.mp3', about: '白黒にして顔へゆっくり寄る' },
  cinema: { label: '映画風', zoom: 1.35, sec: 4, se: '心臓の鼓動1.mp3', about: '上下の黒帯・くすんだ色・ゆっくり寄る' },
  cctv: { label: '監視カメラ', zoom: 1.5, sec: 3, se: 'ピコッ.mp3', about: '機関に見られている風の緑の映像' },
  glitch: { label: '映像の乱れ', zoom: 1, sec: 0.7, se: 'パパッ.mp3', about: '色がずれて映像が乱れる' },
  spot: { label: 'スポット', zoom: 1.3, sec: 2, se: 'ピアノの単音.mp3', about: '顔のまわり以外を暗くする' },
  fill: { label: '背景を埋める', zoom: 1, sec: 60, se: null, about: '縦の配信の左右の黒い所を、ぼかした映像で埋める' },
  flash: { label: 'フラッシュ', zoom: 1, sec: 0.35, se: 'ひらめく1.mp3', about: '画面が一瞬白く光る' },
};
export const SUB_STYLES = {
  sub: { label: '地のセリフ', size: 0.074, color: 'FFFFFF', outlines: [{ width: 7, color: '6B3FA0' }] },
  main: { label: '決めゼリフ', size: 0.15, color: 'FF4FA0', outlines: [{ width: 9, color: 'FFFFFF' }, { width: 4, color: '6B3FA0' }] },
  mind: { label: '心の声', size: 0.066, color: 'E9D8FF', outlines: [{ width: 6, color: '2B1B45' }] },
  tsukkomi: { label: '編集のツッコミ', size: 0.07, color: 'FFE94A', outlines: [{ width: 8, color: '1C1C28' }], align: 'top' },
};

const MAX_ZOOM = 3;
const n = (value, digits = 4) => String(Number(value.toFixed(digits)));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cache = new Map();

export function readEdits(file, root) {
  if (!file) {
    return null;
  }
  const full = path.resolve(root, file);
  const mtime = fs.statSync(full).mtimeMs;
  if (cache.get(full)?.mtime !== mtime) {
    const edits = JSON.parse(fs.readFileSync(full, 'utf8'));
    for (const [base, edit] of Object.entries(edits)) {
      const errors = editErrors(edit);
      if (errors.length) {
        throw new Error(`${file} の ${base}: ${errors.join(' / ')}`);
      }
    }
    cache.set(full, { mtime, edits });
  }
  return cache.get(full).edits;
}

const isTime = (v) => Number.isFinite(v) && v >= 0 && v < 600;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 1 クリップ分の編集の間違い（日本語の説明の配列）。確認ページの保存と描画の両方で使う。 */
export function editErrors(edit) {
  if (!isObject(edit)) {
    return ['編集はオブジェクトで指定してください'];
  }
  const errors = [];
  const list = (key) => {
    if (edit[key] !== undefined && !Array.isArray(edit[key])) {
      errors.push(`${key} は配列にしてください`);
      return [];
    }
    return edit[key] ?? [];
  };
  const motion = (where, item) => {
    for (const side of ['in', 'out']) {
      if (item[side] != null && !MOTION_EFFECTS.includes(item[side])) {
        errors.push(`${where} の ${side} が不明です: ${item[side]}`);
      }
    }
    if (item.shake != null && !Object.hasOwn(SHAKE_STYLES, item.shake)) {
      errors.push(`${where} の shake が不明です: ${item.shake}`);
    }
    if (item.big != null && !Object.hasOwn(BIG_STYLES, item.big)) {
      errors.push(`${where} の big が不明です: ${item.big}`);
    }
  };
  if (edit.note !== undefined && typeof edit.note !== 'string') {
    errors.push('note は文字列にしてください');
  }
  if (edit.serifAt !== undefined && !(isObject(edit.serifAt) && isTime(edit.serifAt.start) && isTime(edit.serifAt.end) && edit.serifAt.end > edit.serifAt.start)) {
    errors.push('serifAt は start < end で指定してください');
  }
  list('serif').forEach((item, i) => {
    if (item !== null) {
      isObject(item) ? motion(`serif[${i}]`, item) : errors.push(`serif[${i}] が不正です`);
    }
  });
  list('subs').forEach((item, i) => {
    if (!isObject(item) || !isTime(item.start) || !isTime(item.end) || item.end <= item.start
      || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 200) {
      errors.push(`subs[${i}] は start < end と本文が必要です`);
      return;
    }
    if (item.style !== undefined && !Object.hasOwn(SUB_STYLES, item.style)) {
      errors.push(`subs[${i}] の style が不明です: ${item.style}`);
    }
    motion(`subs[${i}]`, item);
  });
  list('fx').forEach((item, i) => {
    if (!isObject(item) || !Object.hasOwn(FX_TYPES, item.type) || !isTime(item.from) || !isTime(item.to) || item.to <= item.from) {
      errors.push(`fx[${i}] は type と from < to が必要です`);
      return;
    }
    for (const key of ['x', 'y']) {
      if (item[key] !== undefined && !(item[key] >= 0 && item[key] <= 1)) {
        errors.push(`fx[${i}] の ${key} は 0〜1 にしてください`);
      }
    }
    if (item.scale !== undefined && !(item.scale >= 1 && item.scale <= MAX_ZOOM)) {
      errors.push(`fx[${i}] の scale は 1〜${MAX_ZOOM} にしてください`);
    }
  });
  list('se').forEach((item, i) => {
    // 置き場所の外のファイルを読ませない。
    if (!isObject(item) || typeof item.file !== 'string' || !/^[^/\\:]+\.(mp3|wav|m4a|ogg)$/u.test(item.file) || !isTime(item.at)
      || (item.volume !== undefined && !(item.volume >= 0 && item.volume <= 2))) {
      errors.push(`se[${i}] は ${SE_DIR} のファイル名・at・volume（0〜2）で指定してください`);
    }
  });
  return errors;
}

export const fxZoom = (fx) => fx.scale ?? FX_TYPES[fx.type].zoom;

/** 寄りの中心を、切り出しが画面からはみ出さない範囲に収める（0〜1）。 */
export function clampCenter(fx, zoom) {
  const half = 0.5 / zoom;
  return { x: clamp(fx.x ?? 0.5, half, 1 - half), y: clamp(fx.y ?? 0.5, half, 1 - half) };
}

// ---- セリフとテロップ ----

const entrance = (item) => (item.shake ? { shake: { style: item.shake }, motion: null, popIn: undefined, tags: undefined }
  : { shake: undefined, popIn: undefined, tags: undefined, motion: item.in || item.out ? { in: item.in ?? null, out: item.out ?? null } : null });

/** buildClipElements の結果に編集を当てる。makeText は config.js の makeTextElement（循環参照を避けて受け取る）。 */
export function applyEditElements(elements, edit, { makeText, serifStyle, size, duration }) {
  if (!edit) {
    return elements;
  }
  let cue = -1;
  const out = elements.map((el) => {
    if (el.name !== 'serif') {
      return el;
    }
    cue += 1;
    const pick = edit.serif?.[cue];
    const at = edit.serifAt && el.start === undefined ? edit.serifAt : null;
    const placed = { ...el, ...(at ? { start: at.start, end: Math.min(at.end, duration), duration: at.end - at.start } : {}) };
    return pick?.big ? bigElement(placed, { style: pick.big, text: el.text, ...size }) : { ...placed, ...(pick ? entrance(pick) : {}) };
  });
  for (const drawing of fxDrawings(edit.fx, size, duration)) {
    out.push(drawing);
  }
  for (const sub of edit.subs ?? []) {
    const start = clamp(sub.start, 0, duration);
    const end = clamp(sub.end, 0, duration);
    if (end - start < 0.05) {
      continue;
    }
    const { label, align, ...look } = SUB_STYLES[sub.style ?? 'sub'];
    const top = align === 'top';
    const el = makeText({
      name: 'sub', text: sub.text, width: size.width, height: size.height, duration: end - start,
      style: { ...serifStyle, ...look, minSize: 0.04, maxHeight: 0.3, align: top ? 'top-center' : 'bottom-center',
        marginV: top ? 0.1 : 0.05, emphasis: serifStyle.emphasis, fade: [60, 60], shadow: 2 },
      overrides: { layer: 6, start, end, ...entrance(sub) },
    });
    if (el) {
      out.push(sub.big ? bigElement(el, { style: sub.big, text: sub.text, ...size }) : el);
    }
  }
  return out;
}

const box = (x1, y1, x2, y2) => `m ${n(x1, 1)} ${n(y1, 1)} l ${n(x2, 1)} ${n(y1, 1)} l ${n(x2, 1)} ${n(y2, 1)} l ${n(x1, 1)} ${n(y2, 1)}`;

// 寄った後の画面での顔の位置（px）。集中線の中心に使う。
function focusOnScreen(fx, size) {
  const zoom = fxZoom(fx);
  const c = clampCenter(fx, zoom);
  return { x: (((fx.x ?? 0.5) - c.x) * zoom + 0.5) * size.width, y: (((fx.y ?? 0.5) - c.y) * zoom + 0.5) * size.height };
}

/** 加工のうち ASS の図形で描く分（フラッシュ・黒帯・集中線・監視カメラの枠）。テロップより下に置く。 */
export function fxDrawings(list, size, duration) {
  const { width: w, height: h } = size;
  const drawings = [];
  const texts = [];
  for (const fx of list ?? []) {
    const from = clamp(fx.from, 0, duration);
    const to = clamp(fx.to, 0, duration);
    if (to - from < 0.03) {
      continue;
    }
    const add = (path_, color, opacity, extra = {}) => drawings.push({ path: path_, color, opacity, start: from, end: to, layer: 3, ...extra });
    if (fx.type === 'slam' || fx.type === 'flash') {
      const end = Math.min(to, from + (fx.type === 'flash' ? 0.35 : 0.2));
      add(box(0, 0, w, h), 'FFFFFF', 0.8, { end, fade: [0, Math.round((end - from) * 1000)] });
    }
    if (fx.type === 'cinema') {
      const bar = Math.round(h * 0.12);
      for (const [y, off] of [[0, -bar], [h - bar, bar]]) {
        add(box(0, y, w, y + bar), '000000', 1, { move: [0, off, 0, 0, 0, 350] });
      }
    }
    if (fx.type === 'lines') {
      const c = focusOnScreen(fx, size);
      const reach = Math.hypot(w, h);
      for (let t = from, k = 0; t < to - 1e-6; t += 0.1, k++) {
        const parts = [];
        for (let i = 0; i < 64; i++) {
          const a = ((i + noise(k, i, 1) * 0.8) / 64) * Math.PI * 2;
          const thick = 0.006 + noise(k, i, 2) * 0.022;
          const inner = h * (0.44 + noise(k, i, 3) * 0.2);
          const p = (angle, r) => `${n(c.x + Math.cos(angle) * r * 1.25, 0)} ${n(c.y + Math.sin(angle) * r, 0)}`;
          parts.push(`m ${p(a, inner)} l ${p(a - thick, reach)} l ${p(a + thick, reach)}`);
        }
        add(parts.join(' '), 'FFFFFF', 0.85, { start: t, end: Math.min(to, t + 0.1) });
      }
    }
    if (fx.type === 'cctv') {
      const lines = [];
      for (let y = 0; y < h; y += 6) {
        lines.push(box(0, y, w, y + 2));
      }
      add(lines.join(' '), '000000', 0.28);
      const m = Math.round(h * 0.11);
      const len = Math.round(h * 0.09);
      const t = Math.max(3, Math.round(h * 0.005));
      const corners = [];
      for (const [x, dx] of [[m, 1], [w - m, -1]]) {
        for (const [y, dy] of [[m, 1], [h - m, -1]]) {
          corners.push(box(Math.min(x, x + dx * len), Math.min(y, y + dy * t), Math.max(x, x + dx * len), Math.max(y, y + dy * t)),
            box(Math.min(x, x + dx * t), Math.min(y, y + dy * len), Math.max(x, x + dx * t), Math.max(y, y + dy * len)));
        }
      }
      add(corners.join(' '), 'E8FFE8', 0.9);
      const common = { name: 'fx', start: from, end: to, duration: to - from, layer: 4, size: Math.round(h * 0.042), color: 'E8FFE8',
        outline: 2, outlineColor: '0A1A0A', shadow: 0, box: { enabled: false }, marginH: 0, marginV: 0, font: 'Hiragino Sans W6' };
      texts.push({ ...common, text: '対象を確認中', align: 'top-left', textPos: { x: m + h * 0.05, y: m + h * 0.02 } });
      for (let s = from; s < to - 1e-6; s += 1) {
        texts.push({ ...common, text: '● REC', color: 'FF4040', align: 'top-right', textPos: { x: w - m - h * 0.02, y: m + h * 0.02 }, start: s, end: Math.min(to, s + 0.6) });
      }
    }
  }
  return [...(drawings.length ? [{ name: 'fx', drawings }] : []), ...texts];
}

// ---- 映像のフィルタ ----

const between = (fx) => `between(t,${n(fx.from)},${n(fx.to)})`;

// 時刻 t での倍率の式。区間の外は 1。
function zoomExpr(fx) {
  const z = fxZoom(fx);
  const t = `(t-${n(fx.from)})`;
  const p = `clip(${t}/${n(fx.to - fx.from)},0,1)`;
  switch (fx.type) {
    case 'push': case 'mono': case 'cinema':
      // 白黒と映画風は半分寄った所から始める。
      return `(${n(fx.type === 'push' ? 1 : 1 + (z - 1) * 0.5)}+${n(fx.type === 'push' ? z - 1 : (z - 1) * 0.5)}*${p}*${p}*(3-2*${p}))`;
    case 'slam':
      // 行き過ぎてから落ち着く。
      return `(${n(z)}+${n(Math.min(0.35, z * 0.16))}*exp(-${t}*9))`;
    case 'steps': {
      const step = Math.min(0.4, (fx.to - fx.from) / 4);
      return `if(lt(${t},${n(step)}),${n(1 + (z - 1) * 0.33)},if(lt(${t},${n(step * 2)}),${n(1 + (z - 1) * 0.66)},${n(z)}))`;
    }
    default:
      return n(z);
  }
}

const ZOOMING = new Set(['face', 'push', 'slam', 'steps', 'shake', 'lines', 'mono', 'cinema', 'cctv', 'spot']);
const SHAKING = { slam: 26, shake: 16, lines: 7, glitch: 0 };

/** 寄りと画面揺れを 1 本の libplacebo の切り出しにまとめる。無ければ null。 */
export function zoomFilter(list, size) {
  const items = (list ?? []).filter((fx) => ZOOMING.has(fx.type));
  if (items.length === 0) {
    return null;
  }
  const { width: w, height: h } = size;
  const pick = (value, rest) => items.reduceRight((tail, fx) => `if(${between(fx)},${value(fx)},${tail})`, rest);
  const z = pick(zoomExpr, '1');
  const axis = (key, full) => {
    const center = pick((fx) => n(fx[key] ?? 0.5), '0.5');
    const shake = items.filter((fx) => SHAKING[fx.type]).map((fx) => {
      const t = `(t-${n(fx.from)})`;
      const decay = fx.type === 'slam' ? `*exp(-${t}*6)` : '';
      const wave = key === 'x' ? `(sin(${t}*83)+0.6*sin(${t}*131))` : `(cos(${t}*97)+0.6*sin(${t}*149))`;
      return `+if(${between(fx)},${n(SHAKING[fx.type] * (h / 1080) * (key === 'x' ? 1 : 0.7))}*${wave}${decay},0)`;
    }).join('');
    return `clip(${center}*${full}-${full}/(2*${z})${shake},0,${full}-${full}/${z})`;
  };
  return [`libplacebo=w=${w}:h=${h}`, `crop_x='${axis('x', w)}'`, `crop_y='${axis('y', h)}'`, `crop_w='${w}/${z}'`, `crop_h='${h}/${z}'`,
    'upscaler=ewa_lanczossharp', 'format=yuv420p', 'dithering=none'].join(':');
}

// 顔の枠を画面の横から滑り込ませる。枠の中身は寄る前の画面から取る。
function cutinFilter(fx, size, index) {
  const { width: w, height: h } = size;
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  const ph = even(h * 0.62);
  const pw = even(ph * 0.86);
  const cropH = Math.min(h, h * 0.62 / fxZoom(fx));
  const cropW = cropH * pw / ph;
  const cx = even(clamp((fx.x ?? 0.5) * w - cropW / 2, 0, w - cropW));
  const cy = even(clamp((fx.y ?? 0.5) * h - cropH / 2, 0, h - cropH));
  const border = 10;
  const full = pw + border * 2;
  // 顔が右にいれば左から出す（元の顔と並べる）。
  const right = (fx.x ?? 0.5) < 0.5;
  const rest = right ? w - full - w * 0.04 : w * 0.04;
  const off = right ? w : -full;
  const t = `clip((t-${n(fx.from)})/0.22,0,1)`;
  const back = `clip((${n(fx.to)}-t)/0.18,0,1)`;
  const x = `${n(off, 0)}+(${n(rest - off, 0)})*(1-pow(1-${t},3))*${back}`;
  const y = Math.round(h * 0.12);
  const [a, b, c] = ['a', 'b', 'c'].map((s) => `edcut${index}${s}`);
  return `split=2[${a}][${b}];[${b}]crop=${even(cropW)}:${even(cropH)}:${cx}:${cy},scale=${pw}:${ph}:flags=lanczos,`
    + `pad=${full}:${ph + border * 2}:${border}:${border}:color=0xFF4FA0,setsar=1[${c}];`
    + `[${a}][${c}]overlay=x='${x}':y=${y}:enable='${between(fx)}'`;
}

// 縦の配信（出力の中央に 9:16 で入っている）の左右を、同じ映像を広げてぼかしたもので埋める。
function fillFilter(fx, size, index) {
  const { width: w, height: h } = size;
  const pw = Math.round(h * 9 / 16 / 2) * 2;
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((s) => `edfil${index}${s}`);
  // ぼかしは小さくしてから掛ける（速く、よくぼける）。
  return `split=3[${a}][${b}][${c}];[${b}]crop=${pw}:${Math.round(pw * h / w / 2) * 2}:(iw-ow)/2:ih*0.3,scale=${Math.round(w / 8 / 2) * 2}:${Math.round(h / 8 / 2) * 2},`
    + `gblur=sigma=7,eq=brightness=-0.12:saturation=1.15,scale=${w}:${h}:flags=bicubic,setsar=1[${b}g];`
    + `[${c}]crop=${pw}:${h}:(iw-ow)/2:0[${c}p];[${b}g][${c}p]overlay=x=(W-w)/2:y=0[${d}];`
    + `[${a}][${d}]overlay=0:0:enable='${between(fx)}'`;
}

function gradeFilters(fx, size) {
  const on = `:enable='${between(fx)}'`;
  switch (fx.type) {
    case 'mono':
      return [`hue=s=0${on}`, `eq=contrast=1.15${on}`];
    case 'cinema':
      return [`eq=saturation=0.6:contrast=1.12:brightness=-0.04${on}`];
    case 'cctv':
      return [`hue=s=0${on}`, `colorbalance=rm=-0.18:gm=0.12:bm=-0.12${on}`, `noise=alls=16:allf=t${on}`];
    case 'glitch':
      // 色のずれを 2 段で入れ替えて、映像が跳ねているように見せる。
      return [`chromashift=cbh=18:crh=-18:edge=smear:enable='${between(fx)}*lt(mod(t,0.13),0.07)'`,
        `chromashift=cbh=-28:crh=24:cbv=6:edge=smear:enable='${between(fx)}*gte(mod(t,0.13),0.07)'`, `noise=alls=30:allf=t${on}`];
    case 'spot': {
      const c = focusOnScreen(fx, size);
      return [`vignette=angle=1.15:x0=${n(clamp(c.x, 0, size.width), 0)}:y0=${n(clamp(c.y, 0, size.height), 0)}${on}`];
    }
    default:
      return [];
  }
}

/** 映像の加工のフィルタ列（入出力 1 本ずつ）。補正（Anime4K）の後・テロップの前に入れる。無ければ空文字。 */
export function editVideoFilter(edit, size, { zoomAvailable = true } = {}) {
  const fx = edit?.fx ?? [];
  const filters = [
    ...fx.filter((item) => item.type === 'fill').map((item, i) => fillFilter(item, size, i)),
    ...fx.filter((item) => item.type === 'cutin').map((item, i) => cutinFilter(item, size, i)),
    ...(zoomAvailable ? [zoomFilter(fx, size)] : []),
    ...fx.flatMap((item) => gradeFilters(item, size)),
  ].filter(Boolean);
  return filters.length ? [...filters, 'format=yuv420p', 'setsar=1'].join(',') : '';
}

/** 効果音（transitionAudioGraph の effects の形）。ファイルが無いものは飛ばして知らせる。 */
export function editSes(edit, root, duration, log = console.warn) {
  return (edit?.se ?? []).flatMap((se) => {
    const file = path.join(root, SE_DIR, se.file);
    if (!fs.existsSync(file)) {
      log(`⚠️ 効果音がありません: ${SE_DIR}/${se.file}`);
      return [];
    }
    return se.at < duration ? [{ file, at: se.at, volume: se.volume ?? 0.35, fadeOut: se.fadeOut ?? null }] : [];
  });
}
