// Canvas パーツの共通の小道具（ブラウザの <script> でも Node の import でも読める）。
// globalThis.PartsUtil に置く。パーツは globalThis.Parts['<フォルダ名>'] = { defaults, preview, draw } を置く。
// 座標は 1920x1080 基準。t は秒。乱数 rnd はコマ番号などの整数から決まるので、同じ設定なら同じ絵になる。
(function (root) {
  const W = 1920;
  const H = 1080;
  const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
  const smooth = (v) => {
    const x = clamp(v);
    return x * x * (3 - 2 * x);
  };
  // from〜to の間 1、前後 fade 秒の外側で 0（外へはみ出して消える）
  const env = (t, from, to, fade) => Math.min(smooth((t - from) / fade + 1), smooth((to - t) / fade + 1));
  // from〜to の内側で fade 秒かけて出入りする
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
  // 8 つ角の光る星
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
  root.PartsUtil = { W, H, clamp, smooth, env, envIn, keyframes, rnd, rgba, star };
  root.Parts = root.Parts || {};
})(globalThis);
