// 暗転の告白: 全画面を黒くし、中央に 1 行ずつ白い文字。出るたびに色ずれと横の切れ目のずれ（グリッチ）、
// 走査線と周辺減光。crumble の区間でその行が少しずつ欠けていく（欠けた所は戻らない）。
// opts: { from, to, lines: [{ at, text, glitch?, crumble?: [始, 終] }], bursts: [[秒, 強さ]], font }
// draw の第 4 引数 frame（コマ番号）で、ちらつきの乱数を決める。
(function (root) {
  const { W, H, clamp, smooth, rnd } = root.PartsUtil;
  const defaults = {
    from: 0, to: 9, font: 'Shippori', bursts: [[5.2, 0.9]],
    lines: [
      { at: 0.2, text: 'わたしね、蘭阜の梢。', glitch: 0.9 },
      { at: 3, text: '梢家の記憶を　消さないといけないの。', crumble: [5.2, 8.6] },
    ],
  };
  let textCanvas = null;
  let tctx = null;
  let lineWidth = 800;
  function canvas() {
    if (!textCanvas) {
      textCanvas = root.document ? root.document.createElement('canvas') : new root.OffscreenCanvas(W, 260);
      textCanvas.width = W;
      textCanvas.height = 260;
      tctx = textCanvas.getContext('2d');
    }
  }
  function blackoutAlpha(t, B) {
    return clamp((t - B.from) / 0.12) * (1 - smooth((t - B.to) / 0.6));
  }
  function glitchAmount(t, frame, B) {
    let g = 0;
    for (const l of B.lines) {
      if (t >= l.at) g = Math.max(g, (l.glitch ?? 0.5) * Math.exp(-(t - l.at) / 0.22));
    }
    for (const [bt, s] of B.bursts || []) {
      if (t >= bt) g = Math.max(g, s * Math.exp(-(t - bt) / 0.35));
    }
    if (rnd(frame, 91) < 0.05) g = Math.max(g, 0.18 + 0.2 * rnd(frame, 92));
    return g;
  }
  function drawLineText(text, size, color, font) {
    tctx.clearRect(0, 0, W, 260);
    tctx.save();
    tctx.font = `800 ${size}px ${font}`;
    tctx.letterSpacing = '0.1em';
    tctx.textAlign = 'center';
    tctx.textBaseline = 'middle';
    tctx.fillStyle = color;
    tctx.fillText(text, W / 2, 130);
    lineWidth = tctx.measureText(text).width;
    tctx.restore();
  }
  // 文字の幅に合わせて欠く（欠ける量は幅に比例）
  function erodeText({ p, seed }, frame) {
    tctx.save();
    tctx.globalCompositeOperation = 'destination-out';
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
  function drawGlitchLine(ctx, text, alpha, g, frame, y, crumble, font) {
    if (alpha <= 0) return;
    const size = 70;
    ctx.save();
    ctx.globalAlpha = alpha;
    // 色ずれ
    const dx = g * 26 + 2;
    ctx.globalCompositeOperation = 'lighter';
    drawLineText(text, size, 'rgb(255,40,70)', font);
    if (crumble) erodeText(crumble, frame);
    ctx.drawImage(textCanvas, -dx, y - 130);
    drawLineText(text, size, 'rgb(40,200,255)', font);
    if (crumble) erodeText(crumble, frame);
    ctx.drawImage(textCanvas, dx, y - 130);
    ctx.globalCompositeOperation = 'source-over';
    drawLineText(text, size, 'rgb(246,242,255)', font);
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
  function draw(ctx, t, B, frame = 0) {
    const a = blackoutAlpha(t, B);
    if (a <= 0) return;
    canvas();
    const font = B.font || defaults.font;
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.fillRect(0, 0, W, H);
    const g = glitchAmount(t, frame, B);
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
      drawGlitchLine(ctx, l.text, alpha, gg, frame, 540 + jitter, crumble, font);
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
  root.Parts['glitch-text'] = {
    title: '暗転とグリッチの文字（欠ける）',
    defaults,
    preview: { duration: 9.6, from: 0, fields: [['lines.0.text', 'text'], ['lines.1.text', 'text']] },
    draw,
  };
})(globalThis);
