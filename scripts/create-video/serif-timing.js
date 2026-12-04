import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadConfig, parseArgs, projectRoot } from './config.js';
import { collectClips } from './select.js';
import { resolveFfmpeg, probeDuration } from './ffmpeg.js';
import { splitSerifChunks, validateSerifTiming, planSerifTiming } from './serif-chunks.js';
import { estimateSerifTiming, speechRegions, whisperTokens } from './serif-align.js';
import { normalizeForRuby, resolveWhisperConfig, toRuby, toRubyTokens } from '../dev-server/lib/transcribe.js';
import { loadEnv } from '../youtube-upload/env.js';

export function shouldEstimate(clip, duration, force = false) {
  const { serif, serifTiming } = clip.data;
  return splitSerifChunks(serif).length >= 2 && serifTiming?.source !== 'manual'
    && (force || !validateSerifTiming(serif, serifTiming, duration));
}

// RIFF のチャンクをたどる。LIST 等に含まれる文字列 "data" を音声と誤認しない。
export function wavSamples(buffer) {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('PCM WAV ではありません。');
  }
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const type = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (type === 'data') {
      const length = Math.floor(Math.min(size, buffer.length - offset - 8) / 2);
      return Float64Array.from({ length }, (_, index) => buffer.readInt16LE(offset + 8 + index * 2) / 32768);
    }
    offset += 8 + size + size % 2;
  }
  throw new Error('WAV の data チャンクがありません。');
}

export async function runSerifTiming(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts['dry-run'] !== undefined && typeof opts['dry-run'] !== 'boolean') {
    throw new Error('--dry-run は値を取りません。');
  }
  const config = loadConfig(argv);
  const only = opts.only === undefined ? null : new Set(String(opts.only).split(',').map((base) => base.replace(/\.json$/u, '')));
  const selected = collectClips(config);
  if (only && [...only].some((base) => !selected.some((clip) => clip.base === base))) {
    throw new Error('--only に選択対象外の base が含まれています。');
  }
  const clips = selected.filter((clip) => !only || only.has(clip.base));
  const tools = resolveFfmpeg();
  let whisper;
  const results = [];
  for (const clip of clips) {
    if (splitSerifChunks(clip.data.serif).length < 2 || clip.data.serifTiming?.source === 'manual') {
      console.log(`skip: ${clip.base}（単一かたまり / manual）`);
      continue;
    }
    const videoPath = path.join(projectRoot, 'public/videos', `${clip.base}.mp4`);
    const duration = probeDuration(tools.ffprobe, videoPath);
    if (!shouldEstimate(clip, duration, opts.force === true)) {
      console.log(`skip: ${clip.base}（有効な時刻あり）`);
      continue;
    }
    whisper ??= resolveWhisperConfig(loadEnv(projectRoot), projectRoot);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mone-serif-timing-'));
    try {
      const wav = path.join(dir, 'audio.wav');
      const prefix = path.join(dir, 'transcript');
      execFileSync(tools.ffmpeg, ['-nostdin', '-v', 'error', '-y', '-i', videoPath,
        '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], { stdio: 'pipe' });
      console.log(`推定中: ${clip.base}`);
      const whisperArgs = ['-m', whisper.modelPath, '-l', whisper.language, '-mc', '0', '-np', '-ojf',
        '-of', prefix, '-f', wav];
      try {
        execFileSync(whisper.cli, whisperArgs, { stdio: 'pipe', timeout: 120000 });
      } catch (error) {
        if (error.signal !== 'SIGABRT') {
          throw error;
        }
        console.log('Whisper が異常終了したため CPU で再試行します。');
        execFileSync(whisper.cli, [...whisperArgs, '-ng'], { stdio: 'pipe', timeout: 120000 });
      }
      const tokens = whisperTokens(JSON.parse(fs.readFileSync(`${prefix}.json`, 'utf8')));
      const regions = speechRegions(wavSamples(fs.readFileSync(wav)));
      const timing = await estimateSerifTiming({ serif: clip.data.serif, tokens, regions, duration,
        minShowSec: config.telops.serif.timing.minShowSec, toRuby, toRubyTokens, normalizeText: normalizeForRuby }).catch((error) => {
        throw new Error(`${clip.base}: ${error.message}`);
      });
      if (!validateSerifTiming(clip.data.serif, timing, duration)) {
        throw new Error(`${clip.base}: 推定した時刻が不正です。`);
      }
      if (opts['dry-run'] !== true) {
        const current = JSON.parse(fs.readFileSync(clip.filePath, 'utf8'));
        // 推定中に手修正された場合も上書きしない。
        if (current.serif !== clip.data.serif || current.serifTiming?.source === 'manual') {
          throw new Error(`${clip.base}: 推定中にデータが変更されました。`);
        }
        fs.writeFileSync(clip.filePath, JSON.stringify({ ...current, serifTiming: timing }, null, 2));
      }
      results.push({ base: clip.base, chunks: timing.cues.length,
        display: planSerifTiming(clip.data.serif, timing, duration, { enabled: true }).cues
          .map((cue) => `${cue.start.toFixed(2)}–${cue.end.toFixed(2)} ${cue.text.replace(/\n/gu, '＋')}`).join(' | '),
        method: timing.method, confidence: timing.confidence,
        hiddenSec: timing.diagnostics.others.reduce((sum, span) => sum + span.end - span.start, 0).toFixed(2),
        warnings: timing.diagnostics.warnings.join(' / '), timing });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  console.table(results.map(({ timing, ...row }) => row));
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSerifTiming().catch((error) => {
    // 子プロセスの stderr（モデルの絶対パス等）は公開しない。
    console.error(error.status !== undefined ? `推定プロセスが失敗しました（status=${error.status}）。` : error.message);
    process.exitCode = 1;
  });
}
