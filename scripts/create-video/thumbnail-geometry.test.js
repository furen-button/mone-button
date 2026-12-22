import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rotatedBounds,
  unionRects,
  intersects,
  marqueeHits,
  normalizeRect,
  snapRect,
  gapsAround,
  alignDeltas,
  distributeDeltas,
} from './thumbnail-geometry.js';

const near = (a, b) =>
  Object.keys(b).forEach((k) => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} vs ${b[k]}`));

test('thumbnail-geometry: rotated bounds cover the rotated box', () => {
  near(rotatedBounds({ x: 100, y: 50, rotation: 0 }, { x: -10, y: -5, w: 20, h: 10 }), { l: 90, t: 45, r: 110, b: 55 });
  // 90 度回すと幅と高さが入れ替わる。
  near(rotatedBounds({ x: 0, y: 0, rotation: 90 }, { x: 0, y: 0, w: 20, h: 10 }), { l: -10, t: 0, r: 0, b: 20 });
});

test('thumbnail-geometry: union, intersects and marquee rect', () => {
  assert.deepEqual(unionRects([]), null);
  assert.deepEqual(
    unionRects([
      { l: 0, t: 5, r: 10, b: 8 },
      { l: -3, t: 6, r: 4, b: 20 },
    ]),
    { l: -3, t: 5, r: 10, b: 20 },
  );
  assert.deepEqual(normalizeRect(10, 20, 0, 5), { l: 0, t: 5, r: 10, b: 20 });
  assert.equal(intersects({ l: 0, t: 0, r: 10, b: 10 }, { l: 10, t: 10, r: 20, b: 20 }), true);
  assert.equal(intersects({ l: 0, t: 0, r: 10, b: 10 }, { l: 11, t: 0, r: 20, b: 10 }), false);
  // 範囲をまるごと含む背景は拾わない。
  assert.equal(marqueeHits({ l: 10, t: 10, r: 50, b: 50 }, { l: 0, t: 0, r: 1280, b: 720 }), false);
  assert.equal(marqueeHits({ l: 10, t: 10, r: 50, b: 50 }, { l: 40, t: 40, r: 90, b: 90 }), true);
  // キャンバスの外から始めても、画面いっぱいの背景は拾わない。
  assert.equal(marqueeHits({ l: -30, t: 100, r: 300, b: 500 }, { l: 0, t: 0, r: 1280, b: 720 }), false);
});

test('thumbnail-geometry: snaps the nearest edge or center within threshold', () => {
  // 左端 3px でキャンバスの左端に寄る。
  const a = snapRect({ l: 3, t: 100, r: 103, b: 150 }, [], 6);
  assert.equal(a.dx, -3);
  assert.deepEqual(a.guides, [{ axis: 'x', at: 0 }]);
  // ほかの層の右端（500）に左端（504）が合う。縦はキャンバスの中央（360）に中心が合う。
  const b = snapRect({ l: 504, t: 330, r: 604, b: 392 }, [{ l: 300, t: 0, r: 500, b: 50 }], 6);
  assert.equal(b.dx, -4);
  assert.equal(b.dy, -1);
  // 遠ければ動かさない。
  assert.deepEqual(snapRect({ l: 100, t: 100, r: 200, b: 200 }, [], 6), { dx: 0, dy: 0, guides: [] });
});

test('thumbnail-geometry: gaps to the nearest neighbor on each side', () => {
  const gaps = gapsAround({ l: 100, t: 100, r: 200, b: 200 }, [
    { l: 0, t: 150, r: 76, b: 300 }, // 左に 24px（縦に重なる）
    { l: 300, t: 400, r: 400, b: 500 }, // 右だが縦に重ならない
    { l: 120, t: 260, r: 180, b: 300 }, // 下に 60px
  ]);
  assert.deepEqual(
    gaps.map((g) => [g.axis, g.gap, g.from, g.to]),
    [
      ['x', 24, 76, 100],
      ['y', 60, 200, 260],
    ],
  );
});

test('thumbnail-geometry: align to a reference rect', () => {
  const items = [
    { id: 'a', rect: { l: 10, t: 10, r: 30, b: 20 } },
    { id: 'b', rect: { l: 50, t: 40, r: 90, b: 80 } },
  ];
  const ref = unionRects(items.map((i) => i.rect));
  assert.deepEqual(alignDeltas(items, 'left', ref), { a: { dx: 0, dy: 0 }, b: { dx: -40, dy: 0 } });
  assert.deepEqual(alignDeltas(items, 'bottom', ref), { a: { dx: 0, dy: 60 }, b: { dx: 0, dy: 0 } });
  assert.deepEqual(alignDeltas(items, 'hcenter', ref), { a: { dx: 30, dy: 0 }, b: { dx: -20, dy: 0 } });
  // 1 つならキャンバスの中央へ。
  assert.deepEqual(alignDeltas([items[0]], 'vcenter', { l: 0, t: 0, r: 1280, b: 720 }), { a: { dx: 0, dy: 345 } });
});

test('thumbnail-geometry: distribute keeps both ends and equalizes gaps', () => {
  const items = [
    { id: 'c', rect: { l: 0, t: 0, r: 10, b: 10 } },
    { id: 'a', rect: { l: 100, t: 0, r: 120, b: 10 } },
    { id: 'b', rect: { l: 30, t: 0, r: 40, b: 10 } },
  ];
  // 幅の合計 40、両端 0〜120 なので空きは (120-40)/2 = 40。b は 50〜60 へ。
  assert.deepEqual(distributeDeltas(items, 'x'), { c: { dx: 0, dy: 0 }, b: { dx: 20, dy: 0 }, a: { dx: 0, dy: 0 } });
  assert.deepEqual(distributeDeltas(items.slice(0, 2), 'x'), {});
});
