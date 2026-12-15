// ブラウザと Node で共有する、I/O に依存しないセリフの区切りと時刻の規則。
export function splitSerifChunks(serif) {
  const parts = String(serif ?? '').match(/\{[^{}]*\}|[^{}]+|[{}]/gu) || [];
  let protectedText = '';
  const emphasis = [];
  for (const part of parts) {
    if (part.startsWith('{') && part.endsWith('}') && part.length > 2) {
      protectedText += `\u0000${emphasis.length}\u0000`;
      emphasis.push(part);
    } else {
      protectedText += part;
    }
  }
  return protectedText.split(/[\r\n]* +[ \r\n]*/u)
    .map((text) => text.replace(/\u0000(\d+)\u0000/gu, (_, index) => emphasis[Number(index)]).trim())
    .filter(Boolean);
}

export function chunkKey(text) {
  return String(text ?? '').replace(/\{([^{}|]+)(?:\|[\da-fA-F]{6})?\}/gu, '$1')
    .replace(/[\r\n]/gu, '').trim();
}

// 推定は public/videos の mp4 の実尺で終わりを決めるが、createVideo はトリム範囲の長さを使う。両者は数十 ms ずれる
// （mp4 のほうが 10.30 秒、トリム範囲が 10.268 秒など）ので、終わりはこの分だけはみ出してよい（描画では切り詰める）。
// QC のクリップ実尺の許容（qc.thresholds.clipDurationMs 既定 250ms）と同じ幅。
export const END_TOLERANCE_SEC = 0.25;

export function validateSerifTiming(serif, timing, duration) {
  const chunks = splitSerifChunks(serif);
  if (!Array.isArray(timing?.cues) || timing.cues.length !== chunks.length || !Number.isFinite(duration) || duration <= 0) {
    return false;
  }
  let previous;
  return timing.cues.every((cue, index) => {
    const valid = cue && chunkKey(cue.text) === chunkKey(chunks[index])
      && Number.isFinite(cue.start) && cue.start >= 0
      && Number.isFinite(cue.end) && cue.start <= cue.end && cue.end <= duration + END_TOLERANCE_SEC
      && (!previous || (previous.start === cue.start && previous.end === cue.end) || previous.end <= cue.start);
    previous = cue;
    return valid;
  });
}

export function planSerifTiming(serif, timing, duration, setting = {}, layout) {
  const chunks = splitSerifChunks(serif);
  let reason = null;
  if (!setting.enabled) {
    reason = 'disabled';
  } else if (chunks.length < 2 && !timing) {
    // 1 かたまりは推定しないので、手で表示区間を付けたときだけ効かせる（無ければ全文をずっと出す）。
    reason = 'single-chunk';
  } else if (layout === 'space-lines') {
    reason = 'layout';
  } else if (!timing) {
    reason = 'missing';
  } else if (!validateSerifTiming(serif, timing, duration)) {
    reason = 'stale';
  }
  if (reason) {
    return { applied: false, cues: [], reason };
  }
  const cues = [];
  for (const [index, text] of chunks.entries()) {
    const cue = timing.cues[index];
    const previous = timing.cues[index - 1];
    if (previous && previous.start === cue.start && previous.end === cue.end) {
      cues.at(-1).text += `\n${text}`;
    } else {
      const start = cues.length === 0 && cue.start < 0.1 ? 0 : Math.min(duration, cue.start);
      cues.push({ text, start, end: Math.min(duration, cue.end) });
    }
  }
  return { applied: true, cues, reason: null };
}

export function elementVisibleAt(element, at) {
  return at >= (element.start ?? 0) && at < (element.end ?? element.duration ?? Infinity);
}

export function shiftSerifTiming(timing, keepStart, duration) {
  if (!Array.isArray(timing?.cues)) {
    return timing;
  }
  const shift = (time) => Math.max(0, Math.min(duration, time - keepStart));
  return { ...timing, cues: timing.cues.map((cue) => ({ ...cue, start: shift(cue.start), end: shift(cue.end) })) };
}
