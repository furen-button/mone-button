import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildAss, countLines, elementRect, elementTextLineRects, elementTextRect, makeTextElement } from './ass.js';
import { buildClipElements } from './clip.js';
import { DEFAULTS, deepMerge } from './config.js';

const size = { width: 1920, height: 1080, fps: 30 };

function serifOf(config, base) {
  const clip = { base, data: { serif: 'ショーを見せましょう' }, startTime: 0, endTime: 3, meta: {} };
  return buildClipElements({ clip, index: 0, total: 1, config, size, titleOverride: null })
    .find((el) => el.name === 'serif');
}

describe('buildClipElements', () => {
  it('telops.serif.alignOverrides に書いたクリップだけセリフの align を変える', () => {
    const config = deepMerge(DEFAULTS, {
      telops: { serif: { align: 'bottom-center', alignOverrides: { target: 'center' } } },
    });
    const moved = serifOf(config, 'target');
    const other = serifOf(config, 'other');
    assert.equal(moved.align, 'center');
    assert.equal(other.align, 'bottom-center');
    // 矩形（QC・manifest が使う）も上書き後の位置で測る。
    const movedRect = elementTextRect(moved, size.width, size.height);
    const otherRect = elementTextRect(other, size.width, size.height);
    assert.ok(Math.abs(movedRect.y + movedRect.h / 2 - size.height / 2) <= 1);
    assert.ok(otherRect.y > movedRect.y);
    // 設定そのものは書き換えない。
    assert.equal(config.telops.serif.align, 'bottom-center');
  });

  it('クリップ JSON の progress で進行表示の番号を上書きし、false なら出さない', () => {
    const config = deepMerge(DEFAULTS, { telops: { progress: { enabled: true, format: 'やられ {i} 回目（{n}）' } } });
    const progressOf = (progress) => {
      const clip = { base: 'x', data: { serif: '', ...(progress === undefined ? {} : { progress }) }, startTime: 0, endTime: 2, meta: {} };
      return buildClipElements({ clip, index: 4, total: 9, config, size, titleOverride: null })
        .find((el) => el.name === 'progress');
    };
    assert.equal(progressOf(undefined).text, 'やられ 5 回目（9）');
    assert.equal(progressOf({ index: 12, total: 433 }).text, 'やられ 12 回目（433）');
    assert.equal(progressOf({ index: 12 }).text, 'やられ 12 回目（9）');
    // 進行バーも同じ番号で塗る。
    assert.equal(progressOf({ index: 12, total: 433 }).progress.index, 12);
    assert.equal(progressOf({ index: 12, total: 433 }).progress.total, 433);
    assert.equal(progressOf(false), undefined);
    // 番号が不正なら並びの何本目かに戻す。
    assert.equal(progressOf({ index: 0 }).text, 'やられ 5 回目（9）');
  });
});

describe('serifTiming', () => {
  const serif = '{短い|FF0000} 手動\n改行のある長いかたまりを表示します';
  const timing = { source: 'manual', cues: [
    { text: '{短い|FF0000}', start: 0.4, end: 1 },
    { text: '手動\n改行のある長いかたまりを表示します', start: 2, end: 3 },
  ] };
  const clip = { base: 'target', data: { serif, serifTiming: timing }, duration: 4, meta: {} };
  const config = deepMerge(DEFAULTS, { telops: { serif: {
    timing: { enabled: true }, fade: [200, 300], alignOverrides: { target: 'center' },
    outlines: [{ width: 2, color: 'FFFFFF' }],
  } } });
  const elements = (settings = config) => buildClipElements({ clip, index: 0, total: 1, config: settings, size })
    .filter((element) => element.name === 'serif');
  it('同じ大きさ・共通スタイルで、間の fade を切り、保存したendで表示を終える', () => {
    const actual = elements();
    assert.equal(actual.length, 2);
    assert.equal(actual[0].size, actual[1].size);
    assert.deepEqual(actual.map(({ start, end, fade }) => ({ start, end, fade })), [
      { start: 0.4, end: 1, fade: [200, 0] }, { start: 2, end: 3, fade: [0, 300] },
    ]);
    assert.equal(actual[0].align, 'center');
    assert.equal(actual[0].emphasis.spans[0].color, 'FF0000');
    assert.deepEqual(actual[0].outlines, config.telops.serif.outlines);
  });
  it('大きいセリフでも、各かたまりを語の途中で折らない大きさに揃える', () => {
    // config-kirinuki 系の大きさ（211px・ボックス無し）だと 2 つ目のかたまりは 7 字で折れる。折り返しを許す
    // autoShrink の大きさ（2 行が高さに収まる 172px）で揃えると、かたまりが語の途中で 2 行に割れていた。
    const big = deepMerge(config, { telops: { serif: {
      size: 0.195, minSize: 0.06, maxHeight: 0.4, marginH: 0.06, autoShrink: true, box: { enabled: false },
    } } });
    const long = { ...clip, data: { serif: 'あい やっぱ然るべき機関か 手動\n改行', serifTiming: { source: 'manual', cues: [
      { text: 'あい', start: 0, end: 1 }, { text: 'やっぱ然るべき機関か', start: 1, end: 2 },
      { text: '手動\n改行', start: 2, end: 3 },
    ] } } };
    const actual = buildClipElements({ clip: long, index: 0, total: 1, config: big, size })
      .filter((element) => element.name === 'serif');
    assert.equal(actual.length, 3);
    assert.equal(new Set(actual.map((element) => element.size)).size, 1);
    assert.ok(actual[0].size < 211);
    assert.deepEqual(actual.map((element) => countLines(element.text)), [1, 1, 2]);
  });
  it('同じstart/endのかたまりを改行で結合し、結合本文で大きさを揃える', () => {
    const merged = structuredClone(clip);
    merged.data.serifTiming.cues[1].start = 0.4;
    merged.data.serifTiming.cues[1].end = 1;
    const actual = buildClipElements({ clip: merged, index: 0, total: 1, config, size })
      .filter((element) => element.name === 'serif');
    assert.equal(actual.length, 1);
    assert.equal(countLines(actual[0].text), 3);
    assert.deepEqual(actual[0].fade, [200, 300]);
    assert.equal(actual[0].start, 0.4);
    assert.equal(actual[0].end, 1);
    const fitted = makeTextElement({ name: 'serif', text: serif.replace(' 手動', '\n手動'),
      style: config.telops.serif, width: size.width, height: size.height, duration: 4, keepLines: true });
    assert.equal(actual[0].size, fitted.size);
  });
  it('無効・stale・space-lines は全文へ戻る', () => {
    assert.equal(elements(deepMerge(config, { telops: { serif: { timing: { enabled: false } } } })).length, 1);
    assert.equal(elements(deepMerge(config, { telops: { serif: { layout: 'space-lines' } } })).length, 1);
    const stale = structuredClone(clip);
    stale.data.serifTiming.cues[0].text = '変更';
    assert.equal(buildClipElements({ clip: stale, index: 0, total: 1, config, size }).filter((el) => el.name === 'serif').length, 1);
  });
});

describe('セリフの popIn', () => {
  const clip = {
    base: 'pop-in', startTime: 0, endTime: 4, duration: 4, meta: {},
    data: { serif: '短い 長いセリフ' },
  };
  const popTags = '\\fscx40\\fscy40\\t(0,143,\\fscx118\\fscy118)\\t(143,260,\\fscx100\\fscy100)';
  const configOf = (style = {}) => deepMerge(DEFAULTS, { telops: { serif: {
    box: { enabled: false }, popIn: { enabled: true }, ...style,
  } } });
  const serifsOf = (config, source = clip, dimensions = size) => buildClipElements({
    clip: source, index: 0, total: 1, config, size: dimensions,
  }).filter((element) => element.name === 'serif');
  const assOf = (elements, dimensions = size) => buildAss(elements, { ...dimensions, font: 'Hiragino Sans' });
  const dialoguesOf = (ass) => ass.split('\n').filter((line) => line.startsWith('Dialogue:'));
  const rectsOf = (element, dimensions = size) => {
    const copy = structuredClone(element);
    return {
      rect: elementRect(copy, dimensions.width, dimensions.height),
      text: elementTextRect(copy, dimensions.width, dimensions.height),
      lines: elementTextLineRects(copy, dimensions.width, dimensions.height),
    };
  };

  it('wrap の Dialogue を矩形の中心に an5 で置き、QC・manifest の矩形を変えない', () => {
    for (const enabled of [false, true]) {
      const style = { align: 'bottom-right', box: { enabled } };
      const plain = serifsOf(configOf({ ...style, popIn: { enabled: false } }))[0];
      const popped = serifsOf(configOf(style))[0];
      const before = rectsOf(plain);
      assert.deepEqual(rectsOf(popped), before);
      assert.equal(popped.tags, popTags);
      const ass = assOf([popped]);
      const text = dialoguesOf(ass).find((line) => line.includes('短い'));
      assert.ok(text.includes('\\an5'));
      assert.ok(text.includes(popTags));
      const [, x, y] = text.match(/\\pos\(([\d.]+),([\d.]+)\)/u);
      assert.ok(Math.abs(Number(x) - (before.text.x + before.text.w / 2)) <= 1);
      assert.ok(Math.abs(Number(y) - (before.text.y + before.text.h / 2)) <= 1);
      assert.deepEqual(rectsOf(popped), before);
      assert.equal(popped.align, 'bottom-right');
    }
  });

  it('space-lines の各行・二重縁取りへ同じタグを付け、各行の中心で弾ませる', () => {
    const dimensions = { width: 1080, height: 1920 };
    const style = { layout: 'space-lines', align: 'top-left', size: 100, maxHeight: 0.3,
      outlines: [{ width: 2, color: 'FFFFFF' }, { width: 3, color: '000000' }] };
    const plain = serifsOf(configOf({ ...style, popIn: { enabled: false } }), clip, dimensions)[0];
    const popped = serifsOf(configOf(style), clip, dimensions)[0];
    const before = rectsOf(plain, dimensions);
    assert.deepEqual(rectsOf(popped, dimensions), before);
    const dialogues = dialoguesOf(assOf([popped], dimensions));
    assert.equal(dialogues.length, 4);
    for (const [index, text] of popped.text.split('\n').entries()) {
      const line = before.lines[index];
      const layers = dialogues.filter((dialogue) => dialogue.endsWith(text));
      assert.equal(layers.length, 2);
      for (const dialogue of layers) {
        assert.ok(dialogue.includes('\\an5'));
        assert.ok(dialogue.includes(popTags));
        const [, x, y] = dialogue.match(/\\pos\(([\d.]+),([\d.]+)\)/u);
        assert.ok(Math.abs(Number(x) - (line.x + line.w / 2)) <= 1);
        assert.ok(Math.abs(Number(y) - (line.y + line.h / 2)) <= 1);
      }
    }
    assert.deepEqual(rectsOf(popped, dimensions), before);
  });

  it('serifTiming の各 cue の開始から弾み、揺れる cue だけ popIn を付けない', () => {
    const source = { ...clip, data: { ...clip.data, serifTiming: { source: 'manual', cues: [
      { text: '短い', start: 0.4, end: 1.2 }, { text: '長いセリフ', start: 2, end: 3.2 },
    ] } } };
    const config = configOf({ timing: { enabled: true, minShowSec: 0.1 }, shake: { enabled: true } });
    const cues = serifsOf(config, source);
    assert.deepEqual(cues.map(({ start, end, tags }) => ({ start, end, tags })), [
      { start: 0.4, end: 1.2, tags: popTags }, { start: 2, end: 3.2, tags: popTags },
    ]);
    const dialogues = dialoguesOf(assOf(cues));
    assert.equal(dialogues.length, 2);
    assert.ok(dialogues[0].includes(',0:00:00.40,0:00:01.20,'));
    assert.ok(dialogues[1].includes(',0:00:02.00,0:00:03.20,'));
    assert.ok(dialogues.every((line) => line.includes('\\an5') && line.includes(popTags)));
    const mixed = serifsOf(config, { ...source, data: { ...source.data, serifBig: [1] } });
    assert.equal(mixed[0].tags, popTags);
    assert.equal(mixed[1].tags, undefined);
    assert.ok(mixed[1].shake);
    const shaken = dialoguesOf(assOf(mixed)).filter((line) => line.endsWith('長いセリフ'));
    assert.ok(shaken.length > 30);
    assert.ok(shaken.some((line) => line.includes('\\frz') && line.includes('\\alpha&H')));
    assert.ok(shaken.every((line) => !line.includes('\\t(') && !line.includes('\\fscx')));
  });

  it('全文の揺れを優先し、shake が無効なら serifBig にも popIn を付ける', () => {
    const source = { ...clip, data: { ...clip.data, serifBig: true } };
    for (const layout of ['wrap', 'space-lines']) {
      const config = configOf({ layout, shake: { enabled: true } });
      const [shaken] = serifsOf(config, source);
      assert.ok(shaken.shake);
      assert.equal(shaken.tags, undefined);
      assert.equal(shaken.popIn, undefined);
      assert.ok(!assOf([shaken]).includes('\\t('));
      const [popped] = serifsOf(deepMerge(config, { telops: { serif: { shake: { enabled: false } } } }), source);
      assert.equal(popped.tags, popTags);
    }
  });

  it('倍率を百分率に丸め、設定した長さで等倍へ戻す', () => {
    const [popped] = serifsOf(configOf({ popIn: { enabled: true, from: 0.456, peak: 1.234, ms: 301 } }));
    assert.equal(popped.tags, '\\fscx46\\fscy46\\t(0,166,\\fscx123\\fscy123)\\t(166,301,\\fscx100\\fscy100)');
  });

  it('既定の無効時は、設定の追加前と ASS がバイト単位で一致する', () => {
    for (const layout of ['wrap', 'space-lines']) {
      const config = configOf({ layout, popIn: { enabled: false } });
      const legacy = structuredClone(config);
      delete legacy.telops.serif.popIn;
      const actual = serifsOf(config);
      assert.equal(actual[0].tags, undefined);
      assert.equal(assOf(actual), assOf(serifsOf(legacy)));
    }
  });
});
