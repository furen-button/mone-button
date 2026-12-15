// 朗読動画の演出の層（ブラウザ側）。index.js の fx.js が作る fx.html から読み込まれる。
// 他の動画でも使える演出は parts/<名前>/draw.js（Canvas パーツ）にあり、fx.html が先に読み込む。
// ここに残すのは朗読動画だけの演出（重ねる色・心音・ト書きの帯・記憶を消す所・白地の結び）。
//
// 1 ページに 1920x1080 のコマを TILE_COLS x TILE_ROWS 枚並べ、URL の ?first=<コマ番号> から順に
// render(t) で描く（t は出力の秒）。乱数はコマ番号から決まるので、同じ設定なら同じ絵になる。
// 設定は window.FX（時刻はすべて出力の秒に直してある）。
const FX = window.FX;
const W = 1920;
const H = 1080;

const { clamp, smooth, env, envIn, keyframes, rnd, rgba } = window.PartsUtil;
const Parts = window.Parts;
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
  if (FX.leaves) Parts['falling-leaves'].draw(base, t, FX.leaves);
  for (const s of FX.sparkles) Parts.sparkle.draw(base, t, s);
  for (const f of FX.flares || []) Parts['lens-flare'].draw(base, t, f);
  drawHeartbeat(base, t);
  if (FX.bokeh) Parts.bokeh.draw(base, t, FX.bokeh);
  drawCaptions(base, t);
  if (FX.intro) Parts['typewriter-title'].draw(base, t, { ...FX.intro, font: FONT });
  if (FX.blackout) Parts['glitch-text'].draw(base, t, { ...FX.blackout, font: FONT }, frame);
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
