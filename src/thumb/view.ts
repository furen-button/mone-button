// サムネイル工房の表示の倍率と位置（キャンバスの外側の見え方だけで、保存する絵には関わらない）。
// 表示の倍率。fit はキャンバスを作業域いっぱいに合わせる。scale は 1 = 1280×720 を等倍で表示。
export type View = { fit: boolean; scale: number; x: number; y: number }
export const FIT_VIEW: View = { fit: true, scale: 1, x: 0, y: 0 }
export const MIN_SCALE = 0.1
export const MAX_SCALE = 4
const PAD = 20

export function clampScale(scale: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}
// 作業域の大きさから、Fit のときの倍率を求める。
export function fitScale(area: { w: number; h: number }) {
  return clampScale(Math.min((area.w - PAD * 2) / 1280, (area.h - PAD * 2) / 720))
}
