// 集中線: from〜to 秒の間、(x, y) を中心に楕円の余白を空けて外から線を描く。
// video-parts-project（ugoku）の集中線（src/effects/focus-lines.ts）を移したもの。
// 3 枚の絵を frequency 回/秒で切り替える（1 枚の間は線が動かない。漫画の集中線のちらつき）。
// 中心が端に寄ると、近い側の辺へ向かう線を多くする（角度の分布）。
// avoid（[{ x, y, w, h }]）の矩形には描かない（セリフ・タイトルの帯の上に線を乗せない）。
// opts: { from, to, x, y, w, h, gapX, gapY, lineCount, lineWidth, variation, frequency, color, fade, avoid, shadow, shadowBlur }
// shadow は線の影（明るい画面の上でも線が浮くように）。null で付けない。
(function (root) {
  const { rnd, envIn } = root.PartsUtil;
  const TAU = Math.PI * 2;
  const BINS = 512;
  const defaults = {
    from: 0.3, to: 1.7, x: 960, y: 540, w: 1920, h: 1080,
    gapX: 52, gapY: 52, lineCount: 64, lineWidth: 6, variation: 65, frequency: 8,
    color: '#ffffff', fade: 0.08, avoid: [], shadow: 'rgba(0,0,0,0.45)', shadowBlur: 8,
  };
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

  function edgeDistance(x, y, w, h, angle) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const horizontal = Math.abs(dx) < 1e-9 ? Infinity : (dx > 0 ? w - x : -x) / dx;
    const vertical = Math.abs(dy) < 1e-9 ? Infinity : (dy > 0 ? h - y : -y) / dy;
    return Math.max(0, Math.min(horizontal, vertical));
  }

  // 近い辺へ向かう角度ほど多く線を割り当てる（中心がちょうど真ん中なら一様）。
  const cache = new Map();
  function angleDistribution(x, y, w, h) {
    const key = `${x},${y},${w},${h}`;
    if (cache.has(key)) {
      return cache.get(key);
    }
    const cumulative = new Float64Array(BINS + 1);
    const minimum = Math.min(w, h) * 0.02;
    for (let bin = 0; bin < BINS; bin += 1) {
      const angle = ((bin + 0.5) / BINS) * TAU;
      const distance = edgeDistance(x, y, w, h, angle);
      const reference = edgeDistance(w / 2, h / 2, w, h, angle);
      const weight = distance < 1e-6 ? 0 : clamp(reference / Math.max(distance, minimum), 0.25, 6);
      cumulative[bin + 1] = cumulative[bin] + weight;
    }
    cache.set(key, cumulative);
    return cumulative;
  }

  function angleAt(cumulative, fraction) {
    const target = fraction * cumulative[BINS];
    let low = 0;
    let high = BINS;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (cumulative[middle] <= target) {
        low = middle;
      } else {
        high = middle;
      }
    }
    const weight = cumulative[high] - cumulative[low];
    const offset = weight > 0 ? (target - cumulative[low]) / weight : 0.5;
    return ((low + offset) / BINS) * TAU;
  }

  function draw(ctx, t, s) {
    if (t < s.from || t > s.to) {
      return;
    }
    const alpha = envIn(t, s.from, s.to, s.fade);
    if (alpha <= 0) {
      return;
    }
    const { x, y, w, h } = s;
    const pattern = Math.floor((t - s.from) * s.frequency + 1e-8) % 3;
    const variation = s.variation / 100;
    const baseRx = (w * s.gapX) / 200;
    const baseRy = (h * s.gapY) / 200;
    // 楕円と線の先のばらつきが画面に収まるように縮める（縦横比は保つ）
    const longestTip = 1 + variation * 0.5;
    const fit = Math.min(1,
      (Math.min(x, w - x) * 0.95) / (baseRx * longestTip),
      (Math.min(y, h - y) * 0.95) / (baseRy * longestTip));
    const rx = baseRx * fit;
    const ry = baseRy * fit;
    const distribution = angleDistribution(x, y, w, h);
    const outer = Math.hypot(Math.max(x, w - x), Math.max(y, h - y)) + 40;
    const seed = pattern * 17 + 40;

    ctx.save();
    ctx.globalAlpha = alpha;
    // avoid の矩形を除いた所だけに描く（外枠と矩形を evenodd で切り抜く）
    if (s.avoid && s.avoid.length) {
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      for (const r of s.avoid) {
        ctx.rect(r.x, r.y, r.w, r.h);
      }
      ctx.clip('evenodd');
    }
    ctx.translate(x, y);
    ctx.fillStyle = s.color;
    if (s.shadow) {
      ctx.shadowColor = s.shadow;
      ctx.shadowBlur = s.shadowBlur;
    }
    for (let i = 0; i < s.lineCount; i += 1) {
      // 絵ごとに抜ける線を変える（全部が一斉に点滅しないように）
      if (rnd(i, seed) < 0.12) {
        continue;
      }
      const fraction = (i + 0.5 + (rnd(i, seed + 1) - 0.5) * 0.8) / s.lineCount;
      const angle = angleAt(distribution, fraction);
      const inner = rx > 0 && ry > 0 ? 1 / Math.hypot(Math.cos(angle) / rx, Math.sin(angle) / ry) : 0;
      const tip = inner * (1 + rnd(i, seed + 2) * variation * 0.5);
      const visible = edgeDistance(x, y, w, h, angle);
      // 見えている端での太さを保つ（近い辺へ向かう線が細くなりすぎないように）
      const half = (s.lineWidth / 2) * (1 + (rnd(i, seed + 3) - 0.5) * variation)
        * (outer - tip) / Math.max(1, visible - tip);
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(tip, 0);
      ctx.lineTo(outer, -half);
      ctx.lineTo(outer, half);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  root.Parts['focus-lines'] = {
    title: '集中線',
    defaults,
    preview: {
      duration: 2, from: 0,
      fields: [['x', 'range', 0, 1920, 1], ['y', 'range', 0, 1080, 1], ['gapX', 'range', 10, 90, 1], ['gapY', 'range', 10, 90, 1],
        ['lineCount', 'range', 12, 160, 1], ['lineWidth', 'range', 1, 30, 0.5], ['variation', 'range', 0, 100, 1],
        ['frequency', 'range', 1, 24, 1]],
    },
    draw,
  };
})(globalThis);
