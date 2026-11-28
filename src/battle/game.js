// Pure game rules: no browser, React or Vite dependencies.
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function dateDay(date) {
  if (!/^\d{8}$/.test(date)) return NaN;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? timestamp / 86400000 : NaN;
}

export function extractPool(clips) {
  const seen = new Set();
  return clips.filter((clip) => {
    if (!clip.categories.includes('あいさつ') || !Number.isFinite(dateDay(clip.videoFile.metadata.uploadDate)) || seen.has(clip.fileBaseName)) return false;
    seen.add(clip.fileBaseName);
    return true;
  }).sort((a, b) => a.fileBaseName < b.fileBaseName ? -1 : a.fileBaseName > b.fileBaseName ? 1 : 0);
}

export const DIFFICULTIES = [[180, Infinity], [180, Infinity], [180, Infinity], [30, 180], [30, 180], [30, 180], [1, 30], [1, 30]];

export function createQuestions(clips, seed) {
  const pool = extractPool(clips);
  const random = mulberry32(seed);
  const days = pool.map((clip) => dateDay(clip.videoFile.metadata.uploadDate));
  const ranges = [[180, Infinity], [30, 180], [1, 30]];
  const candidates = ranges.map(([min, max]) => {
    const pairs = [];
    for (let a = 0; a < pool.length; a++) {
      for (let b = a + 1; b < pool.length; b++) {
        const gap = Math.abs(days[a] - days[b]);
        if (gap >= min && gap <= max) pairs.push([a, b]);
      }
    }
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    return pairs;
  });
  const used = new Set();
  const selected = [];
  // Backtrack rather than silently relaxing rules if a small pool gets stuck.
  function select(index) {
    if (index === 8) return true;
    const group = index < 3 ? 0 : index < 6 ? 1 : 2;
    for (const [a, b] of candidates[group]) {
      if (used.has(a) || used.has(b)) continue;
      used.add(a); used.add(b); selected.push([a, b]);
      if (select(index + 1)) return true;
      selected.pop(); used.delete(a); used.delete(b);
    }
    return false;
  }
  if (!select(0)) throw new Error('Not enough distinct greeting pairs');
  return selected.map(([first, second]) => {
    const [a, b] = random() < 0.5 ? [first, second] : [second, first];
    return { a: pool[a], b: pool[b], newer: days[a] > days[b] ? 'a' : 'b', gap: Math.abs(days[a] - days[b]) };
  });
}

// elapsedSinceBEndedSeconds is negative (or 0) for answers before B finishes.
export function calculateScore(correct, elapsedSinceBEndedSeconds, finalQuestion = false) {
  if (!correct) return 0;
  const elapsed = Number.isNaN(elapsedSinceBEndedSeconds) ? Infinity : elapsedSinceBEndedSeconds;
  const bonusRatio = Math.min(1, Math.max(0, 1 - (elapsed - 1) / 7));
  return (100 + Math.round(50 * bonusRatio)) * (finalQuestion ? 2 : 1);
}
