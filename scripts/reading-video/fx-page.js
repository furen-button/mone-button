// 朗読動画の演出の層（ブラウザ側）。index.js の fx.js が作る fx.html から読み込まれる。
//
// 1 ページに 1920x1080 のコマを TILE_COLS x TILE_ROWS 枚並べ、URL の ?first=<コマ番号> から順に
// render(t) で描く（t は出力の秒）。乱数はコマ番号から決まるので、同じ設定なら同じ絵になる。
// 設定は window.FX（時刻はすべて出力の秒に直してある）。
/* eslint-env browser */
const FX = window.FX;
const W = 1920;
const H = 1080;

const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
const smooth = (v) => {
  const x = clamp(v);
  return x * x * (3 - 2 * x);
};
// from〜to の間 1、前後 fade 秒で 0 へ
const env = (t, from, to, fade) => Math.min(smooth((t - from) / fade + 1), smooth((to - t) / fade + 1));
const envIn = (t, from, to, fade) => Math.min(smooth((t - from) / fade), smooth((to - t) / fade));
function keyframes(list, t) {
  if (!list.length) return 0;
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i += 1) {
    const [t1, v1] = list[i];
    const [t0, v0] = list[i - 1];
    if (t <= t1) return v0 + (v1 - v0) * ((t - t0) / (t1 - t0 || 1));
  }
  return list[list.length - 1][1];
}
// 決まった乱数（0〜1）
function rnd(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};
const FONT = 'Shippori';

// ---- 重ねる色 -------------------------------------------------------------
function drawWashes(ctx, t) {
  for (const w of FX.washes) {
    const a = env(t, w.from, w.to, w.fade) * w.alpha;
    if (a <= 0.002) continue;
    if (w.shape === 'solid') {
      ctx.fillStyle = rgba(w.color, a);
      ctx.fillRect(0, 0, W, H);
    } else if (w.shape === 'leak') {
      const k = a * (0.8 + 0.2 * Math.sin(t * 0.9));
      const g = ctx.createRadialGradient(1750, -120, 60, 1750, -120, 1500);
      g.addColorStop(0, rgba(w.color, k));
      g.addColorStop(0.45, rgba(w.color, k * 0.45));
      g.addColorStop(1, rgba(w.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (w.shape === 'vignette') {
      const g = ctx.createRadialGradient(W / 2, H / 2, 380, W / 2, H / 2, 1150);
      g.addColorStop(0, rgba(w.color, 0));
      g.addColorStop(1, rgba(w.color, a));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (w.shape === 'dusk') {
      const g = ctx.createLinearGradient(0, H, 0, 0);
      g.addColorStop(0, rgba(w.color, a));
      g.addColorStop(0.55, rgba('#7a5ad0', a * 0.35));
      g.addColorStop(1, rgba('#2a2870', a * 0.6));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }
}

// 「うま！」の弾けるきらめき
function drawSparkles(ctx, t) {
  for (const s of FX.sparkles) {
    const p = (t - s.at) / 1.1;
    if (p < 0 || p > 1) continue;
    for (let i = 0; i < 12; i += 1) {
      const ang = (i / 12) * Math.PI * 2 + rnd(i, 7) * 0.5;
      const r = 50 + 230 * Math.pow(p, 0.55) * (0.7 + 0.5 * rnd(i, 3));
      const x = s.x + Math.cos(ang) * r;
      const y = s.y + Math.sin(ang) * r;
      const size = (26 + 16 * rnd(i, 5)) * (1 - p * 0.6);
      star(ctx, x, y, size, rgba('#fff2b8', (1 - p) * 0.95));
    }
    // 中心の閃き
    const c = Math.max(0, 1 - p * 2.2);
    if (c > 0) star(ctx, s.x, s.y, 70 * (0.6 + p), rgba('#ffffff', c));
  }
}
function star(ctx, x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  for (let k = 0; k < 8; k += 1) {
    const r = k % 2 === 0 ? s : s * 0.22;
    const a = (k / 8) * Math.PI * 2 - Math.PI / 2;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// 赤いレンズフレア: 光源のにじみと放射の筋、画面の中心を通る線の上の光の輪
function drawFlares(ctx, t) {
  for (const f of FX.flares || []) {
    const a = envIn(t, f.from, f.to, 0.35);
    if (a <= 0) continue;
    const p = clamp((t - f.from) / (f.to - f.from));
    // 光源（f.x / f.y は画面の比。既定は右上）は少しだけ流れる
    const sx = (f.x ?? 0.9) * W + 120 * p * (f.x != null && f.x < 0.5 ? 1 : -1);
    const sy = (f.y ?? 0.23) * H + 20 * p;
    const flick = 0.9 + 0.1 * Math.sin(t * 23) * Math.sin(t * 7);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // 光源の芯と大きなにじみ
    let g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 640);
    g.addColorStop(0, rgba('#fff4ec', a * flick));
    g.addColorStop(0.06, rgba('#ff8a70', 0.9 * a));
    g.addColorStop(0.25, rgba(f.color, 0.42 * a));
    g.addColorStop(0.6, rgba(f.color, 0.12 * a));
    g.addColorStop(1, rgba(f.color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(sx - 640, sy - 640, 1280, 1280);
    // 中心を挟んで反対側へ並ぶ光の輪（ゴースト）
    const cx = W / 2;
    const cy = H / 2;
    const ghosts = [[0.35, 46, 0.4], [0.62, 90, 0.26], [1.15, 32, 0.5], [1.45, 150, 0.2], [1.8, 70, 0.32]];
    for (const [k, r, al] of ghosts) {
      const gx = sx + (cx - sx) * k;
      const gy = sy + (cy - sy) * k;
      g = ctx.createRadialGradient(gx, gy, r * 0.55, gx, gy, r);
      g.addColorStop(0, rgba(f.color, al * 0.35 * a));
      g.addColorStop(0.85, rgba(f.color, al * a));
      g.addColorStop(1, rgba(f.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
    // 光源から伸びる放射の筋
    ctx.translate(sx, sy);
    for (let i = 0; i < 10; i += 1) {
      ctx.rotate((Math.PI * 2) / 10 + 0.04 * Math.sin(t + i));
      const len = 380 + 220 * rnd(i, 21);
      g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, rgba('#ffe2d8', 0.55 * a));
      g.addColorStop(1, rgba(f.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, -1.5, len, 3);
    }
    ctx.restore();
  }
}

// 森の話の枯れ葉
function drawLeaves(ctx, t) {
  const L = FX.leaves;
  if (!L) return;
  const a = env(t, L.from, L.to, 2);
  if (a <= 0) return;
  const colors = ['#b5652a', '#c98a3a', '#8f4a22', '#d6a24a', '#a0552e'];
  for (let i = 0; i < 24; i += 1) {
    const period = 8 + rnd(i, 1) * 5;
    const ph = rnd(i, 2);
    const f = ((t - L.from) / period + ph) % 1;
    const x0 = rnd(i, 3) * (W + 300) - 150;
    const x = x0 + Math.sin((t + i) * (0.6 + rnd(i, 4) * 0.5)) * 70 + f * 140;
    const y = -80 + f * (H + 160);
    const size = 16 + rnd(i, 5) * 18;
    ctx.save();
    ctx.globalAlpha = a * (0.55 + 0.4 * rnd(i, 6));
    ctx.translate(x, y);
    ctx.rotate(t * (0.8 + rnd(i, 7)) + i);
    ctx.scale(1, 0.55 + 0.45 * Math.sin(t * (1.5 + rnd(i, 8)) + i));
    ctx.fillStyle = colors[i % colors.length];
    ctx.beginPath();
    ctx.moveTo(-size, 0);
    ctx.quadraticCurveTo(0, -size * 0.75, size, 0);
    ctx.quadraticCurveTo(0, size * 0.75, -size, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,25,10,.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-size * 1.15, 0);
    ctx.lineTo(size * 0.9, 0);
    ctx.stroke();
    ctx.restore();
  }
}

// 心音に合わせて周りが暗く脈打つ
function drawHeartbeat(ctx, t) {
  const hb = FX.heartbeat;
  if (!hb || t < hb.from - 0.5 || t > hb.to + 1) return;
  const base = envIn(t, hb.from, hb.to + 0.4, 0.8) * (0.35 + 0.5 * clamp((t - hb.from) / (hb.to - hb.from)));
  let pulse = 0;
  for (const b of hb.beats) {
    if (t >= b && t < b + 1) pulse = Math.max(pulse, Math.exp(-(t - b) / 0.2));
  }
  const a = base * (0.45 + 0.55 * pulse);
  if (a <= 0.002) return;
  const inner = 300 - 60 * pulse;
  const g = ctx.createRadialGradient(W / 2, H / 2, inner, W / 2, H / 2, 1100);
  g.addColorStop(0, 'rgba(30,0,6,0)');
  g.addColorStop(0.6, `rgba(40,0,8,${a * 0.6})`);
  g.addColorStop(1, `rgba(20,0,4,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// ト書きを画面に大きく
function drawCaptions(ctx, t) {
  for (const c of FX.captions) {
    const a = envIn(t, c.from, c.to, 0.5);
    if (a <= 0) continue;
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(10,8,26,0)');
    g.addColorStop(0.2, `rgba(10,8,26,${0.62 * a})`);
    g.addColorStop(0.8, `rgba(10,8,26,${0.62 * a})`);
    g.addColorStop(1, 'rgba(10,8,26,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 850, W, 150);
    ctx.save();
    ctx.font = `700 46px ${FONT}`;
    ctx.letterSpacing = '0.14em';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(238,230,255,${a})`;
    ctx.shadowColor = 'rgba(0,0,0,.8)';
    ctx.shadowBlur = 8;
    ctx.fillText(`（${c.text}）`, W / 2 + (1 - a) * 20, 926);
    ctx.restore();
  }
}

// 序: 黒地に日付を 1 字ずつ打って開く
function drawIntro(ctx, t) {
  const I = FX.intro;
  if (!I || t > I.to) return;
  const bg = 1 - smooth((t - (I.to - 2)) / 2);
  ctx.fillStyle = `rgba(0,0,0,${bg})`;
  ctx.fillRect(0, 0, W, H);
  const textA = 1 - smooth((t - (I.to - 2.8)) / 0.9);
  const [l1, l2] = I.lines;
  const chars = [...l1];
  const step = 0.17;
  const t0 = I.from + 0.6;
  const n = clamp(Math.floor((t - t0) / step) + 1, 0, chars.length);
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `800 108px ${FONT}`;
  ctx.letterSpacing = '0.12em';
  const full = ctx.measureText(l1).width;
  let x = W / 2 - full / 2;
  for (let i = 0; i < n; i += 1) {
    const ap = smooth((t - (t0 + i * step)) / 0.25);
    ctx.fillStyle = `rgba(246,240,255,${ap * textA})`;
    ctx.shadowColor = 'rgba(190,160,255,.55)';
    ctx.shadowBlur = 18;
    ctx.fillText(chars[i], x, 470 + (1 - ap) * 8);
    x += ctx.measureText(chars[i]).width;
  }
  // カーソル
  if (n < chars.length || (t - t0) % 0.8 < 0.4) {
    if (t >= I.from + 0.3) {
      ctx.fillStyle = `rgba(246,240,255,${0.8 * textA})`;
      ctx.fillRect(x + 6, 420, 6, 100);
    }
  }
  const a2 = smooth((t - (t0 + chars.length * step + 0.6)) / 0.9) * textA;
  ctx.font = `700 48px ${FONT}`;
  ctx.letterSpacing = '0.3em';
  ctx.textAlign = 'center';
  ctx.fillStyle = `rgba(214,200,240,${a2})`;
  ctx.shadowBlur = 0;
  ctx.fillText(l2, W / 2, 600);
  ctx.restore();
}

// ---- 暗転（告白） ---------------------------------------------------------
const textCanvas = document.createElement('canvas');
textCanvas.width = W;
textCanvas.height = 260;
const tctx = textCanvas.getContext('2d');

function blackoutAlpha(t) {
  const B = FX.blackout;
  if (!B) return 0;
  return clamp((t - B.from) / 0.12) * (1 - smooth((t - B.to) / 0.6));
}

function glitchAmount(t, frame) {
  const B = FX.blackout;
  let g = 0;
  for (const l of B.lines) {
    if (t >= l.at) g = Math.max(g, (l.glitch ?? 0.5) * Math.exp(-(t - l.at) / 0.22));
  }
  for (const [bt, s] of B.bursts) {
    if (t >= bt) g = Math.max(g, s * Math.exp(-(t - bt) / 0.35));
  }
  if (rnd(frame, 91) < 0.05) g = Math.max(g, 0.18 + 0.2 * rnd(frame, 92));
  return g;
}

let lineWidth = 800;
function drawLineText(text, size, color) {
  tctx.clearRect(0, 0, W, 260);
  tctx.save();
  tctx.font = `800 ${size}px ${FONT}`;
  tctx.letterSpacing = '0.1em';
  tctx.textAlign = 'center';
  tctx.textBaseline = 'middle';
  tctx.fillStyle = color;
  tctx.fillText(text, W / 2, 130);
  lineWidth = tctx.measureText(text).width;
  tctx.restore();
}

function drawGlitchLine(ctx, text, alpha, g, frame, y, crumble) {
  if (alpha <= 0) return;
  const size = 70;
  ctx.save();
  ctx.globalAlpha = alpha;
  // 色ずれ
  const dx = g * 26 + 2;
  ctx.globalCompositeOperation = 'lighter';
  drawLineText(text, size, 'rgb(255,40,70)');
  if (crumble) erodeText(crumble, frame);
  ctx.drawImage(textCanvas, -dx, y - 130);
  drawLineText(text, size, 'rgb(40,200,255)');
  if (crumble) erodeText(crumble, frame);
  ctx.drawImage(textCanvas, dx, y - 130);
  ctx.globalCompositeOperation = 'source-over';
  drawLineText(text, size, 'rgb(246,242,255)');
  if (crumble) erodeText(crumble, frame);
  // 横の切れ目のずれ
  let yy = 0;
  let k = 0;
  while (yy < 260) {
    const h = 6 + Math.floor(rnd(frame, k, 1) * 34);
    const shift = rnd(frame, k, 2) < g * 0.9 ? (rnd(frame, k, 3) - 0.5) * g * 140 : 0;
    ctx.drawImage(textCanvas, 0, yy, W, h, shift, y - 130 + yy, W, h);
    yy += h;
    k += 1;
  }
  ctx.restore();
}

// 文字が少しずつ欠けていく（欠けた所は戻らない）
function erodeText({ p, seed }, frame) {
  tctx.save();
  tctx.globalCompositeOperation = 'destination-out';
  // 文字の幅に合わせて欠く（欠ける量は幅に比例）
  const w = lineWidth + 40;
  const x0 = W / 2 - w / 2;
  const count = Math.floor(Math.pow(p, 1.25) * 1400 * (w / 800));
  for (let i = 0; i < count; i += 1) {
    const s = 3 + rnd(seed, i, 1) * 14;
    tctx.fillRect(x0 + rnd(seed, i, 2) * w, 70 + rnd(seed, i, 3) * 120, s, s * (0.4 + rnd(seed, i, 4)));
  }
  // 細かいちらつき
  for (let i = 0; i < p * 120 * (w / 800); i += 1) {
    tctx.fillRect(x0 + rnd(frame, i, 5) * w, 70 + rnd(frame, i, 6) * 120, 40 * rnd(frame, i, 7), 2);
  }
  tctx.restore();
}

function drawBlackout(ctx, t, frame) {
  const B = FX.blackout;
  const a = blackoutAlpha(t);
  if (a <= 0) return;
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  ctx.fillRect(0, 0, W, H);
  const g = glitchAmount(t, frame);
  B.lines.forEach((l, i) => {
    const next = B.lines[i + 1];
    if (t < l.at) return;
    const out = next ? 1 - smooth((t - next.at) / 0.25) : 1 - smooth((t - (B.to - 0.5)) / 0.5);
    const alpha = smooth((t - l.at) / 0.18) * out * a;
    let crumble = null;
    let jitter = 0;
    if (l.crumble) {
      const p = clamp((t - l.crumble[0]) / (l.crumble[1] - l.crumble[0]));
      crumble = { p, seed: 4242 };
      jitter = p * 6 * (rnd(frame, 77) - 0.5);
    }
    const gg = crumble ? Math.max(g, crumble.p * 0.35 * rnd(frame, 78)) : g;
    drawGlitchLine(ctx, l.text, alpha, gg, frame, 540 + jitter, crumble);
  });
  // 走査線
  ctx.fillStyle = `rgba(0,0,0,${0.22 * a})`;
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);
  // 周辺減光
  const v = ctx.createRadialGradient(W / 2, H / 2, 300, W / 2, H / 2, 1100);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, `rgba(0,0,0,${0.6 * a})`);
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
}

// 別れの場面の淡い玉ボケ
function drawBokeh(ctx, t) {
  const B = FX.bokeh;
  if (!B) return;
  const a = env(t, B.from, B.to, 2);
  if (a <= 0) return;
  for (let i = 0; i < 20; i += 1) {
    const r = 24 + rnd(i, 11) * 60;
    const x = rnd(i, 12) * W + Math.sin(t * 0.2 + i) * 40;
    const y = ((rnd(i, 13) * (H + 200) - (t - B.from) * (10 + rnd(i, 14) * 18)) % (H + 200) + H + 200) % (H + 200) - 100;
    const al = a * (0.1 + 0.12 * rnd(i, 15)) * (0.7 + 0.3 * Math.sin(t * 1.3 + i));
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const c = i % 3 === 0 ? '#ffd9f0' : '#bcd0ff';
    g.addColorStop(0, rgba(c, al));
    g.addColorStop(0.7, rgba(c, al * 0.6));
    g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

// ---- 記憶を消す -----------------------------------------------------------
let charRects = null; // [{ x, y, w, h, start }]

function eraseCharStart(E, col, ci) {
  return E.at + 0.12 + col * E.stagger + ci * 0.035;
}

function updateErase(tile, t) {
  const E = FX.erase;
  const layer = tile.querySelector('.erase');
  if (!E || t < E.at + 0.05) {
    layer.style.display = 'none';
    return;
  }
  layer.style.display = 'block';
  layer.querySelectorAll('.col').forEach((col) => {
    const j = Number(col.dataset.order);
    col.querySelectorAll('span').forEach((s, ci) => {
      const p = clamp((t - eraseCharStart(E, j, ci)) / E.each);
      const q = smooth(p);
      s.style.opacity = String(1 - q);
      s.style.filter = q > 0 ? `blur(${(q * 9).toFixed(2)}px) brightness(${1 + q * 1.5})` : '';
      s.style.transform = q > 0 ? `translate(${(q * 26).toFixed(1)}px, ${(-q * 60).toFixed(1)}px)` : '';
    });
  });
}

function measureErase(tile) {
  const E = FX.erase;
  if (!E) return [];
  const base = tile.getBoundingClientRect();
  const layer = tile.querySelector('.erase');
  layer.style.display = 'block';
  const out = [];
  layer.querySelectorAll('.col').forEach((col) => {
    const j = Number(col.dataset.order);
    col.querySelectorAll('span').forEach((s, ci) => {
      const r = s.getBoundingClientRect();
      if (!s.textContent.trim()) return;
      out.push({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, start: eraseCharStart(E, j, ci), alpha: Number(col.dataset.alpha) });
    });
  });
  layer.style.display = 'none';
  return out;
}

function drawParticles(ctx, t) {
  if (!charRects) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  charRects.forEach((c, k) => {
    for (let i = 0; i < 9; i += 1) {
      const life = 1.3 + rnd(k, i, 1) * 1.5;
      const age = t - c.start - rnd(k, i, 2) * 0.5;
      if (age < 0 || age > life) continue;
      const vx = 18 + rnd(k, i, 3) * 70;
      const vy = -(30 + rnd(k, i, 4) * 80);
      const x = c.x + rnd(k, i, 5) * c.w + vx * age + Math.sin(age * 3 + i) * 6;
      const y = c.y + rnd(k, i, 6) * c.h + vy * age - 22 * age * age;
      const s = 1.4 + rnd(k, i, 7) * 3.2;
      const a = (1 - age / life) * c.alpha * Math.min(1, age * 6);
      const col = rnd(k, i, 8) < 0.5 ? '255,246,220' : '226,214,255';
      const g = ctx.createRadialGradient(x, y, 0, x, y, s * 4);
      g.addColorStop(0, `rgba(${col},${a})`);
      g.addColorStop(0.3, `rgba(${col},${a * 0.5})`);
      g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - s * 4, y - s * 4, s * 8, s * 8);
    }
  });
  ctx.restore();
}

function drawVeilAndEnding(ctx, t) {
  const E = FX.erase;
  if (E && t >= E.veil[0][0]) {
    const v = keyframes(E.veil, t);
    ctx.fillStyle = `rgba(255,253,250,${v})`;
    ctx.fillRect(0, 0, W, H);
  }
  const End = FX.ending;
  if (!End) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const l of End.lines) {
    const a = envIn(t, l.from, l.to, 0.6);
    if (a <= 0) continue;
    ctx.font = `800 ${l.size || 58}px ${FONT}`;
    ctx.letterSpacing = '0.14em';
    ctx.fillStyle = `rgba(58,50,84,${a})`;
    ctx.shadowColor = `rgba(190,170,240,${0.5 * a})`;
    ctx.shadowBlur = 16;
    ctx.fillText(l.text, W / 2, H / 2 + l.y + (1 - a) * 10);
  }
  if (End.title) {
    const a = envIn(t, End.title.from, End.title.to, 0.8);
    if (a > 0) {
      ctx.shadowBlur = 0;
      ctx.font = `800 54px ${FONT}`;
      ctx.letterSpacing = '0.06em';
      ctx.fillStyle = `rgba(92,62,150,${a})`;
      ctx.fillText(End.title.text, W / 2, H / 2 - 20);
      ctx.font = `700 30px ${FONT}`;
      ctx.letterSpacing = '0.3em';
      ctx.fillStyle = `rgba(110,96,140,${a})`;
      ctx.fillText(End.title.name, W / 2, H / 2 + 60);
    }
  }
  ctx.restore();
}

// ---- 1 コマ ---------------------------------------------------------------
function render(tile, frame) {
  const t = frame / FX.fps;
  const base = tile.querySelector('canvas.base').getContext('2d');
  const over = tile.querySelector('canvas.over').getContext('2d');
  base.clearRect(0, 0, W, H);
  over.clearRect(0, 0, W, H);
  if (t > FX.duration) return;
  drawWashes(base, t);
  drawLeaves(base, t);
  drawSparkles(base, t);
  drawFlares(base, t);
  drawHeartbeat(base, t);
  drawBokeh(base, t);
  drawCaptions(base, t);
  drawIntro(base, t);
  drawBlackout(base, t, frame);
  updateErase(tile, t);
  drawParticles(over, t);
  drawVeilAndEnding(over, t);
}

async function main() {
  const first = Number(new URLSearchParams(location.search).get('first') || 0);
  await Promise.all([
    document.fonts.load(`800 70px ${FONT}`, 'あ'),
    document.fonts.load(`700 46px ${FONT}`, 'あ'),
  ]);
  await document.fonts.ready;
  const tiles = [...document.querySelectorAll('.tile')];
  charRects = measureErase(tiles[0]);
  tiles.forEach((tile, k) => render(tile, first + k));
  document.title = 'ready';
}
main();
