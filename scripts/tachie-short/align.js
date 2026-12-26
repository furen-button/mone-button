// 文字ごとの出現時刻。Node（検査・テスト）と調整ページ（ブラウザ）の両方で使う。
// chars はテロップの from からの秒で、文字の数だけ並ぶ。無ければ speak 秒かけて等間隔に出る。
const round = (v) => Math.round(v * 100) / 100;

export const glyphs = (telop) => [...telop.lines.join('')];

export function charTimes(telop) {
  const text = glyphs(telop);
  return telop.chars ?? text.map((_, i) => round((i / text.length) * telop.speak));
}

// 0 以上・昇順・テロップが消える前に収める。
export function tidyChars(chars, length) {
  let last = 0;
  return chars.map((v) => {
    last = round(Math.min(Math.max(v, last, 0), Math.max(0, length - 0.03)));
    return last;
  });
}

// 文字起こしの語（[始まり, 終わり, 文字]。出力の秒）に合わせる。同じ文字を順に対応させ、
// 合わない文字（漢字の違い・聞き間違い）は前後の間を等分する。1 文字も合わなければ null。
export function alignChars(telop, words) {
  const text = glyphs(telop);
  const heard = words
    .filter(([s, e]) => e > telop.from - 0.25 && s < telop.to + 0.1)
    .flatMap(([s, e, w]) => [...w].map((ch, i, all) => ({ ch, at: s + ((e - s) * i) / all.length })));
  const n = text.length;
  const m = heard.length;
  const best = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      best[i][j] = text[i] === heard[j].ch ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    }
  }
  if (!best[0][0]) return null;
  const at = new Array(n).fill(null);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (text[i] === heard[j].ch && best[i][j] === best[i + 1][j + 1] + 1) {
      at[i] = heard[j].at - telop.from;
      i += 1;
      j += 1;
    } else if (best[i + 1][j] >= best[i][j + 1]) i += 1;
    else j += 1;
  }
  const known = at.flatMap((v, i) => (v === null ? [] : [i]));
  const first = known[0];
  const last = known.at(-1);
  for (let i = 0; i < n; i += 1) {
    if (at[i] !== null) continue;
    if (i < first) at[i] = Math.max(0, at[first]) * (i / first);
    else if (i > last) at[i] = at[last] + 0.09 * (i - last);
    else {
      const a = known.findLast((k) => k < i);
      const b = known.find((k) => k > i);
      at[i] = at[a] + ((at[b] - at[a]) * (i - a)) / (b - a);
    }
  }
  return tidyChars(at, telop.to - telop.from);
}
