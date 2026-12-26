import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CARD_COUNT, countCorrect, createRound, dateDay, extractPool, MIN_GAP_DAYS, mulberry32 } from '../../src/battle/game.js';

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

test('same seed gives the same round regardless of input order', () => {
  assert.deepEqual(createRound(clips, 42), createRound([...clips].reverse(), 42));
  assert.notDeepEqual(createRound(clips, 42), createRound(clips, 43));
});

test('real data gives four distinct clips, far enough apart, with the oldest-first answer', () => {
  for (let seed = 0; seed < 200; seed++) {
    const { cards, answer } = createRound(clips, seed);
    assert.equal(new Set(cards.map((c) => c.fileBaseName)).size, CARD_COUNT);
    assert.deepEqual([...answer].sort(), [0, 1, 2, 3]);
    const days = answer.map((card) => dateDay(cards[card].videoFile.metadata.uploadDate));
    for (let i = 1; i < days.length; i++) assert.ok(days[i] - days[i - 1] >= MIN_GAP_DAYS, `seed ${seed}`);
  }
});

test('insufficient pool reports failure without relaxing the rules', () => {
  assert.throws(() => createRound([], 1), /Not enough/);
});

test('counts the cards in the right position', () => {
  assert.equal(countCorrect([2, 0, 3, 1], [2, 0, 3, 1]), 4);
  assert.equal(countCorrect([0, 2, 3, 1], [2, 0, 3, 1]), 2);
  assert.equal(countCorrect([0, 3, 1, 2], [2, 0, 3, 1]), 0);
  assert.equal(countCorrect([null, null, null, null], [2, 0, 3, 1]), 0);
});
