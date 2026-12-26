import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { projectRoot } from '../create-video/config.js';
import { pickSources, SOUNDS } from './index.js';

const clips = Array.from({ length: 30 }, (_, i) => ({ base: `c${i}` }));
const sourceOf = (clip) => clip.base;

test('コマは全体から等間隔に、重複なく選ぶ', () => {
  const picked = pickSources(clips, 12, sourceOf, () => true).map((clip) => clip.base);
  assert.equal(new Set(picked).size, 12);
  assert.equal(picked[0], 'c1');
  assert.equal(picked.at(-1), 'c28');
});

test('高画質のキャッシュが足りればそこから、足りなければ全体から選ぶ', () => {
  const some = (name) => Number(name.slice(1)) >= 15;
  assert.ok(pickSources(clips, 12, sourceOf, some).every((clip) => some(clip.base)));
  assert.equal(pickSources(clips, 12, sourceOf, (name) => name === 'c3').length, 12);
  assert.equal(pickSources(clips.slice(0, 5), 12, sourceOf, () => false).length, 5);
});

test('効果音は長さの内側に置く', () => {
  for (const [style, sounds] of Object.entries(SOUNDS)) {
    for (const se of sounds) {
      assert.ok(se.at >= 0 && se.at < 3.9, `${style} ${se.file}`);
      assert.ok(se.file.startsWith('assets/create-video/se/') && path.isAbsolute(path.join(projectRoot, se.file)));
    }
  }
  assert.ok(fs.existsSync(path.join(projectRoot, 'parts/category-opening/draw.js')));
});
