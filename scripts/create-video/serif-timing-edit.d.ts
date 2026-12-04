import type { SerifCue, SerifTiming } from './serif-chunks.js';
import type { DisplayOptions, SpeechRegion } from './serif-align.js';
export interface CueGroup { indices: number[]; start: number; end: number }
export function cueGroups(cues: SerifCue[]): CueGroup[];
export function assignmentFromCues(cues: SerifCue[], regions: SpeechRegion[], tailSec?: number): number[][];
export function isAssignmentOrdered(assignment: number[][], chunkCount: number): boolean;
export function defaultAssignment(serif: string, regions: SpeechRegion[]): number[][];
export function timingFromAssignment(input: {
  serif: string; regions: SpeechRegion[]; assignment: number[][]; duration: number; options?: Partial<DisplayOptions> & { hints?: SerifCue[] };
}): SerifTiming;
export function moveGroupEdge(cues: SerifCue[], groupIndex: number, edge: 'start' | 'end', time: number, duration: number): SerifCue[];
export function normalizeManualSerifTiming(timing: unknown, serif: string, duration: number): SerifTiming | null;
export function joinGroups(cues: SerifCue[], groupIndex: number): SerifCue[];
export function splitGroup(cues: SerifCue[], groupIndex: number, boundary: number, options: {
  serif: string; regions?: SpeechRegion[]; tailSec?: number; bridgeSec?: number;
}): SerifCue[];
