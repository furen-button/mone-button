export interface Rect {
  l: number
  t: number
  r: number
  b: number
}
export type Delta = { dx: number; dy: number }
export type Guide = { axis: 'x' | 'y'; at: number }
export type Gap = { axis: 'x' | 'y'; from: number; to: number; at: number; gap: number }
export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
export const CANVAS: { w: number; h: number }
export function rotatedBounds(
  layer: { x: number; y: number; rotation: number },
  box: { x: number; y: number; w: number; h: number },
): Rect
export function unionRects(rects: Rect[]): Rect | null
export function moveRect(rect: Rect, dx: number, dy: number): Rect
export function intersects(a: Rect, b: Rect): boolean
export function marqueeHits(marquee: Rect, rect: Rect, canvas?: { w: number; h: number }): boolean
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect
export function snapRect(
  moving: Rect,
  others: Rect[],
  threshold: number,
  canvas?: { w: number; h: number },
): { dx: number; dy: number; guides: Guide[] }
export function gapsAround(moving: Rect, others: Rect[], max?: number): Gap[]
export function alignDeltas(items: { id: string; rect: Rect }[], kind: AlignKind, ref: Rect): Record<string, Delta>
export function distributeDeltas(items: { id: string; rect: Rect }[], axis: 'x' | 'y'): Record<string, Delta>
