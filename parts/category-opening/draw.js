// カテゴリまとめの汎用オープニング。名前・主役の題字・副題と、クリップのコマ（images）を差し替えて使う。
// style: 'buttons' = もねボタンを連打するとコマが光る / 'flash' = 名場面を連写して帯が閉じる / 'zapping' = テレビのチャンネルを替える
// どれも titleAt 秒に題字が出て、outAt 秒から最初のクリップの 1 枚目（first）が現れて本編へ繋がる。
// opts: { style, name, title, sub, images: [描ける画像], first: 描ける画像, titleAt, outAt, to, font }
(function (root) {
  const { W, H, clamp, smooth, rnd, rgba, star } = root.PartsUtil;
  const defaults = {
    style: 'buttons', name: '梢桃音', title: '然るべき機関', sub: 'まとめ',
    images: [], first: null, titleAt: 1.5, outAt: 3.5, to: 3.9, font: 'Dela Gothic One',
  };
  const easeOut = (p) => 1 - (1 - clamp(p)) ** 3;
  const back = (p) => {
    const x = clamp(p) - 1;
    return 1 + 2.7 * x ** 3 + 1.7 * x ** 2;
  };

  function cover(ctx, img, x, y, w, h, seed = 0) {
    if (!img) {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, ['#7e57c2', '#ff6fb3', '#4a5fd0', '#e89a3c'][seed % 4]);
      g.addColorStop(1, '#2a1650');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      return;
    }
    const iw = img.width;
    const ih = img.height;
    const s = Math.max(w / iw, h / ih);
    ctx.drawImage(img, (iw - w / s) / 2, (ih - h / s) / 2, w / s, h / s, x, y, w, h);
  }
  function round(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function backdrop(ctx, t) {
    const g = ctx.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, 1150);
    g.addColorStop(0, '#8d63d6');
    g.addColorStop(1, '#3b2366');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    const off = (t * 60) % 90;
    for (let j = -1; j < 14; j += 1) {
      for (let i = -1; i < 23; i += 1) {
        ctx.beginPath();
        ctx.arc(i * 90 + (j % 2 ? 45 : 0) + off, j * 90 + off, 13, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 主役の題字: 金の縦グラデーション + 3 重の縁 + 立体の影（theater-title.js の gold と同じ配色）
  function hero(ctx, text, y, size) {
    const line = (width, color, dx = 0, dy = 0) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.strokeText(text, W / 2 + dx, y + dy);
    };
    const [a, b, c] = [size * 0.09, size * 0.15, size * 0.25];
    for (let d = size * 0.08; d > 0; d -= 2) line(c, '#2a0505', d * 0.55, d);
    line(c, '#2a0505');
    line(b, '#f7c64a');
    line(a, '#6b0e0e');
    const g = ctx.createLinearGradient(0, y - size * 0.45, 0, y + size * 0.45);
    [['#fff9cf', 0], ['#ffe45c', 0.35], ['#ffb51f', 0.65], ['#ee7410', 1]].forEach(([color, at]) => g.addColorStop(at, color));
    ctx.fillStyle = g;
    ctx.fillText(text, W / 2, y);
  }
  function fitSize(ctx, text, font, max, width) {
    ctx.font = `${max}px '${font}'`;
    return Math.min(max, (max * width) / Math.max(1, ctx.measureText(text).width));
  }
  function titleBlock(ctx, t, o) {
    const p = (t - o.titleAt) / 0.28;
    if (p <= 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = clamp(p * 3) * (1 - smooth((t - o.outAt) / 0.2));
    const s = 1 + 1.3 * (1 - easeOut(p));
    // 出た直後だけ衝撃で揺らす
    const hit = t > o.titleAt + 0.2 ? Math.exp(-(t - o.titleAt - 0.2) / 0.09) * 14 : 0;
    ctx.translate(W / 2 + Math.sin(t * 95) * hit, 560 + Math.cos(t * 80) * hit);
    ctx.scale(s, s);
    ctx.translate(-W / 2, -560);
    const size = fitSize(ctx, o.title, o.font, 300, 1500);
    ctx.font = `${size}px '${o.font}'`;
    ctx.shadowColor = 'rgba(255,176,48,0.75)';
    ctx.shadowBlur = 60;
    ctx.fillStyle = '#ffb030';
    ctx.fillText(o.title, W / 2, 550);
    ctx.shadowBlur = 0;
    hero(ctx, o.title, 550, size);
    const half = ctx.measureText(o.title).width / 2;
    ctx.restore();

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const out = 1 - smooth((t - o.outAt) / 0.2);
    // 名前のプレート（上）と副題（下）は主役の後から
    const q = back((t - o.titleAt - 0.22) / 0.3);
    if (t > o.titleAt + 0.22) {
      ctx.globalAlpha = out;
      ctx.font = `92px '${o.font}'`;
      const w = ctx.measureText(o.name).width + 220;
      ctx.save();
      ctx.translate(W / 2, 270);
      ctx.scale(q, 1);
      round(ctx, -w / 2, -72, w, 144, 44);
      ctx.fillStyle = '#e8b64a';
      ctx.fill();
      round(ctx, -w / 2 + 8, -64, w - 16, 128, 38);
      ctx.fillStyle = '#3b1a5c';
      ctx.fill();
      ctx.fillStyle = '#ffe7a8';
      ctx.fillText(o.name, 0, 2);
      ctx.restore();
    }
    const u = clamp((t - o.titleAt - 0.36) / 0.25);
    if (u > 0 && o.sub) {
      ctx.globalAlpha = u * out;
      const sy = 815 + (1 - easeOut(u)) * 60;
      ctx.font = `140px '${o.font}'`;
      ctx.lineWidth = 34;
      ctx.strokeStyle = '#2a0a45';
      ctx.strokeText(o.sub, W / 2, sy);
      const g = ctx.createLinearGradient(0, sy - 60, 0, sy + 60);
      g.addColorStop(0.3, '#ffffff');
      g.addColorStop(1, '#c9bfe8');
      ctx.fillStyle = g;
      ctx.fillText(o.sub, W / 2, sy);
    }
    [[-1.04, 380, 44], [1.05, 430, 54], [1.0, 700, 34], [-1.0, 720, 38], [0.72, 345, 28], [-0.55, 760, 26]].forEach(([k, y, r], i) => {
      const tw = 0.55 + 0.45 * Math.sin(t * 7 + i * 1.9);
      const on = smooth((t - o.titleAt - 0.3 - i * 0.05) / 0.2);
      ctx.globalAlpha = on * out * tw;
      star(ctx, clamp(W / 2 + half * k, 60, W - 60), y, r * (0.7 + 0.3 * tw), '#fff4c2');
    });
    ctx.restore();
  }

  // --- もねボタン連打 ---
  const COLS = 4;
  const ROWS = 3;
  const ORDER = [5, 2, 8, 7, 0, 10, 3, 4, 6, 9, 1, 11];
  function buttons(ctx, t, o) {
    backdrop(ctx, t);
    const gap = 36;
    const bw = 400;
    const bh = 270;
    const x0 = (W - COLS * bw - (COLS - 1) * gap) / 2;
    const y0 = (H - ROWS * bh - (ROWS - 1) * gap) / 2;
    const gather = smooth((t - o.titleAt + 0.12) / 0.3);
    const pressGap = (o.titleAt - 0.35) / ORDER.length;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(1 + gather * 0.18, 1 + gather * 0.18);
    ctx.translate(-W / 2, -H / 2);
    ORDER.forEach((cell, k) => {
      const at = 0.1 + k * pressGap;
      const x = x0 + (cell % COLS) * (bw + gap);
      const y = y0 + Math.floor(cell / COLS) * (bh + gap);
      const since = t - at;
      const down = since > -0.04 && since < 0.07 ? 16 : 0;
      const lit = since > 0;
      const pop = lit ? 1 + 0.1 * Math.exp(-since / 0.09) : 1;
      ctx.save();
      ctx.translate(x + bw / 2, y + bh / 2);
      ctx.scale(pop, pop);
      // 押すと沈む厚み
      round(ctx, -bw / 2, -bh / 2 + 18, bw, bh, 34);
      ctx.fillStyle = lit ? '#a52a6b' : '#2c1850';
      ctx.fill();
      round(ctx, -bw / 2, -bh / 2 + down, bw, bh, 34);
      ctx.fillStyle = lit ? '#ff6fb3' : '#6d4ba8';
      ctx.fill();
      ctx.save();
      round(ctx, -bw / 2 + 12, -bh / 2 + 12 + down, bw - 24, bh - 24, 24);
      ctx.clip();
      if (lit) cover(ctx, o.images[k % Math.max(1, o.images.length)], -bw / 2, -bh / 2 + down, bw, bh, k);
      else {
        ctx.fillStyle = '#51348a';
        ctx.fillRect(-bw / 2, -bh / 2, bw, bh + 20);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.beginPath();
        ctx.moveTo(-28, -42 + down);
        ctx.lineTo(46, down);
        ctx.lineTo(-28, 42 + down);
        ctx.fill();
      }
      ctx.restore();
      if (lit && since < 0.35) {
        ctx.globalAlpha = 1 - since / 0.35;
        ctx.lineWidth = 12;
        ctx.strokeStyle = '#ffffff';
        const g = since * 160;
        round(ctx, -bw / 2 - g, -bh / 2 - g, bw + g * 2, bh + g * 2, 34 + g);
        ctx.stroke();
      }
      ctx.restore();
    });
    ctx.restore();
    ctx.fillStyle = rgba('#25103f', 0.66 * gather);
    ctx.fillRect(0, 0, W, H);
  }

  // --- 名場面の連写 ---
  function slab(ctx, x1, x2, color) {
    const lean = 190;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1 + lean, 0);
    ctx.lineTo(x2 + lean, 0);
    ctx.lineTo(x2 - lean, H);
    ctx.lineTo(x1 - lean, H);
    ctx.fill();
  }
  function flash(ctx, t, o) {
    const n = Math.max(1, Math.min(8, o.images.length || 8));
    const each = (o.titleAt - 0.1) / n;
    const i = Math.min(n - 1, Math.floor(t / each));
    const p = clamp((t - i * each) / each);
    const zoom = 1.16 - 0.12 * easeOut(p) + (i % 2 ? 0.04 : 0);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate((i % 2 ? 1 : -1) * 0.02 * (1 - easeOut(p)));
    ctx.scale(zoom, zoom);
    cover(ctx, o.images[i], -W / 2, -H / 2, W, H, i);
    ctx.restore();
    ctx.fillStyle = `rgba(255,255,255,${0.55 * (1 - clamp(p * 2.5))})`;
    ctx.fillRect(0, 0, W, H);
    const c = easeOut((t - o.titleAt + 0.22) / 0.26);
    if (c <= 0) return;
    const far = 1500 * (1 - c);
    slab(ctx, -400 - far, W / 2 - far, '#4a2a86');
    slab(ctx, W / 2 + far, W + 400 + far, '#4a2a86');
    // 題字の後ろの帯
    slab(ctx, 130 - far, 180 - far, '#ff6fb3');
    slab(ctx, 205 - far, 225 - far, '#ffe08a');
    slab(ctx, W - 180 + far, W - 130 + far, '#ff6fb3');
    slab(ctx, W - 225 + far, W - 205 + far, '#ffe08a');
    // 放射の光
    ctx.save();
    ctx.globalAlpha = 0.16 * c;
    ctx.translate(W / 2, 555);
    ctx.fillStyle = '#ffffff';
    for (let k = 0; k < 18; k += 1) {
      const a = (k / 18) * Math.PI * 2 + t * 0.25;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 1500, Math.sin(a) * 1500);
      ctx.lineTo(Math.cos(a + 0.17) * 1500, Math.sin(a + 0.17) * 1500);
      ctx.fill();
    }
    ctx.restore();
  }

  // --- チャンネル替え ---
  function noise(ctx, frame, alpha) {
    if (alpha <= 0) return;
    for (let y = 0; y < H; y += 12) {
      for (let x = 0; x < W; x += 24) {
        const v = Math.floor(rnd(frame, x, y) * 235);
        ctx.fillStyle = `rgba(${v},${v},${v + 15},${alpha})`;
        ctx.fillRect(x, y, 24, 12);
      }
    }
  }
  function zapping(ctx, t, o, frame) {
    ctx.fillStyle = '#05040a';
    ctx.fillRect(0, 0, W, H);
    const n = Math.max(1, Math.min(6, o.images.length || 6));
    const start = 0.25;
    const each = (o.titleAt - start) / n;
    const on = clamp((t - 0.05) / 0.2);
    const titled = t >= o.titleAt;
    ctx.save();
    if (on < 1) {
      // 電源: 横線に開いてから縦に開く
      const w = W * easeOut(on * 2);
      const h = Math.max(6, H * easeOut(on * 2 - 1));
      ctx.beginPath();
      ctx.rect((W - w) / 2, (H - h) / 2, w, h);
      ctx.clip();
      ctx.fillStyle = '#dfe8ff';
      ctx.fillRect(0, 0, W, H);
    }
    const i = clamp(Math.floor((t - start) / each), 0, n - 1);
    const local = t - start - i * each;
    if (titled) {
      ctx.fillStyle = '#1a0b38';
      ctx.fillRect(0, 0, W, H);
      cover(ctx, o.images[n - 1], 0, 0, W, H, n - 1);
      ctx.fillStyle = 'rgba(30,12,62,0.78)';
      ctx.fillRect(0, 0, W, H);
      noise(ctx, frame, 0.85 * (1 - clamp((t - o.titleAt) / 0.22)));
    } else if (t > start) {
      cover(ctx, o.images[i], 0, 0, W, H, i);
      noise(ctx, frame, 0.95 * (1 - clamp(local / 0.09)));
    }
    if (t > start) {
      ctx.font = `92px '${o.font}'`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 16;
      ctx.strokeStyle = '#06220f';
      ctx.fillStyle = '#5dff8f';
      const label = titled ? 'CH もね' : `CH ${String(i + 1).padStart(2, '0')}`;
      ctx.globalAlpha = 1 - smooth((t - o.outAt) / 0.15);
      ctx.strokeText(label, W - 80, 60);
      ctx.fillText(label, W - 80, 60);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
    const v = ctx.createRadialGradient(W / 2, H / 2, 520, W / 2, H / 2, 1150);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 本編の 1 枚目へ渡す: 円が開く / 帯が左右へ抜ける / 砂嵐が晴れる
  function reveal(ctx, t, o, frame) {
    const p = clamp((t - o.outAt) / (o.to - o.outAt - 0.05));
    if (p <= 0) return;
    ctx.save();
    if (o.style === 'zapping') {
      cover(ctx, o.first, 0, 0, W, H);
      noise(ctx, frame, 0.95 * (1 - smooth(p * 1.3)));
    } else if (o.style === 'flash') {
      const half = smooth(p) * 1400;
      ctx.beginPath();
      ctx.moveTo(W / 2 - half + 190, 0);
      ctx.lineTo(W / 2 + half + 190, 0);
      ctx.lineTo(W / 2 + half - 190, H);
      ctx.lineTo(W / 2 - half - 190, H);
      ctx.clip();
      cover(ctx, o.first, 0, 0, W, H);
    } else {
      const r = smooth(p) * 1120;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, r + 26, 0, Math.PI * 2);
      ctx.fillStyle = '#ff6fb3';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2);
      ctx.clip();
      cover(ctx, o.first, 0, 0, W, H);
    }
    ctx.restore();
  }

  function draw(ctx, t, opts, frame = 0) {
    const o = { ...defaults, ...opts };
    if (t < 0 || t > o.to + 1) return;
    ({ buttons, flash, zapping }[o.style] || buttons)(ctx, t, o, frame);
    titleBlock(ctx, t, o);
    reveal(ctx, t, o, frame);
  }
  root.Parts['category-opening'] = {
    title: 'カテゴリまとめのオープニング',
    defaults,
    preview: { duration: 3.9, from: 0, fields: [['style', 'text'], ['name', 'text'], ['title', 'text'], ['sub', 'text']] },
    draw,
  };
})(globalThis);
