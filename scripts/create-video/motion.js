// セリフのテロップの登場・退場（telops.serif.motion）。
//
// 動きの元は create-video-parts（ugoku）の「字幕演出」。あちらは 1 件ずつブラウザで書き出す道具なので、
// 「進み具合 p（0 = 消えている, 1 = 出きった）→ 見た目」の考え方と数値だけを ASS へ移した。退場は p を 1 → 0 に戻す。
// どの演出もテロップ全体で 1 つの p を使い、1/30 秒ごとの Dialogue を並べて描く（揺れの shake.js と同じやり方）。

export const MOTION_EFFECTS = ['spread', 'slant', 'zoom', 'wipe', 'glitch', 'blocks', 'pop', 'drop'];

// 演出ごとの長さ（秒）。
const SECONDS = { spread: 0.35, slant: 0.3, zoom: 0.25, wipe: 0.4, glitch: 0.45, blocks: 0.45, pop: 0.27, drop: 0.4 };
const STEP = 1 / 30;
// 表示が短いときに、登場・退場それぞれが使ってよい割合。残りは止まって読める時間にする。
const MAX_SHARE = 0.35;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (p) => 1 - (1 - p) ** 3;
const easeInOut = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - ((-2 * p + 2) ** 3) / 2);
const r1 = (x) => Math.round(x * 10) / 10;
const alphaTag = (opacity) => (opacity >= 1 ? '' : `\\alpha&H${Math.round((1 - clamp01(opacity)) * 255).toString(16).toUpperCase().padStart(2, '0')}&`);

// 0〜1 の決まった値（番号の組から決まる）。何度描いても同じ絵になる。
export function noise(...keys) {
  let h = 2166136261;
  for (const key of keys) {
    h = Math.imul(h ^ (Math.round(key) | 0), 16777619);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 0x100000000;
}

/**
 * 本文から登場・退場を選ぶ。rules を上から見て、match（正規表現）に当たった最初のものを使う。無ければ default。
 * 改行・空白・強調記号をまたいでも当たるように、それらを除いた本文で比べる。
 */
export function pickMotion(text, spec) {
  if (!spec?.enabled) {
    return null;
  }
  const plain = String(text || '').replace(/[\s{}]|\|[0-9A-Fa-f]{6}(?=\})/gu, '');
  const rule = (spec.rules || []).find((item) => new RegExp(item.match, 'u').test(plain)) ?? spec.default ?? {};
  if (!rule.in && !rule.out) {
    return null;
  }
  return { in: rule.in ?? null, out: rule.out ?? null };
}

const rectPath = (x1, y1, x2, y2) => `m ${r1(x1)} ${r1(y1)} l ${r1(x2)} ${r1(y1)} l ${r1(x2)} ${r1(y2)} l ${r1(x1)} ${r1(y2)}`;
const clipRect = (x1, y1, x2, y2) => `\\clip(${Math.round(x1)},${Math.round(y1)},${Math.round(x2)},${Math.round(y2)})`;

// p のときの見た目。layers は本文の複製（ずれ・追加タグ・色を替えた影）、shapes は塗りの図形。
function frameOf(effect, p, { rect, fs, frame, seed }) {
  const e = easeOut(p);
  switch (effect) {
    case 'spread':
      return { layers: [{ tags: `\\fsp${r1(-0.45 * fs * (1 - e))}${alphaTag(e)}` }] };
    case 'slant': {
      // 窓は動かさず、本文だけが下からせり上がる。
      const lean = fs * 0.25;
      const clip = `\\clip(m ${r1(rect.x1 + lean)} ${r1(rect.y1)} l ${r1(rect.x2 + lean)} ${r1(rect.y1)} l ${r1(rect.x2 - lean)} ${r1(rect.y2)} l ${r1(rect.x1 - lean)} ${r1(rect.y2)})`;
      return { layers: [{ dy: (1 - e) * (rect.y2 - rect.y1), tags: clip }] };
    }
    case 'zoom': {
      const scale = Math.round(100 * (1 + 1.2 * (1 - e)));
      return { layers: [{ tags: `\\fscx${scale}\\fscy${scale}${alphaTag(clamp01(p * 2.5))}` }] };
    }
    case 'wipe': {
      const x = rect.x1 + easeInOut(clamp01(p / 0.75)) * (rect.x2 - rect.x1);
      const half = (rect.y2 - rect.y1) / 2 * (1 - easeInOut(clamp01((p - 0.75) / 0.25)));
      const mid = (rect.y1 + rect.y2) / 2;
      const w = Math.max(3, fs * 0.05);
      return {
        layers: [{ tags: clipRect(rect.x1, rect.y1, x, rect.y2) }],
        shapes: half > 1 ? [{ path: rectPath(x - w / 2, mid - half, x + w / 2, mid + half), opacity: 1 }] : [],
      };
    }
    case 'pop': {
      // 小さい所から行き過ぎて、等倍に戻る。
      const scale = Math.round(100 * (p < 0.6 ? 0.4 + 0.8 * easeOut(p / 0.6) : 1.2 - 0.2 * easeInOut((p - 0.6) / 0.4)));
      return { layers: [{ tags: `\\fscx${scale}\\fscy${scale}${alphaTag(clamp01(p * 4))}` }] };
    }
    case 'drop': {
      // 上から落ちて、1 回だけ小さく跳ねる。
      const fall = p < 0.6 ? 1 - (p / 0.6) ** 2 : 0;
      const hop = p >= 0.6 ? Math.sin((p - 0.6) / 0.4 * Math.PI) * 0.12 : 0;
      return { layers: [{ dy: -(fall * 1.6 + hop) * fs, tags: alphaTag(clamp01(p * 3)) }] };
    }
    case 'glitch': {
      // 色のずれた複製が 20fps で跳ね、点滅しながら落ち着く。横に切れたコマも混ぜる。
      const step = Math.floor(frame / 1.5);
      const amp = (1 - p) * fs * 0.3;
      const jx = (noise(seed, step, 1) - 0.5) * 2 * amp;
      const jy = (noise(seed, step, 2) - 0.5) * 0.3 * amp;
      const on = noise(seed, step, 3) < 0.45 + p * 0.55;
      const layers = [
        { dx: jx - amp * 0.5, dy: jy, tint: 'FF2BD6', tags: alphaTag(on ? 0.85 : 0.35) },
        { dx: -jx + amp * 0.5, dy: -jy, tint: '2BFFE0', tags: alphaTag(on ? 0.85 : 0.35) },
      ];
      if (on) {
        if (noise(seed, step, 4) < 0.45) {
          const cut = rect.y1 + (0.3 + 0.4 * noise(seed, step, 5)) * (rect.y2 - rect.y1);
          layers.push({ dx: jx * 0.9, tags: clipRect(0, rect.y1, 9999, cut) }, { dx: -jx * 0.9, tags: clipRect(0, cut, 9999, rect.y2) });
        } else {
          layers.push({ dx: jx * 0.3 });
        }
      }
      return { layers };
    }
    case 'blocks': {
      // 格子のブロックがばらばらの順に、一瞬だけ色の四角になってから文字に替わる。
      const cell = Math.max(24, fs * 0.36);
      const rows = Math.max(1, Math.ceil((rect.y2 - rect.y1) / cell));
      const cols = Math.max(1, Math.ceil((rect.x2 - rect.x1) / cell));
      const text = [];
      const flash = [];
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const q = (p - noise(seed, row, col, 83) * 0.75) / 0.25;
          if (q <= 0) continue;
          const x = rect.x1 + col * cell;
          const y = rect.y1 + row * cell;
          (q < 0.5 ? flash : text).push(rectPath(x, y, x + cell, y + cell));
        }
      }
      return {
        layers: text.length ? [{ tags: `\\clip(${text.join(' ')})` }] : [],
        shapes: flash.length ? [{ path: flash.join(' '), opacity: 0.35 }] : [],
      };
    }
    default:
      throw new Error(`telops.serif.motion の演出は ${MOTION_EFFECTS.join(' / ')} のどれかにしてください: ${effect}`);
  }
}

/**
 * 表示区間を「登場のコマ・止まっている間・退場のコマ」に分ける。from / to は秒。
 * rect は縁取りまで含む本文の範囲、fs は文字の大きさ（px）。
 */
export function motionSteps({ from, to, motion, rect, fs }) {
  const total = Math.max(0, to - from);
  const lengthOf = (effect) => (effect ? Math.round(Math.min(SECONDS[effect] ?? 0.3, total * MAX_SHARE) / STEP) : 0);
  const inFrames = lengthOf(motion.in);
  const outFrames = lengthOf(motion.out);
  const seed = Math.round(from * 100) + 7;
  const holdFrom = from + inFrames * STEP;
  const holdTo = Math.max(holdFrom, to - outFrames * STEP);
  const steps = [];
  for (let i = 0; i < inFrames; i++) {
    steps.push({ from: from + i * STEP, to: from + (i + 1) * STEP, ...frameOf(motion.in, (i + 1) / (inFrames + 1), { rect, fs, frame: i, seed }) });
  }
  steps.push({ from: holdFrom, to: holdTo, hold: true, layers: [{}] });
  for (let i = 0; i < outFrames; i++) {
    steps.push({ from: holdTo + i * STEP, to: Math.min(to, holdTo + (i + 1) * STEP),
      ...frameOf(motion.out, 1 - (i + 1) / (outFrames + 1), { rect, fs, frame: i, seed: seed + 1 }) });
  }
  return steps;
}
