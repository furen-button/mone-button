// ffmpeg のフィルタに渡す時刻の式を作る小道具。

// 時刻 v のキーフレーム [[秒, 値], ...] の折れ線を ffmpeg の式にする（最初より前・最後より後は端の値）。
// 同じ秒が 2 つ続くと、その秒で値が跳ぶ。
export function kfExpr(list, v = 't') {
  if (!list.length) return '0';
  let expr = String(list[list.length - 1][1]);
  for (let i = list.length - 1; i >= 1; i -= 1) {
    const [t0, v0] = list[i - 1];
    const [t1, v1] = list[i];
    const seg = t1 > t0 ? `${v0}+(${v1 - v0})*(${v}-${t0.toFixed(3)})/${(t1 - t0).toFixed(3)}` : String(v1);
    expr = `if(lt(${v},${t1.toFixed(3)}),${seg},${expr})`;
  }
  return `if(lt(${v},${list[0][0].toFixed(3)}),${list[0][1]},${expr})`;
}

// kfExpr と同じ折れ線を JS で求める（プレビューや検算用）。
export function kfValue(list, t) {
  if (!list.length) return 0;
  if (t < list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i += 1) {
    const [t0, v0] = list[i - 1];
    const [t1, v1] = list[i];
    if (t < t1) return t1 > t0 ? v0 + (v1 - v0) * ((t - t0) / (t1 - t0)) : v1;
  }
  return list[list.length - 1][1];
}
