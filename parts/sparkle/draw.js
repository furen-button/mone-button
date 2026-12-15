// 弾けるきらめき: at 秒に (x, y) で白く閃き、12 個の星が外へ散って 1.1 秒で消える。
// opts: { at, x, y }
(function (root) {
  const { rnd, rgba, star } = root.PartsUtil;
  const defaults = { at: 0.2, x: 960, y: 540 };
  function draw(ctx, t, s) {
    const p = (t - s.at) / 1.1;
    if (p < 0 || p > 1) return;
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
  root.Parts.sparkle = {
    title: 'きらめき',
    defaults,
    preview: { duration: 1.6, from: 0, fields: [['x', 'range', 0, 1920, 1], ['y', 'range', 0, 1080, 1]] },
    draw,
  };
})(globalThis);
