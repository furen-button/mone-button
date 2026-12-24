// headless Chrome で 1 コマずつ描くページ。project の場面・テロップ・吹き出しを canvas に描く。
// 時刻は出力の秒。配信のワイプ（任意）は ffmpeg で後から重ねるので、ここでは枠だけ描く。
export const CANVAS = { width: 1080, height: 1920 };
export const FACE = { x: 540, y: 815 };

export function pageHtml({ project, images, items = {}, fonts, fps, tile }) {
  const data = JSON.stringify({ project, images, items, fps, tile, CANVAS, FACE }).replaceAll('<', '\\u003c');
  return `<!doctype html><meta charset="utf-8">
<style>${Object.entries(fonts).map(([name, url]) => `@font-face{font-family:${name};src:url("${url}")}`).join('')}html,body{margin:0;background:transparent}canvas{display:block}</style>
<canvas id="c"></canvas><script>const DATA=${data};${createPainter.toString()};(${browserMain.toString()})();</script>`;
}

// 場面・テロップ・題名を描く。書き出し（browserMain）と調整ページ（client.js）が同じものを使う。
// toString() でページに埋めるので、外の変数は使わない。project は描くたびに読むので、呼ぶ側で書き換えてよい。
export function createPainter({ project: P, images, items = {}, CANVAS: { width: W, height: H }, FACE: F }) {
  let ctx;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const back = (v) => { const p = clamp(v) - 1; return 1 + 2.4 * p ** 3 + 1.4 * p ** 2; };
  const rnd = (i, s) => { const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
  const BG = {
    pink: ['#ffeaf4', '#ffb5d8', '#ff8fc4'],
    lavender: ['#f6efff', '#d3bdfb', '#b79bf2'],
    blue: ['#e3f4ff', '#9fd2f7', '#74b8ec'],
    hot: ['#fff0f7', '#ff7dba', '#ff4f9f'],
    xmas: ['#ffd9d6', '#ee6a6f', '#c22b3f'],
    green: ['#e4f8e6', '#7cc995', '#2f8a5b'],
    night: ['#a9c4f0', '#4d6cb4', '#22356f'],
    storm: ['#8fa6cf', '#34497f', '#131d42'],
    dark: ['#4a3550', '#1d1526', '#08060c'],
    room: ['#fff1d9', '#f5d3a2', '#d99f63'],
  };
  const SNOWY = ['xmas', 'green', 'night', 'storm'];
  const STYLE = {
    pink: { fill: ['#ff86c0', '#f0368f'], edge: '#7a1f55' },
    hot: { fill: ['#ff5fa8', '#e3126f'], edge: '#5c0f3c' },
    blue: { fill: ['#57b4f2', '#1f74cf'], edge: '#143c73' },
    red: { fill: ['#ff6b6b', '#d3172e'], edge: '#5e0c1c' },
    green: { fill: ['#4cc27d', '#12804a'], edge: '#0b4429' },
    // 店の人の言葉（帯）と、強い一言（黒いぼかしの明朝体）。
    boss: { fill: ['#ffffff', '#ffffff'], band: '#1c6b45', font: 'Mincho' },
    mincho: { fill: ['#ffffff', '#ffffff'], glow: '#000000', font: 'Mincho' },
  };

  // decode() を待つ間も Chrome の仮想時間が進み、大きい画像では描く前に撮られる。読み込み（onload）は仮想時間が止まる。
  const load = (src) => new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(src));
    im.src = src;
  });
  const sprites = {};
  const props = {};
  // 白縁つきの絵を 1 回だけ作る。まわりに 12 * d の余白が付く。
  function outlined(image, d, width) {
    const pad = 12 * d;
    const mk = () => { const c = document.createElement('canvas'); c.width = image.width + pad * 2; c.height = image.height + pad * 2; return c; };
    const white = mk();
    const wc = white.getContext('2d');
    wc.drawImage(image, pad, pad);
    wc.globalCompositeOperation = 'source-in';
    wc.fillStyle = '#fff';
    wc.fillRect(0, 0, white.width, white.height);
    const out = mk();
    const oc = out.getContext('2d');
    for (let i = 0; i < 24; i += 1) oc.drawImage(white, width * d * Math.cos(i * Math.PI / 12), width * d * Math.sin(i * Math.PI / 12));
    oc.drawImage(image, pad, pad);
    return out;
  }
  const sceneAt = (t) => P.scenes.findLast((s) => t >= s.at - 1e-6);
  const loadSprites = (names) => Promise.all([
    document.fonts.load('100px Telop', 'ねえ'),
    document.fonts.load('100px Mincho', 'ねえ'),
    ...Object.entries(items).map(async ([name, src]) => { props[name] ??= outlined(await load(src), 1, 7); }),
    ...Object.entries(images).filter(([name]) => names.has(name)).map(async ([name, im]) => {
      const image = await load(im.src);
      // density は元のコマに対する画像の倍率（face と場面の scale は元のコマの px）。
      const d = im.density;
      const pad = 12 * d;
      sprites[name] = { image: outlined(image, d, 6), hat: im.hat, pad, face: [im.face[0] * d + pad, im.face[1] * d + pad], density: d };
    }),
  ]);

  function heart(x, y, r, rot = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(r, r);
    ctx.beginPath();
    ctx.moveTo(0, 0.9);
    ctx.bezierCurveTo(-1.5, -0.1, -0.9, -1.1, 0, -0.4);
    ctx.bezierCurveTo(0.9, -1.1, 1.5, -0.1, 0, 0.9);
    ctx.closePath();
    ctx.restore();
  }

  function background(name, t) {
    const [c0, c1, c2] = BG[name];
    const g = ctx.createRadialGradient(F.x, F.y, 80, F.x, F.y, 1250);
    g.addColorStop(0, c0);
    g.addColorStop(0.55, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (SNOWY.includes(name)) {
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      const storm = name === 'storm';
      for (let i = 0; i < (storm ? 150 : 70); i += 1) {
        const r = 6 + 16 * rnd(i, 1);
        const y = ((rnd(i, 3) * (H + 80) + t * (90 + r * 11) * (storm ? 4 : 1)) % (H + 80)) - 40;
        const x = storm ? W + 60 - ((rnd(i, 4) * (W + 120) + t * (500 + r * 25)) % (W + 120)) : rnd(i, 4) * W + 30 * Math.sin(t * 1.3 + i);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 7);
        ctx.fill();
      }
      return;
    }
    if (name === 'dark' || name === 'room') return;
    if (name === 'hot') {
      ctx.fillStyle = 'rgba(255,255,255,.3)';
      for (let i = 0; i < 16; i += 1) {
        const a = i * Math.PI / 8 + t * 0.35;
        ctx.beginPath();
        ctx.moveTo(F.x, F.y);
        ctx.lineTo(F.x + 1700 * Math.cos(a), F.y + 1700 * Math.sin(a));
        ctx.lineTo(F.x + 1700 * Math.cos(a + 0.2), F.y + 1700 * Math.sin(a + 0.2));
        ctx.fill();
      }
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.32)';
      const step = 120;
      const o = (t * 45) % step;
      for (let y = -2; y < H / step + 2; y += 1) {
        for (let x = -2; x < W / step + 2; x += 1) {
          ctx.beginPath();
          ctx.arc((x + (y & 1) / 2) * step + o / 2, y * step - o + step, 15, 0, 7);
          ctx.fill();
        }
      }
    }
    if (name === 'blue') return;
    const n = name === 'hot' ? 26 : 14;
    for (let i = 0; i < n; i += 1) {
      const r = 22 + 40 * rnd(i, 1);
      const speed = (name === 'hot' ? 300 : 120) * (0.6 + rnd(i, 2));
      const y = H + 80 - ((rnd(i, 3) * (H + 160) + t * speed) % (H + 160));
      heart(rnd(i, 4) * W + 24 * Math.sin(t * 2 + i), y, r, 0.3 * Math.sin(t * 1.6 + i));
      ctx.fillStyle = i % 3 ? 'rgba(255,255,255,.75)' : 'rgba(255,60,150,.55)';
      ctx.fill();
    }
  }

  function character(scene, t) {
    const s = sprites[scene.image];
    const e = t - scene.at;
    // 出た瞬間に弾ませ、その後はゆっくり寄りながら上下に揺れる。声に合わせて弾む。
    const pop = 0.93 + 0.07 * back(e / 0.22);
    const beat = (P.calls?.items ?? []).reduce((v, c) => (t >= c.at && t < c.at + 0.2 ? Math.sin((t - c.at) / 0.2 * Math.PI) : v), 0);
    const k = scene.scale * (1 + 0.012 * e) * pop / s.density;
    ctx.save();
    // 立ち絵の下の切れ目が画面に出ないよう、足りないときは下へずらす。
    const at = scene.actor ?? F;
    const y = at.y + 7 * Math.sin(t * 3.2) - 22 * beat;
    const shiver = scene.shiver ? 5 * Math.sin(t * 75) : 0;
    // actor を書いた場面は、切れ目を机や雪で隠す。
    ctx.translate(at.x + shiver, scene.actor ? y : Math.max(y, H + 40 - (s.image.height - s.face[1]) * k));
    ctx.rotate(((scene.tilt || 0) + 0.7 * Math.sin(t * 2.1)) * Math.PI / 180);
    ctx.scale(k, k);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(s.image, -s.face[0], -s.face[1]);
    if (scene.hat && s.hat && e >= (scene.hatDelay ?? 0)) {
      const [hx, hy, rot = 0] = s.hat;
      const p2 = scene.hatDelay ? back((e - scene.hatDelay) / 0.2) : 1;
      ctx.translate(hx * s.density + s.pad - s.face[0], hy * s.density + s.pad - s.face[1]);
      ctx.rotate(rot * Math.PI / 180);
      ctx.scale(1.42 * s.density * p2, 1.42 * s.density * p2);
      hatShape();
    }
    ctx.restore();
  }

  // 小物。x・y は絵の中心、w は幅（px）。delay を書いた物は、場面が始まってその秒数の後に弾んで出る。
  function drawItem(name, w) {
    const im = props[name];
    const h = w * im.height / im.width;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, -w / 2, -h / 2, w, h);
  }
  const SHAPES = {
    // 机。y は天板の上の端。
    table(p) {
      ctx.fillStyle = p.color ?? '#fffaf0';
      ctx.fillRect(-W, 0, W * 2, H);
      ctx.fillStyle = p.trim ?? '#c22b3f';
      ctx.fillRect(-W, 34, W * 2, 16);
      ctx.fillStyle = 'rgba(0,0,0,.16)';
      ctx.fillRect(-W, 50, W * 2, 10);
      ctx.fillStyle = p.dots ?? 'rgba(194,43,63,.16)';
      for (let y = 0; y < 8; y += 1) for (let x = -9; x < 10; x += 1) { ctx.beginPath(); ctx.arc((x + (y & 1) / 2) * 120, 130 + y * 100, 15, 0, 7); ctx.fill(); }
    },
    // 手前に置く売り台・机。y は天板の上の端で、下は画面の外まで続く。
    stand(p) {
      const w = p.w;
      ctx.fillStyle = p.color ?? '#fffaf0';
      ctx.fillRect(-w / 2 + 22, 0, w - 44, H);
      ctx.save();
      ctx.beginPath(); ctx.rect(-w / 2 + 22, 0, w - 44, H); ctx.clip();
      ctx.fillStyle = p.dots ?? 'rgba(194,43,63,.16)';
      for (let y = 0; y < 8; y += 1) for (let x = -5; x < 6; x += 1) { ctx.beginPath(); ctx.arc((x + (y & 1) / 2) * 120, 130 + y * 100, 15, 0, 7); ctx.fill(); }
      ctx.fillStyle = 'rgba(0,0,0,.16)';
      ctx.fillRect(-w / 2, 44, w, 16);
      ctx.restore();
      ctx.fillStyle = p.trim ?? '#c22b3f';
      ctx.beginPath(); ctx.roundRect(-w / 2, 0, w, 46, 12); ctx.fill();
    },
    snowbank() {
      ctx.beginPath();
      ctx.moveTo(-W, H);
      ctx.lineTo(-W, 30);
      for (let x = -W; x <= W; x += 40) ctx.lineTo(x, 26 * Math.sin(x / 190) + 10 * Math.sin(x / 70));
      ctx.lineTo(W, H);
      ctx.fillStyle = '#f4f8ff';
      ctx.fill();
      ctx.strokeStyle = '#b9cbe8';
      ctx.lineWidth = 8;
      ctx.stroke();
    },
    window(p, t) {
      const w = p.w;
      ctx.fillStyle = '#22356f';
      ctx.fillRect(-w / 2, -w / 2, w, w);
      ctx.save();
      ctx.beginPath();
      ctx.rect(-w / 2, -w / 2, w, w);
      ctx.clip();
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 26; i += 1) {
        ctx.beginPath();
        ctx.arc((rnd(i, 4) - 0.5) * w + 10 * Math.sin(t + i), ((rnd(i, 3) * w + t * 60 * (0.6 + rnd(i, 2))) % w) - w / 2, 4 + 6 * rnd(i, 1), 0, 7);
        ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle = '#8a5a32';
      ctx.lineWidth = 22;
      ctx.strokeRect(-w / 2, -w / 2, w, w);
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(0, -w / 2); ctx.lineTo(0, w / 2); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0);
      ctx.stroke();
    },
    // 丸い吹き出し。中に item（幅 iw、ずらす量 ix・iy）か text。tail はしっぽの向き（度。0 = 右、90 = 下）。
    bubble(p) {
      const r = p.w / 2;
      const a = (p.tail ?? 120) * Math.PI / 180;
      ctx.beginPath();
      ctx.arc(0, 0, r, a + 0.16, a - 0.16 + Math.PI * 2);
      ctx.lineTo(r * 1.28 * Math.cos(a), r * 1.28 * Math.sin(a));
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 12;
      ctx.stroke();
      ctx.fill();
      if (!p.item) return;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r - 4, 0, 7);
      ctx.clip();
      ctx.translate(p.ix ?? 0, p.iy ?? 0);
      drawItem(p.item, p.iw ?? r * 1.4);
      ctx.restore();
    },
    calendar(p) {
      const w = p.w;
      const h = w * 1.12;
      ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(0,0,0,.35)';
      ctx.shadowBlur = 40;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 34); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#d3172e';
      ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h * 0.27, [34, 34, 0, 0]); ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.font = `${w * 0.2}px Telop`;
      ctx.fillText('12月', 0, -h / 2 + h * 0.145);
      ctx.fillStyle = '#d3172e';
      ctx.font = `${w * 0.62}px Telop`;
      ctx.fillText('24', 0, h * 0.14);
    },
    cross(p) {
      const r = p.w / 2;
      ctx.lineCap = 'round';
      for (const [width, color] of [[r * 0.5, '#fff'], [r * 0.32, '#e3122d']]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(-r, -r); ctx.lineTo(r, r); ctx.moveTo(r, -r); ctx.lineTo(-r, r);
        ctx.stroke();
      }
    },
    sweat(p) {
      ctx.fillStyle = '#55b8f2';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 8;
      for (const [x, y, rot] of [[0, 0, 0.5], [46, 56, 0.9], [-44, -40, 0.15]]) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(p.w / 100, p.w / 100);
        ctx.beginPath();
        ctx.moveTo(0, -34);
        ctx.bezierCurveTo(26, 6, 20, 30, 0, 30);
        ctx.bezierCurveTo(-20, 30, -26, 6, 0, -34);
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }
    },
    text(p) {
      ctx.font = `${p.w}px Telop`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = p.w * 0.2;
      ctx.strokeText(p.text, 0, 0);
      ctx.fillStyle = p.color ?? '#5b4a8a';
      ctx.fillText(p.text, 0, 0);
    },
  };
  function drawProps(list, layer, scene, t) {
    for (const p of list ?? []) {
      const e = t - scene.at - (p.delay ?? 0);
      if ((p.layer ?? 'back') !== layer || e < 0) continue;
      const k = p.delay === undefined ? 1 : Math.max(0.01, back(e / 0.2));
      ctx.save();
      // slide は横から滑り込む（値は来る向きと距離の px）。
      ctx.translate(p.x + (p.slide ? p.slide * (1 - clamp(e / 0.28)) ** 3 : 0), p.y + (p.sway ? p.sway * Math.sin(t * 3 + p.x) : 0));
      ctx.rotate((p.rot ?? 0) * Math.PI / 180);
      if (!p.slide) ctx.scale(k, k);
      if (p.shape) SHAPES[p.shape](p, t);
      else drawItem(p.item, p.w);
      ctx.restore();
    }
  }

  function telop(item, t) {
    if (t < item.from || t >= item.to) return;
    const style = STYLE[item.style || 'pink'];
    const family = style.font ?? 'Telop';
    ctx.font = `200px ${family}`;
    const widest = Math.max(...item.lines.map((l, i) => ctx.measureText(l).width + (item.heart && i === item.lines.length - 1 ? 190 : 0)));
    const size = Math.min(item.lines.length === 1 ? 250 : 195, 200 * 990 / widest);
    ctx.font = `${size}px ${family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const total = item.lines.join('').length;
    const lineH = size * (style.band ? 1.24 : 1.06);
    const bottom = P.telopY ?? 1325;
    let n = 0;
    const glyphs = [];
    item.lines.forEach((line, li) => {
      const hw = item.heart && li === item.lines.length - 1 ? size * 0.85 : 0;
      let x = W / 2 - (ctx.measureText(line).width + hw) / 2;
      const y = bottom - (item.lines.length - 1 - li) * lineH;
      for (const ch of line) {
        const w = ctx.measureText(ch).width;
        glyphs.push({ ch, x: x + w / 2, y, at: item.from + (item.chars ? item.chars[n] : (n / total) * item.speak) });
        x += w;
        n += 1;
      }
      if (hw) glyphs.push({ ch: null, x: x + hw * 0.55, y, at: item.from + (item.chars ? item.chars[total - 1] + 0.1 : item.speak) });
    });
    // 一度に出すテロップは、1 文字ずつではなく全体を 1 つの塊として弾ませる。
    const together = glyphs.at(-1).at - glyphs[0].at < 0.05;
    const cy = bottom - (item.lines.length - 1) * lineH / 2;
    const grow = (x, y, k) => {
      if (!together) { ctx.translate(x, y); ctx.scale(k, k); return; }
      ctx.translate(W / 2, cy);
      ctx.scale(k, k);
      ctx.translate(x - W / 2, y - cy);
    };
    const put = (g, fn) => {
      const e = t - g.at;
      if (e < 0) return;
      const k = Math.max(0.01, back(e / 0.16));
      ctx.save();
      grow(g.x, g.y + (together ? 0 : 5 * Math.sin(t * 5 + g.x / 130)), k);
      fn(g);
      ctx.restore();
    };
    const r = size * 0.34 * (1 + 0.08 * Math.sin(t * 9));
    if (style.band) {
      item.lines.forEach((line, li) => {
        const row = glyphs.filter((g) => g.y === bottom - (item.lines.length - 1 - li) * lineH);
        const e = together ? 1 : clamp((t - row[0].at) / 0.12);
        if (t < row[0].at) return;
        ctx.save();
        grow(W / 2, row[0].y, together ? Math.max(0.01, back((t - row[0].at) / 0.16)) : 1);
        const w = ctx.measureText(line).width + size * 0.36;
        ctx.fillStyle = style.band;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 8;
        ctx.fillRect(-w / 2, -size * 0.58, w * e, size * 1.16);
        ctx.strokeRect(-w / 2, -size * 0.58, w * e, size * 1.16);
        ctx.restore();
      });
    }
    // 縁を全部描いてから字を描く（隣の字の縁が字に重ならないように）。
    const edges = style.band ? [] : style.glow ? [[0.26, style.glow], [0.16, style.glow]] : [[0.25, style.edge], [0.175, '#fff']];
    for (const [width, color] of edges) {
      for (const g of glyphs) {
        put(g, () => {
          ctx.lineJoin = 'round';
          ctx.shadowColor = style.glow ?? 'transparent';
          ctx.shadowBlur = style.glow ? 26 : 0;
          ctx.strokeStyle = color;
          ctx.lineWidth = size * width;
          if (g.ch) ctx.strokeText(g.ch, 0, width === 0.25 ? size * 0.03 : 0);
          else { heart(0, 0, r, 0.15); ctx.stroke(); }
        });
      }
    }
    for (const g of glyphs) {
      put(g, () => {
        const grad = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
        grad.addColorStop(0, style.fill[0]);
        grad.addColorStop(1, style.fill[1]);
        ctx.fillStyle = grad;
        if (g.ch) ctx.fillText(g.ch, 0, 0);
        else { heart(0, 0, r, 0.15); ctx.fill(); }
      });
    }
  }

  function calls(t) {
    if (!P.calls || t >= P.calls.to) return;
    for (const c of P.calls.items) {
      const e = t - c.at;
      if (e < 0) continue;
      const k = Math.max(0.01, back(e / 0.18));
      ctx.save();
      ctx.translate(c.x, c.y + 5 * Math.sin(t * 6 + c.x));
      ctx.rotate(c.rot * Math.PI / 180 + 0.02 * Math.sin(t * 7 + c.y));
      ctx.scale(k, k);
      const rx = c.size * 1.32;
      const ry = c.size * 0.86;
      // 吹き出しのしっぽは顔の方へ向ける。
      const a = Math.atan2(F.y + 60 - c.y, F.x - c.x) - c.rot * Math.PI / 180;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, a + 0.22, a - 0.22 + Math.PI * 2);
      ctx.lineTo(Math.cos(a) * rx * 1.28, Math.sin(a) * ry * 1.36);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#f0368f';
      ctx.lineWidth = c.size * 0.09;
      ctx.fill();
      ctx.stroke();
      ctx.font = `${c.size}px Telop`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f0368f';
      ctx.fillText(P.calls.text, 0, 0);
      ctx.restore();
    }
  }

  // 題名の枠の左上に掛けるサンタ帽。
  function santaHat(x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.32);
    hatShape();
    ctx.restore();
  }

  function hatShape() {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#5e0c1c';
    ctx.lineWidth = 7;
    const shape = (fill, path) => { ctx.beginPath(); path(); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.stroke(); };
    shape('#dc2238', () => {
      ctx.moveTo(-82, 0);
      ctx.bezierCurveTo(-70, -90, -20, -150, 40, -142);
      ctx.bezierCurveTo(90, -135, 122, -95, 128, -48);
      ctx.bezierCurveTo(100, -78, 78, -84, 62, -78);
      ctx.bezierCurveTo(78, -50, 84, -25, 82, 0);
    });
    shape('#fff', () => ctx.roundRect(-100, -20, 200, 48, 24));
    shape('#fff', () => ctx.arc(130, -36, 27, 0, 7));
  }

  function header() {
    const { x, y, size } = P.wipe ?? { y: 195, size: 200 };
    ctx.strokeStyle = '#f0368f';
    ctx.lineWidth = 6;
    if (P.wipe) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x - 10, y - 10, size + 20, size + 20);
      ctx.strokeRect(x - 10, y - 10, size + 20, size + 20);
    }
    // ワイプが無ければ題名を中央に置く。
    const left = P.wipe ? x + size + 34 : 130;
    const w = W - (P.wipe ? 36 : 130) - left;
    ctx.beginPath();
    ctx.roundRect(left, y - 10, w, size + 20, 28);
    ctx.fillStyle = 'rgba(255,255,255,.93)';
    ctx.fill();
    ctx.stroke();
    const lines = P.title.split('\n');
    ctx.font = '100px Telop';
    const fs = Math.min(P.titleHat ? 76 : 92, 100 * (w - 60) / Math.max(...lines.map((l) => ctx.measureText(l).width)));
    ctx.font = `${fs}px Telop`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => {
      ctx.fillStyle = i % 2 ? '#7a3fd0' : '#e3126f';
      ctx.fillText(l, left + w / 2, y + size / 2 + (i - (lines.length - 1) / 2) * fs * 1.35);
    });
    if (P.titleHat) santaHat(left + 34, y + 6);
    if (P.titleLabel) {
      ctx.font = '46px Telop';
      const lw = ctx.measureText(P.titleLabel).width + 44;
      ctx.beginPath();
      ctx.roundRect(left + w - lw - 24, y - 66, lw, 66, 16);
      ctx.fillStyle = '#e3126f';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(P.titleLabel, left + w - lw / 2 - 24, y - 32);
    }
  }

  function draw(target, t) {
    ctx = target;
    const scene = sceneAt(t);
    const set = P.sets?.[scene.set];
    if (scene.dim) {
      // ぼかすと画面の端が透けるので、先に下地を塗る（透けたコマは書き出しで空と見なされる）。
      ctx.fillStyle = '#10141f';
      ctx.fillRect(0, 0, W, H);
      ctx.filter = 'blur(14px) brightness(.45)';
    }
    background(scene.bg ?? set.bg, t);
    drawProps(set?.props, 'back', scene, t);
    // 寄りの場面では、机なども一緒にぼかして後ろへ下げる。
    if (scene.dim) drawProps(set?.props, 'front', scene, t);
    ctx.filter = 'none';
    drawProps(scene.props, 'back', scene, t);
    if (scene.actor !== false) character(scene, t);
    if (!scene.dim) drawProps(set?.props, 'front', scene, t);
    drawProps(scene.props, 'front', scene, t);
    const e = t - scene.at;
    if (scene.flash && e < 0.22) {
      ctx.fillStyle = `rgba(255,255,255,${0.85 * (1 - e / 0.22)})`;
      ctx.fillRect(0, 0, W, H);
    }
    calls(t);
    for (const item of P.telops) telop(item, t);
    if (t < (P.titleTo ?? Infinity)) header();
  }

  return { draw, loadSprites, sceneAt };
}

/* global DATA */
async function browserMain() {
  const { fps, tile, CANVAS: { width: W, height: H } } = DATA;
  const first = Number(new URLSearchParams(location.search).get('first') || 0);
  const canvas = document.getElementById('c');
  canvas.width = W * tile;
  canvas.height = H * tile;
  const ctx = canvas.getContext('2d');
  const painter = createPainter(DATA);
  // 立ち絵は大きいので、この画像のコマで使うものだけ読む。
  const times = Array.from({ length: tile * tile }, (_, i) => (first + i) / fps);
  await painter.loadSprites(new Set(times.map((t) => painter.sceneAt(t)).filter((s) => s.actor !== false).map((s) => s.image)));
  for (let i = 0; i < tile * tile; i += 1) {
    ctx.save();
    ctx.translate((i % tile) * W, Math.floor(i / tile) * H);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    painter.draw(ctx, times[i]);
    ctx.restore();
  }
}
