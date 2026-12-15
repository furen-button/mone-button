// 枯れ葉が上から舞い落ちる（24 枚。from〜to の前後 2 秒で出入り）。
// opts: { from, to }
(function (root) {
  const { W, H, env, rnd } = root.PartsUtil;
  const defaults = { from: 0, to: 12 };
  const colors = ['#b5652a', '#c98a3a', '#8f4a22', '#d6a24a', '#a0552e'];
  function draw(ctx, t, L) {
    const a = env(t, L.from, L.to, 2);
    if (a <= 0) return;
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
  root.Parts['falling-leaves'] = {
    title: '枯れ葉',
    defaults,
    preview: { duration: 12, from: 0, fields: [] },
    draw,
  };
})(globalThis);
