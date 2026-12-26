import { outsideFocus } from './fx-windows.js';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { cameraRectAt } from '../../camera.js';
import { staticCameraFilter } from '../../camera-render.js';
import { reframeFilters } from '../../reframe.js';

const __filename = fileURLToPath(import.meta.url);
const moduleDir = path.dirname(__filename);

export function runSyncChecks({ tools, videoPath, manifest, config, workDir }) {
  if (!manifest) {
    return [
      result('info', 'sync_audio_skip', 'manifest が無いため A/V 同期検査をスキップします。'),
      result('info', 'sync_phash_skip', 'manifest が無いためクリップ同一性検査をスキップします。'),
    ];
  }
  const python = String(config.qc.python || 'python3');
  const results = [];
  const segments = (manifest.segments || []).filter((segment) => segment.kind === 'clip');
  results.push(...runAudioSyncChecks({ tools, videoPath, segments, config, workDir, python }));
  results.push(...runPhashChecks({ tools, videoPath, segments, manifest, config, workDir, python }));
  return results;
}

function runAudioSyncChecks({ tools, videoPath, segments, config, workDir, python }) {
  if (!hasPythonModule(python, 'numpy')) {
    return [result('info', 'sync_audio_numpy_skip', 'numpy が無いため A/V 同期検査をスキップします。')];
  }
  const results = [];
  const dir = path.join(workDir, 'qc-sync');
  fs.mkdirSync(dir, { recursive: true });
  const driftThreshold = Number(config.qc.thresholds.driftMs) / 1000;
  const minCorrelation = Number(config.qc.thresholds.minSyncCorrelation);

  for (const segment of segments) {
    if (!segment.sourcePath || !fs.existsSync(resolvePath(segment.sourcePath))) {
      results.push(result('info', 'sync_audio_source_skip', `${segment.base} のソース音声が無いため A/V 同期検査をスキップします。`));
      continue;
    }
    const sourceWav = path.join(dir, `${safeName(segment.base)}-source.wav`);
    const targetWav = path.join(dir, `${safeName(segment.base)}-target.wav`);
    // 入りのトランジション（ホイップ・音のフェード・SE）の間は音が元と違うので、その後ろの 2 秒で合わせる。
    const skip = audioSyncSample(segment, tools);
    if (skip === null || skip + 2 > Number(segment.durationSec)) {
      results.push(result('info', 'sync_audio_transition_skip', `${segment.base} はトランジションの後に比べる長さが無いため A/V 同期検査をスキップします。`));
      continue;
    }
    const sourceOk = extractAudio({ ffmpeg: tools.ffmpeg, inputPath: resolvePath(segment.sourcePath), outPath: sourceWav, start: skip, duration: 2 });
    const expectedAt = Number(segment.atSec) + skip;
    const windowStart = Math.max(0, expectedAt - 1);
    const targetOk = extractAudio({ ffmpeg: tools.ffmpeg, inputPath: videoPath, outPath: targetWav, start: windowStart, duration: 4 });
    if (!sourceOk || !targetOk) {
      results.push(result('info', 'sync_audio_extract_skip', `${segment.base} の音声抽出に失敗したため A/V 同期検査をスキップします。`));
      continue;
    }

    const measured = measureAudioOffset({ python, sourceWav, targetWav });
    if (!measured) {
      results.push(result('info', 'sync_audio_measure_skip', `${segment.base} の相互相関を計算できませんでした。`));
      continue;
    }
    if (measured.correlation < minCorrelation) {
      results.push(result(
        'warn',
        'sync_audio_low_correlation',
        `${segment.base} は音声特徴が弱く同期位置を確定できません。`,
        `correlation=${measured.correlation.toFixed(3)} / 下限 ${minCorrelation}`,
      ));
      continue;
    }
    const actualAt = windowStart + measured.targetOffsetSec;
    const drift = actualAt - expectedAt;
    if (Math.abs(drift) > driftThreshold) {
      results.push(result(
        'error',
        'sync_audio_drift',
        `${segment.base} の音声位置が ${Math.round(drift * 1000)}ms ずれています。`,
        `実測 ${actualAt.toFixed(3)}s / 期待 ${expectedAt.toFixed(3)}s`,
      ));
    }
  }
  return results;
}

function runPhashChecks({ tools, videoPath, segments, manifest, config, workDir, python }) {
  if (!hasPythonModule(python, 'cv2')) {
    return [result('info', 'sync_phash_cv2_skip', 'cv2 が無いためクリップ同一性検査をスキップします。')];
  }
  const results = [];
  const dir = path.join(workDir, 'qc-phash');
  fs.mkdirSync(dir, { recursive: true });
  const threshold = Number(config.qc.thresholds.phashDistance);
  const size = manifest.signature || {};

  for (const segment of segments) {
    if (segment.zoom) {
      results.push(result('info', 'sync_phash_zoom_skip', `${segment.base} はズーム済みのため pHash 同一性検査をスキップします。`));
      continue;
    }
    if (!segment.sourcePath || !fs.existsSync(resolvePath(segment.sourcePath))) {
      results.push(result('info', 'sync_phash_source_skip', `${segment.base} のソース映像が無いためクリップ同一性検査をスキップします。`));
      continue;
    }
    // 入りのトランジション中は画面が流れているので、その区間が終わってから比べる。
    const compareCrop = (segment.camera?.applied || segment.reframe?.applied) ? reframeCompareCrop(size, segment) : centerCompareCrop(size);
    if (!compareCrop) {
      results.push(result('info', 'sync_phash_telop_skip', `${segment.base} はテロップ外の比較範囲が狭いためpHash検査をスキップします。`));
      continue;
    }
    const preferred = afterAnnounce(segment, afterTransitionIn(segment, Math.min(0.2, Math.max(0.05, Number(segment.durationSec) / 2))));
    const offset = outsideFocus(segment, preferred,
      afterAnnounce(segment, afterTransitionIn(segment, 0.05)),
      segment.transition?.out?.start ?? Number(segment.durationSec));
    if (offset === null || offset >= Number(segment.durationSec)) {
      results.push(result('info', 'sync_phash_telop_skip', `${segment.base} は中央の予告が終わった後に比べる長さが無いためpHash検査をスキップします。`));
      continue;
    }
    const at = Number(segment.atSec) + offset;
    const sourceFrame = path.join(dir, `${safeName(segment.base)}-source.png`);
    const targetFrame = path.join(dir, `${safeName(segment.base)}-target.png`);
    const sourceOk = extractFrame({
      ffmpeg: tools.ffmpeg,
      inputPath: resolvePath(segment.sourcePath),
      outPath: sourceFrame,
      at: offset,
      vf: sourceCompareFilters(segment, size, compareCrop, offset),
    });
    const targetOk = extractFrame({ ffmpeg: tools.ffmpeg, inputPath: videoPath, outPath: targetFrame, at, vf: compareCrop });
    if (!sourceOk || !targetOk) {
      results.push(result('info', 'sync_phash_extract_skip', `${segment.base} のフレーム抽出に失敗しました。`));
      continue;
    }
    const distance = phashDistance({ python, left: sourceFrame, right: targetFrame });
    if (distance === null) {
      results.push(result('info', 'sync_phash_measure_skip', `${segment.base} の pHash を計算できませんでした。`));
      continue;
    }
    if (distance > threshold) {
      results.push(result(
        'error',
        'sync_phash_mismatch',
        `${segment.base} の先頭フレームがソースと一致しません。`,
        `pHash distance=${distance} / 上限 ${threshold}`,
      ));
    }
  }
  return results;
}

// 新しい構図は上のタイトル帯・下のセリフを外して顔付近で比較する。旧 manifest は元の範囲を保つ。
export function reframeCompareCrop(size, segment) {
  const reframe = segment.reframe;
  if (segment.serifRange) {
    const top = Math.max(size.height * 0.25, segment.serifRange.bottom + size.height * 0.025);
    const bottom = size.height * 0.75;
    if (bottom - top < size.height * 0.05) {
      return null;
    }
    return `crop=${even(size.width * 0.7)}:${even(bottom - top)}:${even(size.width * 0.15)}:${even(top)}`;
  }
  if (reframe?.target) {
    return `crop=${even(size.width * 0.7)}:${even(size.height * 0.28)}:${even(size.width * 0.15)}:${even(size.height * 0.25)}`;
  }
  return `crop=${even(size.width * 0.7)}:${even(size.height * 0.25)}:${even(size.width * 0.15)}:${even(size.height * 0.5)}`;
}

// 元映像を出力と同じ構図にしてから比較範囲を切る。reframe のクリップは同じ矩形で切り出して拡大する。
export function sourceCompareFilters(segment, size, compareCrop, offset = 0) {
  if (segment.camera?.applied) {
    const camera = segment.camera;
    return `scale=${camera.from.width}:${camera.from.height},setsar=1,${staticCameraFilter(cameraRectAt(camera.keyframes, offset, camera.from, camera.aspect), size)},${compareCrop}`;
  }
  const framing = segment.reframe?.applied
    ? [reframeFilters(segment.reframe, size)]
    : [
      `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease`,
      `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`,
    ];
  return [...framing, 'setsar=1', compareCrop].join(',');
}

function centerCompareCrop(size) {
  const width = Number(size.width) || 1280;
  const height = Number(size.height) || 720;
  const cropWidth = even(Math.round(width * 0.55));
  const cropHeight = even(Math.round(height * 0.45));
  const x = even(Math.round((width - cropWidth) / 2));
  const y = even(Math.round(height * 0.22));
  return `crop=${cropWidth}:${cropHeight}:${x}:${y}`;
}

function extractAudio({ ffmpeg, inputPath, outPath, start, duration }) {
  try {
    execFileSync(ffmpeg, [
      '-y',
      '-hide_banner',
      '-v', 'error',
      '-ss', formatSeconds(start),
      '-i', inputPath,
      '-vn',
      '-ac', '1',
      '-ar', '16000',
      '-t', String(duration),
      outPath,
    ], { stdio: 'ignore' });
    return fs.existsSync(outPath);
  } catch {
    return false;
  }
}

function extractFrame({ ffmpeg, inputPath, outPath, at, vf = null }) {
  const args = [
    '-y',
    '-hide_banner',
    '-v', 'error',
    '-ss', formatSeconds(at),
    '-i', inputPath,
  ];
  if (vf) {
    args.push('-vf', vf);
  }
  args.push('-frames:v', '1', outPath);
  try {
    execFileSync(ffmpeg, args, { stdio: 'ignore' });
    return fs.existsSync(outPath);
  } catch {
    return false;
  }
}

function measureAudioOffset({ python, sourceWav, targetWav }) {
  try {
    const out = execFileSync(python, [
      path.join(moduleDir, '..', 'sync_xcorr.py'),
      '--source', sourceWav,
      '--target', targetWav,
    ], { encoding: 'utf8' });
    const json = JSON.parse(out);
    if (!Number.isFinite(Number(json.targetOffsetSec))) {
      return null;
    }
    return {
      targetOffsetSec: Number(json.targetOffsetSec),
      correlation: Number(json.correlation) || 0,
    };
  } catch {
    return null;
  }
}

function phashDistance({ python, left, right }) {
  try {
    const out = execFileSync(python, [
      path.join(moduleDir, '..', 'phash.py'),
      'compare',
      '--left', left,
      '--right', right,
    ], { encoding: 'utf8' });
    const json = JSON.parse(out);
    return Number.isFinite(Number(json.distance)) ? Number(json.distance) : null;
  } catch {
    return null;
  }
}

function hasPythonModule(python, moduleName) {
  try {
    execFileSync(python, ['-c', `import ${moduleName}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function resolvePath(filePath) {
  return path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
}

// 中央に大きく出す予告（telops.announce）は比較範囲を覆うので、消えた 50ms 後まで送る。
export function afterAnnounce(segment, offset) {
  const end = Math.max(0, ...(segment.telops || []).filter((el) => el.name === 'announce').map((el) => Number(el.end) || 0));
  return end > 0 ? Math.max(offset, end + 0.05) : offset;
}

// 音声の同期検査を始める秒（セグメント先頭から）。入りのトランジションと、その頭に重ねた SE が鳴り終わる所まで送る。
// SE が台詞より大きいと、相互相関が SE の所に合って数百 ms のずれに見えるため。
const seDurations = new Map();
export function audioSyncSkip(segment, tools = {}) {
  const transition = segment.transition;
  if (!transition?.in) {
    return 0;
  }
  let end = Number(transition.in.end) || 0;
  const file = transition.se?.file;
  if (file) {
    if (!seDurations.has(file)) {
      seDurations.set(file, probeSeconds(tools.ffprobe, resolvePath(file)));
    }
    end = Math.max(end, Number(transition.in.start || 0) + (seDurations.get(file) ?? 1));
  }
  return end > 0 ? end + 0.05 : 0;
}

// 効果音が鳴っている区間を避けた 2 秒。入りの既存 SE の規則はそのまま使う。
export function audioSyncSample(segment, tools = {}) {
  let start = audioSyncSkip(segment, tools);
  const end = segment.transition?.out?.start ?? Number(segment.durationSec);
  const windows = [segment.punchFx?.se, segment.startSe, ...(segment.edit?.se ?? [])].filter(Boolean).map((se) => {
    const file = se.file;
    if (!seDurations.has(file)) {
      seDurations.set(file, probeSeconds(tools.ffprobe, resolvePath(file)));
    }
    const duration = se.fadeOut ?? seDurations.get(file) ?? 1;
    return { from: Math.max(0, se.at - 0.05), to: se.at + duration + 0.05 };
  }).sort((left, right) => left.from - right.from);
  for (const window of windows) {
    if (start + 2 <= window.from) {
      break;
    }
    if (start < window.to) {
      start = window.to;
    }
  }
  return start + 2 <= end ? start : null;
}

function probeSeconds(ffprobe, filePath) {
  try {
    const out = execFileSync(ffprobe || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath], { encoding: 'utf8' });
    const value = Number(out.trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

// セグメント先頭からの検査位置。入りのトランジションがあれば、その区間の 50ms 後まで送る。
export function afterTransitionIn(segment, offset) {
  const end = Number(segment.transition?.in?.end);
  return Number.isFinite(end) && end > 0 ? Math.max(offset, end + 0.05) : offset;
}

function formatSeconds(value) {
  return Number(value).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function safeName(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, '_');
}

function even(value) {
  return Math.max(2, Math.round(value / 2) * 2);
}

function result(level, code, message, detail = null) {
  return { level, code, message, ...(detail ? { detail } : {}) };
}
