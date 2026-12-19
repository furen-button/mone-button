import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { enhanceCacheKey, enhanceCachePath, enhanceCacheSkipReason, replaceBaseChain, useEnhanceCache } from './enhance-cache.js';

const CHAIN = "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,libplacebo=custom_shader_path='/x/r.glsl':format=yuv420p:dithering=none,setsar=1";
const plan = (over = {}) => ({
  enhance: { applied: true, backend: 'anime4k', restorePreset: '/nonexistent/r.glsl' },
  baseChain: CHAIN,
  graph: { vf: `${CHAIN},subtitles='/tmp/w/clip-0001.ass',gblur=sigma=1` },
  ...over,
});
const config = { effects: { enhance: { cache: true } } };

describe('enhanceCacheSkipReason', () => {
  it('普通の流れで Anime4K の復元が効くときだけ使う', () => {
    assert.equal(enhanceCacheSkipReason(plan(), config), null);
    assert.equal(enhanceCacheSkipReason(plan(), { effects: { enhance: { cache: false } } }), 'disabled');
    assert.equal(enhanceCacheSkipReason(plan({ enhance: { applied: false } }), config), 'no-restore');
    assert.equal(enhanceCacheSkipReason(plan({ enhance: { applied: true, backend: 'realesrgan', restorePreset: 'x' } }), config), 'no-restore');
    assert.equal(enhanceCacheSkipReason(plan({ baseChain: null }), config), 'not-plain');
    assert.equal(enhanceCacheSkipReason(plan({ graph: { vf: 'scale=1:1' } }), config), 'chain-mismatch');
  });
});

describe('replaceBaseChain', () => {
  it('-vf と filter_complex（zoom）の基本フィルタ列だけを setsar=1 にする', () => {
    assert.equal(replaceBaseChain(plan().graph, CHAIN).vf, "setsar=1,subtitles='/tmp/w/clip-0001.ass',gblur=sigma=1");
    const complex = { complex: `[0:v]${CHAIN},split=2[pre][post];[pre]trim=end=2[zin]`, audio: '[0:a]anull[a]', inputs: ['se.mp3'] };
    assert.deepEqual(replaceBaseChain(complex, CHAIN), { ...complex, complex: '[0:v]setsar=1,split=2[pre][post];[pre]trim=end=2[zin]' });
  });
});

describe('enhanceCacheKey', () => {
  it('元のファイル・フィルタ列・シェーダ・ffmpeg・fps のどれかが変われば鍵が変わる', () => {
    const base = { source: { path: '/a.mp4', size: 1, mtimeMs: 2 }, chain: CHAIN, shader: 's', ffmpeg: 'ffmpeg', fps: 30 };
    const key = enhanceCacheKey(base);
    assert.match(key, /^[0-9a-f]{16}$/u);
    assert.equal(enhanceCacheKey({ ...base }), key);
    for (const over of [{ source: { ...base.source, mtimeMs: 3 } }, { chain: `${CHAIN},x` }, { shader: 't' }, { ffmpeg: '/usr/bin/ffmpeg' }, { fps: 60 }]) {
      assert.notEqual(enhanceCacheKey({ ...base, ...over }), key);
    }
  });
});

describe('useEnhanceCache', () => {
  it('初回は作り、2 回目は使い回し、鍵の違う古いファイルは作るときに消す', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'enhance-cache-'));
    const srcDir = path.join(tmp, 'vid');
    fs.mkdirSync(srcDir);
    const src = path.join(srcDir, '2026-12-13-vid-000001-000005.mp4');
    fs.writeFileSync(src, 'x');
    const dir = path.join(tmp, 'enhanced');
    const calls = [];
    const run = (_bin, args) => {
      calls.push(args);
      fs.writeFileSync(args.at(-1), 'enhanced');
    };
    const args = { tools: { ffmpeg: 'ffmpeg' }, plan: plan(), sourceMp4: src, config, size: { fps: 30 }, log: () => {}, dir, run };
    const stale = enhanceCachePath(src, '0123456789abcdef', dir);
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, 'old');

    const first = useEnhanceCache(args);
    assert.equal(first.describe.hit, false);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes(CHAIN));
    assert.ok(calls[0].includes('copy'));
    assert.equal(fs.existsSync(first.input), true);
    assert.equal(fs.existsSync(stale), false);
    assert.equal(first.graph.vf.startsWith('setsar=1,subtitles='), true);

    const second = useEnhanceCache(args);
    assert.equal(second.describe.hit, true);
    assert.equal(second.input, first.input);
    assert.equal(calls.length, 1);

    assert.equal(useEnhanceCache({ ...args, config: { effects: { enhance: { cache: false } } } }), null);
  });

  it('作れなければ null を返してふだんどおり描く（途中のファイルは残さない）', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'enhance-cache-'));
    const src = path.join(tmp, 'a.mp4');
    fs.writeFileSync(src, 'x');
    const dir = path.join(tmp, 'enhanced');
    const run = (_bin, args) => {
      fs.writeFileSync(args.at(-1), 'partial');
      throw new Error('boom');
    };
    assert.equal(useEnhanceCache({ tools: { ffmpeg: 'ffmpeg' }, plan: plan(), sourceMp4: src, config, size: { fps: 30 }, log: () => {}, dir, run }), null);
    assert.deepEqual(fs.readdirSync(path.join(dir, path.basename(tmp))), []);
  });
});
