// YouTube にあげる字幕ファイル（SRT）。時刻は出力の秒（planVideo の値）。
//
// 日本語: オチが出た所から、元の慣用句と読み・意味を出す（画面のテロップには出さない）。
// 英語: 画面の日本語テロップの訳（前振り → オチ → 返し）と、オチの慣用句の直訳・意味。
//   慣用句の説明は返しの間も残す（YouTube は重なった字幕の出し方が不安定なので、区間を重ねずに 2 行目に繰り返す）。

export function srtTime(sec) {
  const total = Math.max(0, Math.round(sec * 1000));
  const msPart = total % 1000;
  const s = Math.floor(total / 1000) % 60;
  const m = Math.floor(total / 60000) % 60;
  const h = Math.floor(total / 3600000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msPart).padStart(3, '0')}`;
}

// 区間は重ねない（次の字幕の 0.05 秒前で切る）。
function srt(cues) {
  const sorted = cues.filter((c) => c.text).sort((a, b) => a.from - b.from);
  return sorted
    .map((c, i) => ({ ...c, to: i + 1 < sorted.length ? Math.min(c.to, sorted[i + 1].from - 0.05) : c.to }))
    .filter((c) => c.to - c.from >= 0.3)
    .map((c, i) => `${i + 1}\n${srtTime(c.from)} --> ${srtTime(c.to)}\n${c.text}\n`)
    .join('\n');
}

// オチが焦点を合わせきる頃から出す。
const NOTE_DELAY = 0.4;

export function buildJaSrt(plan) {
  const cues = [];
  for (const m of plan.maros) {
    if (!m.idiom) {
      continue;
    }
    const head = m.idiomReading ? `${m.idiom}（${m.idiomReading}）` : m.idiom;
    cues.push({ from: m.punchAt + NOTE_DELAY, to: m.end, text: [head, m.note].filter(Boolean).join('\n') });
  }
  return srt(cues);
}

export function buildEnSrt(plan) {
  const cues = [];
  if (plan.intro?.en) {
    cues.push({ from: 0.5, to: plan.intro.sec - 0.2, text: plan.intro.en });
  }
  for (const m of plan.maros) {
    const en = m.en ?? {};
    const note = en.note ? `(${en.note})` : null;
    if (en.setup) {
      cues.push({ from: m.setupFrom, to: m.punchAt, text: en.setup });
    }
    const replyFrom = m.reply ? m.replyFrom : m.end;
    if (en.punch) {
      cues.push({ from: m.punchAt, to: replyFrom, text: [en.punch, note].filter(Boolean).join('\n') });
    }
    if (m.reply && en.reply) {
      cues.push({ from: replyFrom, to: Math.max(m.end, m.replyTo + 0.3), text: [en.reply, note].filter(Boolean).join('\n') });
    }
  }
  for (const a of plan.asides) {
    if (a.en) {
      cues.push({ from: a.from, to: a.to + 0.4, text: a.en });
    }
  }
  if (plan.endscreen?.en) {
    cues.push({ from: plan.contentEnd + 0.8, to: plan.contentEnd + 5, text: plan.endscreen.en });
  }
  return srt(cues);
}
