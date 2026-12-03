export interface PoolClip {
  fileBaseName: string
  categories: string[]
  videoFile: { metadata: { uploadDate: string } }
}
export interface Question<T extends PoolClip = PoolClip> {
  a: T
  b: T
  newer: 'a' | 'b'
  gap: number
}
export function mulberry32(seed: number): () => number
export function dateDay(date: string): number
export function extractPool<T extends PoolClip>(clips: T[]): T[]
export const DIFFICULTIES: number[][]
export function createQuestions<T extends PoolClip>(clips: T[], seed: number): Question<T>[]
/** Seconds since the initial B playback ended; <= 1 earns the full bonus. */
export function calculateScore(correct: boolean, elapsedSinceBEndedSeconds: number, finalQuestion?: boolean): number
