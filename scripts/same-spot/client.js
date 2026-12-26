// 3 画面同時のやられ集の調整ページ。左 = 場面、中央 = 画面、右 = 選んだものの設定、下 = タイムライン。
// 「編集中」の画面はブラウザが重ねる仮の見た目。build.py の描き方を変えたら、ここの paint 以下も合わせる。
const M = window.MODEL;
const API = `/__cv/same-spot/${M.name}`;
let P = structuredClone(M.project);
let saved = structuredClone(M.project);
let tag = M.tag;
let state = M.state;
let cur = 0;
let sel = null;            // {kind: 'sub'|'cut'|'zoom'|'shout'|'pane', i}
let mode = 'edit';         // edit | scene | full
let t = 0;                 // 場面の中の秒
let playing = false;
let spotting = null;       // やられた場所を画面で選んでいる素材
let zoom = 1;
const undo = []; const redo = [];
const peaks = {};
const W = 1920; const H = 1080; const YELLOW = '#ffd830';
const css = (bgr) => `#${bgr.slice(4, 6)}${bgr.slice(2, 4)}${bgr.slice(0, 2)}`;   // ASS は BGR
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;
const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

function h(name, props = {}, ...kids) {
  const el = document.createElement(name);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return el;
}

document.head.append(h('style', { textContent: `
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template:48px minmax(0,1fr) 270px/230px minmax(0,1fr) 320px;grid-template-areas:"bar bar bar" "list view side" "line line line";background:#17191f;color:#e9ebf0;font:14px/1.5 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif}
button,select,input,textarea{font:inherit;color:inherit;background:#2a2e38;border:1px solid #434958;border-radius:6px;padding:4px 10px}button{cursor:pointer}button:hover:not(:disabled){background:#373d4b}button:disabled{opacity:.4;cursor:default}
button.main{background:#3b6fd8;border-color:#3b6fd8}button.main:hover:not(:disabled){background:#4b80ea}button.on{background:#e9ebf0;color:#17191f}:focus-visible{outline:2px solid #8ab4ff;outline-offset:1px}
#bar{grid-area:bar;display:flex;gap:8px;align-items:center;padding:0 12px;background:#20232b;border-bottom:1px solid #343947}#bar h1{font-size:15px;margin:0 8px 0 0;white-space:nowrap}#msg{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#aab2c5}#msg.bad{color:#ff9c9c}
#list{grid-area:list;overflow:auto;border-right:1px solid #343947;padding:6px}#list button{display:block;width:100%;text-align:left;border-color:transparent;background:none;padding:5px 8px;margin-bottom:2px}#list button.now{background:#34405c}#list small{display:block;color:#aab2c5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#list .flag{display:block;font-size:12px;color:#ffd36b}#list .card{border-top:1px solid #343947;margin-top:6px}
#view{grid-area:view;display:flex;flex-direction:column;min-width:0;min-height:0;padding:8px;gap:8px}#stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#000}#stage canvas,#stage video{max-width:100%;max-height:100%;aspect-ratio:16/9}#ctl{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#time{font-variant-numeric:tabular-nums;min-width:130px}
#side{grid-area:side;overflow:auto;border-left:1px solid #343947;padding:12px}#side h2{font-size:14px;margin:14px 0 6px}#side h2:first-child{margin-top:0}#side label{display:block;margin:8px 0 2px;color:#aab2c5;font-size:13px}#side input[type=text],#side textarea,#side select{width:100%}#side input[type=number]{width:92px}#side textarea{min-height:62px;resize:vertical}#side .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#side .check{display:flex;gap:6px;color:inherit}#side p{color:#aab2c5;font-size:13px;margin:6px 0}
#line{grid-area:line;border-top:1px solid #343947;background:#1c1f26;display:flex;flex-direction:column;min-width:0}#tools{display:flex;gap:6px;align-items:center;padding:6px 10px}#scroll{flex:1;overflow:auto;position:relative}#tl{position:relative}
.tick{position:absolute;top:0;font-size:11px;color:#8b93a7;border-left:1px solid #434958;padding-left:3px;height:18px;pointer-events:none}.lane{position:absolute;left:0;right:0;background:#23272f}.lane canvas{position:absolute;inset:0;pointer-events:none}.name{position:sticky;left:4px;font-size:11px;color:#c5ccdb;pointer-events:none;z-index:3;text-shadow:0 0 3px #000}
.it{position:absolute;border-radius:4px;overflow:hidden;white-space:nowrap;font-size:12px;padding:1px 9px;cursor:grab;border:1px solid #0006;user-select:none;touch-action:none}.it.now{outline:2px solid #fff;z-index:2}.it i{position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize;background:#fff5}.it i.a{left:0}.it i.b{right:0}.cut{background:#4f86ff40;border-color:#7ba4ff}.sub{background:#a4538a}.zoom{background:#2f8a72}.shout{background:#c2511f}
.mark{position:absolute;width:12px;margin-left:-6px;cursor:ew-resize;z-index:4;touch-action:none}.mark::before{content:"";position:absolute;left:5px;top:0;bottom:0;width:2px;background:#ff5a5a}.mark::after{content:attr(data-t);position:absolute;top:0;left:8px;background:#ff5a5a;color:#fff;font-size:11px;padding:0 4px;border-radius:0 4px 4px 0;white-space:nowrap}#head{position:absolute;top:0;bottom:0;width:2px;background:#fff;pointer-events:none;z-index:5}` }));

const canvas = h('canvas', { width: 1280, height: 720, 'aria-label': '編集中の画面' });
const ctx = canvas.getContext('2d');
const done = h('video', { controls: true, playsInline: true });
const vids = [0, 1, 2].map(() => h('video', { preload: 'auto', playsInline: true, muted: false }));
const stills = [0, 1, 2].map(() => h('video', { preload: 'auto', playsInline: true, muted: true }));   // 止め絵
const again = h('video', { preload: 'auto', playsInline: true, muted: true });                       // 「さっきのミス」の小窓
const all = [...vids, ...stills, again];
const E = Object.fromEntries(['bar', 'list', 'view', 'side', 'line'].map((id) => [id, h('div', { id })]));
document.body.append(...Object.values(E));

// ---- 時間 ----
const scene = () => P.scenes[cur];
const mapper = (cuts) => (s) => { let o = 0; for (const [a, b] of cuts) { if (s < a) return o; if (s <= b) return o + s - a; o += b - a; } return o; };
const inverse = (cuts, x) => { let o = 0; for (const [a, b] of cuts) { if (x < o + b - a) return a + x - o; o += b - a; } return cuts.at(-1)[1] - 0.02; };
const deathOf = (e) => { const c = P.clips[e.clip]; return c.death !== undefined && !c.pass && e.cuts.some(([a, b]) => a <= c.death && c.death <= b) ? c.death : null; };
function length(e) {
  if (e.type === 'solo') return e.cuts.reduce((sum, [a, b]) => sum + b - a, 0);
  if (e.type === 'trio') return (e.ending ? 0 : Math.max(...e.panes.map((p) => P.clips[p.clip].death - p.start))) + e.tail;
  return e.duration;
}

// ---- 編集と取り消し ----
let burst = null;
function edit(change, key = null) {
  if (!(key && burst === key)) { undo.push(JSON.stringify(P)); if (undo.length > 200) undo.shift(); redo.length = 0; }
  burst = key;
  change();
  refresh();
}
addEventListener('pointerup', () => { burst = null; });
function step(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(P)); P = JSON.parse(from.pop()); cur = Math.min(cur, P.scenes.length - 1); sel = null; burst = null; refresh();
}
const dirtyAll = () => JSON.stringify(P) !== JSON.stringify(saved);
const usedClips = (e) => (e.type === 'solo' ? [e.clip] : e.type === 'trio' ? e.panes.map((p) => p.clip) : []);
function dirty(e) {
  const old = saved.scenes.find((x) => x.id === e.id);
  return !old || JSON.stringify(old) !== JSON.stringify(e) || usedClips(e).some((k) => JSON.stringify(P.clips[k]) !== JSON.stringify(saved.clips[k]));
}
addEventListener('beforeunload', (event) => { if (dirtyAll()) event.preventDefault(); });

// ---- 画面 ----
// 書体は build.py の MAIN・BIG・GEKI と同じ。a・d は書き出し（libass）が行の高さに使う値（フォントの usWinAscent・usWinDescent、100px あたり）。
const METRICS = { Main: { a: 100, d: 33.3 }, Big: { a: 116, d: 28.8 }, Geki: { a: 93.16, d: 21.29 } };
const metrics = (font) => METRICS[font];
const GEKI_FS = 0.87; const geki = (s) => s.replaceAll('〜', '～');   // 玉ねぎ楷書の「〜」は字形が空
const units = (s) => Math.max(...s.split('\n').map((row) => [...row].reduce((n, c) => n + (c.codePointAt(0) < 256 ? 0.55 : 1), 0))) || 1;
function text(str, { x, y, an = 2, size, font = 'Main', fill = '#fff', line = '#101020', bord = 9, box = null, shadow = 3, under = 0, pop = 1, rot = 0 }) {
  if (font === 'Geki') { size = Math.round(size * GEKI_FS); str = geki(str); }
  const { a, d } = metrics(font); const px = (size * 100) / (a + d); const rows = str.split('\n'); const height = rows.length * size;
  ctx.save(); ctx.translate(x, y); ctx.rotate((-rot * Math.PI) / 180); ctx.scale(pop, pop);
  ctx.font = `${px}px ${font}`; ctx.lineJoin = 'round';
  const align = an % 3; ctx.textAlign = align === 1 ? 'left' : align === 0 ? 'right' : 'center';
  const top = an <= 3 ? -height : an <= 6 ? -height / 2 : 0;
  rows.forEach((row, i) => {
    const base = top + i * size + (a * px) / 100;
    if (box) { const w = ctx.measureText(row).width; const left = align === 1 ? 0 : align === 0 ? -w : -w / 2; ctx.fillStyle = box; ctx.fillRect(left - 12, top + i * size - 12, w + 24, size + 24); } else {
      if (under) { ctx.save(); ctx.shadowColor = '#000'; ctx.shadowBlur = 14; ctx.strokeStyle = '#000000b0'; ctx.lineWidth = under * 2; ctx.strokeText(row, 0, base); ctx.restore(); }
      if (shadow) { ctx.fillStyle = ctx.strokeStyle = '#0008'; ctx.lineWidth = bord * 2; ctx.strokeText(row, shadow, base + shadow); }
      ctx.strokeStyle = line; ctx.lineWidth = bord * 2; ctx.strokeText(row, 0, base);
    }
    ctx.fillStyle = fill; ctx.fillText(row, 0, base);
  });
  ctx.restore();
}
const popIn = (age, from, ms) => (age < 0 ? 1 : from + (1 - from) * clamp((age * 1000) / ms, 0, 1));
const shaking = (age, ms, base) => { const k = Math.floor((age * 1000) / 50); return k * 50 < ms ? base + (k % 2 ? 3 : -3) * (1 - (k * 50) / ms) : base; };
function rays(seed) {
  ctx.save(); ctx.fillStyle = '#ffffffb0'; ctx.beginPath();
  for (let i = 0; i < 46; i += 1) {
    const rnd = (n) => { const v = Math.sin(seed * 91.7 + i * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
    const th = rnd(1) * Math.PI * 2; const w = 0.006 + rnd(2) * 0.016; const r = 0.72 + rnd(3) * 0.28;
    ctx.moveTo(960 + 1250 * Math.cos(th + w), 540 + 1250 * Math.sin(th + w)); ctx.lineTo(960 + 1250 * Math.cos(th - w), 540 + 1250 * Math.sin(th - w)); ctx.lineTo(960 + 1000 * r * Math.cos(th), 540 + 620 * r * Math.sin(th));
  }
  ctx.fill(); ctx.restore();
}
const flash = (age, x = 0, w = W) => { if (age >= 0 && age < 0.066) { ctx.fillStyle = '#ffffff80'; ctx.fillRect(x, 0, w, H); } };
const crop = (v, [x, y, w, hh], dx, dy, dw, dh) => { if (v.readyState >= 2) ctx.drawImage(v, x / 2, y / 2, w / 2, hh / 2, dx, dy, dw, dh); };

const HOLD = 0.7; const CLOSE = { trio: 1.9, solo: 2.1 }; const FLAME = ['#fff640', '#ffe030', '#ffb820', '#ff841c', '#ff501c', '#f02424'];
const PALE = ['#ffffff', '#ffffe0', '#fffaa8', '#fff470', '#ffec48', '#ffe030'];   // 縁が赤い人の叫び
const fillOf = (line) => { const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(line.slice(i, i + 2), 16)); return r > 180 && g < 110 && b < 140 ? [PALE, `rgb(${[r, g, b].map((v) => Math.round(v * 0.65))})`] : [FLAME, line]; };
const place = (u, v, w, hh, z) => [(u - clamp(u - w / z / 2, 0, w - w / z)) * z, (v - clamp(v - hh / z / 2, 0, hh - hh / z)) * z];
function ring(x, y, r, age) { if (age < 0) return; const k = popIn(age, 2.6, 130); for (const [w, c] of [[26, '#fff'], [16, '#f01e1e']]) { ctx.beginPath(); ctx.arc(x, y, r * k, 0, 7); ctx.lineWidth = w; ctx.strokeStyle = c; ctx.stroke(); } }
function lens(draw, x, y, r) {   // 輪の中だけ色を残す
  ctx.filter = 'grayscale(.9) brightness(.7)'; draw(); ctx.filter = 'none'; ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip(); draw(); ctx.restore();
}
function yell(str, { x, y, size, line, age }) {
  const [paint, edge] = fillOf(line);
  const k = Math.floor(age / 0.05); const rnd = (n) => { const v = Math.sin(k * 12.9898 + n * 78.233) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  const amp = Math.max(0.3, 1 - k / 14) * size * 0.055; const pop = 1 + Math.max(0, 0.6 - k * 0.3); const rows = geki(str).split('\n'); const { a, d } = metrics('Geki'); const fs = Math.round(size * GEKI_FS);
  ctx.save(); ctx.translate(x + rnd(1) * amp, y + rnd(2) * amp); ctx.rotate(((3 - rnd(3) * Math.max(0.4, 2.4 - k * 0.15)) * Math.PI) / 180); ctx.scale(pop, pop);
  ctx.font = `${(fs * 100) / (a + d)}px Geki`; ctx.letterSpacing = `${Math.round(size * 0.05)}px`; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
  rows.forEach((row, i) => {
    const mid = (i - (rows.length - 1) / 2) * size * 0.98; const base = mid - fs / 2 + (fs * a) / (a + d);
    ctx.globalAlpha = 0.7; for (const [ox, c] of [[-0.05, '#ff2a2a'], [0.05, '#30e0ff']]) { ctx.strokeStyle = c; ctx.lineWidth = size * 0.12; ctx.strokeText(row, ox * size, base); } ctx.globalAlpha = 1;
    for (const [w, c] of [[0.23, '#fff'], [0.15, edge]]) { ctx.strokeStyle = c; ctx.lineWidth = size * w; ctx.strokeText(row, 0, base); }
    const g = ctx.createLinearGradient(0, mid - size * 0.36, 0, mid + size * 0.36); paint.forEach((c, q) => { g.addColorStop(q / 6, c); g.addColorStop((q + 1) / 6, c); }); ctx.fillStyle = g; ctx.fillText(row, 0, base);
  });
  ctx.restore();
}
function nextClip() {
  for (const e of [...P.scenes.slice(cur + 1), ...P.scenes]) if (e.type === 'solo') return [e.clip, e.cuts[0][0]]; else if (e.type === 'trio') return [e.panes[1].clip, e.panes[1].start];
  return null;
}
/** 1 人の場面の、止まる時間・顔への寄り・小窓の時間（build.py の solo と同じ決まり） */
function plan(e) {
  const m = mapper(e.cuts); const clip = P.clips[e.clip]; const dt = deathOf(e); const t0 = dt === null ? null : Math.round(m(dt) * 30) / 30;
  const left = dt === null ? 0 : Math.min(e.cuts.find(([a, b]) => a <= dt && dt <= b)[1] - dt, HOLD); const hold = left > 0.2 ? Math.floor(left * 30) / 30 : 0;
  const freeze = clip.spot && hold ? t0 + hold : 0; const late = (q) => (freeze && t0 <= q && q < freeze ? freeze : q);
  const edges = [0]; for (const [a, b] of e.cuts) edges.push(edges.at(-1) + b - a);
  const zooms = e.zooms.map(([a, b]) => { const q0 = m(a); const q1 = m(b); const first = edges.find((x) => q0 - x >= 0 && q0 - x < 0.25); const end = edges.find((x) => x - q1 >= 0 && x - q1 < 0.25); const at = late(first ?? q0); return { q0: at, q1: end ?? q1, first: first !== undefined || at === freeze, end: end !== undefined }; });
  const shouts = (e.shouts ?? []).map((x) => ({ kind: x.kind, q0: late(m(x.from)), q1: m(x.to) })); const rep = e.replay ?? (dt === null ? '' : e.clip); const wins = [];
  if (rep && P.clips[rep]?.death !== undefined) for (const x of zooms) {
    let q0 = x.q0 + 0.12; const q1 = x.end ? x.q1 - 0.04 : x.q1 - 0.13; for (const y of shouts) if (y.kind === 'face' && y.q0 < q0 + 0.8 && y.q1 > q0) q0 = y.q1;
    if (q1 - q0 >= 0.8 && !(dt !== null && rep === e.clip && q0 < t0 + hold)) wins.push([q0, q1]);
  }
  const near = [...shouts.filter((x) => x.kind === 'face'), ...zooms].sort((a, b) => a.q0 - b.q0); near.slice(1).forEach((x, i) => { const b = near[i].q1; if (x.q0 - b > 0 && x.q0 - b < 0.5) zooms.push({ q0: b, q1: x.q0, first: true, end: true }); });
  return { m, clip, dt, t0, hold, zooms, shouts, rep, wins };
}
function paint() {
  const e = scene(); ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0); ctx.filter = 'none'; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (spotting) {
    const c = P.clips[spotting]; const i = e.type === 'trio' ? e.panes.findIndex((p) => p.clip === spotting) : 0; crop(stills[i], [0, 0, W, H], 0, 0, W, H); if (c.spot) ring(c.spot[0], c.spot[1], (c.ring ?? 88) / 1.42, 1);
    text('やられた本人をクリック', { x: 960, y: 1040, size: 70 }); return;
  }
  if (e.type === 'solo') paintSolo(e); else if (e.type === 'trio') paintTrio(e); else paintCard(e);
}
function paintSolo(e) {
  const { m, clip, t0, hold, zooms, shouts, rep, wins } = plan(e); const D = length(e); const col = css(P.colors[clip.who]); const [x, y, fw] = clip.face; const fx = x + fw / 2;
  let z = 1; let cx = 960; let cy = 540; let sx = 0; let sy = 0; const n = t * 30; const frozen = t0 !== null && hold && t >= t0 && t < t0 + hold;
  if (t0 !== null && t >= t0) { const amp = Math.max(0, 1 - (t - t0) / 0.45); z += 0.07 * amp; sx = 26 * amp * Math.sin(n * 2.6); sy = sx * 0.6; }
  if (frozen && clip.spot) { z += CLOSE.solo - 1; [cx, cy] = clip.spot; }
  for (const q of shouts) if (t >= q.q0 && t < q.q1) {
    const amp = Math.max(0.35, 1 - (t - q.q0) / 0.8); z += 0.1; sx += 34 * amp * Math.sin(n * 2.7); sy += 26 * amp * Math.sin(n * 3.9);
    if (q.kind === 'face') { z += Math.min(1, (t - q.q0) / 0.08 + 0.2); cx = fx; cy = Math.min(y + fw * 0.58, y + 467 - fw * 0.5); }
  }
  for (const q of zooms) if (t >= q.q0 && t < q.q1) { z += 0.8 * (q.first ? 1 : clamp((t - q.q0) / 0.13, 0, 1)) * (q.end ? 1 : clamp((q.q1 - t) / 0.13, 0, 1)); cx = fx; cy = y + fw * 0.42; }
  z = Math.min(2.1, z); const w = W / z; const hh = H / z; const draw = () => crop(frozen ? stills[0] : vids[0], [clamp(cx - w / 2 + sx, 0, W - w), clamp(cy - hh / 2 + sy, 0, H - hh), w, hh], 0, 0, W, H);
  const at = clip.spot && place(clip.spot[0], clip.spot[1], W, H, CLOSE.solo); const rad = Math.floor((clip.ring ?? 88) * 1.48);
  if (frozen && at) lens(draw, at[0], at[1], rad); else draw();
  if (t0 !== null) flash(t - t0);
  for (const q of shouts) if (t >= q.q0 && t < q.q1) { if (q.kind === 'red' && t < q.q0 + 0.2) { ctx.fillStyle = '#ff101033'; ctx.fillRect(0, 0, W, H); } rays(Math.floor(t / 0.07)); }
  for (const [q0, q1] of wins) if (t >= q0 && t < q1) {
    const { G, cw, ch, rx, ry, spot } = replayBox(rep); const bw = 690; const bh = (bw * ch) / cw; const bx = fx < 960 ? 1200 : 30; const rc = css(P.colors[P.clips[rep].who]); const u = t - q0;
    ctx.fillStyle = '#101018d1'; ctx.fillRect(bx > 960 ? 1170 : 0, 0, 750, H); ctx.fillStyle = rc; ctx.fillRect(bx - 8, 142, bw + 16, bh + 16); crop(again, [rx, ry, cw, ch], bx, 150, bw, bh);
    if (G && u >= 1.4) ring(bx + ((spot[0] - rx) * bw) / cw, 150 + ((spot[1] - ry) * bh) / ch, 74, u - 1.4);
    const tag = e.replayLabel ?? (rep === e.clip ? 'さっきのミス' : 'あの時のミス'); if (tag) text(tag, { x: bx + bw / 2, y: 150 + bh + 22, an: 8, size: 44, box: rc });
  }
  if (frozen && at) {
    const lx = clamp(at[0], 330, 1590); const low = at[1] > 420; ring(at[0], at[1], rad, t - t0);
    text(clip.miss ?? 'ミス！', { x: lx, y: low ? at[1] - rad - 110 : at[1] + rad + 110, an: 5, font: 'Geki', size: 190, line: '#c81e1e', bord: 12, shadow: 0, pop: popIn(t - t0, 1.9, 110), rot: shaking(t - t0, 400, -8) });
    if (clip.cause && t >= t0 + 0.12) text(clip.cause, { x: lx, y: low ? at[1] + rad + 60 : at[1] + rad + 250, an: 5, size: 90, fill: '#ffe840', bord: 11, under: 34, shadow: 0, pop: popIn(t - t0 - 0.12, 1.4, 110) });
  }
  text(clip.who, { x: 34, y: 34, an: 7, size: 54, box: col });
  if (e.label && t >= 0.05 && t < Math.min(2.2, D)) text(e.label, { x: 34, y: 125, an: 7, size: 70, fill: '#ffe840', bord: 8, shadow: 0, pop: popIn(t - 0.05, 1.3, 110) });
  for (const s of e.subs) {
    const a = m(s.from); const b = m(s.to); if (t < a || t >= b) continue;
    const two = s.text.includes('\n'); const big = s.style === 'big'; const line = css(P.colors[s.who ?? clip.who]);
    if (s.style === 'yell') {
      const mates = Object.values(P.clips).filter((c) => c.video === clip.video); const duo = new Set(mates.map((c) => c.who)).size > 1; const size = Math.min(two ? 160 : duo ? 190 : 215, Math.floor((duo ? 1250 : 1700) / units(s.text))); let mid = 960;
      if (duo) { const f = mates.find((c) => c.who === (s.who ?? clip.who)).face; const half = (units(s.text) * size) / 2 + 50; mid = clamp(place(f[0] + f[2] / 2, 700, W, H, 2.1)[0], half, W - half); }   // 2 人が並ぶ配信では、叫んだ人の下に出す
      yell(s.text, { x: mid, y: two ? 885 : 930 - Math.round(size * 0.13), size, line, age: t - a });
    }
    else if (s.style === 'full') {
      if (t < a + 0.9) rays(Math.floor(t / 0.07));
      const full = Math.min(300, Math.floor(1800 / units(s.text)));
      text(s.text, { x: 960, y: two ? 790 : 860, an: 5, font: 'Geki', size: two ? Math.min(full, 200) : full, line, bord: 16, shadow: 6, pop: popIn(t - a, 1.7, 110), rot: shaking(t - a, 700, -4) });
    } else {
      const size = Math.min(big ? (two ? 112 : 124) : s.style === 'small' ? 60 : 84, Math.floor(1720 / units(s.text)));
      text(s.text, { x: 960, y: 1036, size, font: big ? 'Big' : 'Main', line, bord: big ? 13 : 9, shadow: big ? 5 : 3, under: big ? 24 : 19, pop: big ? popIn(t - a, 1.25, 90) : 1 });
    }
  }
}
function replayBox(key) {
  const c = P.clips[key]; const G = c.game; const spot = c.spot ?? [G[0] + G[2] / 2, G[1] + G[3] / 2]; const cw = G[2] * 0.72; const ch = G[3] * 0.72;
  return { G, cw, ch, spot, rx: clamp(spot[0] - cw / 2, G[0], G[0] + G[2] - cw), ry: clamp(spot[1] - ch / 2, G[1], G[1] + G[3] - ch) };
}
function paintTrio(e) {
  const D = length(e);
  e.panes.forEach((p, c) => {
    const clip = P.clips[p.clip]; const col = css(P.colors[clip.who]); const o = e.ending ? Infinity : clip.death - p.start; const cx = 320 + 640 * c; const G = clip.game; const hit = t >= o; const close = Boolean(clip.spot) && !e.ending && !clip.pass;
    const z = close && hit ? 1 + (CLOSE.trio - 1) * 1 : 1; const u = close ? ((clip.spot[0] - G[0]) * 640) / G[2] : 320; const v = close ? ((clip.spot[1] - G[1]) * 540) / G[3] : 270; const w = 640 / z; const hh = 540 / z;
    const x0 = clamp(u - w / 2, 0, 640 - w); const y0 = clamp(v - hh / 2, 0, 540 - hh); const [sx, sy] = place(u, v, 640, 540, CLOSE.trio); const rad = clip.ring ?? 88;
    const draw = () => crop(hit ? stills[c] : vids[c], [G[0] + (x0 * G[2]) / 640, G[1] + (y0 * G[3]) / 540, (w * G[2]) / 640, (hh * G[3]) / 540], 640 * c, 0, 640, 540);
    ctx.save(); ctx.beginPath(); ctx.rect(640 * c, 0, 640, 540); ctx.clip(); if (close && hit) lens(draw, 640 * c + sx, sy, rad); else draw(); ctx.restore();
    const loud = e.subs.some((s) => s.pane === c && s.style === 'yell' && t >= s.from - p.start && t < s.to - p.start); const fz = loud ? 1.22 : 1; const [fx, fy, fw] = clip.face; const fh = fw * 0.84375; const n = t * 30; const k = fw / 1280;
    crop(vids[c], [clamp(fx + (fw - fw / fz) / 2 + (loud ? 24 * k * Math.sin(n * 2.7) : 0), fx, fx + fw - fw / fz), clamp(fy + fh * 0.45 - fh / fz / 2 + (loud ? 18 * k * Math.sin(n * 3.9) : 0), fy, fy + fh - fh / fz), fw / fz, fh / fz], 640 * c, 540, 640, 540);
    flash(t - o, 640 * c, 640); if (close) ring(640 * c + sx, sy, rad, t - o);
    text(clip.who, { x: cx, y: 540, an: 5, size: 54, box: col });
    for (const s of e.subs) if (s.pane === c && t >= s.from - p.start && t < s.to - p.start) {
      const two = s.text.includes('\n'); if (s.style === 'yell') { const size = Math.min(two ? 120 : 150, Math.floor(600 / units(s.text))); yell(s.text, { x: cx, y: 1000 - size * (two ? 0.95 : 0.45), size, line: col, age: t - Math.max(0, s.from - p.start) }); } else text(s.text, { x: cx, y: 1050, size: Math.min(58, Math.floor(590 / units(s.text))), line: col, bord: 7 });
    }
    if (hit) text(clip.pass ? '通過！' : clip.miss ?? 'ミス！', { x: cx, y: clip.missY ?? (!close ? 275 : sy >= 260 ? 95 : 410), an: 5, font: 'Geki', size: 150, fill: clip.pass ? YELLOW : '#fff', line: clip.pass ? '#101020' : '#c81e1e', bord: 12, shadow: 0, pop: popIn(t - o, 1.9, 110), rot: clip.pass ? 0 : shaking(t - o, 400, -8) });
    if (close && clip.cause && t >= o + 0.15) text(clip.cause, { x: cx, y: sy >= 260 ? (sy < 320 ? 440 : 225) : sy > 190 ? 60 : 300, an: 5, size: 62, fill: '#ffe840', bord: 9, shadow: 0, pop: popIn(t - o - 0.15, 1.4, 110) });
  });
  ctx.fillStyle = '#fff'; ctx.fillRect(637, 0, 6, H); ctx.fillRect(1277, 0, 6, H);
  for (const s of e.subs) if (s.pane === null && t >= s.from && t < s.to) text(s.text, { x: 960, y: 130, an: 5, font: 'Big', size: Math.min(130, Math.floor(1500 / units(s.text))), fill: YELLOW, line: '#c81e1e', bord: 16, shadow: 6, pop: popIn(t - s.from, 1.4, 110) });
  if (e.caption && t >= D - 1.5) { if (t < D - 0.8) rays(Math.floor(t / 0.07)); text(e.caption, { x: 960, y: 985, an: 5, font: 'Big', size: Math.min(150, Math.floor(1650 / units(e.caption))), fill: YELLOW, line: '#c81e1e', bord: 16, shadow: 6, pop: popIn(t - D + 1.5, 1.6, 110) }); }
}
// ---- 題名（title.py と同じ動き）----
const HIT = { cutin: 1.45, brush: 1.65 }; const titleArt = {};
function art(name) {
  if (!titleArt[name]) { const img = new Image(); titleArt[name] = img; img.onload = () => paint(); img.src = `/__cv/same-spot/${M.name}/title/${name}.png?v=${Date.now()}`; }
  return titleArt[name].complete && titleArt[name].naturalWidth ? titleArt[name] : null;
}
function brushText(str, { x, y, em, rot, layers, fill = '#fff', pop = 1, gap = 0 }) {   // layers: [太さ, 色, 下へのずれ]
  ctx.save(); ctx.translate(x, y); ctx.rotate((-rot * Math.PI) / 180); ctx.scale(pop, pop); ctx.font = `${em}px Geki`; ctx.letterSpacing = `${gap}px`; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; const base = em * 0.359;
  for (const [w, c, dy] of layers) { ctx.fillStyle = ctx.strokeStyle = c; ctx.lineWidth = w * 2; ctx.strokeText(str, 0, base + dy); ctx.fillText(str, 0, base + dy); }
  if (fill === 'gold') { const g = ctx.createLinearGradient(0, -em * 0.52, 0, em * 0.52); for (const [p, c] of [[0.12, '#fffbd0'], [0.42, '#ffe45a'], [0.6, '#ffb400'], [0.88, '#fff09a']]) g.addColorStop(p, c); ctx.fillStyle = g; } else ctx.fillStyle = fill;
  ctx.fillText(str, 0, base); ctx.restore();
}
function paintTitle(e) {
  const T = HIT[e.look]; const shake = (amp, f) => (t >= T && t <= T + 0.4 ? amp * (1 - (t - T) / 0.4) * Math.sin(t * f) : 0); const main = geki(e.main).replaceAll('\n', '');
  if (e.look === 'cutin') {
    ctx.fillStyle = '#0b0714'; ctx.fillRect(0, 0, W, H);
    e.faces.forEach((f, i) => { const t0 = 0.1 + 0.3 * i; const img = art(`p${i}`); if (t >= t0 && img) ctx.drawImage(img, [-60, 592, 1245][i] + shake(16, 90), -40 + [-1, 1, -1][i] * 1200 * Math.max(0, 1 - (t - t0) / 0.14) ** 2 + shake(22, 70)); });
    if (t >= T - 0.45) { ctx.globalAlpha = clamp((t - T + 0.45) / 0.12, 0, 1); const g = ctx.createLinearGradient(0, 500, 0, 671); g.addColorStop(0, '#0b071400'); g.addColorStop(1, '#0b0714e6'); ctx.fillStyle = g; ctx.fillRect(0, 500, W, H - 500); ctx.globalAlpha = 1; }
    e.faces.forEach((f, i) => { if (t >= 0.24 + 0.3 * i) text(f.who, { x: [290, 948, 1590][i], y: 552, an: 5, size: 46, box: css(P.colors[f.who]) }); });
    if (t >= T - 0.35) text(e.top, { x: 960, y: 655, an: 5, size: 108, bord: 13, shadow: 0 });
    if (t >= T) {
      if (t < T + 0.45) rays(Math.floor(t / 0.07)); const em = Math.min(270, Math.floor(1500 / units(e.main)));
      brushText(main, { x: 960 + (e.main.endsWith('。') ? 0.24 * em : 0), y: 872, em, rot: 2, gap: -Math.round(em * 0.078), fill: 'gold', pop: popIn(t - T, 2.4, 130), layers: [[25, '#fff', 15], ...[15, 12, 9, 6, 3].map((dy) => [18, '#7a3a00', dy]), [23, '#fff', 0], [18, '#5a1200', 0]] });
      for (const [x, y, s, d] of [[180, 640, 96, 0], [1720, 640, 116, 0.15], [1790, 830, 66, 0.3], [70, 970, 56, 0.4]]) { if (t < T + 0.25 + d) continue; const k = s * 0.5; ctx.fillStyle = '#fff'; ctx.beginPath(); for (let q = 0; q < 8; q++) { const r = q % 2 ? k * 0.2 : k; ctx.lineTo(x + r * Math.sin((q * Math.PI) / 4), y - r * Math.cos((q * Math.PI) / 4)); } ctx.fill(); }
      if (e.sub && t >= T + 0.5) text(e.sub, { x: 1884, y: 1044, an: 3, size: 44, box: '#120d1c' });
    }
  } else {
    ctx.fillStyle = '#0a0808'; ctx.fillRect(0, 0, W, H); const img = art('mono'); if (img) ctx.drawImage(img, -20 + shake(18, 90), -11 + shake(10, 70), 1960, 1102);
    if (t < T) { ctx.fillStyle = '#080808b7'; ctx.fillRect(0, 0, W, H); } else if (t < T + 0.5) rays(Math.floor(t / 0.07));
    if (t >= 0.35) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * clamp((t - 0.35) / 0.2, 0, 1), H); ctx.clip(); ctx.fillStyle = '#c4101c'; ctx.beginPath(); for (let i = 0; i <= 96; i++) { const back = i > 48; const u = (back ? 96 - i : i) / 48; const w = 150 * (1 - 0.22 * u) * (0.55 + 0.45 * Math.min(1, u * 9)); ctx.lineTo(-90 + 2100 * u, 770 - 183 * (u - 0.5) + (back ? w : -w) + 6 * Math.sin(i * 2.3)); } ctx.fill(); ctx.restore(); }
    if (t >= 0.75) brushText(geki(e.top), { x: 450, y: 560, em: 130, rot: 5, pop: popIn(t - 0.75, 1.7, 110), layers: [[13, '#0a0808', 0]] });
    // 3 拍で出す。字の位置は全部そろった時と同じ
    const em = Math.min(300, Math.floor(1780 / units(e.main))); const n = main.length; const cut = [0, Math.round(n / 3), Math.round((n * 2) / 3), n]; ctx.font = `${em}px Geki`; ctx.letterSpacing = '0px'; const all = ctx.measureText(main).width; const c = Math.cos((5 * Math.PI) / 180); const s = Math.sin((5 * Math.PI) / 180);
    [T - 0.6, T - 0.3, T].forEach((at, q) => { if (t < at) return; ctx.font = `${em}px Geki`; const part = main.slice(cut[q], cut[q + 1]); const mid = ctx.measureText(main.slice(0, cut[q])).width + ctx.measureText(part).width / 2 - all / 2; const pop = popIn(t - at, q === 2 ? 1.5 : 1.25, 110); brushText(part, { x: 960 + mid * pop * c, y: 775 - mid * pop * s, em, rot: 5, pop, layers: [[18, '#0a0808', 0]] }); });
    if (e.sub && t >= T + 0.65) text(e.sub, { x: 960, y: 1010, an: 5, size: 62, bord: 8, shadow: 0 });
  }
  flash(t - T);
}
function paintCard(e) {
  ctx.fillStyle = '#20242e'; ctx.fillRect(0, 0, W, H); const yellow = '#ffe840';
  if (e.type === 'hours') {
    text(e.top, { x: 960, y: 170, an: 5, size: 76, fill: yellow, bord: 8, shadow: 0 });
    e.rows.forEach(([name, value], i) => {
      const at = 0.4 + i * 0.75; const y = 370 + i * 165;
      if (t >= at) text(name, { x: 330, y, an: 4, size: 92, line: css(P.colors[name]) });
      if (t >= at + 0.2) text(value, { x: 1600, y, an: 6, font: 'Big', size: i === e.rows.length - 1 ? 150 : 118, fill: yellow, bord: 13, shadow: 5, pop: popIn(t - at - 0.2, 1.5, 110) });
    });
    if (t >= 3) { text(e.main, { x: 960, y: 900, an: 5, size: 64, bord: 8, shadow: 0 }); text(e.sub, { x: 960, y: 1010, an: 5, size: 36, fill: '#d0d0d0', bord: 5, shadow: 0 }); }
    return;
  }
  if (e.look) { paintTitle(e); return; }
  const next = nextClip(); if (next) { const G = P.clips[next[0]].game; const hh = (G[2] * 9) / 16; ctx.filter = 'blur(5px) brightness(.72)'; crop(vids[0], [G[0], G[1] + (G[3] - hh) / 2, G[2], hh], 0, 0, W, H); ctx.filter = 'none'; }
  const steps = P.scenes.filter((x) => x.type === 'card' && !x.title); const now = steps.indexOf(e);
  if (!e.title && steps.length > 1) steps.forEach((x, q) => { const at = 960 + (q - (steps.length - 1) / 2) * 130; if (q) { ctx.fillStyle = q > now ? '#ffffff70' : YELLOW; ctx.fillRect(at - 130, 957, 130, 6); } ctx.beginPath(); ctx.arc(at, 960, q === now ? 30 : 16, 0, 7); ctx.fillStyle = q > now ? '#fff' : q === now ? '#f01e1e' : YELLOW; ctx.strokeStyle = '#101020'; ctx.lineWidth = 10; ctx.stroke(); ctx.fill(); });
  if (e.title && t < 0.5) rays(Math.floor(t / 0.07));
  text(e.main, { x: 960, y: 540, an: 5, font: 'Big', size: Math.min(190, Math.floor(1650 / units(e.main))), fill: e.title ? YELLOW : '#fff', line: '#c81e1e', bord: 16, shadow: 6, pop: popIn(t, 1.3, 130) });
  text(e.top, { x: 960, y: e.title ? 230 : 350, an: 5, size: 64, fill: yellow, bord: 8, shadow: 0 });
  if (t >= 0.3) text(e.sub, { x: 960, y: e.title ? 860 : 740, an: 5, size: 52, bord: 8, shadow: 0 });
}

// ---- 再生 ----
function wanted() {   // [{v, clip, at, run, loud}]
  const e = scene();
  if (spotting) { const i = e.type === 'trio' ? e.panes.findIndex((p) => p.clip === spotting) : 0; return [{ v: stills[i], clip: spotting, at: P.clips[spotting].death + 0.004 }]; }
  if (e.type === 'solo') {
    const { dt, rep, wins } = plan(e); const out = [{ v: vids[0], clip: e.clip, at: inverse(e.cuts, t), run: true, loud: true }]; if (dt !== null) out.push({ v: stills[0], clip: e.clip, at: dt + 0.004 });
    if (wins.length) { const win = wins.find(([a, b]) => t >= a && t < b); const u = win ? t - win[0] : 0; out.push({ v: again, clip: rep, at: Math.max(0, P.clips[rep].death + Math.min(0, u - 1.4) + 0.004), run: Boolean(win), hold: u >= 1.4 }); }
    return out;
  }
  if (e.type === 'trio') return e.panes.flatMap((p, c) => { const o = e.ending ? Infinity : P.clips[p.clip].death - p.start; const main = { v: vids[c], clip: p.clip, at: p.start + t, run: true, loud: t < o + 0.9 }; return e.ending ? [main] : [main, { v: stills[c], clip: p.clip, at: P.clips[p.clip].death + 0.004 }]; });
  const next = e.type === 'card' && !e.look && nextClip(); if (next) return [{ v: vids[0], clip: next[0], at: Math.max(0, (P.clips[next[0]].death ?? next[1] + 2) - 2) + t, run: true }];
  return [];
}
function sync(force = false) {
  const use = wanted();
  for (const { v, clip, at, run, loud, hold } of use) {
    const url = `${API}/proxy/${clip}.mp4`;
    if (v.dataset.clip !== clip) { v.dataset.clip = clip; v.src = url; v.addEventListener('loadeddata', () => { v.currentTime = at; }, { once: true }); }
    v.muted = !loud; v.volume = scene().type === 'trio' ? 0.6 : 1;
    const go = playing && mode === 'edit' && run && !hold;
    if (go) { if (Math.abs(v.currentTime - at) > 0.18) v.currentTime = at; if (v.paused) v.play().catch(() => {}); } else { if (!v.paused) v.pause(); if (force || Math.abs(v.currentTime - at) > 0.02) { if (!v.seeking) v.currentTime = at; } }
  }
  for (const v of all) if (!use.some((x) => x.v === v) && !v.paused) v.pause();
}
let last = performance.now();
function frame(now) {
  const dt = (now - last) / 1000; last = now;
  if (mode === 'edit') {
    if (playing) { t += Math.min(dt, 0.1); if (t >= length(scene())) { t = Math.max(0, length(scene()) - 0.01); playing = false; controls(); } }
    sync(); paint(); moveHead();
  }
  requestAnimationFrame(frame);
}
function seek(x) { t = clamp(x, 0, Math.max(0, length(scene()) - 0.01)); }
function toggle() {
  spotting = null; if (mode !== 'edit') { if (done.paused) done.play(); else done.pause(); return; }
  if (!playing && t >= length(scene()) - 0.05) t = 0;
  playing = !playing; controls();
}
function setMode(next) {
  mode = next; playing = false; all.forEach((v) => v.pause());
  if (mode === 'edit') done.pause();
  else {
    const src = mode === 'scene' ? `${API}/scene/${state.scenes[cur]?.file}` : `${API}/output.mp4?v=${state.total}-${state.scenes.map((s) => s.file).join('').length}`;
    if (!done.src.endsWith(src)) done.src = src;
    if (mode === 'full') { const at = state.starts?.[cur] ?? 0; if (done.readyState) done.currentTime = at; else done.addEventListener('loadedmetadata', () => { done.currentTime = at; }, { once: true }); }
  }
  controls();
}

// ---- 保存と書き出し ----
const msg = h('div', { id: 'msg', role: 'status' });
const say = (value, bad = false) => { msg.textContent = value; msg.className = bad ? 'bad' : ''; };
async function post(url, body) {
  const res = await fetch(`${API}/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({})); if (!res.ok) throw new Error(data.error ?? '失敗しました。'); return data;
}
async function save() {
  if (!dirtyAll()) { say('変更はありません。'); return true; }
  const sent = structuredClone(P);
  try {
    const data = await post('save', { scenes: sent.scenes, clips: sent.clips, tag }); tag = data.tag; state = data.state; saved = sent; say('保存しました。'); refresh(); return true;
  } catch (error) { say(error.message, true); return false; }
}
let busy = false;
async function render(whole) {
  if (busy) return; busy = true; controls();
  try {
    if (dirtyAll() && !await save()) return;
    await post('render', whole ? {} : { scene: cur }); const began = Date.now();
    for (;;) {
      await new Promise((ok) => { setTimeout(ok, 900); });
      const next = await (await fetch(`${API}/state`)).json(); state = next; list();
      if (!next.job?.running) { if (next.job?.error) throw new Error(next.job.error); break; }
      say(`${whole ? '全部を書き出し中' : 'この場面を描いています'}（${Math.round((Date.now() - began) / 1000)} 秒、残り ${next.scenes.filter((s) => !s.ready).length} 場面）`);
    }
    say(whole ? '書き出しました。「通し」で BGM 付きの完成を見られます。' : '描き直しました（BGM は「全部を書き出す」で入ります）。'); setMode(whole ? 'full' : 'scene');
  } catch (error) { say(error.message, true); } finally { busy = false; controls(); }
}

// ---- 部品 ----
const TYPE = { trio: '3 画面', solo: '1 人', card: '仕切り', hours: '時間' };
const title = (e) => (e.type === 'solo' ? P.clips[e.clip].who : e.type === 'trio' ? (e.ending ? 'エンディング' : '3 人同時') : e.main.replaceAll('\n', ' '));
const about = (e) => (e.type === 'solo' || e.type === 'trio' ? e.subs.map((s) => s.text.replaceAll('\n', '')).join(' / ') : e.top) || '字幕なし';
const bSave = h('button', { onclick: save, title: 'Ctrl+S' }, '保存');
const bScene = h('button', { onclick: () => render(false) }, 'この場面を描き直す');
const bAll = h('button', { className: 'main', onclick: () => render(true) }, '全部を書き出す');
const bUndo = h('button', { onclick: () => step(undo, redo), title: 'Ctrl+Z' }, '取り消す');
const bRedo = h('button', { onclick: () => step(redo, undo), title: 'Ctrl+Shift+Z' }, 'やり直す');
E.bar.append(...[h('h1', {}, P.title), bUndo, bRedo, msg, M.thumb && h('a', { href: M.thumb, target: '_blank', rel: 'noreferrer', style: { color: '#8ab4ff', whiteSpace: 'nowrap' } }, 'サムネイルを直す'), bSave, bScene, bAll].filter(Boolean));
const stage = h('div', { id: 'stage' }, canvas, done); const ctl = h('div', { id: 'ctl' }); E.view.append(stage, ctl);
const bPlay = h('button', { onclick: toggle, title: 'スペース' }); const time = h('span', { id: 'time' });
const tabs = [['edit', '編集中'], ['scene', 'この場面（書き出し後）'], ['full', '通し']].map(([id, label]) => h('button', { onclick: () => setMode(id), id: `m-${id}` }, label));
ctl.append(bPlay, h('button', { onclick: () => seek(t - 1 / 30), title: '←' }, '−1コマ'), h('button', { onclick: () => seek(t + 1 / 30), title: '→' }, '＋1コマ'), time, ...tabs);
function controls() {
  bPlay.textContent = mode === 'edit' ? (playing ? '停止' : '再生') : '再生 / 停止'; canvas.style.display = mode === 'edit' ? '' : 'none'; done.style.display = mode === 'edit' ? 'none' : '';
  tabs.forEach((b) => { const id = b.id.slice(2); b.className = id === mode ? 'on' : ''; b.disabled = (id === 'scene' && !state.scenes[cur]?.ready) || (id === 'scene' && dirty(scene())) || (id === 'full' && !state.total); });
  bSave.disabled = !dirtyAll() || busy; bScene.disabled = busy || (!dirty(scene()) && state.scenes[cur]?.ready); bAll.disabled = busy || (!dirtyAll() && state.fresh); bUndo.disabled = !undo.length; bRedo.disabled = !redo.length;
}
function pick(i) { cur = i; sel = null; spotting = null; t = 0; playing = false; setMode('edit'); refresh(); sync(true); document.getElementById('scroll').scrollLeft = 0; }
function list() {
  let at = 0; const top = E.list.scrollTop;
  E.list.replaceChildren(...P.scenes.map((e, i) => {
    const flag = dirty(e) ? '未保存' : state.scenes[i]?.ready ? '' : '描き直し待ち'; const from = at; at += length(e);
    return h('button', { className: `${i === cur ? 'now' : ''} ${e.type === 'card' ? 'card' : ''}`, onclick: () => pick(i), 'aria-current': i === cur ? 'true' : 'false' }, flag && h('span', { className: 'flag' }, flag), `${clock(from).slice(0, -3)} ${TYPE[e.type]}・${title(e)}`, h('small', {}, about(e)));
  }), h('p', { style: { padding: '0 8px', color: '#aab2c5' } }, `合計 ${clock(at).slice(0, -3)}`));
  E.list.scrollTop = top;
}

// ---- 右の設定 ----
const number = (label, value, set, stepBy = 0.05) => h('span', { className: 'row' }, h('span', {}, label), h('input', { type: 'number', step: stepBy, value: r2(value), 'aria-label': label, onchange: (ev) => { const v = Number(ev.target.value); if (Number.isFinite(v)) edit(() => set(v)); } }));
const area = (label, value, set) => [h('label', {}, label), h('textarea', { value, 'aria-label': label, oninput: (ev) => { const v = ev.target.value; edit(() => set(v), `text-${label}`); } })];
const input = (label, value, set) => [h('label', {}, label), h('input', { type: 'text', value, 'aria-label': label, oninput: (ev) => { const v = ev.target.value; edit(() => set(v), `text-${label}`); } })];
const choose = (label, value, options, set) => [h('label', {}, label), h('select', { 'aria-label': label, onchange: (ev) => { const v = ev.target.value; edit(() => set(v)); } }, options.map(([v, name]) => h('option', { value: v, selected: v === value }, name)))];
const here = () => { const e = scene(); return e.type === 'solo' ? inverse(e.cuts, t) : t; };
function clipPanel(key, now) {
  const c = P.clips[key]; const out = [h('h2', {}, `${c.who} の素材`), h('p', {}, h('a', { href: `https://www.youtube.com/watch?v=${c.video}&t=${Math.floor(c.from + now)}s`, target: '_blank', rel: 'noreferrer', style: { color: '#8ab4ff' } }, '元の配信をこの時刻で開く'))];
  if (c.death !== undefined) {
    out.push(number('止め絵', c.death, (v) => { c.death = v; }, 0.03), h('button', { onclick: () => edit(() => { c.death = r2(now); }) }, '今のコマで止める'),
      number('3 画面での「ミス！」の高さ（80〜480、0 は自動）', c.missY ?? 0, (v) => { if (v > 0) c.missY = clamp(Math.round(v), 80, 480); else delete c.missY; }, 10),
      h('p', {}, h('button', { className: spotting === key ? 'on' : '', onclick: () => { if (mode !== 'edit') setMode('edit'); playing = false; spotting = spotting === key ? null : key; controls(); side(true); } }, spotting === key ? '選ぶのをやめる' : 'やられた場所を画面で選ぶ')), number('輪の大きさ', c.ring ?? 88, (v) => { c.ring = clamp(Math.round(v), 40, 200); }, 5),
      ...input('原因（クリボー・トゲ など。空なら出さない）', c.cause ?? '', (v) => { if (v) c.cause = v; else delete c.cause; }), ...input('ミスの文字（空なら「ミス！」）', c.miss ?? '', (v) => { if (v) c.miss = v; else delete c.miss; }),
      h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: Boolean(c.pass), onchange: (ev) => { const v = ev.target.checked; edit(() => { if (v) c.pass = true; else delete c.pass; }); } }), 'やられていない（「通過！」と出す）'), h('p', {}, '止め絵は、3 画面と 1 人の場面の両方で変わります。'));
  }
  out.push(h('label', {}, '顔の切り出し（左・上・幅）'), h('span', { className: 'row' }, [0, 1, 2].map((i) => h('input', { type: 'number', step: 10, value: c.face[i], 'aria-label': ['左', '上', '幅'][i], onchange: (ev) => { const v = Math.round(Number(ev.target.value)); if (Number.isFinite(v)) edit(() => { c.face[i] = v; }); } }))));
  return out;
}
const SHOUTS = [['shake', '揺れ + 集中線'], ['face', '揺れ + 顔の特大の寄り'], ['red', '揺れ + 赤く 1 回光る']];
let sideKey = '';
function side(force = false) {
  const e = scene(); const key = `${e.id}|${JSON.stringify(sel)}`; const focus = document.activeElement;
  if (!force && key === sideKey && E.side.contains(focus) && /^(TEXTAREA|INPUT)$/u.test(focus.tagName) && focus.type !== 'number' && focus.type !== 'checkbox') return;   // 文字を打っている間は作り直さない
  sideKey = key; const out = []; const item = sel && sel.kind !== 'pane' ? e[`${sel.kind}s`]?.[sel.i] : null;
  if (sel?.kind === 'sub' && item) {
    const shift = e.type === 'trio' && item.pane !== null ? e.panes[item.pane].start : 0; const at = () => (e.type === 'solo' ? here() : t + shift);
    out.push(h('h2', {}, '字幕'), ...area('文字（改行できます）', item.text, (v) => { item.text = v; }));
    if (e.type === 'solo') out.push(...choose('見た目', item.style, [['', 'ふつう'], ['yell', '叫び（炎の色で揺れる）'], ['big', '大きく弾む'], ['full', '画面いっぱい'], ['small', '小さい']], (v) => { item.style = v; }), ...speakers(e, item));
    else out.push(...choose('出す所', String(item.pane), [['0', P.clips[e.panes[0].clip].who], ['1', P.clips[e.panes[1].clip].who], ['2', P.clips[e.panes[2].clip].who], ['null', '中央の上']], (v) => { const next = v === 'null' ? null : Number(v); const move = (next === null ? 0 : e.panes[next].start) - shift; item.pane = next; item.from = r2(item.from + move); item.to = r2(item.to + move); if (next === null) delete item.style; }), ...(item.pane === null ? [] : choose('見た目', item.style ?? '', [['', 'ふつう'], ['yell', '叫び（顔も寄って揺れる）']], (v) => { if (v) item.style = v; else delete item.style; })));
    out.push(h('label', {}, '時間'), number('始まり', item.from - shift, (v) => { item.from = r2(v + shift); }), h('button', { onclick: () => edit(() => { item.from = r2(at()); }) }, '始まりを今に'), number('終わり', item.to - shift, (v) => { item.to = r2(v + shift); }), h('button', { onclick: () => edit(() => { item.to = r2(at()); }) }, '終わりを今に'));
  } else if (sel?.kind === 'shout' && item) {
    out.push(h('h2', {}, '大声の演出'), ...choose('種類', item.kind, SHOUTS, (v) => { item.kind = v; }), number('始まり', item.from, (v) => { item.from = v; }), number('終わり', item.to, (v) => { item.to = v; }));
  } else if (item) {
    out.push(h('h2', {}, sel.kind === 'cut' ? '使う範囲' : '顔への寄り'), number('始まり', item[0], (v) => { item[0] = v; }), number('終わり', item[1], (v) => { item[1] = v; }));
  } else if (sel?.kind === 'pane') {
    const p = e.panes[sel.i]; out.push(h('h2', {}, `${P.clips[p.clip].who} の画面`), number('素材の始まり', p.start, (v) => { p.start = Math.max(0, v); }), h('p', {}, '始まりを変えると、ほかの 2 人とのずれが変わります。'), ...clipPanel(p.clip, p.start + t));
  }
  if (item) out.push(h('p', {}, h('button', { onclick: remove }, '消す（Delete）')));
  out.push(h('h2', {}, `場面: ${TYPE[e.type]}・${title(e)}`), h('span', { className: 'row' },
    h('button', { disabled: cur === 0, onclick: () => move(-1) }, '↑ 前へ'), h('button', { disabled: cur === P.scenes.length - 1, onclick: () => move(1) }, '↓ 後へ'), h('button', { disabled: P.scenes.length < 2, onclick: () => edit(() => { P.scenes.splice(cur, 1); cur = Math.min(cur, P.scenes.length - 1); sel = null; t = 0; }) }, 'この場面を外す')));
  if (e.type === 'solo') {
    out.push(...input('名前の下の一言（空なら出さない）', e.label, (v) => { e.label = v; }));
    out.push(...choose('顔に寄っている間の小窓', e.replay ?? 'auto', [['auto', '自分のやられ'], ['', '出さない'], ...Object.entries(P.clips).filter(([, c]) => c.death !== undefined).map(([k, c]) => [k, `${c.who}（${k}）`])], (v) => { if (v === 'auto') delete e.replay; else e.replay = v; }),
      ...input('小窓の下の文字（空なら「さっきのミス」など）', e.replayLabel ?? '', (v) => { if (v) e.replayLabel = v; else delete e.replayLabel; }));
  }
  if (e.type === 'trio') { out.push(...(e.ending ? [] : input('最後に大きく出す一言', e.caption, (v) => { e.caption = v; })), h('p', {}, number(e.ending ? '長さ' : '最後のミスの後に残す秒', e.tail, (v) => { e.tail = v; }, 0.1))); }
  if (e.type === 'card' || e.type === 'hours') out.push(...input('上の文字', e.top, (v) => { e.top = v; }), ...area('大きい文字', e.main, (v) => { e.main = v; }), ...input('下の文字', e.sub, (v) => { e.sub = v; }), h('p', {}, number('長さ', e.duration, (v) => { e.duration = v; }, 0.1)));
  if (e.type === 'hours') e.rows.forEach((row) => out.push(...input(row[0], row[1], (v) => { row[1] = v; })));
  out.push(...choose('BGM', e.bgm, Object.keys(P.bgm).map((k) => [k, k]), (v) => { e.bgm = v; }));
  if (e.type === 'solo' && !item) out.push(...clipPanel(e.clip, here()));
  E.side.replaceChildren(...out);
}
function move(d) { edit(() => { const [e] = P.scenes.splice(cur, 1); cur += d; P.scenes.splice(cur, 0, e); }); }
function remove() {
  if (!sel || sel.kind === 'pane') return; const items = scene()[`${sel.kind}s`]; if (sel.kind === 'cut' && items.length < 2) { say('使う範囲は 1 つ以上要ります。', true); return; }
  edit(() => { items.splice(sel.i, 1); sel = null; });
}

// ---- タイムライン ----
const tl = h('div', { id: 'tl' }); const head = h('div', { id: 'head' }); const tools = h('div', { id: 'tools' }); E.line.append(tools, h('div', { id: 'scroll' }, tl));
const span = () => { const e = scene(); return e.type === 'solo' ? peaks[e.clip]?.duration ?? e.cuts.at(-1)[1] + 3 : length(e) + 1; };
const scale = () => ((document.getElementById('scroll').clientWidth - 24) / span()) * zoom;
const toX = () => { const e = scene(); return (e.type === 'solo' ? inverse(e.cuts, t) : t) * scale(); };
// 2 人で交代する配信では、操作していない人もしゃべる。同じ配信に出ている人から選べるようにする。
function speakers(e, item) {
  const { who, video } = P.clips[e.clip]; const names = [...new Set(Object.values(P.clips).filter((c) => c.video === video).map((c) => c.who))];
  return names.length < 2 ? [] : choose('話している人（字幕の色）', item.who ?? who, names.map((name) => [name, name]), (v) => { if (v === who) delete item.who; else item.who = v; });
}
function moveHead() { head.style.left = `${toX()}px`; const text2 = `${clock(t)} / ${clock(length(scene()))}`; if (time.textContent !== text2) time.textContent = text2; }
function drag(el, start, onMove) {
  el.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation(); ev.preventDefault(); document.activeElement?.blur(); start?.(); const x0 = ev.clientX; const s = scale(); let moved = false; const id = `drag-${Math.random()}`;
    const go = (m) => { if (!moved && Math.abs(m.clientX - x0) < 3) return; moved = true; edit(() => onMove((m.clientX - x0) / s), id); };
    const stop = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); };
    addEventListener('pointermove', go); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
  });
}
function bar(kind, i, get, set, label, top, height) {
  const [a, b] = get(); const s = scale();
  const el = h('div', { className: `it ${kind} ${sel?.kind === kind && sel.i === i ? 'now' : ''}`, title: label, style: { left: `${a * s}px`, width: `${Math.max(6, (b - a) * s)}px`, top: `${top}px`, height: `${height}px` } }, label);
  const l = h('i', { className: 'a' }); const r = h('i', { className: 'b' }); el.append(l, r); const choosing = () => { sel = { kind, i }; refresh(); };
  drag(el, choosing, (d) => { const m = Math.max(-a, d); set(r2(a + m), r2(b + m)); }); drag(l, choosing, (d) => set(r2(clamp(a + d, 0, b - 0.1)), b)); drag(r, choosing, (d) => set(a, r2(Math.max(a + 0.1, b + d))));
  return el;
}
function lane(name, top, height, wave) {
  const el = h('div', { className: 'lane', style: { top: `${top}px`, height: `${height}px` } }, h('span', { className: 'name' }, name));
  if (wave && peaks[wave.clip]) {
    const w = Math.min(16000, Math.ceil(span() * scale())); const c = h('canvas', { width: w, height }); const g = c.getContext('2d'); g.fillStyle = '#5d6b8c'; const pk = peaks[wave.clip].peaks; const voice = pk.filter((v) => v > 4).sort((a, b) => a - b); const loud = (voice[Math.floor(voice.length * 0.9)] ?? 100);
    for (let x = 0; x < w; x += 1) { const from = Math.floor((x / scale() + wave.start) * 50); const to = Math.max(from + 1, Math.floor(((x + 1) / scale() + wave.start) * 50)); const v = Math.max(0, ...pk.slice(Math.max(0, from), to)); const y = Math.max(1, (Math.min(100, v * 1.6) / 100) * height); g.fillStyle = v >= loud ? '#ff9a4d' : '#5d6b8c'; g.fillRect(x, (height - y) / 2, 1, y); }
    el.append(c);
  }
  return el;
}
function mark(at, top, height, label, begin, set) {
  const el = h('div', { className: 'mark', title: '止め絵の時刻（左右に動かせます）', style: { left: `${at * scale()}px`, top: `${top}px`, height: `${height}px` } }); el.dataset.t = label; drag(el, begin, set); return el;
}
function timeline() {
  const e = scene(); const s = scale(); const total = span(); tl.style.width = `${Math.max(1, total * s)}px`; const out = [];
  const every = [0.5, 1, 2, 5, 10].find((x) => x * s > 46) ?? 20; for (let x = 0; x < total; x += every) out.push(h('div', { className: 'tick', style: { left: `${x * s}px` } }, String(r2(x))));
  if (e.type === 'solo') {
    out.push(lane('声（橙 = 大きい声）と使う範囲', 20, 70, { clip: e.clip, start: 0 }), lane('字幕', 94, 44), lane('顔への寄り', 142, 30), lane('大声の演出', 176, 30));
    e.cuts.forEach((c, i) => out.push(bar('cut', i, () => [...c], (a, b) => { c[0] = a; c[1] = b; }, '', 20, 70)));
    e.subs.forEach((x, i) => out.push(bar('sub', i, () => [x.from, x.to], (a, b) => { x.from = a; x.to = b; }, x.text.replaceAll('\n', ' '), 106, 30)));
    e.zooms.forEach((c, i) => out.push(bar('zoom', i, () => [...c], (a, b) => { c[0] = a; c[1] = b; }, '寄り', 144, 26)));
    (e.shouts ?? []).forEach((x, i) => out.push(bar('shout', i, () => [x.from, x.to], (a, b) => { x.from = a; x.to = b; }, SHOUTS.find(([k]) => k === x.kind)?.[1] ?? '', 178, 26)));
    const c = P.clips[e.clip]; if (c.death !== undefined) { let d0; out.push(mark(c.death, 20, 186, c.pass ? '通過' : '止め絵', () => { d0 = c.death; }, (d) => { c.death = r2(Math.max(0, d0 + d)); })); } tl.style.height = '212px';
  } else if (e.type === 'trio') {
    e.panes.forEach((p, c) => {
      const clip = P.clips[p.clip]; const top = 20 + c * 50; const ln = lane(`${clip.who}（左右に動かすと始まりがずれます）`, top, 46, { clip: p.clip, start: p.start }); ln.style.cursor = 'grab'; if (sel?.kind === 'pane' && sel.i === c) ln.style.outline = '2px solid #fff'; let s0;
      drag(ln, () => { s0 = p.start; sel = { kind: 'pane', i: c }; refresh(); }, (d) => { p.start = r2(Math.max(0, s0 - d)); }); out.push(ln);
      if (!e.ending) { let d0; out.push(mark(clip.death - p.start, top, 46, clip.pass ? '通過' : '止め絵', () => { d0 = clip.death; }, (d) => { clip.death = r2(Math.max(p.start + 0.3, d0 + d)); })); }
    });
    out.push(lane('中央の上', 170, 28));
    e.subs.forEach((x, i) => { const shift = x.pane === null ? 0 : e.panes[x.pane].start; out.push(bar('sub', i, () => [x.from - shift, x.to - shift], (a, b) => { x.from = r2(a + shift); x.to = r2(b + shift); }, x.text.replaceAll('\n', ' '), x.pane === null ? 172 : 42 + x.pane * 50, 23)); }); tl.style.height = '200px';
  } else { out.push(lane(`${title(e)}（長さと文字は右で直せます）`, 20, 46)); tl.style.height = '80px'; }
  tl.replaceChildren(...out, head); moveHead();
  const add = (label, run) => h('button', { onclick: run }, label); const buttons = [];
  if (e.type === 'solo' || e.type === 'trio') buttons.push(add('＋字幕', () => edit(() => { const pane = e.type === 'trio' ? (sel?.kind === 'pane' ? sel.i : 0) : undefined; const from = r2(here() + (pane === undefined ? 0 : e.panes[pane].start)); e.subs.push(pane === undefined ? { style: '', from, to: r2(from + 1.5), text: '字幕' } : { pane, from, to: r2(from + 1.5), text: '字幕' }); sel = { kind: 'sub', i: e.subs.length - 1 }; })));
  if (e.type === 'solo') buttons.push(add('＋寄り', () => edit(() => { const from = r2(here()); e.zooms.push([from, r2(from + 1.5)]); sel = { kind: 'zoom', i: e.zooms.length - 1 }; })),
    add('＋大声の演出', () => edit(() => { const from = r2(here()); e.shouts ??= []; e.shouts.push({ from, to: r2(from + 1), kind: 'face' }); sel = { kind: 'shout', i: e.shouts.length - 1 }; })),
    add('ここで範囲を分ける', () => { const x = r2(here()); const i = e.cuts.findIndex(([a, b]) => x > a + 0.1 && x < b - 0.1); if (i < 0) { say('範囲の途中で押してください。', true); return; } edit(() => { const [a, b] = e.cuts[i]; e.cuts.splice(i, 1, [a, x], [x, b]); sel = { kind: 'cut', i: i + 1 }; }); }));
  tools.replaceChildren(...buttons, h('span', { style: { marginLeft: 'auto' } }, '拡大'), h('input', { type: 'range', min: 1, max: 8, step: 0.5, value: zoom, 'aria-label': 'タイムラインの拡大', oninput: (ev) => { zoom = Number(ev.target.value); timeline(); } }), h('span', { style: { color: '#aab2c5' } }, 'スペース: 再生　←→: 1コマ（Shift で1秒）'));
}
tl.addEventListener('pointerdown', (ev) => {
  document.activeElement?.blur(); const box = tl.getBoundingClientRect(); const e = scene();
  const go = (m) => { const x = (m.clientX - box.left) / scale(); if (mode !== 'edit') setMode('edit'); seek(e.type === 'solo' ? mapper(e.cuts)(x) : x); };
  if (sel) { sel = null; refresh(); } go(ev); const stop = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', stop); }; addEventListener('pointermove', go); addEventListener('pointerup', stop);
});

async function loadPeaks() {
  const need = usedClips(scene()).filter((k) => !peaks[k]); if (!need.length) return;
  await Promise.all(need.map(async (k) => { peaks[k] = await (await fetch(`${API}/peaks/${k}.json`)).json(); })); timeline();
}
function refresh() { if (mode !== 'edit') setMode('edit'); t = clamp(t, 0, Math.max(0, length(scene()) - 0.01)); list(); side(); timeline(); controls(); loadPeaks(); }
addEventListener('keydown', (ev) => {
  const typing = /^(TEXTAREA|INPUT|SELECT)$/u.test(ev.target.tagName) && ev.target.type !== 'range' && ev.target.type !== 'checkbox'; const ctrl = ev.ctrlKey || ev.metaKey; const key = ev.key.toLowerCase();
  if (ctrl && key === 's') { ev.preventDefault(); save(); return; } if (typing) return;
  if (ctrl && key === 'z') { ev.preventDefault(); if (ev.shiftKey) step(redo, undo); else step(undo, redo); return; }
  if (ctrl && key === 'y') { ev.preventDefault(); step(redo, undo); return; }
  if (key === ' ') { ev.preventDefault(); if (ev.target.tagName === 'BUTTON') ev.target.blur(); toggle(); } else if (key === 'arrowleft' || key === 'arrowright') { ev.preventDefault(); seek(t + (key === 'arrowleft' ? -1 : 1) * (ev.shiftKey ? 1 : 1 / 30)); } else if (key === 'delete' || key === 'backspace') { ev.preventDefault(); remove(); }
});
canvas.addEventListener('click', (ev) => {
  if (!spotting) return; const box = canvas.getBoundingClientRect(); const c = P.clips[spotting]; const x = Math.round(((ev.clientX - box.left) / box.width) * W); const y = Math.round(((ev.clientY - box.top) / box.height) * H);
  spotting = null; edit(() => { c.spot = [clamp(x, 0, W), clamp(y, 0, H)]; }); side(true);
});
addEventListener('resize', timeline);
window.sameSpot = { get P() { return P; }, get t() { return t; }, seek, pick, setMode };   // 画面の自動確認用
await Promise.all([...['Main', 'Big', 'Geki'].map((font) => document.fonts.load(`100px ${font}`, 'あ'))]);
pick(clamp(Number(new URLSearchParams(location.search).get('scene') ?? 1) - 1, 0, P.scenes.length - 1));
requestAnimationFrame(frame);
