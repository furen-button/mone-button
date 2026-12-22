import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { keyGreen } from './index.js';

test('緑幕は透明、立ち絵の色はそのまま、縁の緑は残さない', () => {
  const out = keyGreen(Buffer.from([18, 255, 8, 255, 240, 120, 180, 255, 129, 188, 94, 255]));
  assert.equal(out[3], 0);
  assert.deepEqual([...out.subarray(4, 8)], [240, 120, 180, 255]);
  assert.ok(out[11] > 0 && out[11] < 255);
  assert.ok(out[9] <= Math.max(out[8], out[10]));
});

test('プロジェクトの場面・テロップは時刻順で、使う立ち絵がある', () => {
  const dir = new URL('./projects/', import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    const p = JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8'));
    assert.equal(p.scenes[0].at, 0);
    p.scenes.forEach((s, i) => {
      assert.ok(p.images[s.image], s.image);
      assert.ok(i === 0 || s.at > p.scenes[i - 1].at);
    });
    p.telops.forEach((t, i) => {
      assert.ok(t.from < t.to && t.to <= p.duration);
      assert.ok(i === 0 || t.from >= p.telops[i - 1].to);
    });
  }
});
