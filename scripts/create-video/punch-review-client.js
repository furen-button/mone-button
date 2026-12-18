// 関数本体を確認ページに埋め込む。サーバ側のファイルやモジュールには依存しない。
export function startPunchReview(model, effectivePunch) {
  const baseUrl = `/__cv/punch/${encodeURIComponent(model.preset)}`;
  const status = document.querySelector('#status');
  const saveButton = document.querySelector('#save');
  const sessionKey = `punch-review:${model.preset}`;
  const states = new Map();
  const editors = [];
  let selected = 0;
  let saving = false;
  let audio;
  let seBuffer;
  const clone = (value) => value === null ? null : { ...value };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const round = (value) => Math.round(value * 100) / 100;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const fmt = (value) => Number.isFinite(value) ? `${value.toFixed(3)} 秒` : '未設定';
  const dirtyStates = () => [...states.values()].filter((state) => !same(state.original, state.current));
  const eventFor = (ed) => {
    if (ed.state.current && Object.hasOwn(ed.state.current, 'punch') && !Number.isFinite(ed.state.current.punch)) {
      return null;
    }
    return effectivePunch(ed.row, model.setting, ed.state.current);
  };

  function invalid(state) {
    if (same(state.original, state.current) || state.current === null) {
      return false;
    }
    const value = state.current;
    return !Number.isFinite(value.punch) || value.punch < 0 || value.punch >= state.row.duration
      || (value.punchEnd !== undefined && (!Number.isFinite(value.punchEnd) || value.punchEnd < value.punch));
  }

  function updateNav() {
    const pending = dirtyStates();
    document.querySelector('#dirty').textContent = `未保存 ${pending.length} 件`;
    saveButton.disabled = saving || pending.length === 0 || pending.some(invalid);
  }

  function select(index, scroll = false) {
    selected = clamp(index, 0, editors.length - 1);
    editors.forEach((ed, i) => ed.element.classList.toggle('selected', i === selected));
    if (scroll) {
      editors[selected].element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      editors[selected].element.focus({ preventScroll: true });
    }
  }

  function update(ed) {
    const event = eventFor(ed);
    const value = ed.state.current;
    const timing = ed.row.estimate;
    const estimated = timing ? `${fmt(timing.punch)} 〜 ${fmt(timing.punchEnd)}（${timing.method}）` : '未推定';
    ed.element.querySelector('.estimate').textContent = `Whisper 等の推定: ${estimated}`;
    const source = value?.off ? '演出なし（上書き）'
      : value?.punch !== undefined || value?.punchEnd !== undefined ? '上書きが有効' : timing ? '推定が有効' : '未推定';
    ed.element.querySelector('.override').textContent = `${source} ／ 上書き: ${value
      ? `punch ${fmt(value.punch)}・punchEnd ${fmt(value.punchEnd)}` : 'なし'}${invalid(ed.state) ? ' ／ 時刻を確認してください' : ''}`;
    if (document.activeElement !== ed.punch) {
      ed.punch.value = value?.punch ?? timing?.punch ?? '';
    }
    if (document.activeElement !== ed.end) {
      ed.end.value = value?.punchEnd ?? '';
    }
    ed.punch.max = Math.max(0, Math.ceil(ed.row.duration * 100) / 100 - 0.01);
    ed.end.min = event?.punch ?? 0;
    ed.end.placeholder = event ? event.punchEnd.toFixed(2) : '未推定';
    ed.element.classList.toggle('dirty', !same(ed.state.original, value));
    ed.element.classList.toggle('invalid', invalid(ed.state));
    draw(ed);
  }

  function change(ed, value) {
    ed.state.current = value;
    editors.filter((item) => item.state === ed.state).forEach((item) => {
      update(item);
      scheduleSe(item);
    });
    updateNav();
  }

  function setTime(ed, field, value, limited = true) {
    if (!Number.isFinite(value)) {
      return;
    }
    const event = eventFor(ed);
    const next = { ...ed.state.current, punch: ed.state.current?.punch ?? event?.punch ?? 0 };
    const maximum = field === 'punch' ? Math.max(0, Math.ceil(ed.row.duration * 100) / 100 - 0.01) : ed.row.duration;
    next[field] = limited ? clamp(round(value), 0, maximum) : value;
    if (field === 'punch' && next.punchEnd !== undefined && next.punchEnd < next.punch) {
      next.punchEnd = next.punch;
    }
    if (field === 'punchEnd') {
      next.punchEnd = Math.max(next.punch, next.punchEnd);
    }
    change(ed, next);
  }

  function stopSe(ed) {
    if (ed.sound) {
      ed.sound.onended = null;
      ed.sound.stop();
      ed.sound.disconnect();
      ed.gain.disconnect();
      ed.sound = null;
    }
    ed.soundRequest = (ed.soundRequest || 0) + 1;
  }

  async function scheduleSe(ed) {
    stopSe(ed);
    const event = eventFor(ed);
    if (ed.video.paused || ed.video.seeking || !event?.se || !audio) {
      return;
    }
    const request = ed.soundRequest;
    try {
      await audio.resume();
      seBuffer ??= fetch(`/__cv/punch/se/${encodeURIComponent(model.preset)}`)
        .then((res) => {
          if (!res.ok) {
            throw new Error('拍子木のファイルがありません。');
          }
          return res.arrayBuffer();
        }).then((data) => audio.decodeAudioData(data));
      const buffer = await seBuffer;
      if (request !== ed.soundRequest || ed.video.paused || event.se.at < ed.video.currentTime - 0.08) {
        return;
      }
      const sound = audio.createBufferSource();
      const gain = audio.createGain();
      sound.buffer = buffer;
      gain.gain.value = event.se.volume;
      sound.connect(gain).connect(audio.destination);
      ed.sound = sound;
      ed.gain = gain;
      sound.onended = () => {
        if (ed.sound === sound) {
          ed.sound = null;
        }
        sound.disconnect();
        gain.disconnect();
      };
      sound.start(audio.currentTime + Math.max(0, (event.se.at - ed.video.currentTime) / ed.video.playbackRate));
    } catch (error) {
      status.textContent = `拍子木を再生できません: ${error.message}`;
    }
  }

  function unlockAudio() {
    if (!audio && model.setting.se) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (Audio) {
        audio = new Audio();
      }
    }
    if (audio?.state === 'suspended') {
      void audio.resume();
    }
  }

  function playBefore(ed) {
    const event = eventFor(ed);
    ed.video.currentTime = Math.max(0, (event?.punch ?? 1) - 1);
    void ed.video.play().catch((error) => { status.textContent = `再生できません: ${error.message}`; });
  }

  function surface(canvas) {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  function draw(ed) {
    const event = eventFor(ed);
    const { ctx, width, height } = surface(ed.timeline);
    const pad = 22;
    const x = (t) => pad + (width - pad * 2) * t / ed.row.duration;
    ctx.font = '11px system-ui';
    const step = ed.row.duration > 20 ? 5 : ed.row.duration > 8 ? 2 : 1;
    for (let t = 0; t <= ed.row.duration; t += step) {
      ctx.strokeStyle = '#383040';
      ctx.beginPath();
      ctx.moveTo(x(t), 24);
      ctx.lineTo(x(t), height);
      ctx.stroke();
      ctx.fillStyle = '#bdb3d1';
      ctx.fillText(`${t}s`, x(t) - 6, 15);
    }
    ctx.fillStyle = '#8e82a8';
    for (let i = 0; i < width - pad * 2; i++) {
      const a = Math.floor(i / (width - pad * 2) * ed.row.duration * 100);
      const b = Math.max(a + 1, Math.floor((i + 1) / (width - pad * 2) * ed.row.duration * 100));
      let peak = 0;
      for (let j = a; j < b && j < ed.peaks.length; j++) {
        peak = Math.max(peak, ed.peaks[j]);
      }
      const size = peak / 255 * 28;
      ctx.fillRect(pad + i, 59 - size, 1, Math.max(1, size * 2));
    }
    if (event) {
      if (event.focus) {
        ctx.fillStyle = '#b87df366';
        ctx.fillRect(x(event.focus.from), 94, x(event.focus.to) - x(event.focus.from), 23);
      }
      for (const [time, color, y, label] of [
        [event.punch, '#ffd66b', 104, 'オチ'], [event.punchEnd, '#c8a0ff', 128, '終'],
      ]) {
        const at = x(clamp(time, 0, ed.row.duration));
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(at, 25);
        ctx.lineTo(at, height - 3);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillRect(at - 6, y - 8, 12, 16);
        ctx.fillText(label, Math.min(width - 26, at + 9), y + 4);
      }
    }
    ctx.strokeStyle = '#ff7d88';
    ctx.beginPath();
    ctx.moveTo(x(ed.video.currentTime), 20);
    ctx.lineTo(x(ed.video.currentTime), height);
    ctx.stroke();
    const overlay = surface(ed.overlay);
    if (event?.focus) {
      const scale = overlay.width / 1080;
      const focus = {
        ...event.focus, w: overlay.width, h: overlay.height,
        x: overlay.width / 2, y: overlay.height * (ed.state.current?.focusY ?? model.setting.focus.centerY),
        lineWidth: event.focus.lineWidth * scale, shadowBlur: event.focus.shadowBlur * scale,
      };
      window.Parts['focus-lines'].draw(overlay.ctx, ed.video.currentTime, focus);
    }
  }

  function animate(ed) {
    draw(ed);
    if (!ed.video.paused && !ed.frame) {
      ed.frame = requestAnimationFrame(() => {
        ed.frame = null;
        animate(ed);
      });
    }
  }

  const rows = model.parts.flatMap((part) => part.rows);
  document.querySelectorAll('.row').forEach((element, index) => {
    const row = rows[index];
    if (!states.has(row.base)) {
      states.set(row.base, { row, original: clone(row.override), current: clone(row.override) });
    }
    const ed = {
      element, row, state: states.get(row.base), video: element.querySelector('video'),
      overlay: element.querySelector('.focus'), timeline: element.querySelector('.timeline'),
      punch: element.querySelector('.punch'), end: element.querySelector('.punch-end'), peaks: [],
    };
    editors.push(ed);
    element.addEventListener('pointerdown', () => { select(index); unlockAudio(); });
    element.addEventListener('focusin', () => select(index));
    ed.punch.addEventListener('input', () => change(ed, { ...ed.state.current, punch: ed.punch.valueAsNumber }));
    ed.end.addEventListener('input', () => {
      const value = { ...ed.state.current, punch: ed.state.current?.punch ?? eventFor(ed)?.punch ?? ed.video.currentTime };
      if (ed.end.value === '') {
        delete value.punchEnd;
      } else {
        value.punchEnd = ed.end.valueAsNumber;
      }
      change(ed, value);
    });
    element.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => {
      unlockAudio();
      const action = button.dataset.action;
      if (action === 'reset') {
        change(ed, null);
      } else if (action === 'play') {
        playBefore(ed);
      } else {
        setTime(ed, 'punch', action === 'now' ? ed.video.currentTime
          : (eventFor(ed)?.punch ?? ed.video.currentTime) + (action === 'plus' ? 0.1 : -0.1));
      }
    }));
    let drag = null;
    const seekOrMove = (event) => {
      const rect = ed.timeline.getBoundingClientRect();
      let time = clamp((event.clientX - rect.left - 22) / (rect.width - 44) * row.duration, 0, row.duration);
      if (drag !== 'seek' && Math.abs(time - ed.video.currentTime) < row.duration * 8 / (rect.width - 44)) {
        time = ed.video.currentTime;
      }
      if (drag === 'seek') {
        ed.video.currentTime = time;
        draw(ed);
      } else {
        setTime(ed, drag, time);
      }
    };
    ed.timeline.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      ed.timeline.setPointerCapture(event.pointerId);
      const rect = ed.timeline.getBoundingClientRect();
      const at = event.clientX - rect.left;
      const timing = eventFor(ed);
      const x = (t) => 22 + (rect.width - 44) * t / row.duration;
      const nearPunch = timing && Math.abs(at - x(timing.punch)) <= 10;
      const nearEnd = timing && Math.abs(at - x(timing.punchEnd)) <= 10;
      drag = nearPunch && nearEnd ? (event.clientY - rect.top > 116 ? 'punchEnd' : 'punch')
        : nearPunch ? 'punch' : nearEnd ? 'punchEnd' : 'seek';
      seekOrMove(event);
    });
    ed.timeline.addEventListener('pointermove', (event) => {
      if (drag) {
        seekOrMove(event);
      }
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      ed.timeline.addEventListener(name, () => { drag = null; });
    }
    ed.video.addEventListener('play', () => {
      editors.filter((item) => item !== ed).forEach((item) => item.video.pause());
      select(index);
      unlockAudio();
      animate(ed);
    });
    for (const name of ['playing', 'seeked', 'ratechange']) {
      ed.video.addEventListener(name, () => { scheduleSe(ed); animate(ed); });
    }
    for (const name of ['pause', 'seeking', 'ended', 'waiting']) {
      ed.video.addEventListener(name, () => { stopSe(ed); draw(ed); });
    }
    for (const name of ['loadedmetadata', 'timeupdate']) {
      ed.video.addEventListener(name, () => draw(ed));
    }
    update(ed);
  });

  async function save() {
    const pending = dirtyStates();
    if (saving || pending.length === 0) {
      return;
    }
    if (pending.some(invalid)) {
      status.textContent = '保存できません。赤枠の行の時刻を確認してください。';
      return;
    }
    saving = true;
    document.querySelector('main').inert = true;
    updateNav();
    status.textContent = '保存中…';
    const overrides = Object.fromEntries(pending.map((state) => [state.row.base, state.current === null ? null : {
      punch: state.current.punch,
      ...(state.current.punchEnd === undefined ? {} : { punchEnd: state.current.punchEnd }),
    }]));
    try {
      const response = await fetch(`${baseUrl}/save`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overrides }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error((result.errors || [result.error || '保存に失敗しました']).join('\n'));
      }
      try {
        sessionStorage.setItem(sessionKey, JSON.stringify({ y: scrollY, selected, applied: result.applied }));
      } catch {
        // ストレージが無効なブラウザでも保存後の再読み込みは行う。
      }
      window.removeEventListener('beforeunload', beforeUnload);
      location.reload();
    } catch (error) {
      status.textContent = `保存できませんでした: ${error.message}`;
      saving = false;
      document.querySelector('main').inert = false;
      updateNav();
    }
  }

  function beforeUnload(event) {
    if (dirtyStates().length > 0) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  window.addEventListener('beforeunload', beforeUnload);
  saveButton.addEventListener('click', save);
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void save();
      return;
    }
    if (event.target.closest('input,textarea,select,[contenteditable="true"]')
        || event.ctrlKey || event.metaKey || event.altKey || saving || !editors.length) {
      return;
    }
    const ed = editors[selected];
    const key = event.key.toLowerCase();
    if (![' ', 'p', 'o', 'e', 'arrowleft', 'arrowright', '[', ']'].includes(key)) {
      return;
    }
    event.preventDefault();
    unlockAudio();
    if (key === ' ') {
      if (ed.video.paused) {
        void ed.video.play().catch((error) => { status.textContent = `再生できません: ${error.message}`; });
      } else {
        ed.video.pause();
      }
    } else if (key === 'p') {
      playBefore(ed);
    } else if (key === 'o' || key === 'e') {
      setTime(ed, key === 'o' ? 'punch' : 'punchEnd', ed.video.currentTime);
    } else if (key === '[' || key === ']') {
      select(selected + (key === '[' ? -1 : 1), true);
    } else {
      ed.video.currentTime = clamp(ed.video.currentTime
        + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 0.1 : 1 / model.fps), 0, ed.row.duration);
      draw(ed);
    }
  });

  const rebuild = model.parts.filter((part) => part.rebuild).map((part) => part.number);
  document.querySelector('#rebuild').textContent = `要作り直しのパート: ${rebuild.map((n) => String(n).padStart(2, '0')).join(', ') || 'なし'}`;
  const commands = rebuild.map((n) => `PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/${model.preset}${model.split ? ` --part ${n}` : ''} --qc`).join('\n');
  document.querySelector('#commands').value = commands;
  document.querySelector('#copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(commands);
      status.textContent = '再生成コマンドをコピーしました。';
    } catch {
      document.querySelector('#commands').select();
      status.textContent = 'コマンド欄を選択しました。Ctrl+C・⌘C でコピーしてください。';
    }
  });
  const resize = new ResizeObserver(() => editors.forEach(draw));
  editors.forEach((ed) => resize.observe(ed.element));
  select(0);
  updateNav();
  let restored;
  try {
    restored = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
    sessionStorage.removeItem(sessionKey);
  } catch {
    restored = null;
  }
  if (restored) {
    select(restored.selected);
    status.textContent = `✓ ${restored.applied} 件を保存しました`;
  }
  // 同時に大量の ffmpeg を起動しない。波形が揃ってから shots の待機を解除する。
  let next = 0;
  async function loadPeaks() {
    while (next < editors.length) {
      const ed = editors[next++];
      const note = ed.element.querySelector('.timeline-note');
      try {
        const res = await fetch(`${baseUrl}/media/${encodeURIComponent(ed.row.base)}.peaks`);
        if (!res.ok) {
          throw new Error('波形を取得できませんでした');
        }
        ed.peaks = new Uint8Array(await res.arrayBuffer());
        note.textContent = '黄色: オチ ／ 紫: 言い終わり ／ 紫の帯: 集中線 ／ 赤: 再生位置';
      } catch {
        note.textContent = '波形を取得できませんでした。動画と数値で調整できます。';
      }
      draw(ed);
    }
  }
  const mediaReady = editors.map((ed) => new Promise((resolve) => {
    if (ed.video.readyState >= 1 || ed.video.error) {
      resolve();
      return;
    }
    ed.video.addEventListener('loadedmetadata', resolve, { once: true });
    ed.video.addEventListener('error', resolve, { once: true });
  }));
  void Promise.all([...Array.from({ length: 3 }, loadPeaks), ...mediaReady]).then(() => {
    requestAnimationFrame(() => {
      editors.forEach(draw);
      if (restored) {
        scrollTo(0, restored.y);
      }
      document.body.dataset.ready = '1';
    });
  });
}
