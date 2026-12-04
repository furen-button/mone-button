import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCharacters, estimateSerifTiming, snapFirstToSpeech, snapToSpeech, speechRegions, whisperTokens } from './serif-align.js';
import { shouldEstimate, wavSamples } from './serif-timing.js';
import { validateSerifTiming } from './serif-chunks.js';

const toRuby = async (text) => text.replace(/[、！\s]/gu, '');
const estimate = (options) => estimateSerifTiming({ serif: 'あい うえ', duration: 4,
  tokens: [{ text: 'あい', start: 0.6, end: 1 }, { text: 'うえ', start: 2, end: 3 }],
  regions: [{ start: 0.4, end: 1.2 }, { start: 2.2, end: 3.5 }], toRuby, ...options });

test('DP は挿入・削除・置換を越えて一致した文字の位置を返す', () => {
  assert.deepEqual([...alignCharacters('あいうえ', 'あかうえお')].sort(), [[0, 0], [2, 2], [3, 3]]);
  assert.equal(alignCharacters('', '').size, 0);
});

test('トークン内按分と発話先頭への寄せ、発話の終端を保存する', async () => {
  const result = await estimate();
  assert.equal(result.method, 'align');
  assert.equal(result.confidence, 1);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.4, 1], [2.2, 3]]);
  assert.equal(validateSerifTiming('あい うえ', result, 4), true);
  const divided = await estimate({ tokens: [{ text: 'あいうえ', start: 1, end: 3 }], regions: [] });
  assert.deepEqual(divided.cues.map(({ start, end }) => [start, end]), [[1, 2], [2, 3]]);
  assert.equal(snapToSpeech(1, [{ start: 1.9 }]), 1);
  assert.equal(snapToSpeech(1, [{ start: 1.7 }]), 1.7);
  assert.equal(snapToSpeech(1, [{ start: 0.66 }, { start: 1.1 }]), 1.1);
  // 前のかたまりの発話の始まり（after より前）は、近くても候補にしない。
  assert.equal(snapToSpeech(15.71, [{ start: 15.1 }, { start: 16.4 }], { after: 15.4 }), 16.4);
});

test('最初のかたまりは発話区間の途中なら区間の始まりへ戻し、遠ければ通常の寄せにする', () => {
  // 「天才！」×5 を DP が 2 回目以降へ寄せて 1.12 秒になった例。区間 0.02〜1.5 の始まりへ戻す。
  assert.equal(snapFirstToSpeech(1.12, [{ start: 0.02, end: 1.5 }, { start: 1.64, end: 2.32 }]), 0.02);
  // 前の区間の始まりが 1.2 秒より遠ければ戻さず、±0.8 秒の通常の寄せも届かなければそのまま。
  assert.equal(snapFirstToSpeech(2, [{ start: 0.3, end: 2.1 }, { start: 2.92, end: 3.7 }]), 2);
  assert.equal(snapFirstToSpeech(0.5, [{ start: 0.9, end: 2 }]), 0.9);
});

test('対応率 0.5 未満なら発話区間の合計長を按分する（無音を除く）', async () => {
  const result = await estimate({ tokens: [{ text: 'かきくけ', start: 0, end: 4 }],
    regions: [{ start: 0.2, end: 1.2 }, { start: 2, end: 3 }] });
  assert.equal(result.method, 'proportional');
  assert.equal(result.confidence, 0);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.2, 1.2], [2, 3]]);
  assert.equal((await estimate({ tokens: [], regions: [] })).method, 'proportional');
  assert.equal((await estimate({ tokens: [{ text: 'あい', start: 0, end: 1 }] })).method, 'align');
});

test('開始を minCueSec 間隔・クリップ範囲に収め、不可能な長さはエラー', async () => {
  const result = await estimate({ tokens: [{ text: 'あいうえ', start: 3.8, end: 4.2 }] });
  assert.ok(result.cues[1].start - result.cues[0].start >= 0.3 - 1e-9);
  assert.equal(result.cues[1].start, 3.9);
  await assert.rejects(estimate({ duration: 0.3 }), /minCueSec/u);
});

test('RMS は20msごとの発話区間を検出し、短い無音を結合する', () => {
  const samples = new Float64Array(16000);
  samples.fill(0.1, 3200, 6400);
  samples.fill(0.1, 7200, 9600);
  assert.deepEqual(speechRegions(samples), [{ start: 0.2, end: 0.6 }]);
  assert.deepEqual(speechRegions(new Float64Array(1600)), []);
});

test('whisper full JSON と RIFF の音声チャンクを読む', () => {
  assert.deepEqual(whisperTokens({ transcription: [{ tokens: [
    { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
    { text: 'あ', offsets: { from: 500, to: 700 } }, { text: 'い' },
  ] }] }), [{ text: 'あ', start: 0.5, end: 0.7 }]);
  const buffer = Buffer.alloc(36);
  buffer.write('RIFF', 0);
  buffer.write('WAVE', 8);
  buffer.write('JUNK', 12);
  buffer.writeUInt32LE(4, 16);
  buffer.write('data', 20);
  buffer.write('data', 24);
  buffer.writeUInt32LE(4, 28);
  buffer.writeInt16LE(16384, 32);
  buffer.writeInt16LE(-16384, 34);
  assert.deepEqual([...wavSamples(buffer)], [0.5, -0.5]);
});

test('manual は force でも保護し、有効 auto はスキップ、古い auto は再推定', async () => {
  const timing = await estimate();
  const clip = { data: { serif: 'あい うえ', serifTiming: timing } };
  assert.equal(shouldEstimate(clip, 4), false);
  assert.equal(shouldEstimate(clip, 4, true), true);
  clip.data.serif = 'あい おか';
  assert.equal(shouldEstimate(clip, 4), true);
  clip.data.serifTiming.source = 'manual';
  assert.equal(shouldEstimate(clip, 4, true), false);
});
