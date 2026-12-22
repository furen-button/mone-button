// headless Chrome で 1 コマずつ描くページ。project の場面・テロップ・吹き出しを canvas に描く。
// 時刻は出力の秒。配信のワイプ（任意）は ffmpeg で後から重ねるので、ここでは枠だけ描く。
export const CANVAS = { width: 1080, height: 1920 };
export const FACE = { x: 540, y: 815 };

export function pageHtml({ project, images, fontUrl, fps, tile }) {
  const data = JSON.stringify({ project, images, fps, tile, CANVAS, FACE }).replaceAll('<', '\\u003c');
  return `<!doctype html><meta charset="utf-8">
<style>@font-face{font-family:Telop;src:url("${fontUrl}")}html,body{margin:0;background:transparent}canvas{display:block}</style>
<canvas id="c"></canvas><script>const DATA=${data};(${browserMain.toString()})();</script>`;
}

/* global DATA */
async function browserMain() {
  const { project: P, images, fps, tile, CANVAS: { width: W, height: H }, FACE: F } = DATA;
  const first = Number(new URLSearchParams(location.search).get('first') || 0);
  const canvas = document.getElementById('c');
  canvas.width = W * tile;
  canvas.height = H * tile;
  const ctx = canvas.getContext('2d');

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const back = (v) => { const p = clamp(v) - 1; return 1 + 2.4 * p ** 3 + 1.4 * p ** 2; };
  const rnd = (i, s) => { const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
  const BG = {
    pink: ['#ffeaf4', '#ffb5d8', '#ff8fc4'],
    lavender: ['#f6efff', '#d3bdfb', '#b79bf2'],
    blue: ['#e3f4ff', '#9fd2f7', '#74b8ec'],
    hot: ['#fff0f7', '#ff7dba', '#ff4f9f'],
  };
  const STYLE = {
    pink: { fill: ['#ff86c0', '#f0368f'], edge: '#7a1f55' },
    hot: { fill: ['#ff5fa8', '#e3126f'], edge: '#5c0f3c' },
    blue: { fill: ['#57b4f2', '#1f74cf'], edge: '#143c73' },
  };

  const load = async (src) => { const im = new Image(); im.src = src; await im.decode(); return im; };
  const sprites = {};
  await Promise.all([
    document.fonts.load('100px Telop', 'ねえ'),
    ...Object.entries(images).map(async ([name, im]) => {
      const image = await load(im.src);
      // 白縁つきの立ち絵を 1 回だけ作る。
      const pad = 12;
      const mk = () => { const c = document.createElement('canvas'); c.width = image.width + pad * 2; c.height = image.height + pad * 2; return c; };
      const white = mk();
      const wc = white.getContext('2d');
      wc.drawImage(image, pad, pad);
      wc.globalCompositeOperation = 'source-in';
      wc.fillStyle = '#fff';
      wc.fillRect(0, 0, white.width, white.height);
      const out = mk();
      const oc = out.getContext('2d');
      for (let i = 0; i < 24; i += 1) oc.drawImage(white, 6 * Math.cos(i * Math.PI / 12), 6 * Math.sin(i * Math.PI / 12));
      oc.drawImage(image, pad, pad);
      sprites[name] = { image: out, face: [im.face[0] + pad, im.face[1] + pad] };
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
    const beat = P.calls.items.reduce((v, c) => (t >= c.at && t < c.at + 0.2 ? Math.sin((t - c.at) / 0.2 * Math.PI) : v), 0);
    const k = scene.scale * (1 + 0.012 * e) * pop;
    ctx.save();
    // 立ち絵の下の切れ目が画面に出ないよう、足りないときは下へずらす。
    const y = F.y + 7 * Math.sin(t * 3.2) - 22 * beat;
    ctx.translate(F.x, Math.max(y, H + 40 - (s.image.height - s.face[1]) * k));
    ctx.rotate(((scene.tilt || 0) + 0.7 * Math.sin(t * 2.1)) * Math.PI / 180);
    ctx.scale(k, k);
    ctx.drawImage(s.image, -s.face[0], -s.face[1]);
    ctx.restore();
  }

  function telop(item, t) {
    if (t < item.from || t >= item.to) return;
    const style = STYLE[item.style || 'pink'];
    ctx.font = '200px Telop';
    const widest = Math.max(...item.lines.map((l, i) => ctx.measureText(l).width + (item.heart && i === item.lines.length - 1 ? 190 : 0)));
    const size = Math.min(item.lines.length === 1 ? 250 : 195, 200 * 990 / widest);
    ctx.font = `${size}px Telop`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const total = item.lines.join('').length;
    const lineH = size * 1.06;
    const bottom = 1325;
    let n = 0;
    const glyphs = [];
    item.lines.forEach((line, li) => {
      const hw = item.heart && li === item.lines.length - 1 ? size * 0.85 : 0;
      let x = W / 2 - (ctx.measureText(line).width + hw) / 2;
      const y = bottom - (item.lines.length - 1 - li) * lineH;
      for (const ch of line) {
        const w = ctx.measureText(ch).width;
        glyphs.push({ ch, x: x + w / 2, y, at: item.from + (n / total) * item.speak });
        x += w;
        n += 1;
      }
      if (hw) glyphs.push({ ch: null, x: x + hw * 0.55, y, at: item.from + item.speak });
    });
    const put = (g, fn) => {
      const e = t - g.at;
      if (e < 0) return;
      const k = Math.max(0.01, back(e / 0.16));
      ctx.save();
      ctx.translate(g.x, g.y + 5 * Math.sin(t * 5 + g.x / 130));
      ctx.scale(k, k);
      fn(g);
      ctx.restore();
    };
    const r = size * 0.34 * (1 + 0.08 * Math.sin(t * 9));
    // 縁を全部描いてから字を描く（隣の字の縁が字に重ならないように）。
    for (const [width, color] of [[0.25, style.edge], [0.175, '#fff']]) {
      for (const g of glyphs) {
        put(g, () => {
          ctx.lineJoin = 'round';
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
    if (t >= P.calls.to) return;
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
    const fs = Math.min(92, 100 * (w - 60) / Math.max(...lines.map((l) => ctx.measureText(l).width)));
    ctx.font = `${fs}px Telop`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => {
      ctx.fillStyle = i % 2 ? '#7a3fd0' : '#e3126f';
      ctx.fillText(l, left + w / 2, y + size / 2 + (i - (lines.length - 1) / 2) * fs * 1.35);
    });
  }

  function draw(t) {
    const scene = P.scenes.findLast((s) => t >= s.at - 1e-6);
    background(scene.bg, t);
    character(scene, t);
    const e = t - scene.at;
    if (scene.flash && e < 0.22) {
      ctx.fillStyle = `rgba(255,255,255,${0.85 * (1 - e / 0.22)})`;
      ctx.fillRect(0, 0, W, H);
    }
    calls(t);
    for (const item of P.telops) telop(item, t);
    header();
  }

  for (let i = 0; i < tile * tile; i += 1) {
    ctx.save();
    ctx.translate((i % tile) * W, Math.floor(i / tile) * H);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    draw((first + i) / fps);
    ctx.restore();
  }
}
