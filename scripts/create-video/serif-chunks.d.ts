export interface SerifCue { text: string; start: number; end: number }
export interface SerifTiming {
  source: 'auto' | 'manual';
  method?: 'speech' | 'proportional';
  confidence?: number;
  cues: SerifCue[];
}
export function splitSerifChunks(serif: string): string[];
export function chunkKey(text: string): string;
export const END_TOLERANCE_SEC: number;
export function validateSerifTiming(serif: string, timing: unknown, duration: number): boolean;
export function planSerifTiming(serif: string, timing: SerifTiming | undefined, duration: number,
  setting?: { enabled?: boolean }, layout?: string): { applied: boolean; cues: SerifCue[]; reason: string | null };
export function elementVisibleAt(element: { start?: number; end?: number; duration?: number }, at: number): boolean;
export function shiftSerifTiming(timing: SerifTiming, keepStart: number, duration: number): SerifTiming;
