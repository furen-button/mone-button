// クリア実績グラフの描画（index.html の renderFrame を SVG に移したもの）。
//
// index.html は Canvas でプレビュー・書き出しをするパーツ作成サイト（元のまま置いている）。
// createVideo はこのモジュールでフレームごとの SVG を作り、ffmpeg（librsvg）で透過の動画にして生存時間のエンドカードに重ねる。
// ブラウザでも Node でも動くよう、DOM・fs を使わず文字列だけを返す。
// 見た目を変えるときは index.html の renderFrame と見比べ、同じ数値（1920×1080 基準の座標）を使う。
// 見出し（リボン・クリア回数・かかった時間）は createVideo の ASS が描くので、ここではグラフ・紙吹雪だけを描く。
//
// 光（Canvas の shadowBlur）は layer で描き分ける。
//   all  … SVG のフィルタでぼかす（ブラウザで見る用。librsvg ではフィルタ 1 つごとに重く、1 フレーム約 1 秒かかる）
//   main … 光なしの本体だけ
//   glow … 光る物の形を光の色で塗っただけ。createVideo はこれを ffmpeg の gblur でぼかし、main の下に敷く（1 フレーム約 0.15 秒）

export const THEMES = {
  cyber: {
    panelBg: 'rgba(18, 22, 42, 0.90)', panelBorder: '#f59e0b', panelGlow: 'rgba(245, 158, 11, 0.35)',
    barTop: '#38bdf8', barBottom: '#818cf8', barGlow: 'rgba(56, 189, 248, 0.45)',
    goalTop: '#fde047', goalBottom: '#f59e0b', goalGlow: 'rgba(250, 204, 21, 0.8)',
    lineColor: '#fb7185', lineGlow: 'rgba(251, 113, 133, 0.6)',
  },
  gold: {
    panelBg: 'rgba(28, 20, 16, 0.92)', panelBorder: '#fbbf24', panelGlow: 'rgba(251, 191, 36, 0.4)',
    barTop: '#fcd34d', barBottom: '#b45309', barGlow: 'rgba(251, 191, 36, 0.35)',
    goalTop: '#ffffff', goalBottom: '#ef4444', goalGlow: 'rgba(239, 68, 68, 0.85)',
    lineColor: '#38bdf8', lineGlow: 'rgba(56, 189, 248, 0.65)',
  },
  emerald: {
    panelBg: 'rgba(12, 28, 26, 0.92)', panelBorder: '#34d399', panelGlow: 'rgba(52, 211, 153, 0.35)',
    barTop: '#6ee7b7', barBottom: '#059669', barGlow: 'rgba(52, 211, 153, 0.4)',
    goalTop: '#fef08a', goalBottom: '#eab308', goalGlow: 'rgba(234, 179, 8, 0.85)',
    lineColor: '#f472b6', lineGlow: 'rgba(244, 114, 182, 0.6)',
  },
};

const W = 1920;
const H = 1080;
const CONFETTI_COLORS = ['#fde047', '#38bdf8', '#f472b6', '#a78bfa', '#34d399', '#fb923c', '#ffffff'];
const CONFETTI = Array.from({ length: 85 }, (_, idx) => {
  const r = (k) => { const v = Math.sin(idx * k) * 43758.5453; return v - Math.floor(v); };
  const [r1, r2, r3] = [r(12.9898), r(78.233), r(39.425)];
  return {
    baseX: r1 * 1920, startY: -40 - r2 * 600, speedY: 160 + r3 * 220, swayAmp: 25 + r1 * 45, swayFreq: 2.0 + r2 * 2.5,
    phase: r3 * Math.PI * 2, rotSpeed: (r1 - 0.5) * 8, flipSpeed: 3 + r2 * 5, w: 10 + r3 * 10, h: 6 + r1 * 6,
    color: CONFETTI_COLORS[idx % CONFETTI_COLORS.length], isStar: idx % 7 === 0,
  };
});

export const DEFAULT_OPTIONS = {
  theme: 'cyber',
  // 1920×1080 基準のパネルの位置。index.html は見出しありで { x: 110, y: 290, w: 1700, h: 720 }。
  panel: { x: 110, y: 290, w: 1700, h: 720 },
  movingAverage: 5,
  yAxisLabel: '生存時間',
  xAxisLabel: '挑戦回数',
  confetti: true,
  numFont: "'Montserrat', 'Noto Sans JP', sans-serif",
  textFont: "'Noto Sans JP', sans-serif",
};

const f = (v) => (Math.round(v * 10) / 10).toString();
const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const easeOutBack = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);

export function formatSeconds(sec) {
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

export function calcMovingAverage(values, windowSize) {
  const n = Math.max(1, windowSize);
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - n + 1), i + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

function escapeXml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Canvas の rgba() を SVG の色と不透明度に分ける。
function paint(color) {
  const m = /^rgba?\(([^)]+)\)$/.exec(color);
  if (!m) return { color, opacity: 1 };
  const [r, g, b, a = 1] = m[1].split(',').map((s) => Number(s.trim()));
  return { color: `rgb(${r},${g},${b})`, opacity: a };
}

// Canvas の shadowBlur に当たる光。shadowBlur ≒ ぼかしの標準偏差の 2 倍。
function glowFilter(id, color, blur, dy = 0) {
  const p = paint(color);
  return `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="${f(blur / 2)}"/>`
    + `<feOffset dy="${dy}" result="b"/><feFlood flood-color="${p.color}" flood-opacity="${p.opacity}"/><feComposite in2="b" operator="in"/>`
    + '<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>';
}

function star(x, y, outer, inner) {
  return Array.from({ length: 8 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i * Math.PI) / 4;
    return `${i ? 'L' : 'M'}${f(x + Math.cos(a) * r)} ${f(y + Math.sin(a) * r)}`;
  }).join(' ') + 'Z';
}

function confetti(timeSec, alpha, layer, mode) {
  if (alpha <= 0.01) return '';
  return CONFETTI.map((p, idx) => {
    if (layer === 'back' && idx % 3 === 0) return '';
    if (layer === 'front' && idx % 3 !== 0) return '';
    const travel = H + 250;
    const y = (((p.startY + timeSec * p.speedY) % travel) + travel) % travel - 120;
    const x = p.baseX + Math.sin(timeSec * p.swayFreq + p.phase) * p.swayAmp;
    const edge = y < 0 ? Math.max(0, 1 + y / 120) : (y > H - 100 ? Math.max(0, (H - y) / 100) : 1);
    const opacity = 0.88 * alpha * edge;
    if (opacity <= 0.01) return '';
    const deg = ((timeSec * p.rotSpeed + p.phase) * 180) / Math.PI;
    if (p.isStar) {
      const pulse = 0.7 + 0.4 * Math.sin(timeSec * 6 + p.phase);
      const tf = `translate(${f(x)} ${f(y)}) rotate(${f(deg)}) scale(${f(pulse * 100) / 100})`;
      const d = star(0, 0, p.w * 0.9, p.w * 0.25);
      if (mode === 'glow') return `<path transform="${tf}" d="${d}" fill="${p.color}" opacity="${f(opacity * 100) / 100}"/>`;
      return `<path transform="${tf}" d="${d}" fill="#ffffff" opacity="${f(opacity * 100) / 100}"${mode === 'all' ? ' filter="url(#confettiStar)"' : ''}/>`;
    }
    if (mode === 'glow') return '';
    const flip = Math.max(0.2, Math.abs(Math.cos(timeSec * p.flipSpeed + p.phase)));
    return `<rect transform="translate(${f(x)} ${f(y)}) rotate(${f(deg)}) scale(1 ${f(flip * 100) / 100})" x="${f(-p.w / 2)}" y="${f(-p.h / 2)}" width="${f(p.w)}" height="${f(p.h)}" fill="${p.color}" opacity="${f(opacity * 100) / 100}"/>`;
  }).join('');
}

// 王冠（index.html の drawCrown）。光の筋が斜めに走り、頂点の星が瞬く。
function crown(cx, cy, scale, timeSec, id, mode) {
  const path = 'M-28 14 L-34 -12 L-14 0 L0 -20 L14 0 L34 -12 L28 14 Z';
  const glow = 14 + Math.sin(timeSec * 5) * 6;
  const shimmerX = -70 + ((timeSec * 0.75) % 1.6) * 140;
  const jewels = [[0, 4, '#ef4444'], [-16, 6, '#38bdf8'], [16, 6, '#10b981']]
    .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="3.2" fill="${c}" stroke="#ffffff" stroke-width="1"/>`).join('');
  const sparkles = [[0, -22, 0, 12], [-34, -13, 2.1, 8], [34, -13, 4.2, 8]].map(([x, y, phase, maxR]) => {
    const wave = Math.sin(timeSec * 4.5 + phase);
    if (wave <= 0.1) return '';
    const r = maxR * wave;
    const deg = ((timeSec * 1.5 + phase) * 180) / Math.PI;
    const tf = `translate(${x} ${y}) rotate(${f(deg)})`;
    if (mode === 'glow') return `<path transform="${tf}" d="${star(0, 0, r, r * 0.22)}" fill="#fef08a"/>`;
    return `<path transform="${tf}" d="${star(0, 0, r, r * 0.22)}" fill="#ffffff"${mode === 'all' ? ' filter="url(#sparkGlow)"' : ''}/>`;
  }).join('');
  if (mode === 'glow') {
    return `<g transform="translate(${f(cx)} ${f(cy)}) scale(${f(scale * 1000) / 1000})"><path d="${path}" fill="rgb(250,204,21)" fill-opacity="0.95"/>${sparkles}</g>`;
  }
  return `<g transform="translate(${f(cx)} ${f(cy)}) scale(${f(scale * 1000) / 1000})">`
    + `<defs>${glowFilter(`${id}-glow`, 'rgba(250, 204, 21, 0.95)', glow)}`
    + `<linearGradient id="${id}-grad" gradientUnits="userSpaceOnUse" x1="0" y1="-22" x2="0" y2="16"><stop offset="0" stop-color="#fef9c3"/><stop offset="0.45" stop-color="#facc15"/><stop offset="1" stop-color="#d97706"/></linearGradient>`
    + `<linearGradient id="${id}-shimmer" gradientUnits="userSpaceOnUse" x1="${f(shimmerX - 18)}" y1="-25" x2="${f(shimmerX + 18)}" y2="20"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
    + `<clipPath id="${id}-clip"><path d="${path}"/></clipPath></defs>`
    + `<path d="${path}" fill="url(#${id}-grad)" stroke="#78350f" stroke-width="2.5" stroke-linejoin="miter"${mode === 'all' ? ` filter="url(#${id}-glow)"` : ''}/>`
    + `<rect x="-45" y="-25" width="90" height="45" fill="url(#${id}-shimmer)" clip-path="url(#${id}-clip)"/>`
    + jewels + sparkles + '</g>';
}

/**
 * 1 フレームの SVG。values は挑戦ごとの生存時間（秒）、clear は最後の棒をクリアにするか。
 * progress（0〜1）は index.html の animProgress、timeSec は紙吹雪・王冠の光に使う経過秒。
 * size は出力の大きさ（座標は 1920×1080 基準のまま viewBox で合わせる）。
 */
export function renderChartSvg({ values, clear = true, yMax, clearLabel, progress = 1, timeSec = 3, size = { width: W, height: H }, options = {}, layer = 'all' }) {
  const o = { ...DEFAULT_OPTIONS, ...options, panel: { ...DEFAULT_OPTIONS.panel, ...(options.panel || {}) } };
  const theme = THEMES[o.theme] || THEMES.cyber;
  const vals = values.length ? values : [60];
  const ma = calcMovingAverage(vals, o.movingAverage);
  const top = yMax || Math.ceil(Math.max(...vals, 10) / 60) * 60;
  const { x: panelX, y: panelY, w: panelW, h: panelH } = o.panel;
  const chartLeft = panelX + 165;
  const chartRight = panelX + panelW - 70;
  const chartTop = panelY + 65;
  const chartBottom = panelY + panelH - 85;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;
  const confettiAlpha = o.confetti ? clamp01((progress - 0.35) / 0.45) : 0;
  const panelBg = paint(theme.panelBg);
  const out = [];
  const glow = layer === 'glow';
  const fx = (id) => (layer === 'all' ? ` filter="url(#${id})"` : '');
  // 光る物の形（glow のときだけ使う）。
  const glowFill = (color) => { const p = paint(color); return `fill="${p.color}" fill-opacity="${p.opacity}"`; };

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${size.width}" height="${size.height}">`);
  out.push('<defs>', ...(layer !== 'all' ? [] : [
    glowFilter('panelGlow', theme.panelGlow, 28),
    glowFilter('barGlow', theme.barGlow, 10),
    glowFilter('goalGlow', theme.goalGlow, 22),
    glowFilter('lineGlow', theme.lineGlow, 14),
    glowFilter('badgeGlow', 'rgba(245, 158, 11, 0.8)', 12),
    glowFilter('sparkGlow', '#fef08a', 10),
    glowFilter('confettiStar', '#fde047', 12)]),
    `<linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.barTop}"/><stop offset="1" stop-color="${theme.barBottom}"/></linearGradient>`,
    `<linearGradient id="goalGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.goalTop}"/><stop offset="1" stop-color="${theme.goalBottom}"/></linearGradient>`,
    '</defs>');
  out.push(confetti(timeSec, confettiAlpha, 'back', layer));

  // パネル
  if (glow) {
    out.push(`<rect x="${panelX}" y="${panelY}" width="${panelW}" height="${panelH}" rx="26" ${glowFill(theme.panelGlow)}/>`);
  } else {
    out.push(`<rect x="${panelX}" y="${panelY}" width="${panelW}" height="${panelH}" rx="26" fill="${panelBg.color}" fill-opacity="${panelBg.opacity}"${fx('panelGlow')}/>`);
    out.push(`<rect x="${panelX}" y="${panelY}" width="${panelW}" height="${panelH}" rx="26" fill="none" stroke="${theme.panelBorder}" stroke-width="3.5"/>`);
  }

  // 目盛りと横の線
  for (let i = 0; i <= (glow ? -1 : 4); i++) {
    const y = chartBottom - (i / 4) * chartH;
    out.push(`<line x1="${chartLeft}" y1="${f(y)}" x2="${chartRight}" y2="${f(y)}" stroke="#ffffff" stroke-opacity="${i === 0 ? 0.35 : 0.12}" stroke-width="${i === 0 ? 2 : 1.5}"/>`);
    out.push(`<text x="${chartLeft - 18}" y="${f(y + 24 * 0.35)}" text-anchor="end" fill="#cbd5e1" font-family="${o.numFont}" font-weight="700" font-size="24">${formatSeconds(Math.round(top * i / 4))}</text>`);
  }
  // 縦軸の見出し（縦書き）
  const yLabel = Array.from(String(o.yAxisLabel || '').trim());
  (glow ? [] : yLabel).forEach((ch, i) => {
    const y = chartTop + chartH / 2 - ((yLabel.length - 1) * 30) / 2 + i * 30;
    out.push(`<text x="${panelX + 46}" y="${f(y + 25 * 0.35)}" text-anchor="middle" fill="#e2e8f0" font-family="${o.textFont}" font-weight="700" font-size="25">${escapeXml(ch)}</text>`);
  });

  // 棒（左から波のように伸びる）
  const count = vals.length;
  const slotW = chartW / count;
  const barW = Math.max(4, Math.min(42, slotW * 0.68));
  const bars = [];
  let goal = '';
  let badge = '';
  const points = [];
  vals.forEach((val, idx) => {
    const isGoal = clear && idx === count - 1;
    const t = easeOutCubic(clamp01((progress - (idx / count) * 0.45) / 0.45));
    const barH = (Math.min(val, top) / top) * chartH * t;
    const x = chartLeft + idx * slotW + (slotW - barW) / 2;
    const y = chartBottom - barH;
    points.push({ x: x + barW / 2, y: chartBottom - (Math.min(ma[idx], top) / top) * chartH });
    if (barH > 0.5) {
      const r = Math.min(6, barW / 2, barH);
      const d = `M${f(x)} ${f(chartBottom)} L${f(x)} ${f(y + r)} Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)} L${f(x + barW - r)} ${f(y)} Q${f(x + barW)} ${f(y)} ${f(x + barW)} ${f(y + r)} L${f(x + barW)} ${f(chartBottom)} Z`;
      // グラデーションは棒ごと（index.html は棒の上端〜下端で 1 本ずつ作る）。
      const grad = `<linearGradient id="bar${idx}" gradientUnits="userSpaceOnUse" x1="0" y1="${f(y)}" x2="0" y2="${f(chartBottom)}"><stop offset="0" stop-color="${isGoal ? theme.goalTop : theme.barTop}"/><stop offset="1" stop-color="${isGoal ? theme.goalBottom : theme.barBottom}"/></linearGradient>`;
      const el = glow ? `<path d="${d}" ${glowFill(isGoal ? theme.goalGlow : theme.barGlow)}/>` : `${grad}<path d="${d}" fill="url(#bar${idx})"/>`;
      if (isGoal) goal = el; else bars.push(el);
    }
    if (isGoal && progress > 0.72) {
      const pop = easeOutBack(Math.min(1, (progress - 0.72) / 0.28));
      const by = Math.max(chartTop + 26, y - 38);
      badge = `<g transform="translate(${f(x + barW / 2)} ${f(by)}) scale(${f(pop * 1000) / 1000})">`
        + crown(0, -24, 0.72, timeSec, 'goalCrown', layer)
        + (glow ? `<rect x="-46" y="-6" width="92" height="26" rx="13" ${glowFill('rgba(245, 158, 11, 0.8)')}/></g>`
          : `<rect x="-46" y="-6" width="92" height="26" rx="13" fill="#f59e0b" stroke="#fef08a" stroke-width="1.5"${fx('badgeGlow')}/>`
          + `<text x="0" y="${f(8 + 15 * 0.35)}" text-anchor="middle" fill="#1e1b4b" font-family="${o.numFont}" font-weight="800" font-size="15">CLEAR!</text></g>`);
    }
  });
  out.push(`<g${fx('barGlow')}>${bars.join('')}</g>`);
  if (goal) out.push(`<g${fx('goalGlow')}>${goal}</g>`);

  // 移動平均の線（光る線 + 白い芯）
  if (points.length > 1 && progress > 0.15) {
    const n = Math.max(2, Math.ceil(points.length * Math.min(1, (progress - 0.15) / 0.65)));
    const pts = points.slice(0, n).map((p) => `${f(p.x)},${f(p.y)}`).join(' ');
    if (glow) {
      const p = paint(theme.lineGlow);
      out.push(`<polyline points="${pts}" fill="none" stroke="${p.color}" stroke-opacity="${p.opacity}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
    } else {
      out.push(`<polyline points="${pts}" fill="none" stroke="${theme.lineColor}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"${fx('lineGlow')}/>`);
      out.push(`<polyline points="${pts}" fill="none" stroke="#ffffff" stroke-opacity="0.75" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
  }
  out.push(badge);

  // 横軸（1・見出し・クリアの回）
  const xAxisY = chartBottom + 16;
  if (glow) {
    out.push(confetti(timeSec, confettiAlpha, 'front', layer));
    out.push('</svg>');
    return out.join('\n');
  }
  out.push(`<text x="${f(chartLeft + slotW / 2)}" y="${f(xAxisY + 24 * 0.85)}" text-anchor="middle" fill="#cbd5e1" font-family="${o.numFont}" font-weight="700" font-size="24">1</text>`);
  if (o.xAxisLabel) {
    out.push(`<text x="${f(chartLeft + chartW / 2)}" y="${f(xAxisY + 24 * 0.85)}" text-anchor="middle" fill="#cbd5e1" font-family="${o.textFont}" font-weight="700" font-size="24">${escapeXml(o.xAxisLabel)}</text>`);
  }
  if (count > 1) {
    out.push(`<text x="${f(chartLeft + (count - 0.5) * slotW)}" y="${f(xAxisY - 1 + 26 * 0.85)}" text-anchor="middle" fill="${clear ? '#fde047' : '#cbd5e1'}" font-family="${o.numFont}" font-weight="800" font-size="26">${escapeXml(clearLabel ?? String(count))}</text>`);
  }
  out.push(confetti(timeSec, confettiAlpha, 'front', layer));
  out.push('</svg>');
  return out.join('\n');
}
