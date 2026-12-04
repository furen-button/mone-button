export interface SpeechRegion { start: number; end: number }
export interface DisplayOptions { tailSec: number; bridgeSec: number; minShowSec: number }
export interface SpeechOptions extends DisplayOptions {
  thresholdDb: number; gapSec: number; minRegionSec: number;
}
export const TIMING_DEFAULTS: SpeechOptions & {
  otherMinChars: number; otherMinSec: number; clusterGapChars: number; repeatRatio: number;
  affine: { mismatch: number; deletion: number; insertOpen: number; insertExtend: number };
};
export function speechRegions(samples: ArrayLike<number>, sampleRate?: number, options?: Partial<SpeechOptions>): SpeechRegion[];
export function rmsFromSamples(samples: ArrayLike<number>, sampleRate?: number): number[];
export function regionsFromRms(rms: number[], options?: Partial<SpeechOptions>): SpeechRegion[];
export function displayGroups(spans: (SpeechRegion | null)[], duration: number, options: DisplayOptions,
  others: SpeechRegion[]): { indices: number[]; start: number; end: number; showStart: number; showEnd: number }[];
