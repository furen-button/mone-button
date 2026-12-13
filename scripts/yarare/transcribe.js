import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanTranscript } from '../dev-server/lib/transcribe.js';
import { readJson, writeJson } from './project.js';

const run = promisify(execFile);

// Whisper は 1 ファイルを 30 秒の窓に詰めて処理するので、数秒の候補でも 1 件 10 秒前後かかる。
// 候補を無音でつないで 1 本にすると、叫びの「来た来た…」の繰り返しが後ろの候補まで続いて壊れたため、
// 1 候補 1 ファイルのまま、モデルの読み込みを 1 回にするため BATCH 件ずつ 1 回の whisper-cli に渡す。
const BATCH = 20;
const MARGIN_SEC = 0.3;

/** 候補の範囲を、転写結果の保存キーにする（候補を作り直しても範囲が同じなら使い回す）。 */
export const rangeKey = (c) => `${c.range.start.toFixed(2)}-${c.range.end.toFixed(2)}`;

/** Whisper の繰り返し（「来た来た来た…」「あああ…」）を、読める長さに詰める。 */
export function collapseRepeats(text) {
  return text
    .replace(/(.)\1{10,}/gu, (_m, ch) => ch.repeat(10))
    .replace(/(.{2,4}?)\1{5,}/gu, (_m, unit) => unit.repeat(5));
}

/** 配信ごとの転写結果（範囲キー → { text, raw }）を読む。 */
export function readTranscripts(dir) {
  const file = path.join(dir, 'transcripts.json');
  return fs.existsSync(file) ? readJson(file) : {};
}

export async function transcribeCandidates({ ctx, targets, ffmpeg, config }) {
  const byStream = new Map();
  for (const c of targets) {
    if (!byStream.has(c.videoId)) {
      byStream.set(c.videoId, []);
    }
    byStream.get(c.videoId).push(c);
  }
  for (const stream of ctx.project.streams) {
    const list = byStream.get(stream.videoId) ?? [];
    const dir = ctx.signalDir(stream.videoId);
    const store = readTranscripts(dir);
    const todo = list.filter((c) => !store[rangeKey(c)]);
    console.log(`  ${stream.videoId}: 文字起こし ${todo.length} 件（済み ${list.length - todo.length} 件）`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yarare-whisper-'));
    try {
      const started = Date.now();
      for (let i = 0; i < todo.length; i += BATCH) {
        const batch = todo.slice(i, i + BATCH);
        const wavs = [];
        for (const c of batch) {
          const wav = path.join(tmp, `${c.id}.wav`);
          const start = Math.max(0, c.range.start - MARGIN_SEC);
          const sec = c.range.end + MARGIN_SEC - start;
          await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', start.toFixed(3), '-t', sec.toFixed(3),
            '-i', ctx.sourcePath(stream), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
          wavs.push(wav);
        }
        // 温度フォールバック（既定）は残す。-nf で止めても速さはほぼ同じで（大きい叫び 20 件で 1 件 2.6 秒と 2.8 秒）、
        // 「来た来た来た…」が繰り返しのまま残った（フォールバック有りなら「きたきた…うわーそこまで」と取れる）。
        const args = ['-m', config.modelPath, '-l', config.language, '-nt', '-np', '-mc', '0', '-otxt'];
        for (const wav of wavs) {
          args.push('-f', wav);
        }
        await run(config.cli, args, { maxBuffer: 64 * 1024 * 1024, timeout: 30 * 60_000 });
        batch.forEach((c, k) => {
          const txt = `${wavs[k]}.txt`;
          const raw = fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8') : '';
          store[rangeKey(c)] = { text: collapseRepeats(cleanTranscript(raw)), raw: raw.trim() };
        });
        writeJson(path.join(dir, 'transcripts.json'), store);
        const done = Math.min(i + BATCH, todo.length);
        const perItem = (Date.now() - started) / 1000 / done;
        console.log(`  ${stream.videoId}: ${done}/${todo.length}（1 件 ${perItem.toFixed(1)} 秒）`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}
