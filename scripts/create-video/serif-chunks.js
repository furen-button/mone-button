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

export function validateSerifTiming(serif, timing, duration) {
  const chunks = splitSerifChunks(serif);
  if (!Array.isArray(timing?.cues) || timing.cues.length !== chunks.length || !Number.isFinite(duration) || duration <= 0) {
    return false;
  }
  // トリムで端へ寄せた複数 cue は同じ開始になり得る。順序の逆転だけを stale にする。
  let previous = -Infinity;
  return timing.cues.every((cue, index) => {
    const valid = cue && chunkKey(cue.text) === chunkKey(chunks[index])
      && Number.isFinite(cue.start) && cue.start >= 0 && cue.start <= duration && cue.start >= previous;
    previous = cue?.start;
    return valid;
  });
}

export function planSerifTiming(serif, timing, duration, setting = {}, layout) {
  const chunks = splitSerifChunks(serif);
  let reason = null;
  if (!setting.enabled) {
    reason = 'disabled';
  } else if (chunks.length < 2) {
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
  const cues = chunks.map((text, index) => ({
    text,
    start: index === 0 && timing.cues[0].start < 0.1 ? 0 : timing.cues[index].start,
    end: timing.cues[index + 1]?.start ?? duration,
  }));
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
