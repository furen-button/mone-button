// 淡い玉ボケ（ピンクと水色の 20 個が、ゆっくり上へ流れて明滅する。from〜to の前後 2 秒で出入り）。
// opts: { from, to }
(function (root) {
  const { W, H, env, rnd, rgba } = root.PartsUtil;
  const defaults = { from: 0, to: 12 };
  function draw(ctx, t, B) {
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
  root.Parts.bokeh = {
    title: '玉ボケ',
    defaults,
    preview: { duration: 12, from: 0, fields: [] },
    draw,
  };
})(globalThis);
