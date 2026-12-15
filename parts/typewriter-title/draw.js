// 序の題: 黒地に 1 行目を 1 字ずつ打ち（カーソル付き）、2 行目を出して、最後の 2 秒で黒地ごと開く。
// opts: { from, to, lines: [1 行目, 2 行目], font }（font は CSS のフォント名。太さ 800 / 700 を使う）
(function (root) {
  const { W, H, clamp, smooth } = root.PartsUtil;
  const defaults = { from: 0, to: 7.5, lines: ['２９５０年８月', '路上で肉を焼いている場面'], font: 'Shippori' };
  function draw(ctx, t, I) {
    if (t < I.from || t > I.to) return;
    const FONT = I.font || defaults.font;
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
  root.Parts['typewriter-title'] = {
    title: '1 字ずつ打つ題',
    defaults,
    preview: { duration: 8, from: 0, fields: [['lines.0', 'text'], ['lines.1', 'text'], ['to', 'range', 3, 12, 0.1]] },
    draw,
  };
})(globalThis);
