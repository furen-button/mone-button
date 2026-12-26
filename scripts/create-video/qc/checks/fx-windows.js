// 集中線や、クリップごとの編集（config.edits）の加工があるときだけ、既存の検査時刻を安全な範囲へ動かす。
export function outsideFocus(segment, preferred, start, end, span = 0) {
  const busy = [segment.punchFx?.focus, ...(segment.edit?.fx ?? [])].filter(Boolean).sort((a, b) => a.from - b.from);
  if (busy.length === 0) {
    return preferred;
  }
  const windows = [];
  let from = start;
  for (const item of busy) {
    windows.push([from, Math.min(end, item.from - 0.05)]);
    from = Math.max(from, item.to + 0.05);
  }
  windows.push([from, end]);
  const usable = windows.filter(([a, b]) => b > a && b - a >= span);
  for (const [a, b] of usable) {
    if (preferred >= a && preferred + span <= b) {
      return preferred;
    }
  }
  const after = usable.find(([a]) => a >= preferred);
  if (after) {
    return after[0];
  }
  return usable.length ? usable[0][0] : null;
}
