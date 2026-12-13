import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCharacters, estimateSerifTiming, regionsFromRms, normalizeReading, assignRegions, speechRegions, whisperTokens } from './serif-align.js';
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

test('時刻はwhisperではなくRMS区間を使い、発話の終わり＋0.2秒で消す', async () => {
  const result = await estimate();
  assert.equal(result.method, 'speech');
  assert.equal(result.confidence, 1);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.4, 1.4], [2.2, 3.7]]);
  assert.equal(validateSerifTiming('あい うえ', result, 4), true);
  const delayed = await estimate({ tokens: [{ text: 'あい', start: 1, end: 1.5 }, { text: 'うえ', start: 2.5, end: 3.4 }] });
  assert.deepEqual(delayed.cues, result.cues);
});

test('0.3秒未満の表示の空きはつなぎ、最後も短い空きだけつなぐ', async () => {
  const result = await estimate({ regions: [{ start: 0.4, end: 1.8 }, { start: 2.2, end: 3.7 }] });
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.4, 2.2], [2.2, 4]]);
});

test('濁点・半濁点・小書きを同一視する', async () => {
  assert.equal(normalizeReading('ぴゃっ'), 'ひやつ');
  const result = await estimate({ serif: 'びゃ づぇ', tokens: [{ text: 'ひや', start: 0.5, end: 1 }, { text: 'つえ', start: 2, end: 3 }] });
  assert.equal(result.confidence, 1);
});

test('対応率0.3未満なら発話時間を按分し、無音なら推定を失敗させる', async () => {
  const result = await estimate({ tokens: [{ text: 'かきくけ', start: 0, end: 4 }],
    regions: [{ start: 0.2, end: 1.2 }, { start: 2, end: 3 }] });
  assert.equal(result.method, 'proportional');
  assert.equal(result.confidence, 0);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.2, 1.4], [2, 3.2]]);
  // 表示長 0 にするとテロップが黙って消えるので、データを書かずに全文表示へ戻す。
  await assert.rejects(estimate({ tokens: [], regions: [] }), /発話区間が見つかりません/u);
  await assert.rejects(estimate({ duration: 0 }), /duration/u);
});

test('confidenceが0.3ちょうどならspeech、それより下ならproportional', async () => {
  const options = { serif: 'あいうえお かきくけこ', tokens: [{ text: 'あいう', start: 0.5, end: 1 }] };
  assert.equal((await estimate(options)).method, 'speech');
  assert.equal((await estimate({ ...options, tokens: [{ text: 'あい', start: 0.5, end: 1 }] })).method, 'proportional');
});

test('短いクリップは結合し、秒の丸めでもdurationを超えない', async () => {
  const duration = 0.1234567;
  const result = await estimate({ duration, regions: [{ start: 0, end: duration }],
    tokens: [{ text: 'あいうえ', start: 0, end: duration }] });
  assert.equal(validateSerifTiming('あい うえ', result, duration), true);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0, duration], [0, duration]]);
});

test('台本外発話を区別し、その間は表示しない', async () => {
  const result = await estimate({ duration: 8, tokens: [
    { text: 'あい', start: 0, end: 1 }, { text: 'かきくけ', start: 2, end: 4 }, { text: 'うえ', start: 5, end: 6 },
  ], regions: [{ start: 0, end: 1 }, { start: 2, end: 4 }, { start: 5, end: 6 }] });
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0, 1.2], [5, 6.2]]);
  assert.deepEqual(result.diagnostics.others, [{ start: 2, end: 4, text: 'かきくけ' }]);
});

test('未対応のかたまりの位置にある文字列は聞き違いとして割り当てる', async () => {
  const result = await estimate({ serif: 'あい おさ うえ', duration: 8, tokens: [
    { text: 'あい', start: 0, end: 1 }, { text: 'かきくけ', start: 2, end: 4 }, { text: 'うえ', start: 5, end: 6 },
  ], regions: [{ start: 0, end: 1 }, { start: 2, end: 4 }, { start: 5, end: 6 }] });
  assert.equal(result.diagnostics.others.length, 0);
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0, 1.2], [2, 4.2], [5, 6.2]]);
});

test('話していないかたまりは次と、短い表示は間が近い隣と一緒にする', async () => {
  const result = await estimate({ serif: 'おさ あい うえ' });
  assert.deepEqual(result.diagnostics.unspoken, ['おさ']);
  assert.equal(result.cues[0].start, result.cues[1].start);
  assert.equal(result.cues[0].end, result.cues[1].end);
  const short = await estimate({ regions: [{ start: 0.5, end: 0.7 }, { start: 2, end: 3 }] });
  assert.equal(short.cues[0].start, short.cues[1].start);
  assert.equal(short.cues[0].end, short.cues[1].end);
});

test('繰り返し幻覚は聞き違いにも台本外にも使わず、別の台本外発話は保持する', async () => {
  const result = await estimate({ serif: 'あい おさ うえ', duration: 10, tokens: [
    { text: 'かきくけ', start: 0, end: 1 }, { text: 'あい', start: 2, end: 3 },
    { text: 'すごす'.repeat(8), start: 4, end: 5 }, { text: 'うえ', start: 6, end: 7 },
  ], regions: [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }, { start: 6, end: 7 }] });
  assert.equal(result.diagnostics.warnings.length, 1);
  assert.equal(result.diagnostics.others.length, 1);
  assert.deepEqual(result.diagnostics.unspoken, ['おさ']);
  assert.equal(result.cues[1].start, result.cues[2].start);
});

test('単調DPは逆順の時刻でも区間の順序を保つ', () => {
  const result = assignRegions([3, 0, 3], [{ start: 0, end: 1 }, { start: 2, end: 4 }]);
  assert.ok(result.every((region, i) => !i || region >= result[i - 1]));
  assert.deepEqual(regionsFromRms([-40, -40, -40, -40]), [{ start: 0, end: 0.08 }]);
  assert.deepEqual(regionsFromRms([-40, -40, -40]), []);
});

test('RMS は20msごとの発話区間を検出し、短い無音を結合する', () => {
  const samples = new Float64Array(16000);
  samples.fill(0.1, 3200, 6400);
  samples.fill(0.1, 7200, 9600);
  assert.deepEqual(speechRegions(samples), [{ start: 0.2, end: 0.6 }]);
  assert.deepEqual(speechRegions(new Float64Array(1600)), []);
});

test('短い未対応文字は次の先頭、末尾なら前の終わりへ含める', async () => {
  const result = await estimate({ duration: 8, tokens: [
    { text: 'かあい', start: 1, end: 2 }, { text: 'くうえけ', start: 4, end: 5 },
  ], regions: [{ start: 1, end: 2 }, { start: 4, end: 5 }] });
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[1, 2.2], [4, 5.2]]);
  assert.deepEqual(result.diagnostics.others, []);
});

test('whisper full JSON と RIFF の音声チャンクを読む', () => {
  assert.deepEqual(whisperTokens({ transcription: [{ tokens: [
    { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
    { text: 'あ', offsets: { from: 500, to: 700 } }, { text: 'い' },
    // to が from より前のトークンも捨てない（語が抜けると突き合わせが外れる）。終わりを始まりに揃える。
    { text: 'う', offsets: { from: 4200, to: 3220 } },
  ] }] }), [{ text: 'あ', start: 0.5, end: 0.7 }, { text: 'う', start: 4.2, end: 4.2 }]);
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

test('かたまりの対応が遠く離れて散らばったら、いちばん多い固まりだけを使う', async () => {
  // 「あいうえ」を言ったあと台本外で「かきくけこさしすせそ…うえ」と続く。DP の逆走は後ろの「うえ」へ対応しうる。
  const result = await estimate({ serif: 'たち あいうえ', duration: 10,
    tokens: [{ text: 'たち', start: 0.2, end: 0.6 }, { text: 'あいうえ', start: 1, end: 2 },
      { text: 'かきくけこさしすせそうえ', start: 3, end: 9 }],
    regions: [{ start: 0.2, end: 0.8 }, { start: 1, end: 2 }, { start: 3, end: 9 }] });
  // 2 つ目のかたまりは 1〜2 秒の発話だけで、3 秒からの台本外の発話の間は出さない。
  assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.2, 1], [1, 2.2]]);
});

test('最初のかたまりの前の同じ言葉の繰り返しは、台本外にせず最初のかたまりに含める', async () => {
  // セリフは「てんさい」×2 だが 3 回言った。1 回目（でーさい）は聞き違いを含む繰り返し。
  const result = await estimate({ serif: 'てんさいてんさい つぎ', duration: 6,
    tokens: [{ text: 'でーさい', start: 0, end: 1 }, { text: 'てんさいてんさい', start: 1, end: 3 },
      { text: 'つぎ', start: 4, end: 5 }],
    regions: [{ start: 0, end: 3 }, { start: 4, end: 5 }] });
  assert.equal(result.cues[0].start, 0);
});

test('toRubyTokens があればトークンをつないだ文を形態素で読み、形態素の位置の時刻を使う', async () => {
  // 「機」「関」に割れたトークンを単独で読むと「き」「せき」になる。つないで読めば「きかん」。
  const single = { 機: 'き', 関: 'せき', 機関: 'きかん' };
  const ruby = async (text) => single[text] ?? text.replace(/[、！\s]/gu, '');
  const rubyTokens = async (text) => (text === '機関あい'
    ? [{ surface: '機関', position: 0, reading: 'きかん' }, { surface: 'あい', position: 2, reading: 'あい' }]
    : [...text].map((surface, position) => ({ surface, position, reading: surface })));
  const base = { serif: 'きかん あい', duration: 4, toRuby: ruby,
    tokens: [{ text: '機', start: 0.4, end: 0.6 }, { text: '関', start: 0.6, end: 1 }, { text: 'あい', start: 2.2, end: 3 }],
    regions: [{ start: 0.4, end: 1.2 }, { start: 2.2, end: 3.5 }] };
  assert.equal((await estimateSerifTiming(base)).confidence < 1, true);
  const joined = await estimateSerifTiming({ ...base, toRubyTokens: rubyTokens });
  assert.equal(joined.confidence, 1);
  assert.deepEqual(joined.cues.map(({ start, end }) => [start, end]), [[0.4, 1.4], [2.2, 3.7]]);
});

test('アフィンギャップの突き合わせは、続けて言った所を遠くの同じ字より優先する', () => {
  // 「え？私消される？」（えししょうされる）を言った後に台本外の「…このはなしやめようか」が続く。
  // 線形の編集距離では「しょう」を遠くの「し…よう」へ対応させても費用が同じで、逆走が後ろを選んでいた。
  // upe1j6b5YGQ-003450 の実際の読み（whisper は「え? / お知識される? / うん / …」）。「される」は 26〜28 字目。
  const expected = normalizeReading('きのこのしんじつをしってしまったからにはもうえししょうされる');
  const actual = normalizeReading('きのこのしんじつをしってしまったからにはもうえおちしきされるうんうんもうみんなきづかないほうがいいこともあるもんねこのはなしやめようかいいのいいの');
  const affine = Math.max(...alignCharacters(expected, actual, {}).values());
  assert.ok(affine <= 29, `対応した最後の文字 ${affine} が「される」の後ろまで飛んでいる`);
  assert.ok(Math.max(...alignCharacters(expected, actual).values()) > 29);
});
