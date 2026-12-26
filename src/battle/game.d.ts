export interface PoolClip {
  fileBaseName: string
  categories: string[]
  videoFile: { metadata: { uploadDate: string } }
}
export interface Round<T extends PoolClip = PoolClip> {
  /** 画面に出す順（A〜D） */
  cards: T[]
  /** 古い順に並べた cards の添字 */
  answer: number[]
}
export function mulberry32(seed: number): () => number
export function dateDay(date: string): number
export function extractPool<T extends PoolClip>(clips: T[]): T[]
export const CARD_COUNT: number
export const MIN_GAP_DAYS: number
export function createRound<T extends PoolClip>(clips: T[], seed: number): Round<T>
/** 位置まで合っている枚数（4 枚の並べ替えなので 0・1・2・4 のどれか） */
export function countCorrect(order: (number | null)[], answer: number[]): number
