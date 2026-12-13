import assert from 'node:assert/strict';
import test from 'node:test';
import { cueGroups, assignmentFromCues, defaultAssignment, isAssignmentOrdered, timingFromAssignment,
  joinGroups, splitGroup, moveGroupEdge, normalizeManualSerifTiming } from './serif-timing-edit.js';
import { validateSerifTiming } from './serif-chunks.js';
import { displayGroups, TIMING_DEFAULTS } from './serif-align.js';

const cues = [
  { text: 'あ', start: 0.2, end: 1.5 },
  { text: 'い', start: 0.2, end: 1.5 },
  { text: 'う', start: 2, end: 3 },
];

test('同値の連続cueだけを表示単位にまとめ、発話の目安と0.15秒以上重なる全表示から対応を戻す', () => {
  assert.deepEqual(cueGroups(cues), [
    { indices: [0, 1], start: 0.2, end: 1.5 }, { indices: [2], start: 2, end: 3 },
  ]);
  assert.deepEqual(assignmentFromCues(cues, [
    { start: 0, end: 1 }, { start: 1.6, end: 1.9 }, { start: 1.4, end: 2.8 },
  ]), [[0, 1], [], [2]]);
  assert.equal(cueGroups([...cues, cues[0]]).length, 3);
});

test('既定対応は強調・改行を除く文字数と累積発話時間で按分する', () => {
  assert.deepEqual(defaultAssignment('{あ|FF0000} い\nうえ', [
    { start: 1, end: 2 }, { start: 5, end: 8 },
  ]), [[0], [1]]);
  assert.deepEqual(defaultAssignment('あ い', [{ start: 0, end: 4 }]), [[0, 1]]);
  assert.deepEqual(defaultAssignment('あ い', []), []);
});

test('対応から文字数で区間を分割し、推定と同じ表示規則を適用する', () => {
  const regions = [{ start: 1, end: 5 }, { start: 7, end: 9 }];
  const timing = timingFromAssignment({ serif: 'あ いうえ お', regions,
    assignment: [[0, 1], [2]], duration: 10 });
  const expected = displayGroups([{ start: 1, end: 2 }, { start: 2, end: 5 },
    { start: 7, end: 9 }], 10, TIMING_DEFAULTS, []);
  assert.deepEqual(timing.cues.map(({ start, end }) => ({ start, end })), expected.map((group) => ({ start: group.showStart, end: group.showEnd })));
  assert.equal(validateSerifTiming('あ いうえ お', timing, 10), true);
  assert.equal(timing.source, 'manual');
});

test('未発話・短い表示は推定と同じく結合し、台本外の手前で消す', () => {
  const timing = timingFromAssignment({ serif: 'あ い う', duration: 8,
    regions: [{ start: 1, end: 2 }, { start: 2.1, end: 3 }, { start: 5, end: 6 }],
    assignment: [[1], [], [2]] });
  assert.deepEqual(cueGroups(timing.cues)[0], { indices: [0, 1], start: 1, end: 2.1 });
  assert.equal(timing.cues[2].end, 6.2);
  const merged = timingFromAssignment({ serif: 'あ い', duration: 4,
    regions: [{ start: 1, end: 2 }], assignment: [[0, 1]] });
  assert.deepEqual(cueGroups(merged.cues), [{ indices: [0, 1], start: 1, end: 2.2 }]);
});

test('順序違反・飛び番号・範囲外・全台本外・不正区間を拒否する', () => {
  const input = { serif: 'あ い う', duration: 5,
    regions: [{ start: 0, end: 1 }, { start: 2, end: 3 }] };
  for (const assignment of [[[1], [0]], [[0, 2], []], [[-1], []], [[3], []], [[0, 0], []], [[], []], [[0]]]) {
    assert.throws(() => timingFromAssignment({ ...input, assignment }));
  }
  assert.throws(() => timingFromAssignment({ ...input, assignment: [[0], [1]], regions: [{ start: 0, end: 2.5 }, { start: 2, end: 3 }] }));
});

test('同じかたまりは複数の発話区間にまたがれる', () => {
  const timing = timingFromAssignment({ serif: 'あ い', duration: 8,
    regions: [{ start: 1, end: 2 }, { start: 3, end: 4 }, { start: 5, end: 6 }], assignment: [[0], [0], [1]] });
  assert.equal(timing.cues[0].start, 1);
  assert.equal(timing.cues[0].end, 4.2);
});

test('帯の端は結合cue全部を動かし、隣・最短0.1秒・0.01秒丸めを守る', () => {
  const original = structuredClone(cues);
  assert.deepEqual(moveGroupEdge(cues, 0, 'end', 9, 4).map((cue) => cue.end), [2, 2, 3]);
  assert.deepEqual(moveGroupEdge(cues, 0, 'start', -9, 4).map((cue) => cue.start), [0, 0, 2]);
  assert.equal(moveGroupEdge(cues, 1, 'start', 0, 4)[2].start, 1.5);
  assert.equal(moveGroupEdge(cues, 1, 'end', 0, 4)[2].end, 2.1);
  assert.equal(moveGroupEdge(cues, 1, 'end', 2.456, 4)[2].end, 2.46);
  assert.equal(moveGroupEdge(cues, 1, 'end', 8, 3.333)[2].end, 3.33);
  assert.deepEqual(cues, original);
  assert.deepEqual(moveGroupEdge(cues, 100, 'end', 4, 5), cues);
});

test('丸めても隣のミリ秒時刻を越えず、短い既存cueも移動で最短時間を守る', () => {
  const input = [{ text: 'あ', start: 0, end: 1.234 }, { text: 'い', start: 1.234, end: 1.25 }];
  assert.equal(moveGroupEdge(input, 1, 'end', 1.2, 2)[1].end, 1.34);
  assert.equal(moveGroupEdge(input, 1, 'start', 0, 2)[1].start, 1.234);
});

test('保存時はmanualとcueだけを残し、ミリ秒丸め後に照合・時刻検証する', () => {
  const input = { source: 'auto', method: 'speech', confidence: 0.9, extra: true,
    cues: [{ text: '{あ}', start: 0.12345, end: 1.23456, extra: true }, { text: 'い', start: 2, end: 3 }] };
  assert.deepEqual(normalizeManualSerifTiming(input, 'あ い', 3), { source: 'manual', cues: [
    { text: '{あ}', start: 0.123, end: 1.235 }, { text: 'い', start: 2, end: 3 },
  ] });
  for (const invalid of [null, {}, { cues: [null] }, { cues: [{ text: 'あ', start: NaN, end: 1 }] },
    { cues: [{ text: 'あ', start: -1, end: 1 }, { text: 'い', start: 2, end: 3 }] },
    { cues: [{ text: 'あ', start: 0, end: 2.1 }, { text: 'い', start: 2, end: 3 }] }]) {
    assert.equal(normalizeManualSerifTiming(invalid, 'あ い', 3), null);
  }
  assert.equal(normalizeManualSerifTiming(input, 'あ う', 3), null);
  assert.equal(normalizeManualSerifTiming(input, 'あ い', 2), null);
});


test('1woUc77XYxI-008224の複数表示を拾い、hints付き往復で元のcueを再現する', () => {
  const serif = '天才 やっぱ然るべき機関か ゴリ押しなんだよなこの世界は';
  const original = [
    { text: '天才', start: 0, end: 4.62 },
    { text: 'やっぱ然るべき機関か', start: 4.62, end: 6.54 },
    { text: 'ゴリ押しなんだよなこの世界は', start: 7.66, end: 10.3 },
  ];
  const regions = [{ start: 0, end: 3.8 }, { start: 4, end: 10.3 }];
  const assignment = assignmentFromCues(original, regions);
  assert.deepEqual(assignment, [[0], [0, 1, 2]]);
  const timing = timingFromAssignment({ serif, regions, assignment, duration: 10.3,
    options: { hints: original } });
  timing.cues.forEach((cue, index) => {
    assert.ok(Math.abs(cue.start - original[index].start) <= 0.01);
    assert.ok(Math.abs(cue.end - original[index].end) <= 0.01);
  });
  assert.equal(validateSerifTiming(serif, timing, 10.3), true);
});

test('対応復元ではtailだけの重なりを拾わず、0.15秒の境界を含む', () => {
  const original = [{ text: 'あ', start: 0, end: 1 }];
  assert.deepEqual(assignmentFromCues(original, [
    { start: 0.8, end: 1.2 }, { start: 0.65, end: 1 }, { start: 0.651, end: 1 },
  ]), [[], [0], []]);
  assert.deepEqual(assignmentFromCues([{ text: 'あ', start: 1, end: 1.1 }], [
    { start: 0, end: 2 },
  ]), [[]]);
});

test('hintsは対応を変更した区間だけ文字数で分け、他区間の細かな時刻を保持する', () => {
  const serif = 'あ い う え お';
  const regions = [{ start: 0, end: 2 }, { start: 3, end: 7 }, { start: 8, end: 12 }];
  const original = [
    { text: 'あ', start: 0, end: 2.2 },
    { text: 'い', start: 3, end: 5 },
    { text: 'う', start: 5, end: 7.2 },
    { text: 'え', start: 8, end: 10 },
    { text: 'お', start: 10, end: 12 },
  ];
  const input = { serif, regions, duration: 12, options: { hints: original } };
  const before = timingFromAssignment({ ...input, assignment: [[0], [1, 2], [3, 4]] });
  const after = timingFromAssignment({ ...input, assignment: [[0], [1, 2, 3], [3, 4]] });
  assert.deepEqual(before.cues, original);
  assert.deepEqual(after.cues[0], before.cues[0]);
  assert.deepEqual(after.cues[4], before.cues[4]);
  assert.equal(after.cues[3].end, before.cues[3].end);
  assert.equal(after.cues[1].end, 4.333333);
  assert.equal(after.cues[2].start, 4.333333);
  assert.equal(after.cues[3].start, 5.666667);
});

test('hintsの重なり不足・欠落・逆順は区間ごと文字数配分へ戻し、一緒に出す表示は保つ', () => {
  const input = { serif: 'あ いうう', duration: 6,
    regions: [{ start: 1, end: 5 }], assignment: [[0, 1]] };
  const expected = timingFromAssignment(input);
  const hintCases = [
    [{ text: 'あ', start: 0, end: 1.05 }, { text: 'いうう', start: 2, end: 5 }],
    [{ text: 'あ', start: 1, end: 2 }],
    [{ text: 'あ', start: 3, end: 4 }, { text: 'いうう', start: 1, end: 2 }],
  ];
  for (const hints of hintCases) {
    assert.deepEqual(timingFromAssignment({ ...input, options: { hints } }), expected);
  }
  assert.equal(expected.cues[0].end, 2);
  // 一緒に出している表示は、対応を変えなければそのまま（区間を文字数で分け直さない）。
  const merged = [{ text: 'あ', start: 1, end: 5 }, { text: 'いうう', start: 1, end: 5 }];
  assert.deepEqual(timingFromAssignment({ ...input, options: { hints: merged } }).cues, merged);
});

test('hintsの0.1秒境界と上書きしたtailSecを使う', () => {
  const timing = timingFromAssignment({ serif: 'あ', duration: 3,
    regions: [{ start: 1, end: 2 }], assignment: [[0]],
    options: { tailSec: 0.4, hints: [{ text: 'あ', start: 1.2, end: 1.7 }] } });
  assert.equal(timing.cues[0].start, 1.2);
  assert.equal(timing.cues[0].end, 1.7);
});

test('前の表示との結合は両表示の全cueを含み、他の表示と入力を変えない', () => {
  const original = [...cues, { text: 'え', start: 3.5, end: 4 }];
  const snapshot = structuredClone(original);
  const joined = joinGroups(original, 1);
  assert.deepEqual(cueGroups(joined), [
    { indices: [0, 1, 2], start: 0.2, end: 3 },
    { indices: [3], start: 3.5, end: 4 },
  ]);
  assert.deepEqual(original, snapshot);
  assert.equal(joinGroups(original, 0), original);
  assert.equal(joinGroups(original, 99), original);
});

test('切れ目が無い分割は文字数比と絶対番号のboundaryを使い、0.01秒に丸める', () => {
  const original = [
    { text: '前', start: 0, end: 1 },
    { text: '{あ}', start: 2, end: 6 },
    { text: 'い\nう', start: 2, end: 6 },
    { text: 'え', start: 2, end: 6 },
  ];
  const snapshot = structuredClone(original);
  const split = splitGroup(original, 1, 1, { serif: '前 {あ} い\nう え', regions: [] });
  assert.deepEqual(cueGroups(split), [
    { indices: [0], start: 0, end: 1 },
    { indices: [1], start: 2, end: 3 },
    { indices: [2, 3], start: 3, end: 6 },
  ]);
  assert.deepEqual(original, snapshot);
  const thirds = [{ text: 'あ', start: 0, end: 1 }, { text: 'いう', start: 0, end: 1 }];
  assert.equal(splitGroup(thirds, 0, 0, { serif: 'あ いう' })[0].end, 0.33);
});

test('文字数の境目に最も近い発話の切れ目で分け、tailを付ける', () => {
  const original = [{ text: 'あ', start: 0, end: 10 }, { text: 'い', start: 0, end: 10 }];
  const split = splitGroup(original, 0, 0, { serif: 'あ い', regions: [
    { start: 0, end: 2 }, { start: 3, end: 4 }, { start: 6, end: 8 }, { start: 9, end: 10 },
  ] });
  assert.deepEqual(split, [{ text: 'あ', start: 0, end: 4.2 }, { text: 'い', start: 6, end: 10 }]);
});

test('分割後の空きがbridge未満ならつなぎ、bridgeと同じなら空きを残す', () => {
  const original = [{ text: 'あ', start: 0, end: 4 }, { text: 'い', start: 0, end: 4 }];
  const shortGap = splitGroup(original, 0, 0, { serif: 'あ い', regions: [
    { start: 0, end: 1.8 }, { start: 2.2, end: 4 },
  ] });
  assert.equal(shortGap[0].end, 2.2);
  assert.equal(shortGap[1].start, 2.2);
  const equalGap = splitGroup(original, 0, 0, { serif: 'あ い', regions: [
    { start: 0, end: 1.7 }, { start: 2.2, end: 4 },
  ] });
  assert.equal(equalGap[0].end, 1.9);
  assert.equal(equalGap[1].start, 2.2);
});

test('どちらかの表示が丸め後0.1秒未満になる分割と不正な境目は元のcueを返す', () => {
  const original = [{ text: 'あ', start: 0, end: 0.19 }, { text: 'い', start: 0, end: 0.19 }];
  assert.equal(splitGroup(original, 0, 0, { serif: 'あ い' }), original);
  const minimum = original.map((cue) => ({ ...cue, end: 0.2 }));
  assert.equal(splitGroup(minimum, 0, 0, { serif: 'あ い' })[0].end, 0.1);
  const gap = original.map((cue) => ({ ...cue, end: 1 }));
  assert.equal(splitGroup(gap, 0, 0, { serif: 'あ い', regions: [
    { start: 0, end: 0.5 }, { start: 0.95, end: 1 },
  ] }), gap);
  for (const boundary of [-1, 1, 8, 0.5]) {
    assert.equal(splitGroup(original, 0, boundary, { serif: 'あ い' }), original);
  }
  assert.equal(splitGroup(original, 9, 0, { serif: 'あ い' }), original);
});


test('対応を変えていないかたまりは区間の外から始まる頭も保つ', () => {
  // 2025-12-29-GPkkxcNzpaA-005472: 頭 3.01 秒は短い区間（2.48〜3.08）の終わり際で、言っている所の大半は次の区間。
  const serif = 'ひとつめ ふたつめ';
  const regions = [{ start: 2.48, end: 3.08 }, { start: 5.14, end: 7.26 }];
  const original = [{ text: 'ひとつめ', start: 3.01, end: 6.14 }, { text: 'ふたつめ', start: 6.14, end: 7.4 }];
  const assignment = assignmentFromCues(original, regions);
  assert.deepEqual(assignment, [[0], [0, 1]]);
  assert.deepEqual(timingFromAssignment({ serif, regions, assignment, duration: 7.4,
    options: { hints: original } }).cues, original);
});

test('一緒に出す表示が 2 つの区間にまたがる対応を受け付け、往復で保つ', () => {
  // 2024-11-16-fQOdj_V75NQ-002181: 「わかりました」「大切にしてやってください」を 2 つの区間にまたがって一緒に出す。
  const serif = 'あいう わかりました 大切にしてやってください';
  const regions = [{ start: 0.2, end: 2 }, { start: 15.08, end: 15.68 }, { start: 16.4, end: 18.04 }];
  const original = [
    { text: 'あいう', start: 0.2, end: 2.2 },
    { text: 'わかりました', start: 15.1, end: 18.22 },
    { text: '大切にしてやってください', start: 15.1, end: 18.22 },
  ];
  const assignment = assignmentFromCues(original, regions);
  assert.deepEqual(assignment, [[0], [1, 2], [1, 2]]);
  assert.equal(isAssignmentOrdered(assignment, 3), true);
  assert.deepEqual(timingFromAssignment({ serif, regions, assignment, duration: 19,
    options: { hints: original } }).cues, original);
});

test('対応の並びは最初と最後の番号が減らないことを確かめる', () => {
  assert.equal(isAssignmentOrdered([[0, 1], [1, 2], [], [2]], 3), true);
  assert.equal(isAssignmentOrdered([[1], [0, 1]], 2), false);
  assert.equal(isAssignmentOrdered([[0, 1, 2], [1]], 3), false);
  assert.equal(isAssignmentOrdered([[0, 2]], 3), false);
  assert.equal(isAssignmentOrdered([[3]], 3), false);
});

test('保ったかたまりの表示の中で始まる台本外の区間では表示を切らない', () => {
  // 2025-09-02-4-DJPhCaiUQ-005136: 言い終えた後の tailSec の中で次の音（台本外）が始まる。
  const serif = 'あ い';
  const regions = [{ start: 8.92, end: 11.46 }, { start: 11.78, end: 15.74 }];
  const original = [{ text: 'あ', start: 9.36, end: 10.3 }, { text: 'い', start: 10.3, end: 11.96 }];
  const assignment = assignmentFromCues(original, regions);
  assert.deepEqual(assignment, [[0, 1], []]);
  assert.deepEqual(timingFromAssignment({ serif, regions, assignment, duration: 18,
    options: { hints: original } }).cues, original);
});
