export const PRIVATE_CLIP_FIELDS: readonly string[];
export function toPublicClip<T extends Record<string, unknown>>(data: T): T;
export function publicClipJson(text: string): string;
export function isClipJsonModule(id: unknown, dataDir: string): boolean;
export function stripPublicDataDir(dir: string): number;
export function isClipJsonImportWarning(message: unknown): boolean;
