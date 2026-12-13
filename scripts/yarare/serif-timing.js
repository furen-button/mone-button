import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEFAULTS } from '../create-video/config.js';
import { planSerifTiming, shiftSerifTiming, splitSerifChunks, validateSerifTiming } from '../create-video/serif-chunks.js';
import { estimateTimingFromWav } from '../create-video/serif-timing.js';

// 厳選のセリフを、言っている間だけ出すための表示区間（createVideo の telops.serif.timing が読む serifTiming）。
//   推定は npm run serifTiming と同じ（estimateTimingFromWav: Whisper の語の時刻 + 発話区間）で、音声は長尺の範囲から切る。
//   クリップ JSON は export で毎回作り直すので、結果は選択の clips[id].serifTiming に、推定した範囲 range と一緒に残す。
//   範囲かセリフを直すと古い扱いになり、export は付けない（createVideo は全文表示に戻り、QC が warn を出す）。
//   手で直したもの（source: manual）は推定し直さない。

const round3 = (n) => Math.round(n * 1000) / 1000;

/** createVideo の既定と同じ、1 つの表示を出しておく最短の秒。 */
export const MIN_SHOW_SEC = DEFAULTS.telops.serif.timing.minShowSec;

/** 選択に残した serifTiming が、今の範囲・セリフで推定したものか。 */
export function selectedTimingValid(clip) {
  const t = clip?.serifTiming;
  if (!t?.range || t.range.start !== clip.start || t.range.end !== clip.end) {
    return false;
  }
  const { range, ...timing } = t;
  return validateSerifTiming(clip.serif, timing, round3(clip.end - clip.start));
}

/**
 * 推定する id。既定は厳選（selection.best）で、only で id を指定できる。セリフが 2 かたまり（半角空白区切り）以上のものだけ。
 * 手で直したもの（source: manual）は除き、今の範囲・セリフで推定済みのものは force のときだけ推定し直す。
 */
export function timingTargets(selection, { only = null, video = null, force = false } = {}) {
  const ids = only ?? selection.best;
  return ids.filter((id) => {
    const clip = selection.clips[id];
    if (!clip) {
      throw new Error(`clips に無い id です: ${id}`);
    }
    if (video && clip.videoId !== video) {
      return false;
    }
    if (splitSerifChunks(clip.serif).length < 2 || clip.serifTiming?.source === 'manual') {
      return false;
    }
    return force || !selectedTimingValid(clip);
  });
}

/**
 * 書き出す 1 本の serifTiming。selected は選択のクリップ、clip は書き出す範囲とセリフ（mix で前と重なって頭を詰めたら
 * start が後ろにずれるので、その分だけ時刻をずらす）。無い・古いときは null。
 */
export function exportSerifTiming(selected, clip) {
  if (!clip.serif || !selected?.serifTiming || !selectedTimingValid(selected)) {
    return null;
  }
  const { range, ...timing } = selected.serifTiming;
  const duration = round3(clip.end - clip.start);
  const shifted = clip.start === selected.start ? timing : shiftSerifTiming(timing, clip.start - selected.start, duration);
  return validateSerifTiming(clip.serif, shifted, duration) ? shifted : null;
}

/** 表示の一覧（確認用）。「0.00–4.40 行けた！＋あ！」のように、一緒に出すかたまりを＋でつなぐ。 */
export function describeTiming(clip, timing) {
  const duration = round3(clip.end - clip.start);
  return planSerifTiming(clip.serif, timing, duration, { enabled: true }).cues
    .map((cue) => `${cue.start.toFixed(2)}–${cue.end.toFixed(2)} ${cue.text.replace(/\n/gu, '＋')}`).join(' | ');
}

/** 長尺の範囲を 16kHz モノラルの WAV に切り、表示区間を推定する。返す値は選択に残す形（range 付き）。 */
export async function estimateClipTiming({ ffmpeg, whisper, src, clip, minShowSec = MIN_SHOW_SEC }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-serif-timing-'));
  try {
    const wav = path.join(dir, 'audio.wav');
    const duration = round3(clip.end - clip.start);
    execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', String(clip.start), '-i', src, '-t', String(duration),
      '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], { stdio: 'pipe' });
    const timing = await estimateTimingFromWav({ whisper, wav, dir, serif: clip.serif, duration, minShowSec });
    return { range: { start: clip.start, end: clip.end }, ...timing };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
