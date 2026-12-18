// 集中線があるときだけ、既存の検査時刻を安全な範囲へ動かす。
export function outsideFocus(segment, preferred, start, end, span = 0) {
  const focus = segment.punchFx?.focus;
  if (!focus) {
    return preferred;
  }
  const windows = [
    [start, Math.min(end, focus.from - 0.05)],
    [Math.max(start, focus.to + 0.05), end],
  ].filter(([from, to]) => to > from && to - from >= span);
  for (const [from, to] of windows) {
    if (preferred >= from && preferred + span <= to) {
      return preferred;
    }
  }
  const after = windows.find(([from]) => from >= preferred);
  if (after) {
    return after[0];
  }
  return windows.length ? windows[0][0] : null;
}
