// サムネイル工房（thumb.html）の配置の計算。外接矩形・吸着・距離・整列・等間隔。
// 矩形は { l, t, r, b }（キャンバスの座標、1280×720）。ブラウザと node のテストで同じものを使う。

export const CANVAS = { w: 1280, h: 720 };

// 層の位置（x, y, rotation）と層の中の矩形（layerBox: { x, y, w, h }）から、回転を含めた外接矩形を求める。
export function rotatedBounds(layer, box) {
  const rad = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const xs = [];
  const ys = [];
  for (const [px, py] of [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h],
  ]) {
    xs.push(layer.x + px * cos - py * sin);
    ys.push(layer.y + px * sin + py * cos);
  }
  return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

export function unionRects(rects) {
  if (!rects.length) {
    return null;
  }
  return {
    l: Math.min(...rects.map((r) => r.l)),
    t: Math.min(...rects.map((r) => r.t)),
    r: Math.max(...rects.map((r) => r.r)),
    b: Math.max(...rects.map((r) => r.b)),
  };
}

export function moveRect(rect, dx, dy) {
  return { l: rect.l + dx, t: rect.t + dy, r: rect.r + dx, b: rect.b + dy };
}

// 範囲選択の矩形（向きは問わない）と重なるか。触れているだけのものも入れる。
export function intersects(a, b) {
  return a.l <= b.r && b.l <= a.r && a.t <= b.b && b.t <= a.b;
}

// 範囲選択で拾う層か。重なっていても、範囲をまるごと含む層（背景や下地）は拾わない。
// キャンバスの外から始めた範囲は、キャンバスの中に切ってから比べる。
export function marqueeHits(marquee, rect, canvas = CANVAS) {
  const m = {
    l: Math.max(0, marquee.l),
    t: Math.max(0, marquee.t),
    r: Math.min(canvas.w, marquee.r),
    b: Math.min(canvas.h, marquee.b),
  };
  const covers = rect.l <= m.l && rect.t <= m.t && rect.r >= m.r && rect.b >= m.b;
  return intersects(marquee, rect) && !covers;
}

export function normalizeRect(x1, y1, x2, y2) {
  return { l: Math.min(x1, x2), t: Math.min(y1, y2), r: Math.max(x1, x2), b: Math.max(y1, y2) };
}

// 動かしている矩形の左・中央・右（上・中央・下）を、ほかの矩形とキャンバスの端・中央に吸着させる。
// 軸ごとに一番近い候補を 1 つ選び、threshold（キャンバスの座標）以内なら合わせる。
// 返り値の dx / dy は足す量、guides は合わせた位置の線（x は縦線、y は横線）。
export function snapRect(moving, others, threshold, canvas = CANVAS) {
  const targetsX = [0, canvas.w / 2, canvas.w];
  const targetsY = [0, canvas.h / 2, canvas.h];
  for (const o of others) {
    targetsX.push(o.l, (o.l + o.r) / 2, o.r);
    targetsY.push(o.t, (o.t + o.b) / 2, o.b);
  }
  const best = (points, targets) => {
    let found = null;
    for (const p of points) {
      for (const t of targets) {
        const d = t - p;
        if (Math.abs(d) <= threshold && (!found || Math.abs(d) < Math.abs(found.d))) {
          found = { d, at: t };
        }
      }
    }
    return found;
  };
  const x = best([moving.l, (moving.l + moving.r) / 2, moving.r], targetsX);
  const y = best([moving.t, (moving.t + moving.b) / 2, moving.b], targetsY);
  const guides = [];
  if (x) {
    guides.push({ axis: 'x', at: x.at });
  }
  if (y) {
    guides.push({ axis: 'y', at: y.at });
  }
  return { dx: x ? x.d : 0, dy: y ? y.d : 0, guides };
}

// 動かしている矩形から上下左右で一番近い矩形までの空き（px）。
// 左右は縦に重なっているもの、上下は横に重なっているものだけを見る。重なっているもの・max より遠いものは出さない。
export function gapsAround(moving, others, max = 400) {
  const result = [];
  const near = (side) => {
    let found = null;
    for (const o of others) {
      const overlapY = o.t < moving.b && moving.t < o.b;
      const overlapX = o.l < moving.r && moving.l < o.r;
      let gap = null;
      if (side === 'left' && overlapY) gap = moving.l - o.r;
      if (side === 'right' && overlapY) gap = o.l - moving.r;
      if (side === 'top' && overlapX) gap = moving.t - o.b;
      if (side === 'bottom' && overlapX) gap = o.t - moving.b;
      if (gap !== null && gap > 0.5 && gap <= max && (!found || gap < found.gap)) {
        found = { gap, o };
      }
    }
    return found;
  };
  for (const side of ['left', 'right', 'top', 'bottom']) {
    const f = near(side);
    if (!f) {
      continue;
    }
    const { o, gap } = f;
    if (side === 'left' || side === 'right') {
      const y = (Math.max(moving.t, o.t) + Math.min(moving.b, o.b)) / 2;
      const [from, to] = side === 'left' ? [o.r, moving.l] : [moving.r, o.l];
      result.push({ axis: 'x', from, to, at: y, gap: Math.round(gap) });
    } else {
      const x = (Math.max(moving.l, o.l) + Math.min(moving.r, o.r)) / 2;
      const [from, to] = side === 'top' ? [o.b, moving.t] : [moving.b, o.t];
      result.push({ axis: 'y', from, to, at: x, gap: Math.round(gap) });
    }
  }
  return result;
}

// 整列。items は [{ id, rect }]、ref は揃える基準の矩形（2 つ以上ならそれらの外接矩形、1 つならキャンバス）。
// kind: left / hcenter / right / top / vcenter / bottom。返り値は id ごとの { dx, dy }。
export function alignDeltas(items, kind, ref) {
  const out = {};
  for (const { id, rect } of items) {
    let dx = 0;
    let dy = 0;
    if (kind === 'left') dx = ref.l - rect.l;
    if (kind === 'right') dx = ref.r - rect.r;
    if (kind === 'hcenter') dx = (ref.l + ref.r) / 2 - (rect.l + rect.r) / 2;
    if (kind === 'top') dy = ref.t - rect.t;
    if (kind === 'bottom') dy = ref.b - rect.b;
    if (kind === 'vcenter') dy = (ref.t + ref.b) / 2 - (rect.t + rect.b) / 2;
    out[id] = { dx, dy };
  }
  return out;
}

// 等間隔。両端の 2 つは動かさず、間のものを空きが等しくなるように並べる（3 つ以上のとき）。
// axis: 'x'（横）/ 'y'（縦）。並びは中心の位置の順。
export function distributeDeltas(items, axis) {
  const out = {};
  if (items.length < 3) {
    return out;
  }
  const lo = axis === 'x' ? 'l' : 't';
  const hi = axis === 'x' ? 'r' : 'b';
  const sorted = [...items].sort((a, b) => a.rect[lo] + a.rect[hi] - (b.rect[lo] + b.rect[hi]));
  const span = sorted.at(-1).rect[hi] - sorted[0].rect[lo];
  const total = sorted.reduce((sum, item) => sum + item.rect[hi] - item.rect[lo], 0);
  const gap = (span - total) / (sorted.length - 1);
  let pos = sorted[0].rect[lo];
  for (const item of sorted) {
    const d = pos - item.rect[lo];
    out[item.id] = axis === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d };
    pos += item.rect[hi] - item.rect[lo] + gap;
  }
  return out;
}
