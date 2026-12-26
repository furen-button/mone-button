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

export const CARD_COUNT = 4;
// 近すぎる日付の組は聞き分けられないので、4 本は互いにこの日数以上離す。
export const MIN_GAP_DAYS = 60;

// cards は画面に出す順（A〜D）、answer は古い順に並べた cards の添字。
export function createRound(clips, seed) {
  const pool = extractPool(clips);
  const random = mulberry32(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const cards = [];
  const days = [];
  for (const clip of pool) {
    const day = dateDay(clip.videoFile.metadata.uploadDate);
    if (days.some((other) => Math.abs(other - day) < MIN_GAP_DAYS)) continue;
    cards.push(clip);
    days.push(day);
    if (cards.length === CARD_COUNT) {
      return { cards, answer: [0, 1, 2, 3].sort((a, b) => days[a] - days[b]) };
    }
  }
  throw new Error('Not enough distinct greetings');
}

export function countCorrect(order, answer) {
  return answer.filter((card, position) => order[position] === card).length;
}
