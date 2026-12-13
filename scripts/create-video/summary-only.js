import fs from 'node:fs';
import { manifestPathFor } from './qc/manifest.js';
import { buildSummaryEntry, writeSummary } from './summary.js';

// 全パートのマニフェスト検証を終えてから書く。不一致時は概要欄・コメント・meta を変更しない。
export function rewriteSummaries({ targets, config, parts }) {
  if (config.summary.enabled === false) throw new Error('--summary-only は summary.enabled=true が必要です。');
  const prepared = targets.map(({ clips, part, videoOutPath }) => {
    const manifestPath = manifestPathFor(videoOutPath);
    if (!fs.existsSync(manifestPath)) throw new Error(`--summary-only: render.json がありません: ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!Array.isArray(manifest.segments)) throw new Error(`--summary-only: segments が不正です: ${manifestPath}`);
    const segments = manifest.segments.filter((segment) => segment.kind === 'clip');
    if (segments.length !== clips.length || segments.some((segment, i) => segment.base !== clips[i].base)) {
      throw new Error(`--summary-only: 選択したクリップと render.json のクリップ（順序を含む）が一致しません: ${manifestPath}`);
    }
    const totalSec = manifest.totalSec;
    if (!Number.isFinite(totalSec) || totalSec <= 0 || segments.some((segment, i) =>
      !Number.isFinite(segment.atSec) || segment.atSec < 0 || segment.atSec >= totalSec
      || (i > 0 && segment.atSec <= segments[i - 1].atSec))) {
      throw new Error(`--summary-only: render.json の時刻・総尺が不正です: ${manifestPath}`);
    }
    const entries = clips.map((clip, i) => buildSummaryEntry(clip, segments[i].atSec));
    return { videoOutPath, entries, totalSec, config, part, parts };
  });
  return prepared.map((args) => writeSummary(args));
}
