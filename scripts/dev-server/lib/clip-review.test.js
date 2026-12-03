import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACKNOWLEDGEABLE_KINDS,
  ISSUE_KINDS,
  MAX_RUN_UNITS,
  countHalfwidthPunctuation,
  findInvalidRubyChars,
  findLongSerifRuns,
  isUntrimmedImportWindow,
  normalizeAutoEdit,
  autoEditValidationError,
  normalizeReview,
  reviewClip,
  splitSerifTokens,
  summarizeReviews,
  toFullwidthPunctuation,
} from './clip-review.js';

function clip(overrides = {}) {
  return {
    videoId: 'abc_123',
    serif: 'てすと',
    ruby: 'てすと',
    categories: ['テスト'],
    clipUrl: 'https://youtube.com/watch?v=abc_123&t=100s',
    memo: '',
    trimming: { startTime: 100, endTime: 104, duration: 4 },
    videoFile: { metadata: { title: 'test' } },
    ...overrides,
  };
}

function importWindow(overrides = {}) {
  return clip({
    serif: 'ｲｷﾞｬｰﾘ！',
    ruby: 'ｲｷﾞｬｰﾘ！',
    trimming: { startTime: 114, endTime: 144, duration: 30 },
    ...overrides,
  });
}

describe('findInvalidRubyChars', () => {
  it('ひらがな・長音・数字・英字だけなら空', () => {
    assert.deepEqual(findInvalidRubyChars(''), []);
    assert.deepEqual(findInvalidRubyChars('あいうえおゔゝゞー'), []);
    assert.deepEqual(findInvalidRubyChars('DVさむらい'), []);
    assert.deepEqual(findInvalidRubyChars('1000ねんいじょう'), []);
    assert.deepEqual(findInvalidRubyChars('１２のぽかん'), []);
  });

  it('半角カナ・カタカナ・漢字・記号を重複なく列挙する', () => {
    assert.deepEqual(findInvalidRubyChars('ｲｷﾞｬｰﾘ！'), ['ｲ', 'ｷ', 'ﾞ', 'ｬ', 'ｰ', 'ﾘ', '！']);
    assert.deepEqual(findInvalidRubyChars('イギャーリ'), ['イ', 'ギ', 'ャ', 'リ']);
    assert.deepEqual(findInvalidRubyChars('あさから梢桃音'), ['梢', '桃', '音']);
    assert.deepEqual(findInvalidRubyChars('わたし？いま？'), ['？']);
    assert.deepEqual(findInvalidRubyChars('さん っ！'), [' ', '！']);
  });
});

describe('findLongSerifRuns', () => {
  it(`半角スペース無しで ${MAX_RUN_UNITS} 字を超える区間だけを返す`, () => {
    assert.deepEqual(findLongSerifRuns('あ'.repeat(MAX_RUN_UNITS)), []);
    assert.deepEqual(findLongSerifRuns('あ'.repeat(MAX_RUN_UNITS + 1)), [
      { text: 'あ'.repeat(MAX_RUN_UNITS + 1), units: MAX_RUN_UNITS + 1 },
    ]);
    assert.deepEqual(findLongSerifRuns(`${'あ'.repeat(10)} ${'い'.repeat(10)}`), []);
  });

  it('改行で区切り、半角は 0.5 字、強調記法と絵文字は数えない', () => {
    assert.deepEqual(findLongSerifRuns(`${'あ'.repeat(10)}\n${'い'.repeat(10)}`), []);
    assert.deepEqual(findLongSerifRuns('a'.repeat(30)), []);
    assert.deepEqual(findLongSerifRuns('a'.repeat(31)).map((run) => run.units), [15.5]);
    assert.deepEqual(findLongSerifRuns(`{${'あ'.repeat(8)}|FF0000}${'い'.repeat(7)}`), []);
    assert.deepEqual(findLongSerifRuns(`${'あ'.repeat(15)}🍄🌟`), []);
    assert.deepEqual(splitSerifTokens('あい うえ\nおか'), ['あい', ' ', 'うえ', '\n', 'おか']);
  });
});

describe('半角の ! ?', () => {
  it('数えて全角 ！ ？ に置き換える。ほかの文字・改行・強調記法は変えない', () => {
    assert.equal(countHalfwidthPunctuation('ｲｷﾞｬｰﾘ!!'), 2);
    assert.equal(countHalfwidthPunctuation('なに?！？'), 1);
    assert.equal(countHalfwidthPunctuation('あいさつ'), 0);
    assert.equal(toFullwidthPunctuation('ｲｷﾞｬｰﾘ!!'), 'ｲｷﾞｬｰﾘ！！');
    assert.equal(toFullwidthPunctuation('{ほんと|FF0000}?\nうん!'), '{ほんと|FF0000}？\nうん！');
    assert.equal(toFullwidthPunctuation('ABC 123'), 'ABC 123');
  });
});

describe('isUntrimmedImportWindow', () => {
  it('original が無く長さが 30 秒のときだけ true', () => {
    assert.equal(isUntrimmedImportWindow(importWindow()), true);
    assert.equal(isUntrimmedImportWindow(importWindow({ trimming: { startTime: 0, endTime: 30.03, duration: 30.03 } })), true);
    assert.equal(isUntrimmedImportWindow(importWindow({ trimming: { startTime: 0, endTime: 29.9, duration: 29.9 } })), false);
    assert.equal(isUntrimmedImportWindow(clip()), false);
    assert.equal(isUntrimmedImportWindow(importWindow({
      trimming: { startTime: 114.5, endTime: 144.5, duration: 30, original: { startTime: 114, endTime: 144, duration: 30 } },
    })), false);
  });

  it('壊れたデータでは false', () => {
    assert.equal(isUntrimmedImportWindow(null), false);
    assert.equal(isUntrimmedImportWindow({}), false);
    assert.equal(isUntrimmedImportWindow({ trimming: { duration: 'thirty' } }), false);
  });
});

describe('normalizeReview', () => {
  it('object 以外・空・未知のキーは undefined', () => {
    assert.equal(normalizeReview(undefined, clip()), undefined);
    assert.equal(normalizeReview('yes', clip()), undefined);
    assert.equal(normalizeReview({}, clip()), undefined);
    assert.equal(normalizeReview({ categories: true, trim: 'yes' }, clip()), undefined);
  });

  it('trim は切っていない間だけ残す', () => {
    assert.deepEqual(normalizeReview({ trim: true }, importWindow()), { trim: true });
    assert.equal(normalizeReview({ trim: true }, clip()), undefined);
  });

  it('ruby / serif は今の値と同じときだけ残す', () => {
    const data = importWindow();
    assert.deepEqual(normalizeReview({ ruby: 'ｲｷﾞｬｰﾘ！', serif: 'ｲｷﾞｬｰﾘ！' }, data), { ruby: 'ｲｷﾞｬｰﾘ！', serif: 'ｲｷﾞｬｰﾘ！' });
    assert.deepEqual(normalizeReview({ ruby: 'ｲｷﾞｬｰﾘ！', serif: 'ちがう' }, data), { ruby: 'ｲｷﾞｬｰﾘ！' });
    assert.equal(normalizeReview({ ruby: 'いぎゃーり' }, data), undefined);
  });
});

describe('reviewClip', () => {
  it('未 DL・未カット・ルビ不正を表示順で返す', () => {
    const result = reviewClip(importWindow(), { hasVideo: false });
    assert.deepEqual(result.issues.map((issue) => issue.kind), ['video', 'trim', 'ruby']);
    assert.deepEqual(result.acknowledged, []);
    assert.match(result.issues[0].message, /npm run download/u);
    assert.match(result.issues[1].message, /30 秒/u);
    assert.match(result.issues[2].message, /ｲ ｷ ﾞ ｬ ｰ ﾘ ！/u);
  });

  it('動画の有無が未確認なら video を出さず、問題が無ければ空', () => {
    assert.deepEqual(reviewClip(importWindow()).issues.map((issue) => issue.kind), ['trim', 'ruby']);
    assert.deepEqual(reviewClip(clip(), { hasVideo: true }), { issues: [], acknowledged: [] });
  });

  it('ruby が空・serif の長い区間も要対応', () => {
    assert.deepEqual(reviewClip(clip({ ruby: '' })).issues.map((issue) => issue.kind), ['ruby']);
    const long = reviewClip(clip({ serif: 'およめさんにしてくださいおよめさんにしてください' }));
    assert.deepEqual(long.issues.map((issue) => issue.kind), ['serif']);
    assert.match(long.issues[0].message, /24 字/u);
  });

  it('review で確認済みの種類は issues から外れ acknowledged に入る', () => {
    const data = importWindow({ review: { trim: true, ruby: 'ｲｷﾞｬｰﾘ！' } });
    const result = reviewClip(data, { hasVideo: true });
    assert.deepEqual(result.issues, []);
    assert.deepEqual(result.acknowledged, ['trim', 'ruby']);
  });

  it('確認したときと値が違えば確認は効かない', () => {
    const data = importWindow({ ruby: 'ｲｷﾞｬｰﾘ', review: { ruby: 'ｲｷﾞｬｰﾘ！' } });
    assert.deepEqual(reviewClip(data, { hasVideo: true }).issues.map((issue) => issue.kind), ['trim', 'ruby']);
  });

  it('種類の定義が揃っている', () => {
    assert.deepEqual([...ISSUE_KINDS], ['video', 'auto', 'trim', 'ruby', 'serif']);
    assert.deepEqual([...ACKNOWLEDGEABLE_KINDS], ['trim', 'ruby', 'serif']);
  });
});

describe('summarizeReviews', () => {
  it('要対応のあるクリップ数と種類ごとの件数を数える', () => {
    const summary = summarizeReviews([
      reviewClip(importWindow(), { hasVideo: false }),
      reviewClip(importWindow(), { hasVideo: true }),
      reviewClip(clip(), { hasVideo: true }),
    ]);
    assert.deepEqual(summary, { total: 2, counts: { video: 1, auto: 0, trim: 2, ruby: 2, serif: 0 } });
  });
});

function autoEdit(overrides = {}) {
  return { by: 'claude', at: '2026-11-28T10:00:00+09:00', changes: ['trim', 'serif', 'ruby'], ...overrides };
}

describe('normalizeAutoEdit', () => {
  it('必須項目を検証し、変更項目の重複と全階層の未知キーを落とす（元の値は変えない）', () => {
    const value = autoEdit({
      changes: ['trim', 'serif', 'trim', 'categories'],
      unknown: true,
      before: {
        serif: '', ruby: 'まえ', categories: ['テスト'], unknown: true,
        trimming: { startTime: 100, endTime: 130, duration: 30, original: {} },
      },
      transcript: '判断材料', note: 'カテゴリに関するメモ',
    });
    const original = structuredClone(value);
    assert.deepEqual(normalizeAutoEdit(value), {
      by: value.by, at: value.at, changes: ['trim', 'serif', 'categories'],
      before: {
        serif: '', ruby: 'まえ', categories: ['テスト'],
        trimming: { startTime: 100, endTime: 130, duration: 30 },
      },
      transcript: '判断材料', note: 'カテゴリに関するメモ',
    });
    assert.deepEqual(value, original);
    assert.deepEqual(normalizeAutoEdit(autoEdit()), autoEdit());
  });

  it('長さの上限と空の任意文字列・before を受け入れる', () => {
    const value = autoEdit({ by: 'a'.repeat(40), transcript: 'あ'.repeat(2000), note: 'い'.repeat(1000), before: {} });
    assert.deepEqual(normalizeAutoEdit(value), value);
    assert.deepEqual(normalizeAutoEdit(autoEdit({ transcript: '', note: '' })), autoEdit({ transcript: '', note: '' }));
  });

  it('不正な必須・任意項目は undefined にし、理由を返す', () => {
    const invalid = [
      undefined, null, [], 'claude', new Date(), {},
      ...['', 'a'.repeat(41), 1, null].map((by) => autoEdit({ by })),
      ...['invalid', '2026-99-99T00:00:00Z', 'November 28, 2026', 1, null].map((at) => autoEdit({ at })),
      ...[[], ['unknown'], ['trim', 'unknown'], [['trim']], 'trim', null].map((changes) => autoEdit({ changes })),
      autoEdit({ transcript: 'あ'.repeat(2001) }), autoEdit({ note: 'あ'.repeat(1001) }),
      autoEdit({ transcript: 1 }), autoEdit({ note: null }),
      ...[null, [], { serif: 1 }, { ruby: false }, { categories: 'カテゴリ' }, { categories: [1] },
        { trimming: null }, { trimming: {} }, { trimming: { startTime: 0, endTime: 1, duration: '1' } },
        { trimming: { startTime: NaN, endTime: 1, duration: 1 } },
        { trimming: { startTime: 0, endTime: Infinity, duration: 1 } },
      ].map((before) => autoEdit({ before })),
    ];
    for (const value of invalid) {
      assert.equal(normalizeAutoEdit(value), undefined, JSON.stringify(value));
      assert.equal(typeof autoEditValidationError(value), 'string');
    }
  });
});

describe('AI 修正のレビュー', () => {
  it('auto は video の次で、ほかの判定は独立に行う', () => {
    const result = reviewClip(importWindow({ autoEdit: autoEdit() }), { hasVideo: false });
    assert.deepEqual(result.issues.map((issue) => issue.kind), ['video', 'auto', 'trim', 'ruby']);
    assert.match(result.issues[1].message, /変更: 範囲・serif・ruby/u);
    assert.match(reviewClip(clip({ autoEdit: autoEdit({ changes: ['categories'] }) })).issues[0].message, /カテゴリ/u);
  });

  it('plain object の印だけを拾い、review.auto では確認済みにしない', () => {
    for (const value of [autoEdit(), {}, { changes: [null, 'trim', 'trim', {}] }]) {
      const result = reviewClip(clip({ autoEdit: value, review: { auto: true } }));
      assert.deepEqual(result.issues.map((issue) => issue.kind), ['auto']);
      assert.deepEqual(result.acknowledged, []);
    }
    for (const value of [undefined, null, [], 'claude', true, new Date()]) {
      assert.deepEqual(reviewClip(clip({ autoEdit: value })).issues, []);
    }
    assert.deepEqual(reviewClip(clip()).issues, []);
  });

  it('auto の件数を数え、複数種類があっても total を重複させない', () => {
    assert.deepEqual(summarizeReviews([
      reviewClip(importWindow({ autoEdit: autoEdit() }), { hasVideo: false }),
      reviewClip(clip({ autoEdit: autoEdit() })),
      reviewClip(clip()),
    ]), { total: 2, counts: { video: 1, auto: 2, trim: 1, ruby: 1, serif: 0 } });
  });
});
