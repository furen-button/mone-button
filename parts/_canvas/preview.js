// Canvas パーツの見本サイトの共通部分。index.html から Preview.mount('<フォルダ名>') で使う。
// 1920x1080 の canvas に、時刻のスライダー・再生・背景・設定の欄を付け、設定を JSON で写せるようにする。
(function (root) {
  const { W, H } = root.PartsUtil;
  const FPS = 30;
  const BACKS = {
    checker: (ctx) => {
      for (let y = 0; y < H; y += 60) for (let x = 0; x < W; x += 60) {
        ctx.fillStyle = (x + y) / 60 % 2 ? '#3a3550' : '#2c2840';
        ctx.fillRect(x, y, 60, 60);
      }
    },
    black: (ctx) => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); },
    white: (ctx) => { ctx.fillStyle = '#fbf9f6'; ctx.fillRect(0, 0, W, H); },
    stream: (ctx) => {
      // 配信画面ふう: 左は白、右は紺の市松（朗読動画のパネル）
      ctx.fillStyle = '#f4f1f7'; ctx.fillRect(0, 0, 1080, H);
      for (let y = 0; y < H; y += 48) for (let x = 1080; x < W; x += 48) {
        ctx.fillStyle = (x + y) / 48 % 2 ? '#1d1b47' : '#24225a';
        ctx.fillRect(x, y, 48, 48);
      }
      ctx.fillStyle = '#7a5ac8'; ctx.fillRect(1080, 0, 840, 118);
    },
  };
  const getPath = (o, p) => p.split('.').reduce((v, k) => v?.[k], o);
  const setPath = (o, p, val) => {
    const ks = p.split('.');
    let v = o;
    for (const k of ks.slice(0, -1)) v = v[k];
    v[ks[ks.length - 1]] = val;
  };
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, attrs);
    e.append(...kids);
    return e;
  }
  function mount(name) {
    const part = root.Parts[name];
    const opts = JSON.parse(JSON.stringify(part.defaults));
    const pv = part.preview || {};
    const dur = pv.duration || 5;
    const t0 = pv.from ?? 0;
    document.title = `${part.title}（${name}）`;
    const cv = el('canvas', { width: W, height: H });
    const ctx = cv.getContext('2d');
    // ?t=<秒> で最初の時刻を決められる（スクリーンショットの確認用）
    const qt = new URLSearchParams(location.search).get('t');
    const slider = el('input', { type: 'range', min: t0, max: t0 + dur, step: 1 / FPS, value: qt ?? t0 });
    const time = el('span', { className: 'time' });
    const play = el('button', { textContent: '▶ 再生' });
    const back = el('select', {}, ...Object.keys(BACKS).map((k) => el('option', { value: k, textContent: k })));
    const json = el('textarea', { rows: 6, spellcheck: false });
    const fields = el('div', { className: 'fields' });
    let playing = false;
    let last = 0;
    function render() {
      const t = Number(slider.value);
      time.textContent = `${t.toFixed(2)} 秒`;
      ctx.clearRect(0, 0, W, H);
      BACKS[back.value](ctx);
      part.draw(ctx, t, opts, Math.round(t * FPS));
    }
    function sync() {
      json.value = JSON.stringify(opts, null, 2);
      render();
    }
    for (const [key, type, min, max, step] of pv.fields || []) {
      const input = el('input', { type, value: getPath(opts, key) });
      if (type === 'range') Object.assign(input, { min, max, step });
      const val = el('span', { className: 'val', textContent: getPath(opts, key) });
      input.addEventListener('input', () => {
        const v = type === 'range' ? Number(input.value) : input.value;
        setPath(opts, key, v);
        val.textContent = v;
        sync();
      });
      fields.append(el('label', {}, el('span', { textContent: key }), input, val));
    }
    json.addEventListener('change', () => {
      try {
        Object.assign(opts, JSON.parse(json.value));
        render();
      } catch (e) {
        alert(`JSON が読めない: ${e.message}`);
      }
    });
    slider.addEventListener('input', render);
    back.addEventListener('change', render);
    play.addEventListener('click', () => {
      playing = !playing;
      play.textContent = playing ? '❚❚ 止める' : '▶ 再生';
      last = performance.now();
      if (playing) requestAnimationFrame(tick);
    });
    function tick(now) {
      if (!playing) return;
      let t = Number(slider.value) + (now - last) / 1000;
      last = now;
      if (t > t0 + dur) t = t0;
      slider.value = t;
      render();
      requestAnimationFrame(tick);
    }
    document.body.append(
      el('h1', { textContent: `${part.title}` }, el('small', { textContent: ` parts/${name}` })),
      cv,
      el('div', { className: 'bar' }, play, slider, time, el('label', {}, '背景 ', back)),
      fields,
      el('p', { className: 'note', textContent: '設定（時刻は秒。書き換えて欄の外を押すと反映）' }),
      json,
    );
    root.addEventListener('keydown', (e) => {
      if (e.target === json) return;
      if (e.code === 'Space') { e.preventDefault(); play.click(); }
    });
    Promise.all(['800 70px Shippori', '700 46px Shippori'].map((f) => document.fonts.load(f, 'あ')))
      .catch(() => {}).then(() => document.fonts.ready).then(sync);
    sync();
  }
  root.Preview = { mount };
})(globalThis);
