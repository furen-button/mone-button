import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { escapeFilterPath } from '../create-video/ass.js';
import { writeJson, readJson } from './project.js';

// 長尺の配信を 1 回だけ通して、やられ・叫びを探すための時系列を取る。
// 結果は cache/yarare/<videoId>/ に置き、条件（fps・ゲーム画面の範囲）が同じなら使い回す。
//   yavg.txt / ymax.txt … ゲーム画面の輝度（平均・最大）。暗転＝やられの目印
//   loudness.txt         … ebur128 の momentary loudness（10Hz）。叫びの目印
//   chat.json            … ライブチャット（配信先頭からの秒・投稿者・本文）

/** ffmpeg を走らせ、-progress の out_time で進み具合を出す。失敗したら stderr の末尾を付けて投げる。 */
export function runFfmpeg(ffmpeg, args, { label, durationSec }) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostats', '-v', 'error', '-progress', 'pipe:1', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let lastShown = 0;
    const started = Date.now();
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-4000);
    });
    child.stdout.on('data', (d) => {
      const m = String(d).match(/out_time_us=(\d+)/g);
      if (!m || !durationSec) {
        return;
      }
      const sec = Number(m.at(-1).split('=')[1]) / 1e6;
      if (Date.now() - lastShown > 60_000) {
        lastShown = Date.now();
        const pct = Math.min(100, (sec / durationSec) * 100);
        const speed = sec / ((Date.now() - started) / 1000);
        console.log(`  ${label}: ${pct.toFixed(1)}%（${speed.toFixed(1)} 倍速）`);
      }
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${label}: ffmpeg が失敗しました（${signal ?? code}）\n${stderr.trim()}`));
      }
    });
  });
}

/** ffprobe で動画全体の長さ（秒）を読む。 */
export function probeDuration(ffprobe, file) {
  const out = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
    encoding: 'utf8',
  });
  return Number(out.trim());
}

/** 出力の 480x270 縮小画面でのゲーム画面の crop（偶数 px）を返す。 */
export function gameAreaCrop(area, width = 480, height = 270) {
  const even = (n) => Math.max(0, Math.round(n / 2) * 2);
  const x = Math.min(even(area.x * width), width - 2);
  const y = Math.min(even(area.y * height), height - 2);
  const w = Math.max(2, Math.min(even(area.w * width), width - x));
  const h = Math.max(2, Math.min(even(area.h * height), height - y));
  return { w, h, x, y };
}

/** ゲーム画面の輝度（YAVG・YMAX）を fps ごとに書き出す。 */
export async function scanVideo({ ffmpeg, input, dir, fps, gameArea, durationSec, label }) {
  const params = { fps, gameArea };
  const doneFile = path.join(dir, 'video.done.json');
  if (fs.existsSync(doneFile) && JSON.stringify(readJson(doneFile).params) === JSON.stringify(params)) {
    console.log(`  ${label}: 映像は取得済み（${path.relative(process.cwd(), dir)}）`);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  const crop = gameAreaCrop(gameArea);
  const yavgTmp = path.join(dir, 'yavg.txt.tmp');
  const ymaxTmp = path.join(dir, 'ymax.txt.tmp');
  const vf = [
    `fps=${fps}`,
    'scale=480:270',
    `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
    'signalstats',
    `metadata=print:key=lavfi.signalstats.YAVG:file='${escapeFilterPath(yavgTmp)}'`,
    `metadata=print:key=lavfi.signalstats.YMAX:file='${escapeFilterPath(ymaxTmp)}'`,
  ].join(',');
  const started = Date.now();
  // videotoolbox は macOS だけ。ほかの OS で指定するとデコーダの作成に失敗する（WSL で確認）。
  const hwaccel = process.platform === 'darwin' ? ['-hwaccel', 'videotoolbox'] : [];
  await runFfmpeg(ffmpeg, [...hwaccel, '-i', input, '-an', '-sn', '-vf', vf, '-f', 'null', '-'], {
    label: `${label} 映像`,
    durationSec,
  });
  fs.renameSync(yavgTmp, path.join(dir, 'yavg.txt'));
  fs.renameSync(ymaxTmp, path.join(dir, 'ymax.txt'));
  writeJson(doneFile, { params, input: path.basename(input), sec: (Date.now() - started) / 1000 });
  console.log(`  ${label}: 映像 完了（${((Date.now() - started) / 60000).toFixed(1)} 分）`);
}

/** 音声の momentary loudness（ebur128 の M、10Hz）を書き出す。 */
export async function scanAudio({ ffmpeg, input, dir, durationSec, label }) {
  const out = path.join(dir, 'loudness.txt');
  if (fs.existsSync(out)) {
    console.log(`  ${label}: 音声は取得済み`);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${out}.tmp`;
  const af = `ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file='${escapeFilterPath(tmp)}'`;
  await runFfmpeg(ffmpeg, ['-i', input, '-vn', '-sn', '-af', af, '-f', 'null', '-'], {
    label: `${label} 音声`,
    durationSec,
  });
  fs.renameSync(tmp, out);
  console.log(`  ${label}: 音声 完了`);
}

/** "1:02:03" / "2:03" / "-0:05" を秒にする。 */
export function parseElapsed(text) {
  const s = String(text ?? '').trim();
  const sign = s.startsWith('-') ? -1 : 1;
  const parts = s.replace(/^-/, '').split(':').map(Number);
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  return sign * parts.reduce((acc, n) => acc * 60 + n, 0);
}

/** yt-comment-archiver の parquet から 1 配信のチャットを duckdb CLI で抜き出す。 */
export function exportChat({ parquet, videoId, dir, label }) {
  const out = path.join(dir, 'chat.json');
  if (fs.existsSync(out)) {
    console.log(`  ${label}: チャットは取得済み`);
    return;
  }
  if (!parquet) {
    console.warn(`  ⚠️ ${label}: LIVE_CHAT_PARQUET が未設定なのでチャットを使いません`);
    return;
  }
  if (!fs.existsSync(parquet)) {
    throw new Error(`LIVE_CHAT_PARQUET が見つかりません: ${parquet}`);
  }
  const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const sql = `SELECT elapsed_time, author_channel_id, type, message FROM read_parquet(${quote(parquet)}) ` +
    `WHERE video_id = ${quote(videoId)}`;
  const text = execFileSync('duckdb', ['-json', '-c', sql], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const rows = text.trim() ? JSON.parse(text) : [];
  const messages = rows
    .map((r) => ({ t: parseElapsed(r.elapsed_time), author: r.author_channel_id, type: r.type, text: r.message ?? '' }))
    .filter((m) => m.t !== null)
    .sort((a, b) => a.t - b.t);
  fs.mkdirSync(dir, { recursive: true });
  writeJson(out, { videoId, count: messages.length, messages });
  console.log(`  ${label}: チャット ${messages.length} 件`);
}

/** ffmpeg の metadata=print の出力（pts_time と key=value の組）を [秒, 値] の列にする。 */
export function readMetadataSeries(file, key) {
  const times = [];
  const values = [];
  let t = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const pts = line.match(/pts_time:(-?[\d.]+)/);
    if (pts) {
      t = Number(pts[1]);
      continue;
    }
    if (t !== null && line.startsWith(`${key}=`)) {
      const raw = line.slice(key.length + 1);
      times.push(t);
      values.push(raw === '-inf' ? -120 : Number(raw));
      t = null;
    }
  }
  return { t: Float64Array.from(times), v: Float32Array.from(values) };
}
