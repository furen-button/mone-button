// 調整ページの画面と操作（ブラウザ）。直したらページを読み直すだけでよい。
// 画面は書き出しと同じ createPainter で描くので、見えたとおりに動画になる。
import { CANVAS, FACE, createPainter } from './page.js';
import { alignChars, charTimes, glyphs, tidyChars } from './align.js';

const M = window.MODEL;
const P = M.project;
const root = `/__cv/tachie/${M.name}`;
const FPS = 30;
const STYLE_LABEL = { pink: '桃', hot: '濃い桃', blue: '青', red: '赤', green: '緑', boss: '帯（店の人）', mincho: '明朝（強い一言）' };
const STYLE_COLOR = { pink: '#f0368f', hot: '#e3126f', blue: '#1f74cf', red: '#d3172e', green: '#12804a', boss: '#1c6b45', mincho: '#444' };
const round = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

document.head.insertAdjacentHTML('beforeend', `<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{display:grid;grid-template:44px minmax(0,1fr) 262px/250px minmax(0,1fr) 340px;background:#17181d;color:#e8e9ee;font:13px/1.5 system-ui,"Noto Sans JP",sans-serif}
header{grid-column:1/-1;display:flex;gap:8px;align-items:center;padding:0 12px;background:#20222a;border-bottom:1px solid #343743}
header b{margin-right:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button,select,input{font:inherit;color:inherit;background:#2d303b;border:1px solid #454959;border-radius:6px;padding:4px 9px}
button{cursor:pointer}button:hover:not(:disabled){background:#3b3f4d}button:disabled{opacity:.4;cursor:default}
button.main{background:#c2316f;border-color:#e05a93}button.main:hover:not(:disabled){background:#d63e7f}
:focus-visible{outline:2px solid #7db4ff;outline-offset:1px}
#list{overflow:auto;border-right:1px solid #343743;padding:6px}
#list button{display:flex;gap:8px;width:100%;text-align:left;background:none;border-color:transparent;padding:4px 6px}
#list button.on{background:#33405a;border-color:#5b7fc0}#list time{color:#9aa0b2;font-variant-numeric:tabular-nums}
#list i{font-style:normal;margin-left:auto;color:#ffb3d1}
#stage{display:flex;flex-direction:column;align-items:center;min-height:0;padding:8px;gap:8px}
#stage canvas{flex:1;min-height:0;max-width:100%;object-fit:contain;border-radius:8px}
#bar{display:flex;gap:8px;align-items:center}#clock{font-variant-numeric:tabular-nums;min-width:112px}
#side{overflow:auto;border-left:1px solid #343743;padding:10px 12px}#side h2{font-size:14px;margin:0 0 8px}#side h3{font-size:12px;color:#aab0c2;margin:14px 0 6px}
.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}.row label{display:flex;gap:5px;align-items:center}
input[type=number]{width:78px}input[type=text]{width:100%}
#chars{display:grid;grid-template-columns:repeat(auto-fill,minmax(68px,1fr));gap:6px}
#chars label{display:block;text-align:center;background:#23252e;border:1px solid #3b3f4d;border-radius:6px;padding:3px}
#chars label.next{border-color:#ffcf5c;background:#463c1c}#chars label.on{border-color:#7db4ff}#chars b{font-size:18px;display:block}#chars input{width:100%;padding:1px 2px;text-align:center}
#help{color:#aab0c2;font-size:12px}kbd{background:#2d303b;border:1px solid #50556a;border-radius:4px;padding:0 5px}
#tl{grid-column:1/-1;border-top:1px solid #343743;position:relative;display:grid;grid-template-columns:64px minmax(0,1fr);background:#1b1d23}
#names{color:#9aa0b2;font-size:12px;border-right:1px solid #343743}#names div{position:absolute;padding-left:8px}
#scroll{overflow-x:auto;overflow-y:hidden;position:relative}#body{position:relative;height:244px}
#wave{position:sticky;left:0;display:block;height:76px;cursor:text}
.lane{position:absolute;left:0;right:0;border-top:1px solid #2b2e38}
.it{position:absolute;overflow:hidden;white-space:nowrap;border-radius:4px;padding:0 6px;cursor:grab;touch-action:none;user-select:none;border:1px solid #0006}
.it.on{outline:2px solid #fff;z-index:3}.it s{position:absolute;top:0;bottom:0;width:7px;cursor:ew-resize;background:#0004}.it s.l{left:0}.it s.r{right:0}
.word{position:absolute;color:#aab0c2;font-size:11px;border-left:1px solid #565b6e;padding-left:2px;white-space:nowrap;overflow:hidden;pointer-events:none}
.ch{position:absolute;height:34px;width:17px;border-left:2px solid #ffcf5c;background:#ffcf5c26;font-size:13px;line-height:34px;text-align:center;cursor:ew-resize;touch-action:none;user-select:none}
.ch.dim{border-color:#7a7462;background:none;color:#8f93a3}.ch.on{background:#ffcf5c;color:#222;z-index:4}
#head{position:absolute;top:0;bottom:0;width:0;border-left:2px solid #ff5a6e;pointer-events:none;z-index:6}
#msg{min-width:0;color:#ffcf5c}#tap{width:100%;padding:12px;font-size:15px;background:#5a4a14;border-color:#ffcf5c}
</style>`);
document.body.insertAdjacentHTML('beforeend', `
<header><b></b><span id="msg" role="status"></span><button id="undo" title="Ctrl+Z">元に戻す</button><button id="redo" title="Ctrl+Shift+Z">やり直す</button><button id="save" class="main" title="Ctrl+S">保存</button></header>
<nav id="list" aria-label="テロップ"></nav>
<main id="stage"><canvas width="540" height="960"></canvas><div id="bar"><button id="play" title="Space">▶ 再生</button><button id="loop" title="L">選択をくり返す</button>
<label>速さ <select id="speed"><option value="1">1 倍</option><option value="0.75">0.75 倍</option><option value="0.5">0.5 倍</option></select></label><span id="clock"></span></div></main>
<aside id="side"></aside>
<section id="tl" aria-label="タイムライン"><div id="names"></div><div id="scroll"><div id="body"><canvas id="wave"></canvas><div id="items"></div><div id="head"></div></div></div>
<label style="position:absolute;right:12px;top:4px;z-index:8;background:#1b1d23cc;border-radius:6px;padding:0 6px">拡大 <input id="zoom" type="range" min="40" max="700" value="170" style="vertical-align:middle;padding:0"></label></section>`);
const $ = (s) => document.querySelector(s);
document.querySelector('header b').textContent = `${P.title.replace(/\n/g, ' ')}（${M.name}）`;

// ---- 状態 ----
const LANES = { word: [78, 18], telop: [98, 32], char: [132, 36], scene: [172, 28], sound: [204, 28] };
$('#names').innerHTML = [['声', 28], ['聞き取り', 78], ['テロップ', 104], ['文字', 140], ['立ち絵', 176], ['効果音', 208]].map(([n, y]) => `<div style="top:${y}px">${n}</div>`).join('');
let tag = M.tag;
let sel = { kind: 'telop', i: 0, ch: null };
let zoom = 170;
let now = 0;
let looping = false;
let tap = null;
let undo = [];
let redo = [];
const snap = () => JSON.stringify({ telops: P.telops, scenes: P.scenes, sounds: P.sounds });
let saved = snap();
const say = (text) => { $('#msg').textContent = text; };
const restore = (text) => { Object.assign(P, JSON.parse(text)); renderAll(); };
// 変える前に呼ぶ。変わらなかった操作は残さない。
function commit(before) {
  if (before !== snap()) { undo.push(before); redo = []; }
  renderAll();
}
const change = (fn) => { const before = snap(); fn(); commit(before); };
const telopOf = () => (sel.kind === 'telop' ? P.telops[sel.i] : null);
const words = M.words;

// ---- 絵 ----
const images = Object.fromEntries(Object.entries(P.images).map(([key, im]) => [key, { src: `${root}/image/${key}.png`, face: im.face, hat: im.hat, density: 1 }]));
const painter = createPainter({ project: P, images, items: Object.fromEntries(Object.keys(P.items ?? {}).map((key) => [key, `${root}/item/${key}.png`])), CANVAS, FACE });
const view = $('#stage canvas').getContext('2d');
let ready = false;
function paint() {
  if (!ready) return;
  view.save();
  view.scale(0.5, 0.5);
  painter.draw(view, clamp(now, 0, P.duration - 1 / FPS));
  view.restore();
  $('#clock').textContent = `${now.toFixed(2)} / ${P.duration.toFixed(2)} 秒`;
  $('#head').style.left = `${now * zoom}px`;
}

// ---- 音 ----
const audio = new AudioContext({ sampleRate: 48000 });
let voice = null;
const seBuffers = [];
let playing = null;
const fetchAudio = async (url) => audio.decodeAudioData(await (await fetch(url)).arrayBuffer());
function stop() {
  if (!playing) return;
  now = clamp(position(), 0, P.duration);
  for (const node of playing.nodes) node.stop();
  playing = null;
  $('#play').textContent = '▶ 再生';
}
const position = () => playing.from + Math.max(0, audio.currentTime - playing.at - (audio.outputLatency || 0)) * playing.speed;
async function play(from = now, to = P.duration) {
  if (!voice) return;
  stop();
  await audio.resume();
  const speed = Number($('#speed').value);
  const at = audio.currentTime + 0.05;
  const start = (buffer, when, offset, gain, limit) => {
    const node = audio.createBufferSource();
    const level = audio.createGain();
    node.buffer = buffer;
    node.playbackRate.value = speed;
    level.gain.value = gain;
    node.connect(level).connect(audio.destination);
    node.start(when, offset, limit);
    return node;
  };
  const nodes = [start(voice, at, from, 1, to - from)];
  P.sounds.forEach((s, i) => {
    const buffer = seBuffers[i];
    if (!buffer) return;
    const length = Math.min(s.duration ?? buffer.duration, buffer.duration);
    if (s.at + length <= from || s.at >= to) return;
    const skip = Math.max(0, from - s.at);
    nodes.push(start(buffer, at + Math.max(0, s.at - from) / speed, skip, s.volume * 10 ** (M.masterDb / 20), Math.min(length - skip, to - Math.max(s.at, from))));
  });
  playing = { nodes, at, from, to, speed };
  $('#play').textContent = '⏸ 止める';
}
const loopRange = () => { const t = telopOf(); return t ? [Math.max(0, t.from - 0.4), Math.min(P.duration, t.to + 0.3)] : [0, P.duration]; };
const toggle = () => { if (playing) { endTap(); stop(); paint(); } else if (looping) play(...loopRange()); else play(now >= P.duration - 0.05 ? 0 : now); };
function tick() {
  if (playing) {
    now = position();
    if (now >= playing.to) {
      const end = playing.to;
      stop();
      now = end;
      if (tap) endTap();
      else if (looping) play(...loopRange());
    }
    follow();
    paint();
  }
  requestAnimationFrame(tick);
}
function follow() {
  const box = $('#scroll');
  const x = now * zoom;
  if (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 60) box.scrollLeft = x - 80;
}
function seek(t) {
  endTap();
  stop();
  now = clamp(round(t), 0, P.duration);
  paint();
}

// ---- 文字を打つ ----
function startTap() {
  const t = telopOf();
  if (!t) return;
  endTap();
  tap = { i: sel.i, k: 0, before: snap() };
  t.chars = charTimes(t);
  play(Math.max(0, t.from - 0.8), Math.min(P.duration, t.to + 0.2));
  renderSide();
}
function hit() {
  if (!tap || !playing) return;
  const t = P.telops[tap.i];
  const at = position() - t.from;
  t.chars = tidyChars(t.chars.map((v, k) => (k < tap.k ? v : Math.max(v, at))).with(tap.k, at), t.to - t.from);
  tap.k += 1;
  if (tap.k >= t.chars.length) endTap();
  else { renderItems(); renderSide(); }
}
function endTap() {
  if (!tap) return;
  const { before, k, i } = tap;
  tap = null;
  // 1 文字も打たなければ元のまま。
  if (!k) Object.assign(P, JSON.parse(before));
  commit(before);
  if (k && k < P.telops[i].chars.length) say(`${k} 文字まで打ちました。残りは手で動かすか、打ち直してください。`);
}

// ---- 右の設定 ----
const numberField = (label, value, step, set, max = P.duration) => {
  const el = document.createElement('label');
  el.append(label);
  const input = Object.assign(document.createElement('input'), { type: 'number', value, step, min: 0, max });
  input.onchange = () => { const v = Number(input.value); if (input.value !== '' && Number.isFinite(v)) change(() => set(v)); else renderSide(); };
  el.append(input);
  return el;
};
const button = (text, fn, title = '') => Object.assign(document.createElement('button'), { textContent: text, onclick: fn, title });
const row = (...items) => { const el = document.createElement('div'); el.className = 'row'; el.append(...items); return el; };
const heading = (n, text) => Object.assign(document.createElement(`h${n}`), { textContent: text });
const choose = (options, value, set) => {
  const el = document.createElement('select');
  for (const [v, label] of options) el.append(new Option(label, v, false, v === value));
  el.onchange = () => change(() => set(el.value));
  return el;
};
function setFrom(i, v) {
  const t = P.telops[i];
  const from = round(clamp(v, P.telops[i - 1]?.to ?? 0, t.to - 0.1));
  // 頭だけ動かすときは、文字が出る時刻（動画の秒）を変えない。
  if (t.chars) t.chars = tidyChars(t.chars.map((c) => c + t.from - from), t.to - from);
  t.from = from;
}
function setTo(i, v) {
  const t = P.telops[i];
  t.to = round(clamp(v, t.from + 0.1, P.telops[i + 1]?.from ?? P.duration));
  if (t.chars) t.chars = tidyChars(t.chars, t.to - t.from);
}
function moveTelop(i, v) {
  const t = P.telops[i];
  const length = t.to - t.from;
  t.from = round(clamp(v, P.telops[i - 1]?.to ?? 0, (P.telops[i + 1]?.from ?? P.duration) - length));
  t.to = round(t.from + length);
}
function setChar(i, k, v, rest) {
  const t = P.telops[i];
  const old = charTimes(t);
  const length = t.to - t.from;
  if (rest) {
    const at = clamp(v, old[k - 1] ?? 0, old[k] + Math.max(0, length - 0.03 - old.at(-1)));
    t.chars = tidyChars(old.map((c, n) => (n < k ? c : c + at - old[k])), length);
  } else t.chars = tidyChars(old.with(k, clamp(v, old[k - 1] ?? 0, old[k + 1] ?? length)), length);
}
function align(list) {
  let missed = 0;
  change(() => { for (const t of list) { const chars = alignChars(t, words); if (chars) t.chars = chars; else missed += 1; } });
  say(missed ? `${missed} 件は声の文字と合わず、そのままです。` : '声に合わせました。再生して確かめてください。');
}
function renderSide() {
  const side = $('#side');
  side.replaceChildren();
  if (sel.kind === 'scene') {
    const s = P.scenes[sel.i];
    side.append(heading(2, `立ち絵 ${sel.i + 1}`), row(choose(Object.keys(P.images).map((k) => [k, k]), s.image, (v) => { s.image = v; })));
    side.append(sel.i ? row(numberField('替わる時刻', s.at, 0.01, (v) => moveScene(sel.i, v))) : row('最初の場面は 0 秒から動きません。'));
  } else if (sel.kind === 'sound') {
    const s = P.sounds[sel.i];
    side.append(heading(2, `効果音: ${s.file.split('/').at(-1)}`), row(numberField('鳴る時刻', s.at, 0.01, (v) => moveSound(sel.i, v))), row(numberField('音量', s.volume, 0.05, (v) => { s.volume = clamp(v, 0, 2); }, 2)));
  } else {
    const { i } = sel;
    const t = P.telops[i];
    const times = charTimes(t);
    side.append(heading(2, `テロップ ${i + 1}`));
    const text = Object.assign(document.createElement('textarea'), { value: t.lines.join('\n'), rows: 2, spellcheck: false });
    text.style.cssText = 'width:100%;font:inherit;font-size:16px;color:inherit;background:#23252e;border:1px solid #454959;border-radius:6px;padding:5px';
    text.setAttribute('aria-label', '文字（改行で 2 行）');
    text.onchange = () => {
      const lines = text.value.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) { renderSide(); return; }
      change(() => {
        const old = charTimes(t);
        t.lines = lines;
        const n = glyphs(t).length;
        // 文字数が変わったら、今の出方の速さを保って並べ直す。
        if (t.chars && n !== old.length) t.chars = tidyChars(Array.from({ length: n }, (_, k) => { const x = n > 1 ? (k * (old.length - 1)) / (n - 1) : 0; const a = Math.floor(x); return old[a] + ((old[a + 1] ?? old[a]) - old[a]) * (x - a); }), t.to - t.from);
      });
    };
    side.append(text, row(numberField('出る', t.from, 0.01, (v) => setFrom(i, v)), numberField('消える', t.to, 0.01, (v) => setTo(i, v))));
    side.append(row('色', choose(M.styles.map((s) => [s, STYLE_LABEL[s] ?? s]), t.style ?? 'pink', (v) => { t.style = v; })));
    side.append(heading(3, '文字ごとの出現（テロップが出てからの秒）'));
    if (tap) {
      const b = button(`声に合わせて押す（F キー） 次は「${glyphs(t)[tap.k]}」`, null);
      b.id = 'tap';
      b.onpointerdown = (e) => { e.preventDefault(); hit(); };
      side.append(b);
    } else {
      side.append(row(button('声に合わせる', () => align([t]), '聞き取った語の時刻に合わせる'), button('打ち込む（T）', startTap, '再生しながら 1 文字ずつ F キーを押す')));
      side.append(row(numberField('等間隔で', round(t.chars ? t.chars.at(-1) + 0.1 : t.speak), 0.05, (v) => { delete t.chars; t.speak = clamp(v, 0, round(t.to - t.from)); }), '秒かけて出す', button('一度に出す', () => change(() => { t.chars = times.map(() => 0); }))));
    }
    const grid = document.createElement('div');
    grid.id = 'chars';
    glyphs(t).forEach((ch, k) => {
      const cell = numberField('', times[k], 0.01, (v) => setChar(i, k, v, false), round(t.to - t.from));
      cell.prepend(Object.assign(document.createElement('b'), { textContent: ch }));
      cell.className = tap?.k === k ? 'next' : sel.ch === k ? 'on' : '';
      cell.querySelector('input').setAttribute('aria-label', `「${ch}」の出現`);
      grid.append(cell);
    });
    side.append(grid);
  }
  side.append(heading(3, '全体'), row(button('全部のテロップを声に合わせる', () => align(P.telops))));
  side.insertAdjacentHTML('beforeend', `<h3>操作</h3><div id="help"><kbd>Space</kbd> 再生 / 止める <kbd>L</kbd> くり返す<br><kbd>←</kbd><kbd>→</kbd> 1 コマ（文字を選んでいれば 0.01 秒動かす）<br><kbd>↑</kbd><kbd>↓</kbd> 前 / 次のテロップ <kbd>T</kbd> 打ち込む<br>文字のドラッグ: その 1 文字だけ。<kbd>Shift</kbd> を押しながらで後ろの文字も一緒に<br>テロップは真ん中で移動、両端で長さ。<kbd>Alt</kbd> で吸い付きなし</div>`);
}

// ---- 左の一覧 ----
function renderList() {
  $('#list').replaceChildren(...P.telops.map((t, i) => {
    const b = button('', () => { select({ kind: 'telop', i, ch: null }); seek(t.from); reveal(t.from); });
    b.append(Object.assign(document.createElement('time'), { textContent: t.from.toFixed(2) }), t.lines.join(' '));
    if (t.chars) b.append(Object.assign(document.createElement('i'), { textContent: '字', title: '文字ごとに調整済み' }));
    if (sel.kind === 'telop' && sel.i === i) b.className = 'on';
    return b;
  }));
  $('#list .on')?.scrollIntoView({ block: 'nearest' });
}
const reveal = (t) => { const box = $('#scroll'); const x = t * zoom; if (x < box.scrollLeft + 40 || x > box.scrollLeft + box.clientWidth - 200) box.scrollLeft = x - 120; };

// ---- タイムライン ----
function moveScene(i, v) { if (i) P.scenes[i].at = round(clamp(v, P.scenes[i - 1].at + 0.05, (P.scenes[i + 1]?.at ?? P.duration) - 0.05)); }
function moveSound(i, v) { P.sounds[i].at = round(clamp(v, 0, P.duration - 0.05)); }
function snapTo(v, event) {
  if (event.altKey) return v;
  const near = [now, ...words.map(([s]) => s), ...P.telops.flatMap((t) => [t.from, t.to])].reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), Infinity);
  return Math.abs(near - v) * zoom < 5 ? near : v;
}
// 掴んだ物を動かす。値は掴んだ時点からの差で決め、途中の状態に積み重ねない。
function drag(event, start, apply) {
  if (event.button) return;
  event.preventDefault();
  document.activeElement?.blur();
  endTap();
  const before = snap();
  const x0 = event.clientX;
  const scroll0 = $('#scroll').scrollLeft;
  let moved = false;
  const move = (e) => {
    const dx = e.clientX - x0 + $('#scroll').scrollLeft - scroll0;
    if (!moved && Math.abs(dx) < 3) return;
    moved = true;
    Object.assign(P, JSON.parse(before));
    apply(snapTo(start + dx / zoom, e), e);
    renderItems();
    renderSide();
    if (!playing) paint();
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    if (moved) commit(before);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}
function block(kind, i, from, to, text, color) {
  const [top, height] = LANES[kind];
  const el = document.createElement('div');
  el.className = `it${sel.kind === kind && sel.i === i ? ' on' : ''}`;
  el.style.cssText = `left:${from * zoom}px;width:${Math.max(8, (to - from) * zoom - 1)}px;top:${top}px;height:${height}px;line-height:${height - 2}px;background:${color}`;
  el.textContent = text;
  el.title = text;
  return el;
}
function renderItems() {
  $('#body').style.width = `${P.duration * zoom + 40}px`;
  const out = [];
  for (const [s, e, w] of words) {
    const el = document.createElement('div');
    el.className = 'word';
    el.textContent = w;
    el.style.cssText = `left:${s * zoom}px;width:${Math.max(3, (e - s) * zoom)}px;top:${LANES.word[0]}px;height:${LANES.word[1]}px`;
    out.push(el);
  }
  P.telops.forEach((t, i) => {
    const el = block('telop', i, t.from, t.to, t.lines.join(' '), STYLE_COLOR[t.style ?? 'pink']);
    el.innerHTML += '<s class="l"></s><s class="r"></s>';
    el.onpointerdown = (e) => {
      const edge = e.target.className;
      select({ kind: 'telop', i, ch: null });
      if (edge === 'l') drag(e, t.from, (v) => setFrom(i, v));
      else if (edge === 'r') drag(e, t.to, (v) => setTo(i, v));
      else drag(e, t.from, (v) => moveTelop(i, v));
    };
    out.push(el);
    const on = sel.kind === 'telop' && sel.i === i;
    charTimes(t).forEach((c, k) => {
      const chip = document.createElement('div');
      chip.className = `ch${on ? '' : ' dim'}${on && sel.ch === k ? ' on' : ''}`;
      chip.textContent = glyphs(t)[k];
      chip.style.cssText = `left:${(t.from + c) * zoom}px;top:${LANES.char[0]}px`;
      chip.onpointerdown = (e) => {
        select({ kind: 'telop', i, ch: k });
        drag(e, t.from + c, (v, ev) => setChar(i, k, v - t.from, ev.shiftKey));
      };
      out.push(chip);
    });
  });
  P.scenes.forEach((s, i) => {
    const el = block('scene', i, s.at, P.scenes[i + 1]?.at ?? P.duration, s.image, i % 2 ? '#4b5575' : '#5d4f7a');
    el.onpointerdown = (e) => { select({ kind: 'scene', i }); drag(e, s.at, (v) => moveScene(i, v)); };
    out.push(el);
  });
  P.sounds.forEach((s, i) => {
    const length = Math.min(s.duration ?? Infinity, seBuffers[i]?.duration ?? 0.5);
    const el = block('sound', i, s.at, Math.min(P.duration, s.at + length), `♪ ${s.file.split('/').at(-1).replace(/\.\w+$/, '')}`, '#2f6f6a');
    el.onpointerdown = (e) => { select({ kind: 'sound', i }); drag(e, s.at, (v) => moveSound(i, v)); };
    out.push(el);
  });
  $('#items').replaceChildren(...out);
}
function drawWave() {
  const canvas = $('#wave');
  const box = $('#scroll');
  const width = box.clientWidth;
  const ratio = devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = 76 * ratio;
  canvas.style.width = `${width}px`;
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  const left = box.scrollLeft;
  c.font = '10px system-ui';
  const step = [0.1, 0.5, 1, 5].find((v) => v * zoom >= 45);
  for (let k = Math.floor(left / zoom / step); k * step * zoom < left + width; k += 1) {
    const x = k * step * zoom - left;
    c.fillStyle = '#343743';
    c.fillRect(x, 0, 1, 76);
    c.fillStyle = '#9aa0b2';
    c.fillText((k * step).toFixed(step < 1 ? 1 : 0), x + 3, 10);
  }
  if (!voice) return;
  const data = voice.getChannelData(0);
  c.fillStyle = '#7db4ff';
  for (let x = 0; x < width; x += 1) {
    const a = Math.floor(((left + x) / zoom) * voice.sampleRate);
    const b = Math.min(data.length, Math.floor(((left + x + 1) / zoom) * voice.sampleRate));
    let top = 0;
    for (let i = a; i < b; i += 4) top = Math.max(top, Math.abs(data[i]));
    c.fillRect(x, 44 - top * 31, 1, Math.max(1, top * 62));
  }
}
function select(next) {
  sel = next;
  renderItems();
  renderList();
  renderSide();
}
function renderAll() {
  renderItems();
  renderList();
  renderSide();
  if (!playing) paint();
  $('#undo').disabled = !undo.length;
  $('#redo').disabled = !redo.length;
  const dirty = snap() !== saved;
  $('#save').disabled = !dirty;
  $('#save').textContent = dirty ? '保存' : '保存済み';
}

// ---- 操作 ----
const step = (from, to) => { endTap(); if (from.length) { to.push(snap()); restore(from.pop()); } };
$('#undo').onclick = () => step(undo, redo);
$('#redo').onclick = () => step(redo, undo);
async function save() {
  endTap();
  const sending = snap();
  if (sending === saved) return;
  say('保存しています…');
  try {
    const res = await fetch(`${root}/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...JSON.parse(sending), tag }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `失敗しました（${res.status}）`);
    tag = json.tag;
    saved = sending;
    say('保存しました。動画にはまだ入っていません（書き出しは Claude に頼む）。');
  } catch (error) {
    say(`保存できませんでした: ${error.message}`);
  }
  renderAll();
}
$('#save').onclick = save;
$('#play').onclick = toggle;
const setLoop = () => { looping = !looping; $('#loop').className = looping ? 'main' : ''; $('#loop').setAttribute('aria-pressed', looping); if (playing || looping) { endTap(); play(...(looping ? loopRange() : [now])); } };
$('#loop').onclick = setLoop;
$('#speed').onchange = () => { if (playing && !tap) { const { to } = playing; stop(); play(now, to); } };
$('#zoom').oninput = (e) => { const box = $('#scroll'); const x = now * zoom - box.scrollLeft; zoom = Number(e.target.value); renderItems(); box.scrollLeft = now * zoom - x; drawWave(); paint(); };
$('#scroll').onscroll = drawWave;
$('#wave').onpointerdown = (e) => {
  const go = (ev) => seek((ev.clientX - $('#scroll').getBoundingClientRect().left + $('#scroll').scrollLeft) / zoom);
  go(e);
  const up = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', up); };
  addEventListener('pointermove', go);
  addEventListener('pointerup', up);
};
addEventListener('resize', drawWave);
addEventListener('beforeunload', (e) => { if (snap() !== saved) e.preventDefault(); });
addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 's') { e.preventDefault(); document.activeElement?.blur(); save(); } else if (e.target.matches('input,textarea')) return;
    else if (key === 'z') { e.preventDefault(); (e.shiftKey ? $('#redo') : $('#undo')).click(); } else if (key === 'y') { e.preventDefault(); $('#redo').click(); }
    return;
  }
  if (e.target.matches('input:not([type=range]),textarea,select')) return;
  if (key === 'f') { if (!e.repeat) hit(); return; }
  const actions = {
    ' ': toggle,
    l: setLoop,
    t: startTap,
    arrowleft: () => nudge(-1),
    arrowright: () => nudge(1),
    arrowup: () => next(-1),
    arrowdown: () => next(1),
  };
  if (actions[key]) { e.preventDefault(); actions[key](); }
});
function nudge(d) {
  if (sel.kind === 'telop' && sel.ch !== null) change(() => setChar(sel.i, sel.ch, charTimes(P.telops[sel.i])[sel.ch] + d * 0.01, false));
  else seek(now + d / FPS);
}
function next(d) {
  const i = clamp((sel.kind === 'telop' ? sel.i : P.telops.findLastIndex((t) => t.from <= now)) + d, 0, P.telops.length - 1);
  select({ kind: 'telop', i, ch: null });
  seek(P.telops[i].from);
  reveal(now);
}

renderAll();
say('読み込んでいます…');
requestAnimationFrame(tick);
try {
  await Promise.all([
    painter.loadSprites(new Set(Object.keys(images))),
    fetchAudio(`${root}/voice.wav`).then((b) => { voice = b; }),
    ...P.sounds.map((_, i) => fetchAudio(`${root}/sound/${i}`).then((b) => { seBuffers[i] = b; }).catch(() => {})),
  ]);
  ready = true;
  say('');
} catch (error) {
  say(`素材を読めませんでした: ${error.message ?? error}`);
}
renderAll();
drawWave();
