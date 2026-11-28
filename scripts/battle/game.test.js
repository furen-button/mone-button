import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateScore, createQuestions, dateDay, DIFFICULTIES, extractPool, mulberry32 } from '../../src/battle/game.js';

const clips = fs.readdirSync(new URL('../../public/data/', import.meta.url)).filter((name) => name.endsWith('.json')).map((name) => ({
  ...JSON.parse(fs.readFileSync(new URL(`../../public/data/${name}`, import.meta.url), 'utf8')),
  fileBaseName: name.slice(0, -5),
}));

test('pool only contains unique greetings with valid Gregorian dates, in stable order', () => {
  const clip = (id, uploadDate, categories = ['あいさつ']) => ({ fileBaseName: id, categories, videoFile: { metadata: { uploadDate } } });
  assert.deepEqual(extractPool([clip('b', '20240229'), clip('a', '20240101'), clip('a', '20240101'), clip('c', '20230229'), clip('d', '20241301'), clip('e', '20240101', ['その他'])]).map((c) => c.fileBaseName), ['a', 'b']);
  assert.equal(dateDay('20240301') - dateDay('20240228'), 2);
  assert.ok(Number.isNaN(dateDay('2024-01-01')));
});

test('PRNG has reproducible uint32 seeds and values in [0, 1)', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 1000; i++) { const value = a(); assert.equal(value, b()); assert.ok(value >= 0 && value < 1); }
  assert.equal(mulberry32(-1)(), mulberry32(0xffffffff)());
});

test('same seed and source clips produce the same eight questions regardless of input order', () => {
  assert.deepEqual(createQuestions(clips, 42), createQuestions([...clips].reverse(), 42));
  assert.notDeepEqual(createQuestions(clips, 42), createQuestions(clips, 43));
});

test('real data builds eight unique, unequal-date pairs in every difficulty for 64 seeds', () => {
  for (const seed of [0, 1, 42, 0xffffffff, ...Array.from({ length: 60 }, (_, i) => i + 100)]) {
    const questions = createQuestions(clips, seed);
    assert.equal(questions.length, 8, `seed ${seed}`);
    const used = new Set();
    questions.forEach((q, i) => {
      const gap = Math.abs(dateDay(q.a.videoFile.metadata.uploadDate) - dateDay(q.b.videoFile.metadata.uploadDate));
      assert.ok(gap >= DIFFICULTIES[i][0] && gap <= DIFFICULTIES[i][1]);
      assert.ok(gap > 0); assert.equal(q.gap, gap);
      assert.equal(q.newer, q.a.videoFile.metadata.uploadDate > q.b.videoFile.metadata.uploadDate ? 'a' : 'b');
      for (const c of [q.a, q.b]) { assert.ok(!used.has(c.fileBaseName)); used.add(c.fileBaseName); }
    });
    assert.equal(used.size, 16);
  }
});

test('insufficient pool reports failure without relaxing the rules', () => {
  assert.throws(() => createQuestions([], 1), /Not enough/);
});

test('score uses B completion, a one-second grace period, seven-second decay, and final doubling', () => {
  for (const [seconds, expected] of [[-8,150],[-1,150],[0,150],[1,150],[1.01,150],[1.08,149],[4.5,125],[7.9,101],[8,100],[9,100],[100,100],[Infinity,100],[-Infinity,150],[NaN,100]]) {
    assert.equal(calculateScore(true, seconds), expected, `elapsed ${seconds}`);
    assert.equal(calculateScore(true, seconds, true), expected * 2);
    assert.equal(calculateScore(false, seconds, true), 0);
  }
  assert.equal(7 * calculateScore(true, 0) + calculateScore(true, 0, true), 1350);
});
