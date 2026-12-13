import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildAss, elementRect } from './ass.js';
import { buildClipElements } from './clip.js';
import { buildCardCommand, planCardRender, renderSurvivalCard } from './card.js';
import { DEFAULTS, deepMerge, loadConfig } from './config.js';
import { parseStillTarget } from './preview.js';
import { buildRenderManifest } from './qc/manifest.js';
import { runStaticChecks } from './qc/checks/static.js';
import { runFrameLogChecks } from './qc/checks/frames.js';
import { runLoudnessChecks } from './qc/checks/loudness.js';
import { buildSurvivalElements, survivalAverages, survivalBars, survivalData, survivalTime } from './survival.js';

const size = { width: 1920, height: 1080, fps: 30 };
const data = { index: 3, total: 230, sec: 84.3, clear: false, history: [22.4, 61, 84.3], maxSec: 240 };
const config = deepMerge(DEFAULTS, { telops: { survival: { enabled: true } }, endcaps: { survival: { enabled: true } } });
const clip = { base: '試験', videoId: '試験', startTime: 0, endTime: 2, duration: 2, data: { survival: data }, meta: {} };
const rect = { x: 10, y: 20, w: 230, h: 240 };
const colors = config.telops.survival.colors;

describe('生存時間', () => {
  it('移動平均は直近 n 回を使い、序盤は部分平均になる', () => {
    assert.deepEqual(survivalAverages([20, 40, 60, 80], 2), [20, 30, 50, 70]);
    assert.deepEqual(survivalAverages([20, 40, 60], 10), [20, 30, 40]);
  });

  it('設定の既定値と上書きを読み、描画不能な設定を拒否する', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'survival-config-'));
    const file = path.join(dir, 'config.json');
    const load = (patch) => {
      fs.writeFileSync(file, JSON.stringify(patch));
      return loadConfig(['--config', file, '--videoId', '試験']);
    };
    try {
      const defaults = load({});
      assert.equal(defaults.telops.survival.enabled, false);
      assert.equal(defaults.endcaps.survival.enabled, false);
      assert.equal(defaults.endcaps.survival.duration, 6);
      assert.equal(defaults.endcaps.survival.movingAverage, 10);
      assert.equal(load({ endcaps: { survival: { movingAverage: 0 } } }).endcaps.survival.movingAverage, 0);
      assert.throws(() => load({ endcaps: { survival: { duration: 0 } } }), /survival.duration/u);
      assert.throws(() => load({ endcaps: { survival: { movingAverage: 1.5 } } }), /survival.movingAverage/u);
      assert.throws(() => load({ telops: { survival: { graph: { w: 0 } } } }), /survival.graph.w/u);
      assert.throws(() => load({ telops: { survival: { pastOpacity: 2 } } }), /survival.pastOpacity/u);
      assert.throws(() => load({ telops: { survival: { colors: { current: '不正' } } } }), /RGB/u);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('m:ss は切り捨て、分は繰り上げる', () => {
    assert.equal(survivalTime(84.3), '1:24');
    assert.equal(survivalTime(225.9), '3:45');
    assert.equal(survivalTime(60), '1:00');
    assert.equal(survivalTime(0), '0:00');
  });

  it('total で横位置を固定し、index まで描き、maxSec で頭打ちにする', () => {
    const bars = survivalBars({ ...data, history: [22.4, 61, 300, 50] }, rect, colors, { pastOpacity: 0.55 });
    assert.equal(bars.length, 2);
    assert.equal(bars[0].color, 'FFFFFF');
    assert.equal(bars[0].opacity, 0.55);
    assert.equal(bars[0].path, 'm 10.12 237.6 l 10.88 237.6 l 10.88 260 l 10.12 260 m 11.12 199 l 11.88 199 l 11.88 260 l 11.12 260 ');
    assert.equal(bars[1].path, 'm 12.12 20 l 12.88 20 l 12.88 260 l 12.12 260 ');
    assert.equal(bars[1].color, 'FF4FA0');
    const first = survivalBars({ ...data, index: 1 }, rect, colors);
    assert.ok(first[0].path.startsWith('m 10.12 237.6'));
    assert.equal(survivalBars({ ...data, clear: true }, rect, colors)[1].color, 'FFD800');
  });

  it('既定は無効、データ無しは何も描かず、クリア文言を切り替える', () => {
    assert.deepEqual(buildSurvivalElements({ clip, config: DEFAULTS, size, duration: 2 }), []);
    assert.deepEqual(buildSurvivalElements({ clip: { data: {} }, config, size, duration: 2 }), []);
    const cleared = { ...clip, data: { survival: { ...data, clear: true } } };
    const elements = buildSurvivalElements({ clip: cleared, config, size, duration: 2 });
    assert.equal(elements[0].text, 'クリア 1:24');
    assert.deepEqual(elementRect(elements[1], size.width, size.height), { x: 38.4, y: 194.4, w: 537.6, h: 97.2 });
    const ass = buildAss(elements, { ...size, font: DEFAULTS.font });
    assert.match(ass, /\\p1/u);
    assert.match(ass, /\\1c&H0000D8FF&/u);
    assert.match(ass, /\\1a&Ha6&/u);
    assert.ok(!buildSurvivalElements({ clip, config: deepMerge(config, { telops: { survival: { panelOpacity: 0 } } }), size, duration: 2 })[1].drawings.some((d) => d.color === '000000'));
  });

  it('最後にデータを持つクリップを選び、clear の無い場合はサブタイトルを短くする', () => {
    const cleared = { ...clip, data: { survival: { ...data, clear: true } } };
    assert.equal(survivalData([clip, cleared, { data: {} }]), cleared.data.survival);
    assert.equal(survivalData([{ data: {} }]), null);
    const plan = (clips, cfg = config) => planCardRender({ kind: 'survival', clips, config: cfg, size, duration: 6 });
    assert.equal(plan([clip]).elements.find((e) => e.name === 'survival-subtitle').text, 'やられ 3 回');
    assert.equal(plan([cleared]).elements.find((e) => e.name === 'survival-subtitle').text, 'やられ 2 回 → 230 回目でクリア（1:24）');
    assert.ok(plan([clip]).elements.some((e) => e.name === 'survival-y-240' && e.text === '4:00'));
    assert.ok(plan([clip]).elements.some((e) => e.name === 'survival-x-230'));
    assert.equal(plan([clip]).elements.at(-1).drawings.at(-1).color, colors.current);
    assert.notEqual(plan([clip], deepMerge(config, { endcaps: { survival: { movingAverage: 0 } } })).elements.at(-1).drawings.at(-1).color, colors.current);
  });

  it('本番と still がカード計画を共有し、SE が有効でも無音を使う', () => {
    assert.deepEqual(parseStillTarget('survival'), { kind: 'survival' });
    const command = buildCardCommand({ kind: 'survival', clips: [clip], assPath: '/tmp/試験.ass', outPath: '/tmp/試験.mp4', config, size, duration: 6 });
    assert.ok(command.includes('anullsrc=r=44100:cl=stereo'));
    assert.ok(command.includes('yuv420p'));
    assert.ok(command.includes('aac'));
    assert.ok(command.includes('30'));
    assert.ok(command.includes('44100'));
    const plan = planCardRender({ kind: 'survival', clips: [clip], config, size, duration: 6 });
    assert.equal(plan.kind, 'survival');
    assert.ok(plan.ass.includes('生存時間'));
  });

  it('データ無しは警告を一行出して本番の挿入を省略する', async () => {
    const warnings = [];
    const warn = console.warn;
    console.warn = (message) => warnings.push(message);
    try {
      assert.equal(await renderSurvivalCard({ clips: [{ data: {} }], config }), null);
    } finally {
      console.warn = warn;
    }
    assert.equal(warnings.length, 1);
    assert.equal(await renderSurvivalCard({ clips: [clip], config: DEFAULTS }), null);
  });

  it('manifest に survival の種類と文字・グラフの矩形を残す', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'survival-test-'));
    try {
      const videoOutPath = path.join(dir, '試験.mp4');
      fs.writeFileSync(videoOutPath, '試験');
      const elements = buildClipElements({ clip, index: 0, total: 1, config, size });
      const manifest = await buildRenderManifest({ videoOutPath, config, clips: [clip], size, totalSec: 8, concatMethod: 'concat-vcopy', renderedSegments: [
        { path: videoOutPath, clip, kind: 'clip', elements, atSec: 0, durationSec: 2 },
        { path: videoOutPath, kind: 'survival', elements: planCardRender({ kind: 'survival', clips: [clip], config, size, duration: 6 }).elements, atSec: 2, durationSec: 6 },
      ] });
      assert.deepEqual(manifest.segments.map((s) => s.kind), ['clip', 'survival']);
      assert.ok(manifest.segments[0].telops.find((e) => e.name === 'survival-text').rect.h > 0);
      assert.deepEqual(manifest.segments[0].telops.find((e) => e.name === 'survival-graph').rect, { x: 38.4, y: 194.4, w: 537.6, h: 97.2 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('survival のフリーズ・無音・音量差は QC の対象外', () => {
    const manifest = { segments: [{ kind: 'clip', base: '本編', atSec: 0, durationSec: 2 }, { kind: 'survival', atSec: 2, durationSec: 6 }] };
    const log = '[freezedetect] lavfi.freezedetect.freeze_start: 2\n[freezedetect] lavfi.freezedetect.freeze_duration: 6\n[freezedetect] lavfi.freezedetect.freeze_end: 8';
    assert.deepEqual(runFrameLogChecks({ scanLog: log, manifest, config }), []);
    const scanLog = '[silencedetect] silence_start: 2\n[silencedetect] silence_end: 8 | silence_duration: 6\n[ebur128] t: 1 M: -23 I: -23 LUFS\n[ebur128] t: 4 M: -10 I: -23 LUFS';
    const results = runLoudnessChecks({ scanLog, manifest, config });
    assert.ok(!results.some((r) => ['silence_in_clip', 'loudness_segment_range'].includes(r.code)));
    const asClips = { segments: manifest.segments.map((s) => ({ ...s, kind: 'clip' })) };
    const included = runLoudnessChecks({ scanLog, manifest: asClips, config });
    assert.ok(included.some((r) => r.code === 'silence_in_clip'));
    assert.ok(included.some((r) => r.code === 'loudness_segment_range'));
    assert.ok(runFrameLogChecks({ scanLog: log, manifest: asClips, config }).some((r) => r.code === 'frames_freeze_in_clip'));
  });

  it('既定位置でカウンター・タイトル帯・セリフと衝突せず、移動したグラフは QC が検出する', () => {
    const preset = JSON.parse(fs.readFileSync(new URL('./config-kirinuki.json', import.meta.url), 'utf8'));
    const cfg = deepMerge(deepMerge(DEFAULTS, preset), { telops: { survival: { enabled: true }, progress: { enabled: true, align: 'top-left', size: 0.045, marginV: 0.075, bar: false } }, endcaps: { survival: { enabled: true } } });
    const errors = (c) => runStaticChecks({ config: c, clips: [clip], size }).filter((r) => /static_telop_(collision|outside|text_outside)/u.test(r.code));
    assert.deepEqual(errors(cfg), []);
    assert.ok(errors(deepMerge(cfg, { telops: { survival: { graph: { y: 0.06 } } } })).some((r) => r.code === 'static_telop_collision'));
    assert.ok(errors(deepMerge(cfg, { telops: { survival: { graph: { x: 0.9 } } } })).some((r) => r.code === 'static_telop_outside'));
  });
});
