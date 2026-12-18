// parts/<名前>/draw.js（Canvas パーツ）を Node で読み、偽の canvas で描いて確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PARTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../parts');
const names = fs.readdirSync(PARTS).filter((n) => fs.existsSync(path.join(PARTS, n, 'draw.js')));

// 呼ばれた描画を数えるだけの canvas
function fakeCtx() {
  const calls = { count: 0 };
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, key) {
      if (key === 'calls') return calls;
      if (key in target) return target[key];
      if (key === 'measureText') return (s) => ({ width: [...String(s)].length * 50 });
      if (String(key).startsWith('create')) return () => gradient;
      return (...args) => {
        if (/^(fill|stroke|drawImage)/.test(String(key))) calls.count += 1;
        return args.length ? undefined : undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return ctx;
}

globalThis.OffscreenCanvas = class {
  getContext() {
    return fakeCtx();
  }
};
await import(path.join(PARTS, '_canvas/util.js'));
// 見本サイトと同じく、データのファイル（ghost-race の rounds.js）があれば draw.js より先に読む。
for (const n of names) {
  const data = path.join(PARTS, n, 'rounds.js');
  if (fs.existsSync(data)) await import(data);
  await import(path.join(PARTS, n, 'draw.js'));
}

test('Canvas パーツは見本サイトと draw.js が揃い、フォルダ名で登録される', () => {
  assert.ok(names.length >= 6);
  for (const n of names) {
    const part = globalThis.Parts[n];
    assert.ok(part, `${n} が Parts に無い`);
    assert.equal(typeof part.draw, 'function');
    assert.ok(part.title && part.defaults);
    assert.ok(fs.existsSync(path.join(PARTS, n, 'index.html')), `${n}/index.html が無い`);
    const html = fs.readFileSync(path.join(PARTS, n, 'index.html'), 'utf8');
    assert.ok(html.includes(`Preview.mount('${n}')`));
    for (const [key] of part.preview?.fields || []) {
      const v = key.split('.').reduce((o, k) => o?.[k], part.defaults);
      assert.notEqual(v, undefined, `${n} の欄 ${key} が defaults に無い`);
    }
  }
});

test('Canvas パーツは見本の尺の中で何かを描き、出る前には何も描かない', () => {
  for (const n of names) {
    const part = globalThis.Parts[n];
    const { duration = 5, from = 0 } = part.preview || {};
    let drawn = 0;
    for (let k = 0; k <= 20; k += 1) {
      const t = from + (duration * k) / 20;
      const ctx = fakeCtx();
      part.draw(ctx, t, part.defaults, Math.round(t * 30));
      drawn += ctx.calls.count;
    }
    assert.ok(drawn > 0, `${n} が何も描かない`);
    const ctx = fakeCtx();
    part.draw(ctx, -100, part.defaults, 0);
    assert.equal(ctx.calls.count, 0, `${n} が出る前に描いている`);
  }
});
