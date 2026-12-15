// 赤いレンズフレア: 光源のにじみと放射の筋、画面の中心を挟んだ線の上の光の輪（ゴースト）。
// opts: { from, to, color, x, y }（x / y は光源の位置の画面比。既定は右上。光源は少しだけ流れる）
(function (root) {
  const { W, H, clamp, envIn, rnd, rgba } = root.PartsUtil;
  const defaults = { from: 0, to: 1.6, color: '#ff3a28', x: 0.08, y: 0.1 };
  function draw(ctx, t, f) {
    const a = envIn(t, f.from, f.to, 0.35);
    if (a <= 0) return;
    const p = clamp((t - f.from) / (f.to - f.from));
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
  root.Parts['lens-flare'] = {
    title: '赤いレンズフレア',
    defaults,
    preview: { duration: 2.2, from: -0.3, fields: [['color', 'color'], ['x', 'range', 0, 1, 0.01], ['y', 'range', 0, 1, 0.01], ['to', 'range', 0.5, 5, 0.1]] },
    draw,
  };
})(globalThis);
