import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULTS, deepMerge } from './config.js';
import { planEnhance } from './enhance.js';
import { clipFfmpegArgs, planClipRender, prepareClipEnhance } from './clip.js';
import { reframeFilters } from './reframe.js';
import { stillFfmpegArgs, stillKey } from './preview.js';
import { chunkFrameCount, ensureRealesrgan, renderRealesrgan, runProcess } from './realesrgan.js';
import { foregroundRatio, resolveRealesrganScale } from './realesrgan-options.js';

const size = { width: 1080, height: 1920, fps: 30 };
const reframe = { applied: true, crop: { x: 20, y: 30, w: 384, h: 684 }, foreground: { x: 0, y: 0, w: 1080, h: 1920 }, focus: { source: 'manual' }, from: { width: 1920, height: 1080 } };
const setting = { model: 'realesr-animevideov3', scale: 4, tile: 0 };
const config = deepMerge(DEFAULTS, { effects: { enhance: { enabled: true, backend: 'realesrgan' } } });
const args = { tools: {}, sourceMp4: 'source.mp4', config, size, workDir: os.tmpdir(), probe: { width: 1920, height: 1080, duration: 1 }, clip: { base: 'test', data: {} }, index: 0, total: 1, assPath: '/tmp/test.ass', log: () => {}, plans: { reframe, camera: false } };

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esr-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function installFake(root) {
  fs.mkdirSync(path.join(root, 'models'), { recursive: true });
  const bin = path.join(root, 'realesrgan-ncnn-vulkan');
  fs.writeFileSync(bin, '#!/bin/sh\necho "fake GPU failure" >&2\nexit 7\n', { mode: 0o755 });
  for (const scale of [2, 3, 4]) {
    for (const ext of ['bin', 'param']) {
      fs.writeFileSync(path.join(root, 'models', `realesr-animevideov3-x${scale}.${ext}`), 'fake');
    }
  }
  return bin;
}

describe('Real-ESRGAN 取得・チャンク', () => {
  it('環境変数を優先し、macOS 以外では自動取得しない', async (t) => {
    const root = temp(t);
    const bin = installFake(root);
    const offline = () => { throw new Error('通信しない'); };
    assert.deepEqual(await ensureRealesrgan({ root: 'unused', env: { REALESRGAN_BIN: bin }, fetchZip: offline }), { bin, models: path.join(root, 'models') });
    await assert.rejects(ensureRealesrgan({ root: path.join(root, 'missing'), platform: 'linux', env: {}, fetchZip: offline }), /REALESRGAN_BIN/u);
    await assert.rejects(ensureRealesrgan({ root, env: { REALESRGAN_BIN: '/nonexistent/esr' }, fetchZip: offline }), /ENOENT/u);
  });

  it('SHA 不一致・HTTP エラーは展開せず、検証済み zip だけ chmod・公開する', async (t) => {
    const base = temp(t);
    const root = path.join(base, 'installed');
    const bytes = Buffer.from('fake zip');
    let extracted = false;
    const options = { root, env: {}, platform: 'darwin', fetchZip: async () => ({ ok: true, arrayBuffer: async () => bytes }), run: async (_bin, argv) => {
      extracted = true;
      installFake(argv.at(-1));
    } };
    await assert.rejects(ensureRealesrgan(options), /SHA-256/u);
    assert.equal(extracted, false);
    assert.equal(fs.existsSync(root), false);
    await assert.rejects(ensureRealesrgan({ ...options, fetchZip: async () => ({ ok: false, status: 503 }) }), /503/u);
    const installed = await ensureRealesrgan({ ...options, expectedSha256: crypto.createHash('sha256').update(bytes).digest('hex') });
    assert.equal(extracted, true);
    fs.accessSync(installed.bin, fs.constants.X_OK);
    assert.deepEqual(fs.readdirSync(base), ['installed']);
  });

  it('x4 PNG と蓄積動画を考慮し、上限に収まるチャンクにする', () => {
    const crop = { w: 540, h: 960 };
    const count = chunkFrameCount(crop, 4);
    assert.ok(count > 1 && count < 48);
    assert.ok(chunkFrameCount(crop, 4, 500 * 1024 ** 2) < count);
    assert.throws(() => chunkFrameCount(crop, 4, 2 * 1024 ** 3), /上限/u);
  });

  it('fps 後に分割し、端数チャンク・時刻・フレーム数・後始末を共有する', async (t) => {
    const workDir = temp(t);
    const crop = { ...reframe.crop, w: 1920, h: 1080 };
    const count = chunkFrameCount(crop, 4);
    const total = count + 2;
    const seen = [];
    let extraction = 0;
    const run = async (bin, argv) => {
      seen.push(argv);
      if (bin === 'fake-esr') {
        const input = argv[argv.indexOf('-i') + 1];
        const output = argv[argv.indexOf('-o') + 1];
        for (const file of fs.readdirSync(input)) {
          fs.copyFileSync(path.join(input, file), path.join(output, file));
        }
      } else if (argv.includes('-fps_mode')) {
        const actual = extraction++ === 0 ? count : 2;
        for (let i = 1; i <= actual; i++) {
          fs.writeFileSync(argv.at(-1).replace('%08d', String(i).padStart(8, '0')), 'png');
        }
        return { stderr: '[showinfo] n:   0 pts: 1 pts_time:0.0333333' };
      } else {
        fs.writeFileSync(argv.at(-1), 'mkv');
      }
      return {};
    };
    const result = await renderRealesrgan({ tools: { ffmpeg: 'fake-ffmpeg' }, sourceMp4: 'in.mp4', reframe: { ...reframe, crop }, size, setting, workDir, ensure: async () => ({ bin: 'fake-esr', models: 'models' }), run, log: () => {} });
    assert.equal(result.frames, total);
    assert.equal(result.firstPts, 0.0333333);
    assert.ok(result.esrMs >= 0);
    assert.deepEqual(fs.readdirSync(result.dir).sort(), ['concat.txt', 'foreground.mkv']);
    const filters = seen.filter((argv) => argv.includes('-fps_mode')).map((argv) => argv[argv.indexOf('-vf') + 1]);
    assert.match(filters[0], /crop=.*setsar=1,fps=30,select='gte\(n,0\)/u);
    assert.ok(filters[1].includes(`gte(n,${count})`));
    // PNG（RGB）から中間動画へ戻すときは BT.709 の行列で変換し、色のタグも付ける。
    const encodes = seen.filter((argv) => argv.includes('-qp'));
    assert.equal(encodes.length, 2);
    for (const argv of encodes) {
      assert.match(argv[argv.indexOf('-vf') + 1], /flags=lanczos:out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709/u);
      assert.equal(argv[argv.indexOf('-colorspace') + 1], 'bt709');
      assert.equal(argv[argv.indexOf('-color_range') + 1], 'tv');
    }
  });

  it('実行ファイルの異常終了は一時ディレクトリを残さない', async (t) => {
    const workDir = temp(t);
    const bin = installFake(path.join(workDir, 'tool'));
    await assert.rejects(renderRealesrgan({ ...args, workDir, reframe, setting, ensure: async () => ({ bin, models: 'models' }), run: async (command, argv) => {
      if (command === bin) {
        return runProcess(command, argv);
      }
      fs.writeFileSync(argv.at(-1).replace('%08d', '00000001'), 'png');
      return { stderr: 'n: 0 pts: 0 pts_time:0' };
    } }), /Command failed/u);
    assert.deepEqual(fs.readdirSync(workDir), ['tool']);
  });
});

describe('Real-ESRGAN の倍率', () => {
  const at = (w, h, fg = { x: 0, y: 0, w: 1080, h: 1920 }) => ({ ...reframe, crop: { x: 0, y: 0, w, h }, foreground: fg });

  it('auto は前景に必要な拡大率を満たす最小の倍率を選び、4 倍を超えたら x4 のまま', () => {
    assert.equal(resolveRealesrganScale('auto', at(1000, 1778)), 2); // 1.08 倍
    assert.equal(resolveRealesrganScale('auto', at(540, 960)), 2); // ちょうど 2 倍
    assert.equal(resolveRealesrganScale('auto', at(538, 956)), 3); // 2 倍をわずかに超える
    assert.equal(resolveRealesrganScale('auto', at(384, 684)), 3); // 2.81 倍
    assert.equal(resolveRealesrganScale('auto', at(338, 600)), 4); // 3.2 倍
    assert.equal(resolveRealesrganScale('auto', at(200, 356)), 4); // 5.4 倍（残りは lanczos）
    // 縦が足りず blur で埋めるときは前景の矩形で測る。
    assert.equal(resolveRealesrganScale('auto', at(540, 900, { x: 0, y: 40, w: 1080, h: 1800 })), 2);
  });

  it('固定の倍率は数値でも数字の文字列でもそのまま使い、矩形が無ければ x4', () => {
    assert.equal(resolveRealesrganScale(3, at(1000, 1778)), 3);
    assert.equal(resolveRealesrganScale('2', at(338, 600)), 2);
    assert.equal(resolveRealesrganScale('auto', null), 4);
    assert.equal(foregroundRatio(at(384, 684)), 1080 / 384);
  });

  it('描画計画には選んだ倍率・設定値・拡大率が入り、ログにも出る', async () => {
    const plan = await planEnhance({ ...args, reframe });
    assert.equal(plan.scale, 3);
    assert.equal(plan.scaleSetting, 'auto');
    assert.equal(plan.ratio.toFixed(2), '2.81');
    const fixed = deepMerge(config, { effects: { enhance: { realesrgan: { scale: 4 } } } });
    assert.equal((await planEnhance({ ...args, reframe, config: fixed })).scale, 4);
  });
});

describe('Real-ESRGAN 描画計画', () => {
  it('reframe 限定で選び、個別 backend と CLI の優先順位を守る', async () => {
    const esr = await planEnhance({ ...args, reframe });
    assert.equal(esr.backend, 'realesrgan');
    assert.equal(esr.restorePreset, undefined);
    const status = { ok: false, reason: 'test unavailable' };
    const individual = { ...args.clip, data: { effects: { enhance: { backend: 'anime4k' } } } };
    assert.equal((await planEnhance({ ...args, reframe, clip: individual, status })).fallback, true);
    const cli = { ...config, __meta: { cli: { 'enhance-backend': 'realesrgan' } } };
    assert.equal((await planEnhance({ ...args, reframe, clip: individual, config: cli })).backend, 'realesrgan');
    const logs = [];
    assert.equal((await planEnhance({ ...args, reframe: null, status, log: (s) => logs.push(s) })).fallback, true);
    assert.match(logs[0], /前景専用/u);
  });

  it('外部前景の blur / black / fill 無しを構築し、QC は lanczos のまま', () => {
    for (const fill of [null, 'blur', 'black']) {
      const plan = { ...reframe, fill };
      const graph = reframeFilters(plan, size, { foregroundInput: { index: 2, firstPts: 1 / 30 } });
      assert.match(graph, /\[2:v\]settb=1\/30,setpts=N\+1/u);
      assert.ok(!graph.includes('libplacebo'));
      assert.ok(!graph.includes('crop=384:684'));
      assert.ok(reframeFilters(plan, size).includes('crop=384:684:20:30,setsar=1,fps=30,scale=1080:1920:flags=lanczos'));
    }
  });

  it('準備した前景を本番・still の追加入力にし、失敗時は Anime4K を再計画する', async () => {
    const original = await planClipRender(args);
    const rendered = { file: '/tmp/foreground.mkv', firstPts: 0, frames: 30, esrMs: 100 };
    const prepared = await prepareClipEnhance(args, original, { render: async () => rendered });
    assert.equal(prepared.plan.enhance.frames, 30);
    assert.deepEqual(prepared.plan.graph.inputs, ['/tmp/foreground.mkv']);
    const argv = clipFfmpegArgs('source.mp4', prepared.plan.graph, 'out.mp4', config);
    assert.ok(argv.includes('/tmp/foreground.mkv'));
    assert.ok(stillFfmpegArgs({ sourceMp4: 'source.mp4', graph: prepared.plan.graph, at: 0, out: 'out.png' }).includes('/tmp/foreground.mkv'));
    const anime = { applied: true, backend: 'anime4k', restorePreset: '/tmp/restore.glsl', upscalePreset: '/tmp/upscale.glsl', from: {} };
    const fallback = await prepareClipEnhance(args, original, { render: async () => { throw new Error('GPU failure'); }, anime: async () => anime });
    assert.equal(fallback.plan.enhance.fallback, true);
    assert.match(fallback.plan.enhance.reason, /GPU failure/u);
    assert.match(fallback.plan.graph.vf, /restore.glsl/u);
    await assert.rejects(prepareClipEnhance(args, { ...original, enhance: { ...original.enhance, required: true } }, { render: async () => { throw new Error('GPU failure'); } }), /必須/u);
    assert.notEqual(stillKey({ source: { enhance: { backend: 'anime4k' } } }), stillKey({ source: { enhance: { backend: 'realesrgan' } } }));
  });
});

it('still は fps 後の時刻で 1 枚を選び、SE の入力番号を前景で動かさない', async (t) => {
  const workDir = temp(t);
  const seFile = path.join(workDir, 'se.wav');
  fs.writeFileSync(seFile, 'fake');
  const withSe = { ...args, config: deepMerge(config, { transitions: { se: { enabled: true, file: seFile } } }), transition: { in: true, out: true } };
  const original = await planClipRender(withSe);
  const prepared = await prepareClipEnhance(withSe, original, { render: async () => ({ file: '/tmp/fg.mkv', firstPts: 0, frames: 30, esrMs: 0 }) });
  assert.deepEqual(prepared.plan.graph.inputs, [seFile, '/tmp/fg.mkv']);
  assert.match(prepared.plan.graph.complex, /\[2:v\]/u);
  assert.match(prepared.plan.graph.audio, /\[1:a\]/u);
  const argv = clipFfmpegArgs('source.mp4', prepared.plan.graph, 'out.mp4', config);
  assert.ok(argv.indexOf(seFile) < argv.indexOf('/tmp/fg.mkv'));
  let extractionFilter;
  const result = await renderRealesrgan({ ...args, reframe, setting, workDir, at: 0.071, ensure: async () => ({ bin: 'esr', models: '.' }), run: async (bin, options) => {
    if (options.includes('-fps_mode')) {
      extractionFilter = options[options.indexOf('-vf') + 1];
      assert.equal(options[options.indexOf('-frames:v') + 1], '1');
      fs.writeFileSync(options.at(-1).replace('%08d', '00000001'), 'png');
      return { stderr: 'n: 0 pts: 3 pts_time:0.1' };
    }
    if (bin === 'esr') {
      fs.writeFileSync(path.join(options[options.indexOf('-o') + 1], 'f_00000001.png'), 'png');
    } else {
      fs.writeFileSync(options.at(-1), 'mkv');
    }
    return {};
  } });
  assert.equal(result.frames, 1);
  assert.equal(result.firstPts, 0.1);
  assert.match(extractionFilter, /fps=30,select='gte\(t,0.071\)'/u);
});
