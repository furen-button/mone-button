import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { startPunchReview } from '../../create-video/punch-review-client.js';
import { punchEvents } from '../../create-video/punch-fx.js';
import { effectivePunch } from '../../create-video/punch-review.js';
import { PUNCH_FX_DEFAULTS } from '../../create-video/punch-fx-options.js';

// ブラウザを起動せずに実際のページスクリプトを動かし、イベントと通信の結果を確認する。
function browser({ override = null, saveOk = true, se = false, restored = null } = {}) {
  const frames = [];
  const requests = [];
  const sounds = [];
  const storage = new Map();
  const context = {};
  class Element {
    constructor(tag = 'div') {
      this.tag = tag;
      this.events = new Map();
      this.children = new Map();
      this.classes = new Set();
      this.classList = { toggle: (name, value) => value ? this.classes.add(name) : this.classes.delete(name) };
      this.dataset = {};
      this.value = '';
      this.textContent = '';
      this.clientWidth = 600;
      this.clientHeight = 150;
      this.readyState = 1;
      this.currentTime = 0;
      this.paused = true;
      this.playbackRate = 1;
    }
    addEventListener(name, fn) {
      this.events.set(name, [...this.events.get(name) || [], fn]);
    }
    removeEventListener(name, fn) {
      this.events.set(name, (this.events.get(name) || []).filter((item) => item !== fn));
    }
    emit(name, event = {}) {
      const value = { target: this, preventDefault() { this.prevented = true; }, ...event };
      for (const fn of this.events.get(name) || []) {
        fn(value);
      }
      return value;
    }
    get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
    querySelector(name) { return this.children.get(name); }
    querySelectorAll() { return this.buttons || []; }
    closest() { return this.tag === 'input' || this.tag === 'textarea' ? this : null; }
    getContext() { return new Proxy({}, { get: () => () => undefined, set: () => true }); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 150 }; }
    setPointerCapture() {}
    scrollIntoView() {}
    focus() { document.activeElement = this; }
    select() {}
    play() {
      this.paused = false;
      this.emit('play');
      this.emit('playing');
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.emit('pause');
    }
  }
  const elements = ['#status', '#save', '#dirty', '#rebuild', '#commands', '#copy', 'main']
    .map((name) => [name, new Element()]);
  const nodes = new Map(elements);
  const rows = Array.from({ length: 2 }, () => {
    const element = new Element();
    for (const name of ['video', '.focus', '.timeline', '.punch', '.punch-end', '.estimate', '.override', '.timeline-note']) {
      element.children.set(name, new Element(name.startsWith('.punch') ? 'input' : name));
    }
    element.buttons = ['now', 'minus', 'plus', 'play', 'reset'].map((action) => {
      const button = new Element('button');
      button.dataset.action = action;
      return button;
    });
    return element;
  });
  const document = new Element();
  document.body = new Element();
  document.querySelector = (name) => nodes.get(name);
  document.querySelectorAll = () => rows;
  const window = new Element();
  window.Parts = { 'focus-lines': { draw() {} } };
  const setting = structuredClone(PUNCH_FX_DEFAULTS);
  setting.enabled = true;
  if (!se) {
    setting.se = null;
  }
  window.AudioContext = class {
    currentTime = 100;
    state = 'running';
    resume() { return Promise.resolve(); }
    decodeAudioData(data) { return Promise.resolve(data); }
    createBufferSource() {
      const sound = {
        connect: (gain) => gain, disconnect() {},
        start: (at) => { sound.at = at; }, stop: () => { sound.stopped = true; },
      };
      sounds.push(sound);
      return sound;
    }
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
  };
  const model = {
    preset: 'config-test.json', setting, fps: 30, split: true,
    parts: [{ number: 1, rebuild: true, rows: ['a', 'b'].map((base, index) => ({
      base, duration: 4, estimate: { punch: 2, punchEnd: 3, method: 'whisper:test' },
      override: index === 0 ? override : null, transition: null,
    })) }],
  };
  if (restored) {
    storage.set('punch-review:config-test.json', JSON.stringify(restored));
  }
  Object.assign(context, {
    window, document, model, console, Uint8Array,
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    scrollY: 321, scrollTo: (x, y) => { context.scrolledTo = y; },
    location: { reload: () => { context.reloaded = true; } },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: options ? saveOk : true, arrayBuffer: async () => new ArrayBuffer(4),
        json: async () => saveOk ? { ok: true, applied: 1 } : { ok: false, errors: ['保存の理由'] } };
    },
  });
  runInNewContext(`const punchEvents = ${punchEvents.toString()};
const effectivePunch = ${effectivePunch.toString()};
(${startPunchReview.toString()})(model, effectivePunch);`, context);
  return { context, document, window, rows, nodes, requests, frames, storage, sounds };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const button = (row, action) => row.buttons.find((node) => node.dataset.action === action);
const key = (f, value, options = {}) => f.document.emit('keydown', { key: value, ...options });

test('キーで選択・1 コマ移動・オチと終わりを変え、変更した base だけを Ctrl+S で送る', async () => {
  const f = browser();
  const video = f.rows[0].querySelector('video');
  assert.ok(f.rows[0].classes.has('selected'));
  video.currentTime = 1;
  key(f, 'ArrowRight');
  assert.ok(Math.abs(video.currentTime - (1 + 1 / 30)) < 1e-9);
  key(f, 'ArrowLeft', { shiftKey: true });
  assert.ok(Math.abs(video.currentTime - (1 + 1 / 30 - 0.1)) < 1e-9);
  video.currentTime = 1.25;
  key(f, 'o');
  video.currentTime = 2.75;
  key(f, 'e');
  assert.equal(f.nodes.get('#dirty').textContent, '未保存 1 件');
  assert.equal(f.window.emit('beforeunload').prevented, true);
  key(f, ']');
  assert.ok(f.rows[1].classes.has('selected'));
  key(f, '[');
  const input = f.rows[0].querySelector('.punch');
  key(f, 'ArrowLeft', { target: input });
  assert.equal(video.currentTime, 2.75);
  key(f, 's', { ctrlKey: true, target: input });
  await flush();
  const save = f.requests.find((request) => request.options);
  assert.deepEqual(JSON.parse(save.options.body), { overrides: { a: { punch: 1.25, punchEnd: 2.75 } } });
  assert.equal(f.context.reloaded, true);
  assert.equal(JSON.parse(f.storage.get('punch-review:config-test.json')).y, 321);
  assert.equal(f.window.emit('beforeunload').prevented, undefined);
});

test('推定に戻すと null を保存する。無効な時刻と保存失敗では編集内容を保持する', async () => {
  const reset = browser({ override: { punch: 1 } });
  button(reset.rows[0], 'reset').emit('click');
  key(reset, 's', { metaKey: true });
  await flush();
  assert.deepEqual(JSON.parse(reset.requests.find((request) => request.options).options.body), { overrides: { a: null } });
  const f = browser({ saveOk: false });
  const input = f.rows[0].querySelector('.punch');
  input.value = '4';
  input.emit('input');
  assert.equal(f.nodes.get('#save').disabled, true);
  key(f, 's', { ctrlKey: true });
  assert.equal(f.requests.some((request) => request.options), false);
  input.value = '1.2';
  input.emit('input');
  key(f, 's', { ctrlKey: true });
  await flush();
  assert.equal(f.context.reloaded, undefined);
  assert.equal(f.nodes.get('main').inert, false);
  assert.match(f.nodes.get('#status').textContent, /保存の理由/u);
  assert.equal(f.nodes.get('#dirty').textContent, '未保存 1 件');
});

test('波形の取っ手が再生位置へ吸い付き、読み込み完了と保存後のスクロールを復元する', async () => {
  const f = browser({ restored: { selected: 1, applied: 2, y: 123 } });
  const video = f.rows[0].querySelector('video');
  video.currentTime = 2.02;
  const timeline = f.rows[0].querySelector('.timeline');
  timeline.emit('pointerdown', { clientX: 22 + 556 * 2 / 4, clientY: 104, pointerId: 1 });
  timeline.emit('pointerup');
  assert.equal(f.rows[0].querySelector('.punch').value, 2.02);
  assert.equal(f.nodes.get('#status').textContent, '✓ 2 件を保存しました');
  await flush();
  for (const frame of f.frames.splice(0)) {
    frame();
  }
  assert.equal(f.document.body.dataset.ready, '1');
  assert.equal(f.context.scrolledTo, 123);
});

test('拍子木を punch - lead に予約し、停止したときに取り消す', async () => {
  const f = browser({ se: true });
  f.rows[0].emit('pointerdown');
  const video = f.rows[0].querySelector('video');
  video.currentTime = 1;
  await video.play();
  await flush();
  assert.equal(f.sounds.length, 1);
  assert.ok(Math.abs(f.sounds[0].at - 100.95) < 1e-9);
  video.pause();
  assert.equal(f.sounds[0].stopped, true);
});
