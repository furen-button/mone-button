import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TrimValidationError, createExcerptPlan, createExtendPlan, createTrimPlan } from './trim.js';

function clip(overrides = {}) {
  return {
    videoId: 'abc_123',
    serif: 'テスト',
    ruby: 'てすと',
    categories: ['テスト'],
    clipUrl: 'https://youtube.com/watch?v=abc_123&t=100s',
    memo: '',
    trimming: {
      startTime: 100,
      endTime: 104,
      duration: 4,
    },
    videoFile: { metadata: { title: 'test' } },
    ...overrides,
  };
}

describe('createTrimPlan', () => {
  it('updates trimming and rewrites clipUrl while preserving the original range once', () => {
    const current = clip();
    const plan = createTrimPlan({
      fileBaseName: '2024-01-01-abc_123-000100-000104',
      keepStart: 0.25,
      keepEnd: 3.5,
    }, current, 4);

    assert.equal(plan.noop, false);
    assert.equal(plan.updated.trimming.startTime, 100.25);
    assert.equal(plan.updated.trimming.endTime, 103.5);
    assert.equal(plan.updated.trimming.duration, 3.25);
    assert.deepEqual(plan.updated.trimming.original, {
      startTime: 100,
      endTime: 104,
      duration: 4,
    });
    assert.equal(plan.updated.clipUrl, 'https://youtube.com/watch?v=abc_123&t=100s');
    assert.deepEqual(current.trimming, {
      startTime: 100,
      endTime: 104,
      duration: 4,
    });
  });

  it('keeps an existing original value on later trims', () => {
    const current = clip({
      clipUrl: 'https://youtube.com/watch?v=abc_123',
      trimming: {
        startTime: 100.25,
        endTime: 103.5,
        duration: 3.25,
        original: {
          startTime: 100,
          endTime: 104,
          duration: 4,
        },
      },
    });
    const plan = createTrimPlan({
      fileBaseName: '2024-01-01-abc_123-000100-000104',
      keepStart: 0.5,
      keepEnd: 3,
    }, current, 3.25);

    assert.deepEqual(plan.updated.trimming.original, {
      startTime: 100,
      endTime: 104,
      duration: 4,
    });
    assert.equal(plan.updated.trimming.startTime, 100.75);
    assert.equal(plan.updated.clipUrl, 'https://youtube.com/watch?v=abc_123&t=100s');
  });

  it('marks tiny edge changes as no-op', () => {
    const current = clip();
    const plan = createTrimPlan({
      fileBaseName: '2024-01-01-abc_123-000100-000104',
      keepStart: 0.009,
      keepEnd: 3.995,
    }, current, 4);

    assert.equal(plan.noop, true);
    assert.equal(plan.updated, current);
  });

  it('rejects invalid clip names', () => {
    assert.throws(
      () => createTrimPlan({
        fileBaseName: '../escape',
        keepStart: 0,
        keepEnd: 1,
      }, clip(), 4),
      (error) => error instanceof TrimValidationError
        && error.status === 400
        && /fileBaseName/u.test(error.message),
    );
  });

  it('rejects ranges outside the source duration', () => {
    assert.throws(
      () => createTrimPlan({
        fileBaseName: 'clip_01-a',
        keepStart: 0,
        keepEnd: 4.001,
      }, clip(), 4),
      /outside source duration/u,
    );
  });

  it('rejects too-short selections', () => {
    assert.throws(
      () => createTrimPlan({
        fileBaseName: 'clip_01-a',
        keepStart: 1,
        keepEnd: 1.29,
      }, clip(), 4),
      /at least 0\.3 seconds/u,
    );
  });
});


describe('createExcerptPlan', () => {
  const payload = {
    fileBaseName: '2024-06-22-abc-def_123-000100-000104',
    keepStart: 1.25,
    keepEnd: 3.9,
  };

  it('floors and pads absolute times, uses the filename date and accepts hyphens in videoId', () => {
    const current = clip({
      videoId: 'abc-def_123',
      videoFile: { metadata: { uploadDate: '20250102' } },
    });
    const plan = createExcerptPlan(payload, current, 4);
    assert.equal(plan.fileBaseName, payload.fileBaseName);
    assert.equal(plan.targetBaseName, '2024-06-22-abc-def_123-000101-000103');
    assert.equal(plan.keepStart, 1.25);
    assert.equal(plan.keepEnd, 3.9);
  });

  it('copies fields and updates the range and URL without mutating the source', () => {
    const current = clip({ memo: 'メモ', effects: { zoom: { at: 2 } } });
    const before = structuredClone(current);
    const { created } = createExcerptPlan(payload, current, 4);
    for (const field of ['serif', 'ruby', 'categories', 'memo', 'videoFile', 'effects']) {
      assert.deepEqual(created[field], current[field]);
    }
    assert.equal(created.clipUrl, 'https://youtube.com/watch?v=abc_123&t=101s');
    assert.deepEqual(created.trimming, {
      startTime: 101.25, endTime: 103.9, duration: 3.9 - 1.25,
      original: { startTime: 100, endTime: 104, duration: 4 },
    });
    assert.deepEqual(current, before);
  });

  it('preserves an existing original range and adds t= to URLs without it', () => {
    const original = { startTime: 99, endTime: 105, duration: 6 };
    const current = clip({
      clipUrl: 'https://youtube.com/watch?v=abc_123',
      trimming: { startTime: 100, endTime: 104, duration: 4, original },
    });
    const { created } = createExcerptPlan(payload, current, 4);
    assert.deepEqual(created.trimming.original, original);
    assert.equal(created.clipUrl, 'https://youtube.com/watch?v=abc_123&t=101s');
  });

  it('falls back to uploadDate when the source filename has no date', () => {
    const plan = createExcerptPlan({ ...payload, fileBaseName: 'legacy-clip' },
      clip({ videoFile: { metadata: { uploadDate: '20240622' } } }), 4);
    assert.equal(plan.targetBaseName, '2024-06-22-abc_123-000101-000103');
  });

  it('rejects missing or malformed dates and invalid videoIds', () => {
    for (const current of [clip(), clip({ videoFile: { metadata: { uploadDate: '2024-06-22' } } })]) {
      assert.throws(() => createExcerptPlan({ ...payload, fileBaseName: 'legacy' }, current, 4),
        (error) => error instanceof TrimValidationError && error.status === 400);
    }
    for (const videoId of ['../escape', '', null, 'abc.def']) {
      assert.throws(() => createExcerptPlan(payload, clip({ videoId }), 4),
        (error) => error instanceof TrimValidationError && error.status === 400);
    }
  });

  it('rejects invalid payloads, source durations and ranges with 400', () => {
    for (const invalid of [null, { ...payload, fileBaseName: '../escape' },
      { ...payload, keepStart: NaN }, { ...payload, keepEnd: Infinity },
      { ...payload, keepStart: -0.1 }, { ...payload, keepEnd: 4.001 },
      { ...payload, keepStart: 2, keepEnd: 2 },
      { ...payload, keepStart: 2, keepEnd: 1 },
      { ...payload, keepStart: 1, keepEnd: 1.29 }]) {
      assert.throws(() => createExcerptPlan(invalid, clip(), 4),
        (error) => error instanceof TrimValidationError && error.status === 400);
    }
    for (const duration of [0, -1, NaN, Infinity]) {
      assert.throws(() => createExcerptPlan(payload, clip(), duration),
        (error) => error instanceof TrimValidationError && error.status === 400);
    }
  });

  it('returns 409 when flooring makes the target name identical to the source', () => {
    for (const keepStart of [0, 0.009, 0.5]) {
      assert.throws(() => createExcerptPlan({
        fileBaseName: '2024-06-22-abc_123-000100-000104', keepStart, keepEnd: 4,
      }, clip(), 4), (error) => error instanceof TrimValidationError && error.status === 409);
    }
  });
});

describe('createTrimPlan と review', () => {
  it('切ったあとは review.trim を落とし、ruby / serif の確認は残す', () => {
    const current = clip({
      trimming: { startTime: 100, endTime: 130, duration: 30 },
      review: { trim: true, ruby: 'てすと', serif: 'ちがう' },
    });
    const plan = createTrimPlan({
      fileBaseName: '2024-01-01-abc_123-000100-000130',
      keepStart: 1,
      keepEnd: 5,
    }, current, 30);

    assert.deepEqual(plan.updated.review, { ruby: 'てすと' });
    assert.deepEqual(current.review, { trim: true, ruby: 'てすと', serif: 'ちがう' });
  });

  it('review が無いクリップには review を足さない', () => {
    const plan = createTrimPlan({
      fileBaseName: '2024-01-01-abc_123-000100-000104',
      keepStart: 0.5,
      keepEnd: 3.5,
    }, clip(), 4);

    assert.equal(Object.hasOwn(plan.updated, 'review'), false);
  });
});

describe('camera のトリム', () => {
  it('境界に補間枠を追加し、無変更のトリムでは値を保つ', () => {
    const frames = [{ t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }, { t: 4, x: 0.8, y: 0.5, zoom: 4 }];
    const current = clip({ effects: { camera: { '9:16': frames } } });
    const payload = { fileBaseName: 'test', keepStart: 1, keepEnd: 3 };
    const shifted = createTrimPlan(payload, current, 4).updated.effects.camera['9:16'];
    assert.equal(shifted[0].t, 0);
    assert.equal(shifted.at(-1).t, 2);
    assert.ok(Math.abs(shifted[0].zoom - Math.sqrt(2)) < 1e-10);
    assert.equal(createTrimPlan({ ...payload, keepStart: 0, keepEnd: 4 }, current, 4).updated, current);
    assert.equal(current.effects.camera['9:16'], frames);
  });
});

describe('createExtendPlan', () => {
  const payload = { fileBaseName: '2024-01-01-abc_123-000100-000104', extendStart: 20, extendEnd: 0 };

  it('先頭を広げると trimming と clipUrl を更新し、元の範囲を original に一度だけ残す', () => {
    const current = clip();
    const plan = createExtendPlan(payload, current);

    assert.equal(plan.videoId, 'abc_123');
    assert.equal(plan.addedStart, 20);
    assert.equal(plan.addedEnd, 0);
    assert.equal(plan.updated.trimming.startTime, 80);
    assert.equal(plan.updated.trimming.endTime, 104);
    assert.equal(plan.updated.trimming.duration, 24);
    assert.deepEqual(plan.updated.trimming.original, { startTime: 100, endTime: 104, duration: 4 });
    assert.equal(plan.updated.clipUrl, 'https://youtube.com/watch?v=abc_123&t=80s');
    assert.deepEqual(current.trimming, { startTime: 100, endTime: 104, duration: 4 });
  });

  it('末尾を広げても既存の original は書き換えない', () => {
    const original = { startTime: 90, endTime: 120, duration: 30 };
    const current = clip({ trimming: { startTime: 100, endTime: 104, duration: 4, original } });
    const plan = createExtendPlan({ ...payload, extendStart: 0, extendEnd: 20 }, current);

    assert.equal(plan.updated.trimming.startTime, 100);
    assert.equal(plan.updated.trimming.endTime, 124);
    assert.equal(plan.updated.trimming.duration, 24);
    assert.deepEqual(plan.updated.trimming.original, original);
    assert.equal(plan.updated.clipUrl, 'https://youtube.com/watch?v=abc_123&t=100s');
  });

  it('配信の先頭とメタデータの尺で切り詰める', () => {
    const current = clip({
      trimming: { startTime: 5, endTime: 590, duration: 585 },
      videoFile: { metadata: { title: 'test', duration: 600 } },
    });
    const plan = createExtendPlan({ ...payload, extendStart: 20, extendEnd: 20 }, current);

    assert.equal(plan.addedStart, 5);
    assert.equal(plan.addedEnd, 10);
    assert.equal(plan.updated.trimming.startTime, 0);
    assert.equal(plan.updated.trimming.endTime, 600);
    assert.equal(plan.updated.trimming.duration, 600);
  });

  it('どちらにも広がらなければ 400', () => {
    const current = clip({
      trimming: { startTime: 0, endTime: 600, duration: 600 },
      videoFile: { metadata: { title: 'test', duration: 600 } },
    });
    for (const amounts of [{ extendStart: 20, extendEnd: 0 }, { extendStart: 0, extendEnd: 20 }]) {
      assert.throws(
        () => createExtendPlan({ ...payload, ...amounts }, current),
        (error) => error instanceof TrimValidationError && error.status === 400,
      );
    }
  });

  it('不正な payload と videoId を 400 にする', () => {
    const invalid = [
      null,
      { ...payload, fileBaseName: '../x' },
      { ...payload, extendStart: -1 },
      { ...payload, extendStart: 61 },
      { ...payload, extendEnd: Number.NaN },
      { ...payload, extendStart: 0, extendEnd: 0 },
    ];
    for (const entry of invalid) {
      assert.throws(
        () => createExtendPlan(entry, clip()),
        (error) => error instanceof TrimValidationError && error.status === 400,
      );
    }
    assert.throws(
      () => createExtendPlan(payload, clip({ videoId: 'a/b' })),
      (error) => error instanceof TrimValidationError && error.status === 400,
    );
  });

  it('camera のキーフレームを広げた分だけ後ろへずらし、端の枠で埋める', () => {
    const frames = [{ t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }, { t: 4, x: 0.8, y: 0.5, zoom: 2 }];
    const current = clip({ effects: { camera: { '9:16': frames } } });
    const shifted = createExtendPlan({ ...payload, extendStart: 20, extendEnd: 20 }, current)
      .updated.effects.camera['9:16'];

    assert.deepEqual(shifted.map((frame) => frame.t), [0, 20, 24, 44]);
    assert.equal(shifted[0].x, 0.5);
    assert.equal(shifted.at(-1).x, 0.8);
    assert.equal(current.effects.camera['9:16'], frames);
  });
});


describe('範囲の操作と autoEdit', () => {
  it('trim（無変更を含む）と extend は印をそのまま維持し、excerpt の新規クリップだけから落とす', () => {
    const autoEdit = {
      by: 'claude', at: '2026-11-28T00:00:00Z', changes: ['trim'],
      before: { trimming: { startTime: 90, endTime: 120, duration: 30 } },
      note: '確認待ち',
    };
    const current = clip({ autoEdit });
    const before = structuredClone(current);
    const payload = { fileBaseName: '2024-01-01-abc_123-000100-000104', keepStart: 1, keepEnd: 3 };
    assert.deepEqual(createTrimPlan(payload, current, 4).updated.autoEdit, autoEdit);
    assert.deepEqual(createTrimPlan({ ...payload, keepStart: 0, keepEnd: 4 }, current, 4).updated.autoEdit, autoEdit);
    assert.deepEqual(createExtendPlan({ fileBaseName: payload.fileBaseName, extendStart: 20, extendEnd: 0 }, current).updated.autoEdit, autoEdit);
    const { created } = createExcerptPlan(payload, current, 4);
    assert.equal(Object.hasOwn(created, 'autoEdit'), false);
    assert.deepEqual(current, before);
  });
});

describe('serifTiming の範囲変更', () => {
  it('トリム・拡張・切り出しはコピーした cue の秒数をずらす', () => {
    const current = clip({ serif: 'あ い う', serifTiming: { source: 'manual', cues: [
      { text: 'あ', start: 0.1, end: 0.3 }, { text: 'い', start: 0.5, end: 1 }, { text: 'う', start: 2, end: 3.8 },
    ] } });
    const payload = { fileBaseName: '2024-01-01-abc_123-000100-000104', keepStart: 1, keepEnd: 3 };
    const trimmed = createTrimPlan(payload, current, 4).updated;
    assert.deepEqual(trimmed.serifTiming.cues.map(({ start, end }) => [start, end]), [[0, 0], [0, 0], [1, 2]]);
    const excerpt = createExcerptPlan(payload, current, 4).created;
    assert.deepEqual(excerpt.serifTiming, trimmed.serifTiming);
    const extended = createExtendPlan({ fileBaseName: payload.fileBaseName, extendStart: 2, extendEnd: 1 }, current).updated;
    assert.equal(extended.serifTiming.cues[0].start, 2.1);
    assert.equal(current.serifTiming.cues[0].start, 0.1);
  });
});
