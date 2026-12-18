import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULTS, deepMerge } from './config.js';
import { planClipRender, clipFfmpegArgs, prepareClipEnhance } from './clip.js';
import { stillFfmpegArgs } from './preview.js';
import { buildCardCommand, endcapVideoCommand } from './card.js';
import { buildRenderManifest } from './qc/manifest.js';
import { telopSampleTime } from './qc/checks/frames.js';
import { outsideFocus } from './qc/checks/fx-windows.js';
import { audioSyncSample } from './qc/checks/sync.js';
import { startSeForSegment } from './start-se.js';
import { estimatePunch, planPunchFx, punchEvents, punchSerif, renderPunchFocus } from './punch-fx.js';

const size = { width: 1080, height: 1920, fps: 30 };
const clip = { base: 'test-punch', videoId: 'test', startTime: 10, endTime: 15,
  duration: 5, data: { serif: '前半 {オチ|FF0000}' }, meta: {} };
const setting = { ...DEFAULTS.effects.punchFx, enabled: true };
const config = deepMerge(DEFAULTS, { telops: { serif: { avoidFace: { enabled: false } } } });
const event = (extra = {}) => punchEvents({ setting, timing: { punch: 2, punchEnd: 3,
  method: 'speech' }, duration: 5, size, ...extra });
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function planArgs(extra = {}) {
  return { tools: {}, clip, index: 0, total: 1, config, size, workDir: '/tmp',
    sourceMp4: '/source.mp4', assPath: '/clip.ass', probe: { duration: 5 },
    plans: { camera: false, reframe: false, zoom: false, avoid: false, enhance: false },
    log: () => {}, ...extra };
}

describe('オチの区間と上書き', () => {
  it('強調記号を除き、単一かたまりだけを中央で分ける', () => {
    assert.equal(punchSerif(clip.data.serif), '前半 オチ');
    assert.equal(punchSerif('{あいうえお|FF0000}か'), 'あいう えおか');
    assert.equal(punchSerif('あい'), null);
  });
  it('最短・最長・言い終わりの余韻・トランジションで区間を制限する', () => {
    assert.equal(event().focus.to, 3.4);
    assert.equal(event({ timing: { punch: 2, punchEnd: 2.1 } }).focus.to, 3);
    assert.equal(event({ timing: { punch: 2, punchEnd: 5 } }).focus.to, 4.2);
    const plan = event({ transition: { in: { end: 2.3 }, out: { start: 3.1 } } });
    assert.equal(plan.focus.from, 2.3);
    assert.equal(plan.focus.to, 3.1);
    assert.equal(plan.focus.x, 540);
    assert.equal(plan.focus.y, 1920 * 0.46);
    assert.equal(plan.focus.avoid, undefined);
    assert.equal(plan.se.at, 1.95);
    assert.equal(event({ transition: { out: { start: 1 } } }).focus, null);
  });
  it('off・時刻・中心・SE・focus の無効化を個別に反映する', () => {
    assert.equal(event({ override: { off: true } }), null);
    assert.equal(event({ setting: { ...setting, enabled: false } }), null);
    const plan = event({ override: { punch: 0.01, punchEnd: 0.3, focusY: 0.6, se: false } });
    assert.equal(plan.punch, 0.01);
    assert.equal(plan.method, 'override');
    assert.equal(plan.focus.y, 1152);
    assert.equal(plan.se, null);
    assert.equal(event({ override: { punch: 0 } }).se.at, 0);
    assert.equal(event({ setting: { ...setting, se: null } }).se, null);
    assert.equal(event({ setting: { ...setting, focus: { ...setting.focus, enabled: false } } }).focus, null);
  });
  it('両時刻の上書きでは推定せず、off・既定無効では何も起動しない', async () => {
    const fail = () => { throw new Error('呼び出し不要'); };
    const deps = { estimate: fail, render: fail };
    assert.equal(await planPunchFx({ config, clip }, deps), null);
    const manual = deepMerge(config, { effects: { punchFx: { enabled: true,
      focus: { enabled: false }, se: null,
      overrides: { [clip.base]: { punch: 1, punchEnd: 2 } } } } });
    const actual = await planPunchFx({ config: manual, clip, duration: 5, size }, deps);
    assert.equal(actual.punch, 1);
    assert.equal(actual.punchEnd, 2);
    assert.equal(actual.method, 'override');
    manual.effects.punchFx.overrides[clip.base].off = true;
    assert.equal(await planPunchFx({ config: manual, clip }, deps), null);
  });
});

describe('オチの推定と描画キャッシュ', () => {
  it('ソースの指定区間から推定し、セリフ・区間・尺の変更で更新する', async (t) => {
    const dir = temp(t);
    const sourceMp4 = path.join(dir, 'source.mp4');
    fs.writeFileSync(sourceMp4, 'source');
    let extracts = 0;
    let estimates = 0;
    const deps = { cacheDir: path.join(dir, 'punch'),
      extract: (ffmpeg, args) => {
        extracts++;
        assert.equal(args[args.indexOf('-ss') + 1], '1');
        assert.equal(args[args.indexOf('-i') + 1], sourceMp4);
        fs.writeFileSync(args.at(-1), 'wav');
      },
      whisperConfig: () => ({}), estimate: async ({ serif }) => {
        estimates++;
        assert.ok(!serif.includes('{'));
        return { method: 'aligned', cues: [{ start: 1.2, end: 2.4 }] };
      },
    };
    const args = { tools: { ffmpeg: 'fake' }, clip, sourceMp4, start: 1, duration: 3 };
    assert.equal((await estimatePunch(args, deps)).method, 'whisper:aligned');
    assert.equal((await estimatePunch(args, deps)).punch, 1.2);
    assert.equal(extracts, 1);
    await estimatePunch({ ...args, duration: 3.2 }, deps);
    await estimatePunch({ ...args, clip: { ...clip, endTime: 16 } }, deps);
    await estimatePunch({ ...args, clip: { ...clip, data: { serif: '別の セリフ' } } }, deps);
    assert.equal(extracts, 4);
    assert.equal(estimates, 4);
  });
  it('Whisper が使えなければ警告し、発話区間、その後に末尾へ戻る', async (t) => {
    const dir = temp(t);
    const sourceMp4 = path.join(dir, 'source.mp4');
    fs.writeFileSync(sourceMp4, 'source');
    const warnings = [];
    const args = { tools: {}, clip, sourceMp4, duration: 5, log: (text) => warnings.push(text) };
    const deps = { cacheDir: path.join(dir, 'speech'),
      extract: (file, argv) => fs.writeFileSync(argv.at(-1), 'wav'),
      whisperConfig: () => { throw new Error('WHISPER_MODEL_PATH 未設定'); },
      samples: () => [], regions: () => [{ start: 1, end: 2 }, { start: 3, end: 4 }],
    };
    const speech = await estimatePunch(args, deps);
    assert.deepEqual(speech, { punch: 3, punchEnd: 4, method: 'speech' });
    assert.match(warnings[0], /WHISPER_MODEL_PATH/);
    const fallback = await estimatePunch(args, { ...deps,
      cacheDir: path.join(dir, 'fallback'), regions: () => [] });
    assert.deepEqual(fallback, { punch: 3.5, punchEnd: 5, method: 'fallback' });
  });
  it('描く内容・サイズ・尺・draw.js の内容でコマを再利用する', async (t) => {
    const dir = temp(t);
    const script = path.join(dir, 'draw.js');
    fs.writeFileSync(script, 'part-v1');
    const calls = [];
    const render = async (args) => {
      calls.push(args);
      fs.mkdirSync(args.dir, { recursive: true });
      const video = path.join(args.dir, 'fx.mkv');
      fs.writeFileSync(video, 'video');
      return { video };
    };
    const deps = { cacheDir: dir, scripts: [script], chrome: () => 'fake-chrome', render };
    const args = { focus: event().focus, size, duration: 5, tools: {} };
    await renderPunchFocus(args, deps);
    await renderPunchFocus(args, deps);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].frames, 150);
    assert.match(calls[0].html, /frame \/ 30/);
    await renderPunchFocus({ ...args, duration: 6 }, deps);
    await renderPunchFocus({ ...args, size: { ...size, width: 720 } }, deps);
    await renderPunchFocus({ ...args, focus: { ...args.focus, y: 500 } }, deps);
    fs.writeFileSync(script, 'part-v2');
    await renderPunchFocus(args, deps);
    assert.equal(new Set(calls.map((call) => call.dir)).size, 5);
  });
});

describe('集中線と SE の共通描画グラフ', () => {
  const punchFx = { ...event(), video: '/focus.mkv', se: { file: '/punch.mp3', volume: 0.7, at: 1.95 } };
  const reframe = { applied: true, focus: { source: 'manual' }, crop: { x: 0, y: 0, w: 640, h: 360 },
    foreground: { x: 0, y: 0, w: 1080, h: 1920 }, fill: 'blur' };
  it('通常・全編ズーム・途中ズーム・reframe・外部前景・camera の全経路で ASS の前に重ねる', async () => {
    const cases = [
      {}, { zoom: { at: 0, scale: 1.3, focus: { x: 0.5, y: 0.5 } } },
      { zoom: { at: 2, scale: 1.3, focus: { x: 0.5, y: 0.5 } } }, { reframe },
      { reframe, foregroundInput: { file: '/foreground.mkv', firstPts: 0 } },
      { camera: { applied: true, backend: 'sendcmd', commands: '/camera.cmd', aspect: '9:16',
        from: { width: 1920, height: 1080 }, keyframes: [{ t: 0, x: 0.5, y: 0.5, zoom: 1 }] } },
    ];
    for (const { foregroundInput, ...plans } of cases) {
      const args = planArgs();
      const plan = await planClipRender({ ...args,
        plans: { ...args.plans, ...plans, punchFx }, foregroundInput,
        transition: { in: true, out: true },
        config: deepMerge(config, { transitions: { se: { enabled: true, file: 'package.json' } } }),
        startSe: { file: '/start.mp3', volume: 0.5, at: 0.1, fadeOut: 0.8 },
      });
      const graph = plan.graph.complex;
      assert.ok(graph.indexOf('overlay=0:0') < graph.indexOf('subtitles='));
      assert.match(graph, /overlay=0:0:format=auto:eof_action=pass,format=yuv420p,subtitles=/);
      assert.ok(graph.indexOf('subtitles=') < graph.indexOf('split=3[twi0]'));
      assert.equal(plan.graph.inputs.indexOf('/focus.mkv'), 3);
      assert.ok(graph.includes('[4:v]overlay=0:0'));
      if (foregroundInput) {
        assert.equal(plan.graph.inputs[4], '/foreground.mkv');
        assert.match(graph, /\[5:v\]settb=/);
      }
      assert.equal((plan.graph.audio.match(/amix=/gu) || []).length, 1);
      assert.match(plan.graph.audio, /amix=inputs=4:duration=first:dropout_transition=0:normalize=0/);
      assert.match(plan.graph.audio, /adelay=1950:all=1/);
      assert.match(plan.graph.audio, /afade=t=out:st=0:d=0.8,atrim=duration=0.8,adelay=100:all=1/);
      assert.ok(!clipFfmpegArgs('/source.mp4', plan.graph, '/out.mp4', config).includes('-af'));
      const still = stillFfmpegArgs({ sourceMp4: '/source.mp4', graph: plan.graph, at: 2.5, out: '/out.png' });
      assert.ok(still.includes(`${graph};[v]format=yuv420p[out]`));
    }
  });
  it('Real-ESRGAN の再計画でも集中線を再生成せず入力番号を割り当てる', async () => {
    const args = planArgs();
    args.plans = { ...args.plans, reframe, punchFx,
      enhance: { applied: true, backend: 'realesrgan' } };
    const original = await planClipRender(args);
    const prepared = await prepareClipEnhance(args, original, {
      render: async () => ({ file: '/esr.mkv', firstPts: 0, frames: 150 }),
    });
    assert.equal(prepared.plan.punchFx, punchFx);
    assert.deepEqual(prepared.plan.graph.inputs, ['/punch.mp3', '/focus.mkv', '/esr.mkv']);
    assert.match(prepared.plan.graph.complex, /\[3:v\]settb=/);
  });
  it('既定無効では ASS と ffmpeg 引数が追加設定の無い場合と一致する', async () => {
    const args = planArgs();
    const actual = await planClipRender(args);
    const legacyConfig = structuredClone(config);
    delete legacyConfig.effects.punchFx;
    delete legacyConfig.effects.startSe;
    const expected = await planClipRender({ ...args, config: legacyConfig });
    assert.equal(actual.ass, expected.ass);
    assert.deepEqual(actual.graph, expected.graph);
    assert.deepEqual(clipFfmpegArgs('/source.mp4', actual.graph, '/out.mp4', config),
      clipFfmpegArgs('/source.mp4', expected.graph, '/out.mp4', legacyConfig));
    assert.ok(actual.graph.vf);
    assert.deepEqual(actual.graph.inputs, []);
  });
});

describe('冒頭 SE と manifest・QC', () => {
  it('パートごとの最初だけに付け、OP・カードの既存 SE とも一度だけ混ぜる', (t) => {
    const dir = temp(t);
    const file = path.join(dir, 'se.mp3');
    fs.writeFileSync(file, 'se');
    const enabled = deepMerge(config, { effects: { startSe: { file, volume: 0.7, at: 0.1, fadeOut: 0.8 } } });
    assert.equal(startSeForSegment(config, 0), null);
    for (const part of [1, 2]) {
      assert.ok(part > 0);
      assert.equal(startSeForSegment(enabled, 0).file, file);
      assert.equal(startSeForSegment(enabled, 1), null);
      assert.equal(startSeForSegment(enabled, 2), null);
    }
    for (const layout of ['default', 'theater']) {
      const command = buildCardCommand({ kind: 'opening', clips: [clip],
        assPath: '/opening.ass', outPath: '/opening.mp4', size, duration: 3,
        config: deepMerge(enabled, { cards: { background: { type: 'color' }, se: { enabled: false } },
          endcaps: { opening: { layout, theater: { se: [] } } } }),
        startSe: startSeForSegment(enabled, 0),
      });
      const graph = command[command.indexOf('-filter_complex') + 1];
      assert.equal((graph.match(/amix=/gu) || []).length, 1);
      assert.match(graph, /normalize=0/);
      assert.match(graph, /afade=t=out:st=0:d=0.8,atrim=duration=0.8/);
    }
  });
  it('指定動画 OP の有音・無音でも、入力と一つの音声グラフを組む', () => {
    for (const hasAudio of [true, false]) {
      const args = endcapVideoCommand({ videoPath: '/opening.mp4', hasAudio, size, config,
        outPath: '/out.mp4', startSe: { file: '/se.mp3', at: 0.2, volume: 0.7 } });
      const graph = args[args.indexOf('-filter_complex') + 1];
      assert.match(graph, new RegExp(`\\[${hasAudio ? 1 : 2}:a\\]aresample=`));
      assert.equal((graph.match(/amix=/gu) || []).length, 1);
      assert.ok(args.lastIndexOf('-i') < args.indexOf('-vf'));
      assert.equal(args.includes('-af'), false);
    }
  });
  it('manifest に時刻を保存し、映像・テロップ・音声比較は演出を避ける', async (t) => {
    const dir = temp(t);
    const videoOutPath = path.join(dir, 'out.mp4');
    fs.writeFileSync(videoOutPath, 'video');
    const punchFx = event();
    const startSe = { file: 'missing.mp3', volume: 0.7, at: 0, fadeOut: 0.3 };
    const manifest = await buildRenderManifest({ videoOutPath, config, clips: [clip],
      renderedSegments: [{ path: videoOutPath, kind: 'clip', clip, atSec: 0,
        durationSec: 5, punchFx, startSe }], concatMethod: 'test', totalSec: 5, size });
    const segment = manifest.segments[0];
    assert.equal(segment.punchFx.punch, 2);
    assert.equal(segment.punchFx.focus.to, 3.4);
    assert.equal(segment.punchFx.se.at, 1.95);
    assert.deepEqual(segment.startSe, startSe);
    assert.equal(outsideFocus(segment, 0.2, 0, 5), 0.2);
    assert.ok(Math.abs(outsideFocus(segment, 2.5, 0, 5) - 3.45) < 1e-9);
    assert.equal(outsideFocus(segment, 2.5, 2, 3), null);
    const sample = telopSampleTime(segment, { start: 0, end: 5 });
    assert.ok(sample < 2 || sample > 3.4);
    assert.equal(telopSampleTime(segment, { start: 2.1, end: 3 }), null);
    assert.equal(audioSyncSample({ durationSec: 5, startSe }, { ffprobe: '/missing' }), 0.35);
  });
});
