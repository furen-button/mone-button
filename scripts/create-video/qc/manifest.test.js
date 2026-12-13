import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { makeTextElement } from '../ass.js';
import { DEFAULTS, deepMerge, projectRoot } from '../config.js';
import { buildRenderManifest, manifestPathFor, readManifestFor, writeRenderManifest } from './manifest.js';

const SAMPLE_VIDEO_BYTES = 'これは manifest テスト用の mp4 代替ファイルです。\n';

// プロジェクト相対パスの検証のため projectRoot 配下に作る。tmp/ は gitignore 済みで CI には無い。
function makeTempDir() {
  const base = path.join(projectRoot, 'tmp');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'qc-manifest-'));
}

function config() {
  return deepMerge(DEFAULTS, {
    select: { mode: 'videoId', videoId: 'abc123' },
    __meta: { configPath: path.join(projectRoot, 'scripts/create-video/config.json') },
  });
}

describe('render manifest', () => {
  it('space-lines の行サイズと行ごとの矩形を manifest に残す', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'space-lines.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const size = { width: 1080, height: 1920, fps: 30 };
    const element = makeTextElement({ name: 'serif', text: '短い とても長い行だから縮める',
      style: { enabled: true, layout: 'space-lines', size: 150, align: 'bottom-center', marginV: 0.23, maxHeight: 0.18, box: { enabled: false } },
      ...size, duration: 2 });
    const serifRange = { source: 'face', faceTop: 500, top: 38.4, bottom: 500, height: 461.6, clamped: null };
    const manifest = await buildRenderManifest({ videoOutPath, config: config(), clips: [],
      renderedSegments: [{ path: '/tmp/a.mp4', kind: 'clip', elements: [element], serifRange }],
      concatMethod: 'concat-vcopy', totalSec: 2, size });
    assert.deepEqual(manifest.segments[0].serifRange, serifRange);
    const telop = manifest.segments[0].telops[0];
    assert.deepEqual(telop.lineSizes, element.lineSizes);
    assert.equal(telop.lineRects.length, 2);
    assert.deepEqual(telop.lineRects.map(rect => rect.h), element.lineSizes);
    assert.equal(telop.fontSize, Math.max(...element.lineSizes));
  });

  it('reframe の切り出し矩形と焦点の出所・fallback を残す', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'shorts.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const reframe = { applied: true, crop: { x: 1000, y: 0, w: 608, h: 1080 },
      focus: { x: 0.8, y: 0.6, source: 'config' }, zoom: 1, fallback: true };
    const manifest = await buildRenderManifest({ videoOutPath, config: config(), clips: [],
      renderedSegments: [{ path: '/tmp/a.mp4', kind: 'clip', reframe, elements: [] }],
      concatMethod: 'concat-vcopy', totalSec: 2, size: { width: 1080, height: 1920, fps: 30 } });
    assert.deepEqual(manifest.segments[0].reframe, reframe);
  });

  it('生成情報、mp4 識別情報、テロップ矩形をプロジェクト相対パスで組み立てる', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'test-combined.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const sourcePath = path.join(projectRoot, 'public/videos/clip-a.mp4');
    const element = makeTextElement({
      name: 'serif',
      text: 'こんにちは',
      style: config().telops.serif,
      width: 1280,
      height: 720,
      duration: 2,
    });
    const manifest = await buildRenderManifest({
      videoOutPath,
      config: config(),
      clips: [{ base: 'clip-a' }],
      renderedSegments: [{
        path: '/tmp/clip-a.mp4',
        kind: 'clip',
        clip: { base: 'clip-a', videoId: 'abc123', startTime: 10, endTime: 12.4 },
        sourcePath,
        elements: [element],
        atSec: 1.23456,
        durationSec: 2.34567,
      }],
      concatMethod: 'concat-vcopy',
      totalSec: 3.58023,
      size: { width: 1280, height: 720, fps: 30 },
    });

    assert.ok(Math.abs(manifest.segments[0].expectedSec - 2.4) < 1e-9);
    assert.equal(manifest.version, 2);
    assert.equal(manifest.video, path.relative(projectRoot, videoOutPath));
    assert.equal(manifest.videoBytes, Buffer.byteLength(SAMPLE_VIDEO_BYTES));
    assert.match(manifest.videoSha256, /^[0-9a-f]{64}$/u);
    assert.equal(manifest.configPath, 'scripts/create-video/config.json');
    assert.equal(manifest.select.videoId, 'abc123');
    assert.equal(manifest.totalSec, 3.58);
    assert.equal(manifest.segments[0].sourcePath, 'public/videos/clip-a.mp4');
    assert.deepEqual(Object.keys(manifest.segments[0].telops[0].rect), ['x', 'y', 'w', 'h']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('正の有限なトリム尺だけを clip の期待尺に残す', async () => {
    const dir = makeTempDir();
    try {
      const videoOutPath = path.join(dir, 'duration.mp4');
      fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
      const inputs = [
        { kind: 'clip', startTime: 10, endTime: 12.5 },
        { kind: 'clip', startTime: 10, endTime: 10 },
        { kind: 'clip', startTime: 10, endTime: 9 },
        { kind: 'clip', startTime: 10, endTime: Infinity },
        { kind: 'clip' },
        { kind: 'card', startTime: 10, endTime: 12.5 },
      ];
      const manifest = await buildRenderManifest({
        videoOutPath,
        config: config(),
        clips: [],
        renderedSegments: inputs.map(({ kind, ...clip }) => ({
          kind, clip, path: '/tmp/clip.mp4', atSec: 0, durationSec: 2,
        })),
        concatMethod: 'concat-vcopy',
        totalSec: 12,
        size: { width: 1280, height: 720, fps: 30 },
      });
      assert.equal(manifest.segments[0].expectedSec, 2.5);
      for (const segment of manifest.segments.slice(1)) {
        assert.equal('expectedSec' in segment, false);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('補正（enhance）の判断をセグメントに残す', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'enhance.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const segment = (enhance) => ({
      path: '/tmp/clip.mp4',
      kind: 'clip',
      clip: { base: 'clip-a', videoId: 'abc123' },
      sourcePath: path.join(projectRoot, 'cache/createVideo/abc123/clip-a.mp4'),
      elements: [],
      atSec: 0,
      durationSec: 2,
      enhance,
    });
    const manifest = await buildRenderManifest({
      videoOutPath,
      config: config(),
      clips: [{ base: 'clip-a' }, { base: 'clip-b' }, { base: 'clip-c' }],
      renderedSegments: [
        segment({
          applied: true,
          backend: 'anime4k',
          restore: 'Restore_CNN_M',
          upscale: null,
          restorePreset: '/x/.presets/Clamp_Highlights+Restore_CNN_M.glsl',
          from: { w: 1920, h: 1080 },
        }),
        segment({ applied: false, fallback: true, reason: 'libplacebo が使えません' }),
        segment(null),
      ],
      concatMethod: 'concat-vcopy',
      totalSec: 6,
      size: { width: 1920, height: 1080, fps: 30 },
    });
    assert.deepEqual(manifest.segments[0].enhance, {
      applied: true,
      backend: 'anime4k',
      restore: 'Restore_CNN_M',
      upscale: null,
      from: { w: 1920, h: 1080 },
    });
    assert.deepEqual(manifest.segments[1].enhance, { applied: false, fallback: true, reason: 'libplacebo が使えません' });
    assert.equal('enhance' in manifest.segments[2], false);
    assert.equal('expectedSec' in manifest.segments[2], false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('write/read で同じ manifest を読める', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'sample.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const { path: outPath, manifest } = await writeRenderManifest({
      videoOutPath,
      config: config(),
      clips: [],
      renderedSegments: [],
      concatMethod: 'concat-vcopy',
      totalSec: 0,
      size: { width: 1280, height: 720, fps: 30 },
    });
    assert.equal(outPath, manifestPathFor(videoOutPath));
    const read = await readManifestFor(videoOutPath);
    assert.equal(read.missing, false);
    assert.deepEqual(read.results, []);
    assert.deepEqual(read.manifest, manifest);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('manifest 欠損時は missing=true で返す', async () => {
    const read = await readManifestFor('/tmp/no-such-video.mp4');
    assert.equal(read.manifest, null);
    assert.equal(read.missing, true);
  });

  it('version 1 manifest は陳腐化確認不可を info で返す', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'sample.mp4');
    const manifestPath = manifestPathFor(videoOutPath);
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    fs.writeFileSync(manifestPath, `${JSON.stringify({ version: 1, video: 'sample.mp4' }, null, 2)}\n`);

    const read = await readManifestFor(videoOutPath);
    assert.equal(read.missing, false);
    assert.equal(read.results[0].level, 'info');
    assert.equal(read.results[0].code, 'manifest_stale_unverifiable');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('mp4 と manifest の識別情報が違えば manifest_stale error にする', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'sample.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    await writeRenderManifest({
      videoOutPath,
      config: config(),
      clips: [],
      renderedSegments: [],
      concatMethod: 'concat-vcopy',
      totalSec: 0,
      size: { width: 1280, height: 720, fps: 30 },
    });

    fs.writeFileSync(videoOutPath, '別の動画ファイルに差し替えた想定です。\n');
    const read = await readManifestFor(videoOutPath);
    assert.equal(read.results[0].level, 'error');
    assert.equal(read.results[0].code, 'manifest_stale');
    assert.match(read.results[0].message, /createVideo をやり直してください/u);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('--allow-stale-manifest 相当では不一致を info に落として続行する', async () => {
    const dir = makeTempDir();
    const videoOutPath = path.join(dir, 'sample.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    await writeRenderManifest({
      videoOutPath,
      config: config(),
      clips: [],
      renderedSegments: [],
      concatMethod: 'concat-vcopy',
      totalSec: 0,
      size: { width: 1280, height: 720, fps: 30 },
    });

    fs.writeFileSync(videoOutPath, '別の動画ファイルに差し替えた想定です。\n');
    const read = await readManifestFor(videoOutPath, null, { allowStaleManifest: true });
    assert.equal(read.results[0].level, 'info');
    assert.equal(read.results[0].code, 'manifest_stale_allowed');
    assert.match(read.results[0].message, /検証用/u);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

it('Real-ESRGAN の実測と、補正適用済みの fallback も manifest / QC に残す', async () => {
  const dir = makeTempDir();
  try {
    const videoOutPath = path.join(dir, 'esr.mp4');
    fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
    const enhance = { applied: true, backend: 'realesrgan', model: 'realesr-animevideov3', scale: 4, frames: 422, esrMs: 100000 };
    const fallback = { applied: true, backend: 'anime4k', fallback: true, reason: 'ESR exit 7', requestedBackend: 'realesrgan', restore: 'Restore_CNN_Soft_M' };
    const segments = [enhance, fallback].map((value) => ({ kind: 'clip', path: 'clip.mp4', clip: { base: 'test' }, elements: [], atSec: 0, durationSec: 14.07, enhance: value }));
    const manifest = await buildRenderManifest({ videoOutPath, config: config(), clips: [], renderedSegments: segments, concatMethod: 'copy-single', totalSec: 28.14, size: { width: 1080, height: 1920, fps: 30 } });
    assert.deepEqual(manifest.segments[0].enhance, { ...enhance, restore: null, upscale: null, from: { w: 0, h: 0 } });
    assert.equal(manifest.segments[1].enhance.fallback, true);
    assert.equal(manifest.segments[1].enhance.reason, 'ESR exit 7');
    const { checkEnhance } = await import('./checks/probe.js');
    const checks = checkEnhance({ manifest });
    assert.equal(checks[0].code, 'enhance_fallback');
    assert.equal(checks[0].level, 'warn');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('serifTiming manifest', () => {
  it('適用判断と各かたまりの start/end を残す', async () => {
    const dir = makeTempDir();
    try {
      const videoOutPath = path.join(dir, 'timing.mp4');
      fs.writeFileSync(videoOutPath, SAMPLE_VIDEO_BYTES);
      const size = { width: 1280, height: 720, fps: 30 };
      const serifTiming = { applied: true, reason: null, cues: [{ text: 'あ', start: 0.4, end: 2 }] };
      const element = makeTextElement({ name: 'serif', text: 'あ', style: DEFAULTS.telops.serif,
        ...size, duration: 1.6, overrides: { start: 0.4, end: 2 } });
      const manifest = await buildRenderManifest({ videoOutPath, config: config(), clips: [],
        renderedSegments: [{ kind: 'clip', path: videoOutPath, clip: { base: 'test' },
          atSec: 0, durationSec: 2, serifTiming, elements: [element] }],
        concatMethod: 'test', totalSec: 2, size });
      assert.deepEqual(manifest.segments[0].serifTiming, serifTiming);
      assert.equal(manifest.segments[0].telops[0].start, 0.4);
      assert.equal(manifest.segments[0].telops[0].end, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
