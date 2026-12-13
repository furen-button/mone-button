import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { rewriteSummaries } from './summary-only.js';
import { manifestPathFor } from './qc/manifest.js';
import { summaryPathsFor } from './summary.js';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-only-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clips = [0, 1, 2].map((i) => ({ base: `2024-0${i + 1}-01-clip`, videoId: `v${i}`,
    meta: { uploadDate: '20240101' }, data: { serif: `声${i}` } }));
  const target = (part) => ({ clips, part, videoOutPath: path.join(root, `out-${part}.mp4`) });
  const writeManifest = (target, changes = {}) => fs.writeFileSync(manifestPathFor(target.videoOutPath), JSON.stringify({
    totalSec: 80, segments: [{ kind: 'opening', atSec: 0 }, ...clips.map((clip, i) => ({ kind: 'clip', base: clip.base, atSec: 3 + i * 20 }))], ...changes,
  }));
  return { root, clips, target, writeManifest, config: { summary: { enabled: true } } };
}

it('summary-only は mp4 無しでも manifest のクリップ時刻・総尺で書き、分割番号を維持する', (t) => {
  const f = fixture(t);
  const targets = [f.target(1), f.target(2)];
  targets.forEach((target) => f.writeManifest(target));
  f.config.upload = { title: '{part}/{parts}' };
  rewriteSummaries({ targets, config: f.config, parts: 2 });
  for (const target of targets) {
    const meta = JSON.parse(fs.readFileSync(summaryPathsFor(target.videoOutPath).meta));
    assert.equal(meta.upload.title, `${target.part}/2`);
    assert.equal(meta.durationSec, 80);
    assert.deepEqual(meta.chapters.map((c) => c.sec), [0, 23, 43]);
    assert.ok(fs.readFileSync(summaryPathsFor(target.videoOutPath).comment, 'utf8').startsWith('0:03 声0'));
  }
});

for (const mode of ['missing', 'different', 'order', 'invalid-time', 'invalid-total']) {
  it(`summary-only: ${mode} のパートがあれば先行パートも何も書かない`, (t) => {
    const f = fixture(t);
    const targets = [f.target(1), f.target(2)];
    f.writeManifest(targets[0]);
    if (mode !== 'missing') {
      const segments = f.clips.map((clip, i) => ({ kind: 'clip', base: clip.base, atSec: i * 20 }));
      if (mode === 'different') segments[0].base = 'different';
      if (mode === 'order') segments.reverse();
      if (mode === 'invalid-time') segments[0].atSec = null;
      f.writeManifest(targets[1], { segments, totalSec: mode === 'invalid-total' ? 0 : 80 });
    }
    const existing = summaryPathsFor(targets[0].videoOutPath).youtube;
    fs.writeFileSync(existing, '既存の概要欄');
    const before = fs.readdirSync(f.root);
    assert.throws(() => rewriteSummaries({ targets, config: f.config, parts: 2 }), /--summary-only/);
    assert.deepEqual(fs.readdirSync(f.root), before);
    assert.equal(fs.readFileSync(existing, 'utf8'), '既存の概要欄');
  });
}
