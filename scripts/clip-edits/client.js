// 編集の確認ページ（ブラウザで動く）。動画編集ソフトと同じ並び: 左に素材、中央に画面、右に選んだものの設定、下にタイムライン。
// 直した内容は「編集中」の画面に仮の見た目ですぐ出し、正しい絵は「保存して描き直す」でサーバーに頼む。
// 見た目（CSS）と画面の組み立てもここに持つので、直したらページを読み直すだけでよい。
(() => {
  const M = window.MODEL;
  const root = `/__cv/edits/${encodeURIComponent(M.preset)}`;
  const FRAME = 1 / 30;
  const LANES = { serif: 'セリフ', subs: '文字', fx: '映像', se: '効果音' };
  const KEYS = { subs: ['start', 'end'], serif: ['start', 'end'], fx: ['from', 'to'], se: ['at', null] };
  const CSS = `
*{box-sizing:border-box}html{color-scheme:dark}
body{margin:0;background:#15141b;color:#efedf5;font:14px/1.5 system-ui,sans-serif;height:100vh;display:grid;grid-template:48px minmax(0,1fr) auto/300px minmax(0,1fr) 340px;grid-template-areas:"top top top" "left stage right" "tl tl tl";overflow:hidden}
button,select,input,textarea{font:inherit;color:inherit;background:#23212d;border:1px solid #4a4659;border-radius:5px;padding:4px 8px}button{cursor:pointer}button:hover{background:#34303f}button:disabled{opacity:.45;cursor:default}
input[type=range]{padding:0;accent-color:#ff6fb3}:focus-visible{outline:2px solid #ff8fc4;outline-offset:1px}
button.main{background:#c2327a;border-color:#e0609f;color:#fff;font-weight:700}button.main:hover{background:#d5438c}
[aria-pressed=true],[aria-selected=true]{background:#6b3a63;border-color:#ff8fc4}
.muted{color:#b4afc4;font-size:12px}.warn{color:#ffcf6b}
#top{grid-area:top;display:flex;gap:10px;align-items:center;padding:0 12px;background:#1c1a24;border-bottom:1px solid #35323f;white-space:nowrap}#top h1{font-size:14px;margin:0;overflow:hidden;text-overflow:ellipsis;font-weight:500;flex:0 1 auto;min-width:0}
#status{flex:1 1 160px;min-width:0;overflow:hidden;text-overflow:ellipsis;color:#7fdca4;font-size:13px}#status.bad{color:#ff9d9d}
#left{grid-area:left;border-right:1px solid #35323f;display:flex;flex-direction:column;min-height:0;background:#191821}
.tabs{display:flex;border-bottom:1px solid #35323f}.tabs button{flex:1;border:0;border-radius:0;background:none;padding:8px 2px;border-bottom:3px solid transparent}.tabs [aria-selected=true]{border-bottom-color:#ff6fb3;background:#2b2433}
#panel{overflow:auto;flex:1;min-height:0}.tools{padding:10px 12px;position:sticky;top:0;background:#191821;z-index:2;border-bottom:1px solid #282531}.tools>*{width:100%}.tools p{margin:0 0 6px}
.item{display:grid;grid-template-columns:30px 1fr auto;gap:6px;text-align:left;border:0;border-radius:0;border-bottom:1px solid #282531;background:none;padding:7px 12px;width:100%}.item[aria-current=true]{background:#3a2438;box-shadow:inset 3px 0 #ff6fb3}
.item b{font-weight:500;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.item .marks{font-size:12px;white-space:nowrap}.ok{color:#7fdca4}.un{color:#ff8fc4}
.card{display:grid;grid-template-columns:1fr auto;gap:0 8px;align-items:center;padding:7px 8px 7px 12px;border-bottom:1px solid #282531;cursor:grab;touch-action:none;user-select:none;border-left:4px solid var(--c)}.card:hover{background:#26232f}.card .muted{grid-column:1}.card button{grid-column:2;grid-row:1/3}
#stage{grid-area:stage;display:flex;flex-direction:column;min-height:0;min-width:0;padding:10px 14px 6px;gap:8px}
#box{flex:1;min-height:0;display:grid;place-items:center;container-type:size}#screen{position:relative;overflow:hidden;background:#000;aspect-ratio:16/9;width:min(100cqw,177.77cqh);border-radius:4px;container-type:size}
#screen video,#cam,#fillv,#over,#over>*{position:absolute}#screen video,#cam,#fillv,#over{inset:0;width:100%;height:100%}#cam{transform-origin:0 0}#over{pointer-events:none;overflow:hidden}
#over .txt{left:6%;right:6%;text-align:center;white-space:pre-wrap;text-wrap:balance;font-family:"RocknRoll One","Hiragino Maru Gothic ProN","BIZ UDPGothic",sans-serif;font-weight:800;line-height:1.2;paint-order:stroke fill;-webkit-text-stroke:.2em}
#over .rec{inset:11cqh;font-size:4cqh;color:#e8ffe8;display:flex;justify-content:space-between;border:.5cqh solid #e8ffe899;padding:1cqh 2cqh}#over .rec b{color:#ff4040}#cut{border:1cqh solid #ff4fa0;top:12cqh}
#frame{position:absolute;border:2px solid #ff6fb3;box-shadow:0 0 0 2000px #0009;cursor:move;touch-action:none}#frame i{position:absolute;width:16px;height:16px;right:-8px;bottom:-8px;background:#ff6fb3;border-radius:3px;cursor:nwse-resize}#aimer{position:absolute;inset:0;overflow:hidden;cursor:crosshair}
#badge{font-size:12px;color:#b4afc4;min-width:96px}
#play{display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap}#go{width:52px;font-size:16px}#time{font-variant-numeric:tabular-nums;min-width:112px}.seg{display:flex}.seg button{border-radius:0;margin-left:-1px}.seg button:first-child{border-radius:5px 0 0 5px}.seg button:last-child{border-radius:0 5px 5px 0}
#right{grid-area:right;border-left:1px solid #35323f;overflow:auto;padding:12px 14px;background:#191821}#right h2{font-size:14px;margin:0 0 10px;display:flex;justify-content:space-between;align-items:center;gap:8px}#right h3{font-size:12px;color:#b4afc4;margin:14px 0 5px;font-weight:500}
.chips{display:flex;flex-wrap:wrap;gap:5px}.chips button{font-size:13px;padding:3px 8px}.times{display:grid;grid-template-columns:1fr 1fr;gap:6px}.times label{display:grid;font-size:12px;color:#b4afc4}.times input{width:100%;color:#efedf5;font-size:14px}.line{display:flex;gap:8px;align-items:center}.line input[type=range]{flex:1;min-width:0}
#right textarea{width:100%;resize:vertical;min-height:62px;font-size:16px}#right select{width:100%}.cap{display:grid;grid-template-columns:52px 1fr;gap:6px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid #282531;border-radius:0;padding:5px 2px}
#tl{grid-area:tl;border-top:1px solid #4a4659;background:#1c1a24;user-select:none}#bar{display:flex;gap:8px;align-items:center;padding:5px 12px;border-bottom:1px solid #35323f;flex-wrap:wrap}#bar button{padding:2px 9px}#bar .gap{flex:1}
#lanes{display:grid;grid-template-columns:76px minmax(0,1fr);max-height:36vh;overflow-y:auto}#heads{border-right:1px solid #35323f;font-size:12px;color:#b4afc4}#heads div{padding:5px 0 0 12px}#scroll{overflow-x:auto;overflow-y:hidden;position:relative}#content{position:relative}
.lane{position:relative;border-bottom:1px solid #2b2836;touch-action:none}.lane.add{cursor:copy}.lane.drop{background:#3a2f45}#ruler,#wave{cursor:ew-resize}#ruler{height:22px;background:#23212d}#ruler span{position:absolute;top:0;bottom:0;border-left:1px solid #57526a;padding-left:4px;font-size:11px;color:#b4afc4;pointer-events:none}
#wave{height:42px;overflow:hidden}#wave canvas{position:absolute;left:0;top:0;height:100%}#wave span{position:absolute;bottom:0;overflow:hidden;text-overflow:ellipsis;font-size:11px;color:#d9d4e6;white-space:nowrap;pointer-events:none;text-shadow:0 0 3px #000,0 0 3px #000}
.bar{position:absolute;height:26px;border-radius:4px;padding:3px 9px;font-size:12px;overflow:hidden;white-space:nowrap;cursor:grab;border:1px solid #0008;touch-action:none}.bar.serif{background:#a33468;cursor:pointer}.bar.subs{background:#5a49a3}.bar.fx{background:#1f7466}.bar.se{background:#8a6420}.bar.sel{outline:2px solid #fff;outline-offset:-1px;z-index:3}.bar.hit{border:2px dashed #ffcf6b}
.bar u{position:absolute;top:0;bottom:0;width:8px;cursor:ew-resize;background:#fff3}.bar u.l{left:0}.bar u.r{right:0}
#ghost{position:absolute;height:26px;top:3px;border:1px dashed #fff;border-radius:4px;background:#fff2;font-size:12px;padding:3px 6px;pointer-events:none;white-space:nowrap;overflow:hidden;display:none;z-index:4}
#head{position:absolute;top:0;bottom:0;width:0;border-left:2px solid #ff4f6d;pointer-events:none;z-index:5}#head::before{content:"";position:absolute;left:-8px;top:0;border:7px solid transparent;border-top:10px solid #ff4f6d}#snapline{position:absolute;top:0;bottom:0;border-left:1px solid #ffe94a;pointer-events:none;display:none;z-index:5}
#carry{position:fixed;z-index:20;pointer-events:none;background:#5b3a68;border:1px solid #ff8fc4;border-radius:5px;padding:4px 10px}
dialog{background:#23212d;color:inherit;border:1px solid #57526a;border-radius:8px;max-width:620px}dialog dl{display:grid;grid-template-columns:auto 1fr;gap:5px 18px;margin:0 0 14px}dialog dt{font-weight:700}dialog dd{margin:0}
@media(max-width:1250px){body{grid-template-columns:240px minmax(0,1fr) 280px}#top .muted{display:none}}`;

  const $ = (id) => document.getElementById(id);
  const r2 = (v) => Math.round(v * 100) / 100;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const bare = (name) => name.replace(/\.\w+$/, '');
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else if (key in el && key !== 'list') el[key] = value;
      else el.setAttribute(key, value);
    }
    el.append(...kids.flat().filter((kid) => kid !== null && kid !== undefined));
    return el;
  };
  // 空の一覧と本文の無いテロップは、無いのと同じに扱う。
  const clean = (edit) => {
    const out = { ...edit, subs: (edit.subs ?? []).filter((sub) => sub.text.trim()) };
    for (const key of ['serif', 'subs', 'fx', 'se']) if (out[key] && !out[key].length) delete out[key];
    return JSON.stringify(out);
  };
  for (const clip of M.clips) Object.assign(clip, { saved: clean(clip.edit), last: JSON.stringify(clip.edit), undo: [], redo: [] });
  const dirty = (clip) => clean(clip.edit) !== clip.saved;

  let current = null;
  let sel = null; // { kind, i }
  let tab = 'clips';
  let view = 'preview'; // preview = 描いた動画、draft = 元の映像に仮の見た目を重ねたもの
  let videos = {};
  let aiming = false;
  let snapOn = true;
  let pps = 0; // 1 秒の幅（px）。0 は全体を収める
  let volume = 1;
  let copied = null;
  let rev = 0;
  let busy = 0;
  const lastUsed = { fx: 'face', se: M.ses.includes('和太鼓でドン.mp3') ? '和太鼓でドン.mp3' : M.ses[0], subs: 'sub' };

  const status = (text, bad = false) => { const el = $('status'); el.textContent = text; el.title = text; el.className = bad ? 'bad' : ''; };
  const list = (kind) => (kind === 'serif' ? current.cues : (current.edit[kind] ??= []));
  const item = () => (sel ? list(sel.kind)[sel.i] ?? null : null);
  const span = (kind, it) => { const [a, b] = KEYS[kind]; return [it[a], b ? it[b] : it[a] + (seLength(it.file) ?? 0.6)]; };
  const video = () => videos[view];
  const now = () => clamp(video()?.currentTime ?? 0, 0, current.duration);

  // ---- 変更と取り消し ----
  function refresh() { rev += 1; drawTimeline(); drawTop(); }
  function commit() {
    const text = JSON.stringify(current.edit);
    if (text !== current.last) {
      current.undo.push(current.last);
      current.redo = [];
      current.last = text;
      if (view !== 'draft') show('draft');
      if (tab === 'clips') drawPanel();
    }
    refresh();
  }
  function travel(from, to) {
    if (!from.length) return;
    to.push(current.last);
    current.last = from.pop();
    current.edit = JSON.parse(current.last);
    if (sel && !item()) sel = null;
    show('draft');
    refresh(); drawInspector(); drawPanel();
  }
  function remove() {
    if (!sel || sel.kind === 'serif' || !item()) return;
    list(sel.kind).splice(sel.i, 1);
    sel = null; aiming = false;
    commit(); drawInspector();
  }
  function select(kind, i, { reveal = true, focus = false } = {}) {
    if (sel?.kind !== kind || sel.i !== i) aiming = false;
    sel = kind === null ? null : { kind, i };
    const it = item();
    if (it && reveal) {
      const [a, b] = span(kind, it);
      const t = now();
      // 動きが落ち着いた所を見せる。
      if (t < a || t >= b) seek(kind === 'se' ? a : a + Math.min(0.4, (b - a) / 2));
    }
    refresh(); drawInspector();
    if (focus) { const box = $('text'); box?.focus(); box?.select(); }
  }

  // ---- 足す ----
  const texts = () => [...current.cues.map((cue) => [cue.start, cue.end]), ...(current.edit.subs ?? []).filter((sub) => sub.style !== 'tsukkomi').map((sub) => [sub.start, sub.end])];
  // 押した所で話していれば、その言葉のひと続きを返す（文字起こしの語の時刻から）。
  function phraseAt(t) {
    const words = current.words ?? [];
    let i = words.findIndex(([s, e]) => t >= s - 0.3 && t < e);
    if (i < 0) return null;
    while (i > 0 && words[i][0] - words[i - 1][1] < 0.12 && t - words[i - 1][0] < 0.6) i -= 1;
    let k = i;
    let text = words[i][2];
    while (k + 1 < words.length && words[k + 1][0] - words[k][1] < 0.35 && (text + words[k + 1][2]).length <= 16 && !/[。？！?!]$/u.test(text)) { k += 1; text += words[k][2]; }
    return { start: r2(words[i][0]), end: r2(Math.max(words[k][1], words[i][0] + 0.6)), text };
  }
  const tidy = (text) => text.replace(/[、,]/gu, ' ').replace(/[。.]/gu, '').trim();
  function add(kind, t, { sec = null, type, style, big, file, quiet = false } = {}) {
    const D = current.duration;
    t = r2(clamp(t, 0, Math.max(0, D - 0.3)));
    let made;
    if (kind === 'subs') {
      style ??= lastUsed.subs;
      const phrase = sec === null ? phraseAt(t) : null;
      let start = phrase?.start ?? t;
      let end = phrase?.end ?? t + (sec ?? 1.5);
      if (sec === null && style !== 'tsukkomi') {
        const inside = texts().find(([a, b]) => start > a && start < b);
        if (inside && phrase && inside[1] <= t) start = inside[1];
        const next = Math.min(...texts().map(([a]) => a).filter((a) => a > start + 0.3), D);
        end = Math.min(end, next);
      }
      start = r2(clamp(start, 0, D - 0.1));
      end = r2(clamp(end, start + 0.1, D));
      const heard = phrase ? phrase.text : (current.words ?? []).filter(([s, e]) => (s + e) / 2 >= start && (s + e) / 2 < end).map((word) => word[2]).join('');
      made = { start, end, text: style === 'tsukkomi' ? '' : tidy(heard), ...(style === 'sub' ? {} : { style }), ...(big ? { big } : {}) };
      if (!big) lastUsed.subs = style;
    } else if (kind === 'fx') {
      type ??= lastUsed.fx;
      const near = [...(current.edit.fx ?? [])].filter((fx) => fx.x !== undefined).sort((a, b) => Math.abs(a.from - t) - Math.abs(b.from - t))[0];
      const from = type === 'fill' && sec === null ? 0 : t;
      made = { type, from, to: r2(Math.min(D, from + (sec ?? M.fxTypes[type].sec))), ...(near ? { x: near.x, y: near.y } : {}) };
      lastUsed.fx = type;
    } else {
      file ??= lastUsed.se;
      made = { file, at: t, volume: volumeOf(file) };
      lastUsed.se = file;
      if (!quiet) trySe(made);
    }
    list(kind).push(made);
    if (!quiet) for (const v of Object.values(videos)) v.pause();
    commit();
    select(kind, list(kind).length - 1, { reveal: !quiet, focus: kind === 'subs' });
    status(kind === 'subs' ? '文字を足しました。右で書き換えられます（空のままなら消えます）' : `${kind === 'fx' ? M.fxTypes[made.type].label : bare(made.file)}を ${made.from ?? made.at} 秒に足しました`);
  }
  // 同じ効果音をほかで使っていれば、その音量に合わせる（声とのバランスは音ごとに決めてある）。
  function volumeOf(file) {
    for (const clip of [current, ...M.clips]) for (const se of clip.edit.se ?? []) if (se.file === file && se.volume !== undefined) return se.volume;
    return 0.35;
  }
  function paste(source) {
    if (!source) return;
    const copy = structuredClone(source.item);
    const [a, b] = KEYS[source.kind];
    const len = b ? copy[b] - copy[a] : 0;
    copy[a] = r2(clamp(now(), 0, Math.max(0, current.duration - Math.max(len, 0.1))));
    if (b) copy[b] = r2(Math.min(current.duration, copy[a] + len));
    list(source.kind).push(copy);
    commit(); select(source.kind, list(source.kind).length - 1);
  }
  function split() {
    const it = item();
    const t = r2(now());
    if (!it || !['subs', 'fx'].includes(sel.kind)) return status('分けたい文字か映像の加工を選んでください', true);
    const [a, b] = KEYS[sel.kind];
    if (t < it[a] + 0.1 || t > it[b] - 0.1) return status('赤い線を、分けたい所（選んだものの途中）に置いてください', true);
    const rest = { ...structuredClone(it), [a]: t };
    if (sel.kind === 'subs') {
      const cut = clamp(Math.round(it.text.length * (t - it[a]) / (it[b] - it[a])), 1, Math.max(1, it.text.length - 1));
      rest.text = it.text.slice(cut).trim() || it.text;
      it.text = it.text.slice(0, cut).trim() || it.text;
    }
    it[b] = t;
    list(sel.kind).splice(sel.i + 1, 0, rest);
    commit(); select(sel.kind, sel.i + 1, { reveal: false });
  }
  function trimTo(side) {
    const it = item();
    if (!it || sel.kind === 'serif') return;
    const [a, b] = KEYS[sel.kind];
    const t = r2(now());
    if (!b) it[a] = t;
    else if (side === 'start') it[a] = Math.min(t, r2(it[b] - 0.1));
    else it[b] = Math.max(t, r2(it[a] + 0.1));
    commit(); drawInspector();
  }
  function nudge(d) {
    const it = item();
    if (!it || sel.kind === 'serif') return;
    const [a, b] = KEYS[sel.kind];
    const move = clamp(d, -it[a], current.duration - (b ? it[b] : it[a]));
    it[a] = r2(it[a] + move);
    if (b) it[b] = r2(it[b] + move);
    commit(); drawInspector();
  }

  // ---- 上の帯 ----
  function drawTop() {
    const n = M.clips.indexOf(current) + 1;
    $('title').textContent = `${n}. ${current.cues.map((cue) => cue.text).join(' ')}`;
    $('title').title = `${current.date} ${current.title}\n${current.base}`;
    $('about').textContent = `${current.date} ／ ${current.duration.toFixed(1)} 秒`;
    $('undo').disabled = !current.undo.length;
    $('redo').disabled = !current.redo.length;
    $('save').disabled = !dirty(current) && Boolean(current.preview);
    $('checked').checked = Boolean(current.edit.checked);
    const others = M.clips.filter((clip) => clip !== current && dirty(clip)).length;
    $('all').hidden = !others;
    $('all').textContent = `ほか ${others} 本も保存`;
  }

  // ---- 左: クリップと素材 ----
  let filter = '';
  let word = '';
  function drawPanel() {
    for (const button of $('tabs').children) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
    const panel = $('panel');
    const keep = panel.dataset.tab === tab ? panel.scrollTop : 0;
    panel.dataset.tab = tab;
    const hint = (text) => h('p', { className: 'muted', textContent: text });
    if (tab === 'clips') {
      const done = M.clips.filter((clip) => clip.edit.checked).length;
      const select_ = h('select', { 'aria-label': '絞り込み', onchange: () => { filter = select_.value; drawPanel(); } },
        ...[['', 'すべて'], ['todo', 'まだ見ていない'], ['q', '聞き取りに自信が無い'], ['stale', '未保存・描き直しが要る']].map(([value, text]) => h('option', { value, textContent: text, selected: filter === value })));
      panel.replaceChildren(h('div', { className: 'tools' }, hint(`確認済み ${done} / ${M.clips.length} 本`), select_), ...M.clips.map((clip, i) => {
        const unsure = (clip.edit.subs ?? []).some((sub) => sub.check);
        if ((filter === 'todo' && clip.edit.checked) || (filter === 'q' && !unsure) || (filter === 'stale' && clip.preview && !dirty(clip))) return null;
        return h('button', { className: 'item', 'aria-current': String(clip === current), onclick: () => open(clip) }, h('span', { className: 'muted', textContent: i + 1 }),
          h('b', { textContent: clip.cues.map((cue) => cue.text).join(' ') }), h('span', { className: 'marks' },
            dirty(clip) ? h('span', { className: 'un', textContent: '未保存 ' }) : null, unsure ? h('span', { className: 'warn', textContent: '聞取？ ' }) : null, clip.edit.checked ? h('span', { className: 'ok', textContent: '✓' }) : null));
      }).filter(Boolean));
    } else if (tab === 'subs') {
      const about = { sub: '白い小さめの字。発話の文字起こしに', main: 'ピンクの大きい字', mind: '薄い紫。心の中の言葉に', tsukkomi: '画面の上に黄色の字' };
      panel.replaceChildren(h('div', { className: 'tools' }, hint('下のタイムラインへ引っぱって置けます。＋は赤い線の位置に足します。')),
        ...Object.entries(M.subStyles).map(([key, label]) => card('subs', { style: key }, label, about[key] ?? '', '#8170d6')),
        ...(M.bigs ? [h('div', { className: 'tools', style: 'position:static' }, hint('画面全体に出す')), ...Object.entries(M.bigs).map(([key, one]) => card('subs', { style: 'main', big: key }, one.label, one.about, '#ff6fb3'))] : []));
    } else if (tab === 'fx') {
      panel.replaceChildren(h('div', { className: 'tools' }, hint('下のタイムラインへ引っぱって置けます。＋は赤い線の位置に足します。')),
        ...Object.entries(M.fxTypes).map(([key, spec]) => card('fx', { type: key }, spec.label, spec.about, '#2fa793')));
    } else {
      const used = {};
      for (const clip of M.clips) for (const se of clip.edit.se ?? []) used[se.file] = (used[se.file] ?? 0) + 1;
      const rows = () => M.ses.filter((name) => name.includes(word)).sort((a, b) => (used[b] ?? 0) - (used[a] ?? 0))
        .map((name) => card('se', { file: name }, bare(name), used[name] ? `この動画で ${used[name]} 回` : '', '#c08e35'));
      const box = h('div', {}, rows());
      const search = h('input', { type: 'search', placeholder: '効果音を名前で探す', 'aria-label': '効果音を名前で探す', value: word, oninput: () => { word = search.value.trim(); box.replaceChildren(...rows()); } });
      panel.replaceChildren(h('div', { className: 'tools' }, hint('押すと試し聞き。引っぱって置くか、＋で赤い線の位置に足します。'), search), box);
    }
    panel.scrollTop = keep;
  }
  function card(kind, spec, label, about, color) {
    const el = h('div', { className: 'card', style: `--c:${color}`, onpointerdown: (event) => { if (event.button === 0 && event.target.tagName !== 'BUTTON') carry(event, kind, spec, label); } },
      h('span', { textContent: label }), h('span', { className: 'muted', textContent: about }),
      h('button', { textContent: '＋', title: '赤い線の位置に足す', 'aria-label': `${label}を赤い線の位置に足す`, onclick: () => add(kind, now(), spec) }));
    return el;
  }
  function carry(event, kind, spec, label) {
    event.preventDefault();
    const x0 = event.clientX;
    const y0 = event.clientY;
    let tag = null;
    const over = (e) => { const box = $('scroll').getBoundingClientRect(); return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom; };
    const lane = document.querySelector(`.lane[data-kind=${kind}]`);
    drag((e) => {
      if (!tag && Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return;
      tag ??= document.body.appendChild(h('div', { id: 'carry', textContent: label }));
      tag.style.left = `${e.clientX + 12}px`; tag.style.top = `${e.clientY + 8}px`;
      const inside = over(e);
      lane.classList.toggle('drop', inside);
      const t = snap(timeAt(e), null, e.altKey);
      if (inside) ghost(lane, t, t + (kind === 'fx' ? M.fxTypes[spec.type].sec : kind === 'subs' ? 1.5 : seLength(spec.file) ?? 0.6), label); else hideGhost();
    }, (e) => {
      lane.classList.remove('drop');
      const t = snap(timeAt(e), null, e.altKey);
      hideGhost();
      if (!tag) { if (kind === 'se') trySe({ file: spec.file, volume: volumeOf(spec.file) }); return; }
      tag.remove();
      if (over(e)) add(kind, t, spec);
    });
  }
  function drag(move, end) {
    const up = (event) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      end(event);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ---- 右: 選んだものの設定 ----
  const chips = (entries, value, pick) => h('div', { className: 'chips' }, entries.map(([key, label, title]) => h('button', { textContent: label, title: title ?? '', 'aria-pressed': String(key === value), onclick: () => pick(key) })));
  const head3 = (text) => h('h3', { textContent: text });
  function applyMotion(it, value) {
    delete it.in; delete it.shake; delete it.big;
    if (value.startsWith('big:')) { it.big = value.slice(4); delete it.out; return; }
    if (value.startsWith('shake:')) { it.shake = value.slice(6); delete it.out; } else if (value !== 'none') it.in = value;
  }
  function motionPart(it, auto, change) {
    const value = it?.big ? `big:${it.big}` : it?.shake ? `shake:${it.shake}` : it?.in ?? (it || !auto ? 'none' : 'auto');
    const pick = (key) => { change((next) => applyMotion(next, key), key); replay(); };
    return [...(M.bigs ? [head3('画面全体に出す'), chips(Object.entries(M.bigs).map(([key, one]) => [`big:${key}`, one.label, one.about]), value, (key) => pick(key === value ? (auto ? 'auto' : 'none') : key)), it?.big ? h('p', { className: 'muted', textContent: `${M.bigs[it.big].about}。長さは 1〜2 秒が合います。長い文は、空白か改行を入れた所で折れます` }) : ''] : []),
      head3('出方'), chips([...(auto ? [['auto', auto]] : []), ['none', 'ふつう'], ...Object.entries(M.motions)], value, pick),
      head3('出ている間ずっと揺らす'), chips(Object.entries(M.shakes).map(([key, label]) => [`shake:${key}`, label]), value, (key) => pick(key === value ? 'none' : key)),
      ...(it?.shake || it?.big ? [] : [head3('消え方'), chips([['', 'ふつう'], ...Object.entries(M.motions)], it?.out ?? '', (key) => { change((next) => { if (key) next.out = key; else delete next.out; }, 'out'); replay(true); })])];
  }
  // 選び直した動きをその場で見せる。
  function replay(tail = false) {
    const it = item();
    if (!it) return;
    const [a, b] = span(sel.kind, it);
    seek(Math.max(0, tail ? b - 0.8 : a - 0.3));
    videos.preview.pause();
    videos.draft.play().catch(() => {});
    stopAt = Math.min(current.duration, tail ? b + 0.2 : Math.min(b, a + 1.6));
  }
  let stopAt = null;
  function times(it, kind) {
    const [a, b] = KEYS[kind];
    const field = (label, key, min, max) => {
      const el = h('input', { type: 'number', step: 0.05, min: r2(min()), max: r2(max()), value: it[key], onchange: () => {
        if (el.value !== '' && Number.isFinite(Number(el.value))) { it[key] = r2(clamp(Number(el.value), min(), max())); commit(); }
        drawInspector();
      } });
      return h('label', {}, label, el);
    };
    return h('div', { className: 'times' }, field(b ? '始まり（秒）' : '鳴る所（秒）', a, () => 0, () => (b ? it[b] - 0.1 : current.duration)), b ? field('終わり（秒）', b, () => it[a] + 0.1, () => current.duration) : null,
      h('button', { textContent: b ? '始まりを赤い線に（I）' : '赤い線に合わせる（I）', onclick: () => trimTo('start') }), b ? h('button', { textContent: '終わりを赤い線に（O）', onclick: () => trimTo('end') }) : null);
  }
  function slider(label, value, min, max, step, set, done = () => {}) {
    const out = h('span', { textContent: value });
    const el = h('input', { type: 'range', min, max, step, value, 'aria-label': label, oninput: () => { out.textContent = el.value; set(Number(el.value)); rev += 1; if (view !== 'draft') show('draft'); }, onchange: () => { commit(); done(); } });
    return [head3(label), h('div', { className: 'line' }, el, out)];
  }
  function drawInspector() {
    const it = item();
    const box = $('right');
    const title = (text) => h('h2', {}, text, sel.kind === 'serif' ? null : h('span', { className: 'line' }, h('button', { textContent: '複製', title: 'Ctrl+D。赤い線の位置に置きます', onclick: () => paste({ kind: sel.kind, item: item() }) }), h('button', { textContent: '消す', title: 'Delete', onclick: remove })));
    if (!it) {
      const note = h('textarea', { value: current.edit.note ?? '', 'aria-label': '編集のねらい', onchange: () => { current.edit.note = note.value; commit(); } });
      const rows = [...current.cues.map((cue, i) => ['serif', i, cue]), ...(current.edit.subs ?? []).map((sub, i) => ['subs', i, sub])].sort((x, y) => x[2].start - y[2].start);
      box.replaceChildren(h('h2', { textContent: 'このクリップ' }), head3('編集のねらい'), note, head3('文字の一覧（押すと直せます）'),
        ...rows.map(([kind, i, row]) => h('button', { className: 'cap', onclick: () => select(kind, i, { focus: true }) }, h('span', { className: 'muted', textContent: row.start.toFixed(1) }),
          h('span', { style: kind === 'serif' ? 'color:#ff9ccb' : '' }, row.text, row.check ? h('span', { className: 'warn', textContent: ' 聞取？' }) : null))));
      return;
    }
    if (sel.kind === 'serif') {
      const i = sel.i;
      const auto = `自動（${it.auto?.in ? M.motions[it.auto.in] : 'ふつう'}）`;
      box.replaceChildren(title('セリフ'), h('p', { textContent: it.text, style: 'font-size:16px;margin:0' }), h('p', { className: 'muted', textContent: '文字と時刻はクリップのデータのものです。ここでは出方だけ選べます。' }),
        ...motionPart(current.edit.serif?.[i] ?? null, auto, (fn, key) => {
          const all = current.cues.map((_, k) => current.edit.serif?.[k] ?? null);
          if (key === 'auto') all[i] = null; else { all[i] = { ...all[i] }; fn(all[i]); }
          if (all.every((one) => one === null)) delete current.edit.serif; else current.edit.serif = all;
          commit(); drawInspector();
        }));
    } else if (sel.kind === 'subs') {
      const text = h('textarea', { id: 'text', value: it.text, placeholder: 'ここに文字', 'aria-label': 'テロップの文字', maxLength: 200,
        oninput: () => { it.text = text.value; delete it.check; refresh(); if (view !== 'draft') show('draft'); },
        onkeydown: (event) => { if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) { event.preventDefault(); event.stopPropagation(); text.blur(); } },
        onblur: () => {
          const k = current.edit.subs?.indexOf(it) ?? -1;
          if (k < 0) return;
          if (!it.text.trim()) { current.edit.subs.splice(k, 1); sel = null; commit(); drawInspector(); } else commit();
        } });
      box.replaceChildren(title('文字'), text, it.check ? h('p', { className: 'warn', textContent: '聞き取りに自信がありません。音を聞いて直してください。' }, h('button', { textContent: 'このままで合っている', onclick: () => { delete it.check; commit(); drawInspector(); } })) : '',
        collides(it) ? h('p', { className: 'warn', textContent: 'ほかの文字と出る時間が重なっています。' }) : '',
        head3('見た目'), chips(Object.entries(M.subStyles), it.style ?? 'sub', (key) => { if (key === 'sub') delete it.style; else it.style = key; lastUsed.subs = key; commit(); drawInspector(); }),
        head3('時間'), times(it, 'subs'), ...motionPart(it, null, (fn) => { fn(it); commit(); drawInspector(); }));
    } else if (sel.kind === 'fx') {
      const spec = M.fxTypes[it.type];
      const zooms = spec.zoom > 1;
      box.replaceChildren(title('映像の加工'), chips(Object.entries(M.fxTypes).map(([key, one]) => [key, one.label, one.about]), it.type, (key) => { it.type = key; delete it.scale; lastUsed.fx = key; if (M.fxTypes[key].zoom <= 1) aiming = false; commit(); drawInspector(); }),
        h('p', { className: 'muted', textContent: spec.about }),
        ...(zooms ? [h('button', { className: aiming ? 'main' : '', textContent: aiming ? '✓ 枠を決めた' : '寄る場所を枠で決める', onclick: () => { aiming = !aiming; if (aiming) startAim(); rev += 1; drawInspector(); } }),
          ...slider('寄る倍率', it.scale ?? spec.zoom, 1, 3, 0.05, (v) => { it.scale = v; })] : []),
        head3('時間'), times(it, 'fx'),
        ...(spec.se && M.ses.includes(spec.se) && !(current.edit.se ?? []).some((se) => Math.abs(se.at - it.from) < 0.15)
          ? [head3('効果音'), h('button', { textContent: `合う効果音も付ける（${bare(spec.se)}）`, onclick: () => { const se = { file: spec.se, at: it.from, volume: volumeOf(spec.se) }; list('se').push(se); trySe(se); commit(); drawInspector(); } })] : []));
    } else {
      const pick = h('select', { 'aria-label': '効果音', onchange: () => { it.file = pick.value; delete it.fadeOut; it.volume = volumeOf(it.file); lastUsed.se = it.file; trySe(it); commit(); drawInspector(); } },
        ...[...new Set([...M.ses, it.file])].map((name) => h('option', { value: name, textContent: bare(name), selected: it.file === name })));
      box.replaceChildren(title('効果音'), pick, h('p', {}, h('button', { textContent: '♪ 試し聞き', onclick: () => trySe(it) })), ...slider('音量', it.volume ?? 0.35, 0, 2, 0.05, (v) => { it.volume = v; }, () => trySe(it)), head3('時間'), times(it, 'se'));
    }
  }
  const collides = (sub) => sub.style !== 'tsukkomi' && [...current.cues, ...(current.edit.subs ?? [])].some((other) => other !== sub && other.style !== 'tsukkomi' && other.start < sub.end - 0.01 && other.end > sub.start + 0.01);

  // ---- 効果音 ----
  const sounds = new Map();
  const sound = (file) => {
    if (!sounds.has(file)) {
      const audio = new Audio(`/__cv/edits/se/${encodeURIComponent(file)}`);
      audio.preload = 'metadata';
      audio.addEventListener('loadedmetadata', () => { if (current) drawTimeline(); });
      sounds.set(file, audio);
    }
    return sounds.get(file);
  };
  const seLength = (file) => { const sec = sounds.get(file)?.duration; return Number.isFinite(sec) ? sec : null; };
  const playing = new Set();
  function playSe(se) {
    const audio = sound(se.file).cloneNode();
    audio.volume = clamp((se.volume ?? 0.35) * volume, 0, 1);
    playing.add(audio);
    audio.addEventListener('ended', () => playing.delete(audio));
    return audio.play().catch(() => playing.delete(audio));
  }
  const hush = () => { for (const audio of playing) audio.pause(); playing.clear(); };
  const trySe = (se) => { hush(); playSe(se); };

  // ---- 下: タイムライン ----
  const scale = () => pps || Math.max(8, ($('scroll').clientWidth - 24) / current.duration);
  const timeAt = (event) => clamp((event.clientX - $('content').getBoundingClientRect().left) / scale(), 0, current.duration);
  function snap(t, skip, off = false) {
    $('snapline').style.display = 'none';
    if (!snapOn || off) return t;
    const points = [0, current.duration, now()];
    for (const kind of Object.keys(LANES)) list(kind).forEach((it) => { if (it !== skip) { points.push(it[KEYS[kind][0]]); if (KEYS[kind][1]) points.push(it[KEYS[kind][1]]); } });
    const best = points.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    if (Math.abs(best - t) * scale() > 7) return t;
    Object.assign($('snapline').style, { display: 'block', left: `${best * scale()}px` });
    return best;
  }
  function ghost(lane, a, b, text) {
    const el = $('ghost');
    lane.append(el);
    Object.assign(el.style, { display: 'block', left: `${a * scale()}px`, width: `${Math.max(20, (Math.min(b, current.duration) - a) * scale())}px` });
    el.textContent = text;
  }
  const hideGhost = () => { $('ghost').style.display = 'none'; $('snapline').style.display = 'none'; };

  function drawTimeline() {
    const s = scale();
    const D = current.duration;
    const width = D * s;
    const spare = $('ghost') ?? h('div', { id: 'ghost' });
    const ruler = h('div', { id: 'ruler', className: 'lane' });
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 30].find((v) => v * s >= 52) ?? 60;
    for (let k = 0; k * step < D; k++) ruler.append(h('span', { style: `left:${k * step * s}px`, textContent: `${r2(k * step)}` }));
    const wave = h('div', { id: 'wave', className: 'lane' });
    if (current.wave) wave.append(drawWave(width));
    // 聞き取った言葉は、間の空かない所をつないで出す。
    const talks = [];
    for (const [a, b, text] of current.words ?? []) {
      const last = talks.at(-1);
      if (last && a - last.end < 0.3 && last.text.length < 18) { last.text += text; last.end = b; } else talks.push({ start: a, end: b, text });
    }
    talks.forEach((talk, k) => wave.append(h('span', { title: talk.text, style: `left:${talk.start * s}px;max-width:${((talks[k + 1]?.start ?? D) - talk.start) * s - 3}px`, textContent: talk.text })));
    for (const el of [ruler, wave]) el.addEventListener('pointerdown', scrub);
    const heads = [h('div', { style: 'height:22px;padding-top:2px', textContent: '秒' }), h('div', { style: 'height:42px', textContent: '声' })];
    const lanes = Object.keys(LANES).map((kind) => {
      const lane = h('div', { className: `lane${kind === 'serif' ? '' : ' add'}` });
      lane.dataset.kind = kind;
      const rows = [];
      list(kind).map((it, i) => [it, i]).sort((x, y) => x[0][KEYS[kind][0]] - y[0][KEYS[kind][0]]).forEach(([it, i]) => {
        const [a, b] = span(kind, it);
        const left = a * s;
        const w = Math.max(kind === 'se' ? 26 : 10, (Math.min(b, D) - a) * s);
        // 時間が重なるものは段を分けて、下に隠れないようにする。
        let row = rows.findIndex((end) => end <= left + 0.5);
        if (row < 0) row = rows.length;
        rows[row] = left + w;
        const text = kind === 'fx' ? M.fxTypes[it.type].label : kind === 'se' ? bare(it.file) : it.text || '（文字を入れてください）';
        const chosen = sel?.kind === kind && sel.i === i;
        const bar = h('div', { className: `bar ${kind}${chosen ? ' sel' : ''}${kind === 'subs' && collides(it) ? ' hit' : ''}`, title: text, tabIndex: 0, role: 'button', 'aria-label': `${LANES[kind]} ${text} ${a} 秒`, style: `left:${left}px;width:${w}px;top:${3 + row * 29}px` }, text,
          ...(kind === 'subs' || kind === 'fx' ? [h('u', { className: 'l' }), h('u', { className: 'r' })] : []));
        bar.addEventListener('pointerdown', (event) => { if (event.button === 0) dragBar(event, kind, i, it); });
        bar.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); select(kind, i, { focus: true }); } });
        bar.addEventListener('dblclick', () => { if (kind === 'subs') select(kind, i, { focus: true }); if (kind === 'fx' && M.fxTypes[it.type].zoom > 1) { aiming = true; startAim(); drawInspector(); } });
        lane.append(bar);
      });
      const height = Math.max(1, rows.length) * 29 + 5;
      lane.style.height = `${height}px`;
      if (kind !== 'serif') {
        lane.addEventListener('pointermove', (event) => {
          if (event.buttons) return;
          if (event.target !== lane) return hideGhost();
          const t = snap(timeAt(event), null, event.altKey);
          ghost(lane, t, t + 1.2, `＋ ${kind === 'subs' ? '文字' : kind === 'fx' ? M.fxTypes[lastUsed.fx].label : bare(lastUsed.se)}`);
        });
        lane.addEventListener('pointerleave', (event) => { if (!event.buttons) hideGhost(); });
        lane.addEventListener('pointerdown', (event) => { if (event.button === 0 && event.target === lane) drawRange(event, lane, kind); });
      } else lane.addEventListener('pointerdown', (event) => { if (event.target === lane) { select(null); scrub(event); } });
      heads.push(h('div', { style: `height:${height}px`, textContent: LANES[kind] }));
      return lane;
    });
    const focused = document.activeElement?.classList.contains('bar');
    $('heads').replaceChildren(...heads);
    $('content').style.width = `${width + 20}px`;
    $('content').replaceChildren(ruler, wave, ...lanes, h('div', { id: 'snapline' }), h('div', { id: 'head' }));
    spare.style.display = 'none';
    lanes[1].append(spare);
    if (focused) document.querySelector('.bar.sel')?.focus({ preventScroll: true });
    moveHead();
  }
  // 空いている所: 押すとそこに、引っぱるとその長さで足す。
  function drawRange(event, lane, kind) {
    event.preventDefault();
    document.activeElement?.blur();
    lane = document.querySelector(`.lane[data-kind=${kind}]`); // blur で描き直していることがある
    const x0 = event.clientX;
    const from = snap(timeAt(event), null, event.altKey);
    let to = null;
    drag((e) => {
      if (kind === 'se' || (to === null && Math.abs(e.clientX - x0) < 5)) return;
      to = snap(timeAt(e), null, e.altKey);
      ghost(lane, Math.min(from, to), Math.max(from, to), `${Math.abs(to - from).toFixed(1)} 秒`);
    }, (e) => {
      hideGhost();
      if (e.type === 'pointercancel') return;
      if (to !== null && Math.abs(to - from) >= 0.1) add(kind, Math.min(from, to), { sec: Math.abs(to - from) }); else if (to === null) add(kind, from);
    });
  }
  function dragBar(event, kind, i, it) {
    event.preventDefault();
    const side = event.target.className;
    document.activeElement?.blur();
    if (!list(kind).includes(it)) return;
    i = list(kind).indexOf(it);
    if (sel?.kind !== kind || sel.i !== i) select(kind, i, { reveal: false });
    const [a, b] = KEYS[kind];
    const from = it[a];
    const to = b ? it[b] : from;
    const x0 = event.clientX;
    let moved = false;
    drag((e) => {
      if (kind === 'serif' || (!moved && Math.abs(e.clientX - x0) < 4)) return;
      moved = true;
      const d = (e.clientX - x0) / scale();
      const free = e.altKey;
      let line;
      if (side === 'l') it[a] = line = r2(clamp(snap(from + d, it, free), 0, to - 0.1));
      else if (side === 'r') it[b] = line = r2(clamp(snap(to + d, it, free), from + 0.1, current.duration));
      else {
        // 頭とお尻のうち、近くに合わせる物がある方で吸い付かせる。
        let shift = snap(from + d, it, free) - from;
        if (b && shift === d) shift = snap(to + d, it, free) - to;
        shift = clamp(shift, -from, current.duration - to);
        it[a] = line = r2(from + shift);
        if (b) it[b] = r2(to + shift);
      }
      const keep = $('snapline').style.cssText;
      if (view !== 'draft') show('draft');
      rev += 1;
      drawTimeline();
      $('snapline').style.cssText = keep;
      peek(side === 'r' ? line - FRAME : line);
    }, () => {
      $('snapline').style.display = 'none';
      if (moved) { commit(); drawInspector(); } else select(kind, i);
    });
  }
  // 引っぱっている間、その時刻の絵を見せる（シークが追いつかない分は飛ばす）。
  const peek = (t) => { const v = video(); if (!v.seeking) { v.pause(); v.currentTime = clamp(t, 0, current.duration); } };
  function scrub(event) {
    if (event.button) return;
    event.preventDefault();
    document.activeElement?.blur();
    const was = !video().paused;
    seek(timeAt(event));
    let last = null;
    drag((e) => { last = timeAt(e); peek(last); }, () => { if (last !== null) seek(last); if (was) video().play().catch(() => {}); });
  }
  function moveHead() {
    const el = $('head');
    if (!el || !current) return;
    const x = now() * scale();
    el.style.left = `${x}px`;
    const box = $('scroll');
    if (!video().paused && (x < box.scrollLeft || x > box.scrollLeft + box.clientWidth - 30)) box.scrollLeft = x - 60;
  }
  function zoomTo(next, anchor = now()) {
    const fit = Math.max(8, ($('scroll').clientWidth - 24) / current.duration);
    const before = anchor * scale() - $('scroll').scrollLeft;
    pps = next <= fit ? 0 : Math.min(600, next);
    drawTimeline();
    $('scroll').scrollLeft = anchor * scale() - before;
  }

  // 声の大きさの波形。
  async function loadWave(clip) {
    if (clip.wave !== undefined) return;
    clip.wave = null;
    try {
      const data = await (await fetch(`${root}/source/${encodeURIComponent(clip.base)}.mp4`)).arrayBuffer();
      const audio = await new OfflineAudioContext(1, 8000, 8000).decodeAudioData(data);
      const samples = audio.getChannelData(0);
      const size = 80; // 10ms
      clip.wave = Float32Array.from({ length: Math.floor(samples.length / size) }, (_, k) => { let top = 0; for (let j = 0; j < size; j++) top = Math.max(top, Math.abs(samples[k * size + j])); return top; });
      if (clip === current) drawTimeline();
    } catch { /* 波形が無くても編集はできる */ }
  }
  function drawWave(width) {
    const canvas = h('canvas', { width: Math.min(8000, Math.ceil(width)), height: 42 });
    canvas.style.width = `${width}px`;
    const g = canvas.getContext('2d');
    g.fillStyle = '#6f8fb8';
    const top = Math.max(0.05, ...current.wave);
    const per = (current.duration * 100) / canvas.width;
    for (let x = 0; x < canvas.width; x++) {
      let v = 0;
      for (let k = Math.floor(x * per); k <= (x + 1) * per; k++) v = Math.max(v, current.wave[k] ?? 0);
      const tall = Math.max(1, (v / top) * 38);
      g.fillRect(x, 21 - tall / 2, 1, tall);
    }
    return canvas;
  }

  // ---- 画面 ----
  function seek(t) { stopAt = null; for (const v of Object.values(videos)) if (v === video() || v.readyState) v.currentTime = clamp(t, 0, Math.max(0, current.duration - 0.02)); }
  function show(mode) {
    if (mode === 'preview' && !current.preview) { mode = 'draft'; }
    const from = video();
    const at = from?.currentTime ?? 0;
    const was = from && !from.paused;
    view = mode;
    if (mode === 'preview') {
      const src = `${root}/preview/${encodeURIComponent(current.preview)}`;
      if (videos.preview.getAttribute('src') !== src) videos.preview.src = src;
      aiming = false;
    }
    for (const v of Object.values(videos)) if (v !== video()) v.pause();
    if (from !== video()) { video().currentTime = at; if (was) video().play().catch(() => {}); }
    videos.preview.style.visibility = mode === 'preview' ? 'visible' : 'hidden';
    $('cam').style.visibility = mode === 'draft' ? 'visible' : 'hidden';
    $('see-draft').setAttribute('aria-pressed', String(mode === 'draft'));
    $('see-preview').setAttribute('aria-pressed', String(mode === 'preview'));
    $('see-preview').disabled = !current.preview;
    $('badge').textContent = mode === 'draft' ? '仮の見た目' : dirty(current) ? '直す前の仕上がり' : '仕上がり';
    rev += 1;
  }
  const toggle = () => { stopAt = null; const v = video(); if (!v.paused) return v.pause(); if (v.currentTime >= current.duration - 0.05) seek(0); aiming = false; v.play().catch(() => status('再生できませんでした', true)); };

  // edits.js の zoomExpr と同じ寄り方。
  function zoomAt(fx, t) {
    const z = fx.scale ?? M.fxTypes[fx.type].zoom;
    const s = t - fx.from;
    const p = clamp(s / (fx.to - fx.from), 0, 1);
    const ease = p * p * (3 - 2 * p);
    if (fx.type === 'push') return 1 + (z - 1) * ease;
    if (fx.type === 'mono' || fx.type === 'cinema') return 1 + (z - 1) * (0.5 + 0.5 * ease);
    if (fx.type === 'slam') return z + Math.min(0.35, z * 0.16) * Math.exp(-s * 9);
    if (fx.type === 'steps') { const one = Math.min(0.4, (fx.to - fx.from) / 4); return 1 + (z - 1) * (s < one ? 0.33 : s < one * 2 ? 0.66 : 1); }
    return z;
  }
  const FLAT = ['cutin', 'glitch', 'fill', 'flash'];
  const FILTERS = { mono: 'grayscale(1) contrast(1.15)', cinema: 'saturate(.6) contrast(1.12) brightness(.94)', cctv: 'grayscale(1) sepia(1) hue-rotate(70deg) brightness(.85)' };
  function moveCss(name, p, sign) {
    const q = (1 - p) ** 2;
    return { spread: { letterSpacing: `${q * 0.6}em`, opacity: p }, slant: { transform: `translateY(${q * 60 * sign}%) rotate(${q * -5}deg)`, opacity: p }, zoom: { transform: `scale(${1 + q * 1.4})`, opacity: p },
      wipe: { clipPath: `inset(-20% ${q * 100}% -20% 0)` }, glitch: { transform: `translateX(${Math.sin(p * 50) * q * 6}%)`, filter: `hue-rotate(${q * 180}deg)` }, blocks: { filter: `blur(${q * 8}px)`, opacity: p },
      pop: { transform: `scale(${p < 0.6 ? (p / 0.6) * 1.18 : 1.18 - ((p - 0.6) / 0.4) * 0.18})` }, drop: { transform: `translateY(${q * -160}%)` } }[name] ?? { opacity: p };
  }
  const LOOKS = { serif: [0.195, '#ff4fa0', '#fff'], sub: [0.074, '#fff', '#6b3fa0'], main: [0.15, '#ff4fa0', '#fff'], mind: [0.066, '#e9d8ff', '#2b1b45'], tsukkomi: [0.07, '#ffe94a', '#1c1c28'] };
  function drawText(it, look, pick, t, H) {
    const [size, color, line] = LOOKS[look];
    const el = h('div', { className: 'txt', textContent: it.text });
    Object.assign(el.style, { fontSize: `${size * H}px`, color, webkitTextStrokeColor: line, ...(look === 'tsukkomi' ? { top: '10%' } : { bottom: '4.5%' }) });
    if (line === '#fff') el.style.filter = 'drop-shadow(0 0 2px #6b3fa0) drop-shadow(0 0 1px #6b3fa0)';
    const s = t - it.start;
    const left = it.end - t;
    if (pick?.shake) {
      const amp = 1.2;
      el.style.transform = `translate(${Math.sin(s * 83) * amp}%, ${pick.shake.startsWith('hor') || pick.shake === 'echoH' ? 0 : Math.cos(s * 97) * amp * 4}%)`;
      if (pick.shake.startsWith('echo')) el.style.textShadow = `${Math.sin(s * 40) * 0.25}em 0 ${color}88`;
    } else if (pick?.in && s < 0.3) Object.assign(el.style, moveCss(pick.in, clamp(s / 0.3, 0, 1), 1));
    else if (pick?.out && left < 0.3) Object.assign(el.style, moveCss(pick.out, clamp(left / 0.3, 0, 1), -1));
    return el;
  }
  function fit(el, H, tall) {
    let size = parseFloat(el.style.fontSize);
    for (let k = 0; k < 12 && el.offsetHeight > tall * H; k++) { size *= 0.88; el.style.fontSize = `${size}px`; }
  }
  let painted = '';
  function paint() {
    const t = now();
    const key = `${t}|${rev}|${view}|${aiming}|${$('screen').clientHeight}|${videos.draft.readyState}`;
    if (key === painted) return;
    painted = key;
    const over = $('over');
    const cam = $('cam');
    over.replaceChildren();
    $('aimer').hidden = !aiming;
    cam.style.transform = cam.style.filter = '';
    if (view !== 'draft') return;
    const H = $('screen').clientHeight;
    const on = (current.edit.fx ?? []).filter((fx) => t >= fx.from && t <= fx.to);
    paintFill(on.some((fx) => fx.type === 'fill'));
    if (aiming) return paintFrame();
    const zoom = on.find((fx) => !FLAT.includes(fx.type));
    if (zoom) {
      const z = zoomAt(zoom, t);
      const s = t - zoom.from;
      const amp = { slam: 26 * Math.exp(-s * 6), shake: 16, lines: 7 }[zoom.type] ?? 0;
      const place = (v, wave, full) => clamp((v ?? 0.5) + (amp * wave) / full, 0.5 / z, 1 - 0.5 / z);
      const x = place(zoom.x, Math.sin(s * 83) + 0.6 * Math.sin(s * 131), 1920);
      const y = place(zoom.y, 0.7 * (Math.cos(s * 97) + 0.6 * Math.sin(s * 149)), 1080);
      cam.style.transform = `translate(${(0.5 - x * z) * 100}%, ${(0.5 - y * z) * 100}%) scale(${z})`;
    }
    cam.style.filter = on.map((fx) => (fx.type === 'glitch' ? `hue-rotate(${Math.floor(t * 14) % 2 ? 50 : -60}deg) saturate(1.8)` : FILTERS[fx.type])).filter(Boolean).join(' ');
    const layer = (style) => over.append(h('div', { style: `inset:0;${style}` }));
    for (const fx of on) {
      const z = fx.scale ?? M.fxTypes[fx.type].zoom;
      const eye = (v) => ((v ?? 0.5) - clamp(v ?? 0.5, 0.5 / z, 1 - 0.5 / z)) * z * 100 + 50;
      const s = t - fx.from;
      const at = `${eye(fx.x)}% ${eye(fx.y)}%`;
      if (fx.type === 'spot') layer(`background:radial-gradient(circle at ${at},transparent 18cqh,#000d 75cqh)`);
      if (fx.type === 'lines') layer(`background:repeating-conic-gradient(from ${(Math.floor(s * 10) * 37) % 360}deg at ${at},#fffd 0 1.1deg,transparent 1.6deg 5.6deg);mask:radial-gradient(ellipse 80cqh 62cqh at ${at},transparent 75%,#000 100%)`);
      if (fx.type === 'cinema') { const tall = 12 * clamp(s / 0.35, 0, 1); layer(`background:linear-gradient(#000 ${tall}%,transparent ${tall}% ${100 - tall}%,#000 ${100 - tall}%)`); }
      if (fx.type === 'cctv') over.append(h('div', { className: 'rec' }, '対象を確認中', h('b', { textContent: s % 1 < 0.6 ? '● REC' : '' })));
      const flash = { slam: 0.2, flash: 0.35 }[fx.type];
      if (flash && s < flash) layer(`background:#fff;opacity:${0.8 * (1 - s / flash)}`);
      if (fx.type === 'cutin') paintCut(fx, t, z);
    }
    const spoken = [];
    const say = (it, look, pick, tall) => { if (pick?.big) paintBig(it, pick.big, t, H); else spoken.push([drawText(it, look, pick, t, H), tall]); };
    current.cues.forEach((cue, i) => { if (t >= cue.start && t < cue.end) say(cue, 'serif', current.edit.serif?.[i] ?? cue.auto, 0.4); });
    for (const sub of current.edit.subs ?? []) if (t >= sub.start && t < sub.end) say(sub, sub.style ?? 'sub', sub, 0.3);
    for (const [el, tall] of spoken) { over.append(el); fit(el, H, tall); }
  }
  // big-text.js の折り方と同じ考え方: 空白と改行 → 言葉の区切り → 字数。
  const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
  const TAIL = /^(?:[ぁ-んー、。！？!?…」』）]|って|から|まで|より|けど|たち|です|ます|ない|たい|でしょ|かも|ちゃう|ちゃっ|じゃう|じゃっ|てる|れる|られ|なる|する|こと|みたい|よう|ろう)$/u;
  const linesOf = new Map();
  function bigLines(text, big, H) {
    const key = `${big}|${text}`;
    if (linesOf.has(key)) return linesOf.get(key);
    const parts = text.trim().split(/[\s　]+/u);
    const W = (H * 16) / 9;
    const phrases = (part) => { const out = []; for (const { segment } of segmenter.segment(part)) { if (out.length && (TAIL.test(segment) || /[「『（]$/u.test(out.at(-1)) || (/^[ぁ-んー]/u.test(segment) && !/[てでがをにはもとのかよね、]$/u.test(out.at(-1))))) out[out.length - 1] += segment; else out.push(segment); } return out; };
    const pack = (n) => parts.flatMap((part) => { const out = ['']; for (const one of phrases(part)) { if (out.at(-1) && (out.at(-1) + one).length > n) out.push(''); out[out.length - 1] += one; } return out; });
    const chop = (n) => parts.flatMap((part) => Array.from({ length: Math.ceil(part.length / n) }, (_, i) => part.slice(i * n, (i + 1) * n)));
    const size = (lines) => { const long = Math.max(...lines.map((line) => line.length)); return big === 'tate' ? Math.min(0.29 * H, (0.8 * H) / long, (0.94 * W) / (lines.length * 1.2)) : Math.min(0.35 * H, (0.94 * W) / long, (0.55 * H) / lines.length); };
    const best = (make) => Array.from({ length: 24 }, (_, i) => make(i + 2)).reduce((a, b) => (size(b) > size(a) ? b : a), parts);
    const [word, char] = [best(pack), best(chop)];
    const kept = size(word) > size(parts) * 1.15 ? word : parts;
    const lines = size(char) > size(kept) * (big === 'tate' ? 3 : 1.8) ? char : kept;
    linesOf.set(key, lines);
    return lines;
  }
  // 画面全体に出す文字の仮の見た目（本物は big-text.js）。
  function paintBig(it, big, t, H) {
    const s = t - it.start;
    const sec = it.end - it.start;
    const over = $('over');
    const layer = (style, text = '') => over.appendChild(h('div', { style: `inset:0;${style}`, textContent: text }));
    const lead = { wall: Math.min(0.3, sec * 0.25), rush: sec * 0.55 }[big] ?? 0;
    layer(big === 'dark' ? `background:#000;opacity:${clamp(s / 0.07, 0, 1)}` : big === 'band' ? `inset:auto -10%;top:32%;height:40%;background:#ff4fa0;border:solid #fff;border-width:1.6cqh 0;transform:rotate(-4deg) translateX(${(clamp(s / 0.17, 0, 1) - 1) * 120}%)` : `background:#000;opacity:${big === 'wall' ? 0.55 : 0.35}`);
    const spoken = [['「', '」'], ['『', '』']].reduce((out, [a, b]) => (out.includes(a) === out.includes(b) ? out : out.replaceAll(a, '').replaceAll(b, '')), it.text);
    const word = spoken.replace(/\s+/gu, '');
    if (big === 'wall') for (let r = 0; r < 7; r++) layer(`inset:auto;top:${r * 14.5}%;left:${-60 + (r % 2 ? 1 : -1) * s * 10 - (r * 7) % 20}%;font-size:10cqh;white-space:nowrap;font-weight:800;color:${r % 2 ? '#fffb' : '#ff4fa0bb'}`, `${word}\u3000`.repeat(Math.ceil(60 / word.length)));
    if (big === 'rush') for (let i = 0; i < 18 && s > lead * Math.sqrt(i / 18); i++) { const cell = (i * 7) % 15; layer(`inset:auto;left:${(cell % 5) * 20 - 8}%;top:${Math.floor(cell / 5) * 33 + (i * 5) % 14}%;font-size:${Math.min(11, 90 / word.length)}cqh;white-space:nowrap;font-weight:800;color:#ff4fa0;-webkit-text-stroke:.16em #fff;paint-order:stroke fill;rotate:${(i * 37) % 44 - 22}deg`, word); }
    if (s < lead) return;
    const p = clamp((s - lead) / 0.13, 0, 1);
    const text = bigLines(spoken, big, H).join('\n');
    const el = h('div', { className: 'txt', textContent: big === 'type' ? text.slice(0, Math.ceil(s / Math.min(0.14, (sec * 0.6) / text.length))) : text });
    const shown = { dark: 0.3, band: 0.3 }[big] ?? 0.5;
    Object.assign(el.style, { left: '3%', right: '3%', textWrap: 'nowrap', whiteSpace: 'pre', color: big === 'dark' || big === 'band' ? '#fff' : '#ff4fa0', webkitTextStrokeColor: big === 'dark' ? 'transparent' : big === 'band' ? '#6b3fa0' : '#fff', webkitTextStrokeWidth: '.12em', filter: big === 'dark' ? '' : 'drop-shadow(0 0 3px #6b3fa0)', ...(big === 'tate' ? { writingMode: 'vertical-rl', left: '50%', right: 'auto', textAlign: 'start' } : {}) });
    const lines = text.split('\n');
    const long = Math.max(...lines.map((line) => line.length));
    const W = (H * 16) / 9;
    const size = big === 'tate' ? Math.min(shown * H * 0.6, (0.84 * H) / long, (0.9 * W) / (lines.length * 1.2)) : Math.min(shown * H * 0.7, (0.92 * W) / long, (0.8 * H) / (lines.length * 1.2));
    el.style.fontSize = `${size}px`;
    over.append(el);
    const scale = big === 'approach' ? (s < sec * 0.8 ? 0.15 + 0.95 * Math.min(1, s / (sec * 0.3)) : 1.1 + 3 * ((s / sec - 0.8) / 0.2) ** 2) : ['slam', 'wall', 'rush'].includes(big) ? 1 + 1.6 * (1 - p) : 1;
    const q = 1 - p;
    el.style.top = '52%';
    el.style.transform = `translate(${big === 'tate' ? '-50%' : big === 'band' ? `${q * 110}%` : '0'}, ${big === 'tate' ? -50 - q * 150 : -50}%) scale(${scale}) ${big === 'band' ? 'rotate(-4deg)' : p === 1 && s - lead < 0.45 && scale === 1 && big !== 'dark' && big !== 'tate' ? `rotate(${Math.sin(s * 90) * 3 * Math.exp(-(s - lead) * 6)}deg)` : ''}`;
    if (big === 'dark') el.style.opacity = clamp(s / 0.35, 0, 1);
    if (['slam', 'wall', 'rush'].includes(big) && p === 1 && s - lead < 0.29) layer(`background:#fff;opacity:${0.75 * (1 - (s - lead - 0.13) / 0.16)}`);
  }
  function paintCut(fx, t, z) {
    const v = videos.draft;
    const canvas = h('canvas', { id: 'cut', width: 344, height: 400 });
    const hh = 0.62 / z;
    const ww = (hh * 0.86 * 9) / 16;
    const x = clamp((fx.x ?? 0.5) - ww / 2, 0, 1 - ww);
    const y = clamp((fx.y ?? 0.5) - hh / 2, 0, 1 - hh);
    if (v.readyState > 1) canvas.getContext('2d').drawImage(v, x * v.videoWidth, y * v.videoHeight, ww * v.videoWidth, hh * v.videoHeight, 0, 0, 344, 400);
    const p = (1 - (1 - clamp((t - fx.from) / 0.22, 0, 1)) ** 3) * clamp((fx.to - t) / 0.18, 0, 1);
    canvas.style.cssText = `height:62cqh;${(fx.x ?? 0.5) < 0.5 ? 'right' : 'left'}:${-34 + 38 * p}%`;
    $('over').append(canvas);
  }
  function paintFill(on) {
    const canvas = $('fillv');
    canvas.hidden = !on;
    const v = videos.draft;
    if (!on || v.readyState < 2) return;
    const g = canvas.getContext('2d');
    const part = 81 / 256;
    g.filter = 'blur(6px) brightness(.85)';
    g.drawImage(v, v.videoWidth * (0.5 - part / 2), v.videoHeight * 0.3, v.videoWidth * part, v.videoHeight * part, 0, 0, 320, 180);
    g.filter = 'none';
    g.clearRect(320 * (0.5 - part / 2), 0, 320 * part, 180);
  }

  // 寄る場所の枠。枠の中が画面いっぱいになる。
  const frameSize = (fx) => { const z = fx.scale ?? M.fxTypes[fx.type].zoom; return fx.type === 'cutin' ? [(0.62 / z) * 0.86 * (9 / 16), 0.62 / z] : [1 / z, 1 / z]; };
  function startAim() {
    const fx = item();
    show('draft');
    videos.draft.pause();
    if (now() < fx.from || now() > fx.to) seek((fx.from + fx.to) / 2);
    status('枠を引っぱって場所を、右下の角で大きさを決めます。枠の外を押すとそこへ移ります');
  }
  function paintFrame() {
    const fx = item();
    if (sel?.kind !== 'fx' || !fx) { aiming = false; $('aimer').hidden = true; return; }
    const [w, hh] = frameSize(fx);
    Object.assign($('frame').style, { width: `${w * 100}%`, height: `${hh * 100}%`, left: `${clamp((fx.x ?? 0.5) - w / 2, 0, 1 - w) * 100}%`, top: `${clamp((fx.y ?? 0.5) - hh / 2, 0, 1 - hh) * 100}%` });
  }
  function dragFrame(event) {
    if (event.button) return;
    event.preventDefault();
    const fx = item();
    const box = $('screen').getBoundingClientRect();
    const at = (e) => [clamp((e.clientX - box.left) / box.width, 0, 1), clamp((e.clientY - box.top) / box.height, 0, 1)];
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const [x0, y0] = at(event);
    const [w, hh] = frameSize(fx);
    if (event.target.id === 'aimer') { fx.x = r3(x0); fx.y = r3(y0); }
    // 端で止まっている分を引きずらないよう、見えている枠の中心から動かす。
    const cx = clamp(fx.x ?? 0.5, w / 2, 1 - w / 2);
    const cy = clamp(fx.y ?? 0.5, hh / 2, 1 - hh / 2);
    const z = fx.scale ?? M.fxTypes[fx.type].zoom;
    const corner = event.target.tagName === 'I';
    rev += 1;
    drag((e) => {
      const [x, y] = at(e);
      if (corner) fx.scale = r2(clamp((z * hh) / Math.max(0.05, hh + (y - y0) * 2), 1, 3));
      else { fx.x = r3(clamp(cx + x - x0, 0, 1)); fx.y = r3(clamp(cy + y - y0, 0, 1)); }
      rev += 1;
    }, () => { commit(); drawInspector(); });
  }

  let before = 0;
  (function tick() {
    if (current) {
      const v = video();
      const t = now();
      if (!v.paused) {
        // 仮の見た目では、効果音もブラウザで鳴らす（描いた動画には入っている）。
        if (view === 'draft' && t > before && t - before < 0.5) for (const se of current.edit.se ?? []) if (se.at >= before && se.at < t) playSe(se);
        if ((stopAt !== null && t >= stopAt) || t >= current.duration - 0.01) { stopAt = null; v.pause(); }
      }
      before = t;
      $('go').textContent = v.paused ? '▶' : '❚❚';
      $('time').textContent = `${t.toFixed(2)} / ${current.duration.toFixed(2)}`;
      moveHead();
      paint();
    }
    requestAnimationFrame(tick);
  })();

  // ---- 組み立て ----
  function build() {
    for (const old of document.querySelectorAll('head style')) old.remove();
    document.head.append(h('style', { textContent: CSS }));
    const icon = (id, text, title, onclick) => h('button', { id, textContent: text, title, onclick });
    const checked = h('input', { id: 'checked', type: 'checkbox', onchange: () => { if (checked.checked) current.edit.checked = true; else delete current.edit.checked; current.last = JSON.stringify(current.edit); drawTop(); drawPanel(); save(current); } });
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: 1, 'aria-label': '聞く音量', style: 'width:80px', oninput: () => { volume = Number(vol.value); for (const v of Object.values(videos)) v.volume = volume; } });
    const speed = h('select', { 'aria-label': '再生の速さ', onchange: () => { for (const v of Object.values(videos)) v.defaultPlaybackRate = v.playbackRate = Number(speed.value); } }, ...[0.5, 0.75, 1, 1.5, 2].map((v) => h('option', { value: v, textContent: `${v} 倍`, selected: v === 1 })));
    const magnet = h('button', { textContent: '吸い付き', title: 'ほかの帯の端や赤い線にそろえる（N）。Alt を押している間は切れます', 'aria-pressed': 'true', id: 'magnet', onclick: () => { snapOn = !snapOn; $('magnet').setAttribute('aria-pressed', String(snapOn)); } });
    const help = [['タイムラインの空いた所を押す', 'そこに足す'], ['空いた所を引っぱる', 'その長さで足す'], ['T ／ F ／ E', '赤い線の位置に 文字 ／ 映像 ／ 効果音 を足す（F と E は再生しながらでも）'], ['Space', '再生・停止'], ['← →', '1 コマずつ（Shift で 1 秒）'], ['↑ ↓', '前・次の切れ目へ'], ['I ／ O', '選んだものの始まり・終わりを赤い線に'], ['Alt + ← →', '選んだものを 1 コマずらす'],
      ['S', '選んだものを赤い線で分ける'], ['Delete', '消す'], ['Ctrl+Z ／ Ctrl+Shift+Z', '取り消し ／ やり直し'], ['Ctrl+C ／ V ／ D', 'コピー ／ 貼り付け ／ 複製（ほかのクリップへも貼れます）'], ['Ctrl+ホイール、+ −', 'タイムラインの拡大・縮小'], ['[ ／ ]', '前・次のクリップ'], ['Ctrl+S', '保存して描き直す']];
    const dialog = h('dialog', { id: 'help' }, h('h2', { textContent: '操作', style: 'font-size:16px;margin-top:0' }), h('dl', {}, help.flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })])), h('button', { textContent: '閉じる', onclick: () => dialog.close() }));
    document.body.replaceChildren(
      h('header', { id: 'top' }, icon('prev', '←', '前のクリップ（[）', () => step(-1)), icon('next', '→', '次のクリップ（]）', () => step(1)), h('h1', { id: 'title' }), h('span', { id: 'about', className: 'muted' }),
        h('div', { id: 'status', role: 'status' }), h('label', {}, checked, ' 確認済み'), h('button', { id: 'all', hidden: true, onclick: saveAll }), h('button', { id: 'save', className: 'main', textContent: '保存して描き直す', title: 'Ctrl+S（10〜40 秒）', onclick: () => saveAndRender(current) }), h('button', { textContent: '？', title: '操作の一覧', 'aria-label': '操作の一覧', onclick: () => dialog.showModal() })),
      h('nav', { id: 'left', 'aria-label': 'クリップと素材' }, h('div', { id: 'tabs', className: 'tabs', role: 'tablist' }, [['clips', 'クリップ'], ['subs', '文字'], ['fx', '映像'], ['se', '効果音']].map(([key, label]) => { const b = h('button', { textContent: label, role: 'tab', onclick: () => { tab = key; drawPanel(); if (key === 'clips') reveal(); } }); b.dataset.tab = key; return b; })), h('div', { id: 'panel' })),
      h('main', { id: 'stage' }, h('div', { id: 'box' }, h('div', { id: 'screen' }, h('div', { id: 'cam' }), h('div', { id: 'over' }), h('div', { id: 'aimer', hidden: true, onpointerdown: dragFrame }, h('div', { id: 'frame' }, h('i'))))),
        h('div', { id: 'play' }, h('div', { className: 'seg' }, icon('see-draft', '編集中（すぐ反映）', '直した内容を仮の見た目で重ねます', () => show('draft')), icon('see-preview', '仕上がり', '描いた動画', () => show('preview'))), h('span', { id: 'badge' }), icon('go', '▶', 'Space', toggle), h('span', { id: 'time' }), speed, h('label', { className: 'line' }, '🔊', vol))),
      h('aside', { id: 'right', 'aria-label': '選んだものの設定' }),
      h('section', { id: 'tl', 'aria-label': 'タイムライン' }, h('div', { id: 'bar' }, icon('undo', '↶ 取り消し', 'Ctrl+Z', () => travel(current.undo, current.redo)), icon('redo', '↷ やり直し', 'Ctrl+Shift+Z', () => travel(current.redo, current.undo)), icon('split', '✂ 分ける', 'S。赤い線の所で 2 つに', split), icon('del', '消す', 'Delete', remove), magnet,
        h('span', { className: 'muted', textContent: '空いた所を押すとそこに、引っぱるとその長さで足せます' }), h('span', { className: 'gap' }), icon('minus', '−', '縮小', () => zoomTo(scale() / 1.5)), icon('whole', '全体', '全体を収める', () => zoomTo(0)), icon('plus', '＋', '拡大', () => zoomTo(scale() * 1.5))),
      h('div', { id: 'lanes' }, h('div', { id: 'heads' }), h('div', { id: 'scroll' }, h('div', { id: 'content' })))), dialog);
    $('cam').style.position = 'absolute';
    for (const name of ['draft', 'preview']) videos[name] = h('video', { playsInline: true, preload: 'auto', disableRemotePlayback: true, disablePictureInPicture: true, onclick: toggle, onpause: hush });
    $('cam').append(videos.draft, h('canvas', { id: 'fillv', width: 320, height: 180, hidden: true }));
    $('cam').after(videos.preview);
    $('scroll').addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoomTo(scale() * (event.deltaY < 0 ? 1.2 : 1 / 1.2), timeAt(event)); }
    }, { passive: false });
    new ResizeObserver(() => { if (current) drawTimeline(); }).observe($('scroll'));
    // マウスで押したボタンに残ると Space や Delete がそちらへ行くので、フォーカスを外す（キーボードの操作はそのまま）。
    document.addEventListener('click', (event) => { if (event.detail > 0) event.target.closest?.('button')?.blur(); });
  }
  const reveal = () => document.querySelector('.item[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  function open(clip) {
    if (current && document.activeElement?.id === 'text') document.activeElement.blur();
    for (const v of Object.values(videos)) v.pause();
    current = clip;
    sel = null; aiming = false; pps = 0; before = 0; stopAt = null; view = 'draft';
    location.hash = clip.base;
    videos.draft.src = `${root}/source/${encodeURIComponent(clip.base)}.mp4`;
    videos.preview.removeAttribute('src');
    for (const se of clip.edit.se ?? []) sound(se.file);
    show(clip.preview && !dirty(clip) ? 'preview' : 'draft');
    refresh(); drawPanel(); drawInspector(); reveal();
    $('scroll').scrollLeft = 0;
    if (!busy) status(clip.preview ? '' : 'まだ描いていません。「保存して描き直す」で仕上がりを作れます');
    loadWave(clip);
  }
  function step(d) { const next = M.clips[M.clips.indexOf(current) + d]; if (next) open(next); }

  // ---- 保存 ----
  async function post(path, body) {
    const res = await fetch(`${root}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `失敗しました（${res.status}）`);
    return json;
  }
  const nameOf = (clip) => (clip === current ? '' : `${M.clips.indexOf(clip) + 1} 番: `);
  async function save(clip) {
    const sending = clean(clip.edit);
    try {
      const result = await post('save', { base: clip.base, edit: JSON.parse(sending), tag: clip.tag });
      Object.assign(clip, { tag: result.tag, saved: sending, preview: result.preview });
      status(`✓ ${nameOf(clip)}保存しました`);
      if (clip === current) show(view);
      drawTop(); if (tab === 'clips') drawPanel();
      return true;
    } catch (error) {
      status(`${nameOf(clip)}保存できませんでした: ${error.message}`, true);
      return false;
    }
  }
  async function saveAndRender(clip) {
    if (!(await save(clip))) return;
    if (!clip.preview) {
      busy += 1;
      status(`✓ ${nameOf(clip)}保存しました。描き直しています…（続けて編集できます）`);
      try {
        clip.preview = (await post('render', { base: clip.base })).preview;
        status(`✓ ${nameOf(clip)}描き直しました`);
      } catch (error) {
        status(`${nameOf(clip)}描き直せませんでした: ${error.message}`, true);
      }
      busy -= 1;
    }
    // 待つ間に続きを直していたら、編集中の画面のままにする。
    if (clip === current) show(dirty(clip) || !video().paused ? view : 'preview');
    drawTop(); if (tab === 'clips') drawPanel();
  }
  async function saveAll() { for (const clip of M.clips.filter((one) => dirty(one))) await saveAndRender(clip); }

  // ---- キー ----
  window.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const act = (fn) => { event.preventDefault(); fn(); };
    if (ctrl && key === 's') return act(() => { document.activeElement?.blur(); if (!$('save').disabled) saveAndRender(current); });
    if ($('help').open || event.isComposing) return;
    const tag = event.target.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (tag === 'BUTTON' && (key === ' ' || key === 'Enter'))) return;
    if (ctrl) {
      if (key === 'z') return act(() => (event.shiftKey ? travel(current.redo, current.undo) : travel(current.undo, current.redo)));
      if (key === 'y') return act(() => travel(current.redo, current.undo));
      if (key === 'c' && item() && sel.kind !== 'serif' && !String(getSelection())) return act(() => { copied = { kind: sel.kind, item: structuredClone(item()) }; status('コピーしました'); });
      if (key === 'v' && copied) return act(() => paste(copied));
      if (key === 'd' && item() && sel.kind !== 'serif') return act(() => paste({ kind: sel.kind, item: item() }));
      return;
    }
    const arrows = { ArrowLeft: -1, ArrowRight: 1 }[key];
    if (arrows) return act(() => { if (event.altKey) nudge(arrows * (event.shiftKey ? 0.33 : 0.03)); else { video().pause(); seek(now() + arrows * (event.shiftKey ? 1 : FRAME)); } });
    if (event.altKey) return;
    if (key === 'ArrowUp' || key === 'ArrowDown') return act(() => {
      const points = Object.keys(LANES).flatMap((kind) => list(kind).flatMap((it) => (KEYS[kind][1] ? [it[KEYS[kind][0]], it[KEYS[kind][1]]] : [it[KEYS[kind][0]]]))).concat(0, current.duration);
      const t = now();
      video().pause();
      seek(key === 'ArrowUp' ? Math.max(0, ...points.filter((p) => p < t - 0.04)) : Math.min(current.duration, ...points.filter((p) => p > t + 0.04)));
    });
    const live = () => ({ quiet: !video().paused });
    const run = { ' ': toggle, t: () => add('subs', now()), f: () => add('fx', now(), live()), e: () => add('se', now(), live()), s: split, i: () => trimTo('start'), o: () => trimTo('end'), n: () => $('magnet').click(), Delete: remove, Backspace: remove,
      Escape: () => { if (aiming) { aiming = false; drawInspector(); } else select(null); }, '[': () => step(-1), ']': () => step(1), '+': () => zoomTo(scale() * 1.5), ';': () => zoomTo(scale() * 1.5), '-': () => zoomTo(scale() / 1.5), '?': () => $('help').showModal(), Home: () => seek(0), End: () => seek(current.duration) }[key];
    if (run) act(run);
  });
  window.addEventListener('beforeunload', (event) => { if (busy || M.clips.some(dirty)) event.preventDefault(); });
  build();
  open(M.clips.find((clip) => clip.base === decodeURIComponent(location.hash.slice(1))) ?? M.clips[0]);
})();
