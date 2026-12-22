#!/usr/bin/env node
// 縦の Shorts（9:16）のコマに、YouTube の UI と一覧のサムネイルで隠れる所を重ねて並べる。
//   node .claude/skills/shorts-layout/scripts/safe-zones.mjs <mp4> [--frames 12] [--cols 6] [--at 1.5,7.2] [--out <dir>]
// <out>/<名前>.safe-zones.png（等間隔のコマの一覧）を書き、--at があれば <out>/<名前>.safe-zones-<秒>.png（原寸）も書く。
// 座標は 1080x1920 で決め、ほかの大きさの縦動画は比で写す。範囲の意味は ../SKILL.md。
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mp4 = args.find((a) => a.endsWith('.mp4'));
if (!mp4 || !fs.existsSync(mp4)) {
  console.error('使い方: safe-zones.mjs <mp4> [--frames 12] [--cols 6] [--at 1.5,7.2] [--out <dir>]');
  process.exit(2);
}
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const frameCount = Math.max(1, Number(opt('frames', 12)));
const cols = Math.max(1, Math.min(frameCount, Number(opt('cols', 6))));
const rows = Math.ceil(frameCount / cols);
const at = (opt('at', '') || '').split(',').filter(Boolean).map(Number);
const outDir = opt('out', path.dirname(mp4));
const base = path.basename(mp4, '.mp4');
const FF = process.env.FFMPEG_BIN || 'ffmpeg';

const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', mp4], { encoding: 'utf8' }));
const v = probe.streams.find((s) => s.codec_type === 'video');
const duration = Number(probe.format.duration);
if (!v || v.height <= v.width) console.error(`注意: 縦の動画ではありません（${v?.width}x${v?.height}）。1080x1920 に引き伸ばして重ねます。`);

// 1080x1920 での範囲。SKILL.md の表と揃える。
export const ZONES = {
  thumbTop: { x: 0, y: 0, w: 1080, h: 180, color: 'red@0.45' }, // 一覧のサムネイルで切れる（上）
  thumbBottom: { x: 0, y: 1740, w: 1080, h: 180, color: 'red@0.45' }, // 一覧のサムネイルで切れる（下）
  info: { x: 0, y: 1350, w: 880, h: 570, color: 'yellow@0.35' }, // チャンネル名・題名・音源などが重なる
  buttons: { x: 880, y: 1050, w: 200, h: 870, color: 'cyan@0.40' }, // いいね・コメント・共有などのボタン
  main: { x: 0, y: 200, w: 1080, h: 1150, color: 'magenta@0.9' }, // 見せたいものを置く範囲（枠線）
};

const fill = (z) => `drawbox=x=${z.x}:y=${z.y}:w=${z.w}:h=${z.h}:color=${z.color}:t=fill`;
const overlay = [
  'scale=1080:1920',
  fill(ZONES.thumbTop), fill(ZONES.thumbBottom), fill(ZONES.info), fill(ZONES.buttons),
  `drawbox=x=${ZONES.main.x}:y=${ZONES.main.y}:w=${ZONES.main.w}:h=${ZONES.main.h}:color=${ZONES.main.color}:t=6`,
  // サムネイルに残したい文字の内側の線（上下 200px）。
  'drawbox=x=0:y=198:w=1080:h=4:color=white@0.9:t=fill',
  'drawbox=x=0:y=1718:w=1080:h=4:color=white@0.9:t=fill',
].join(',');

const run = (a) => {
  const r = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
};

fs.mkdirSync(outDir, { recursive: true });
const sheet = path.join(outDir, `${base}.safe-zones.png`);
// 尺を frameCount 等分した各区間の真ん中のコマを 1 枚ずつ抜き、あとで並べる（fps フィルタだと最後のコマが落ちることがある）。
const tmp = fs.mkdtempSync(path.join(outDir, `.${base}.safe-zones-`));
const times = Array.from({ length: frameCount }, (_, i) => Math.min((i + 0.5) * duration / frameCount, Math.max(0, duration - 0.05)));
times.forEach((t, i) => run(['-ss', t.toFixed(3), '-i', mp4, '-vf', `${overlay},scale=360:640,pad=iw+8:ih+8:4:4:black`,
  '-frames:v', '1', path.join(tmp, `${String(i).padStart(3, '0')}.png`)]));
run(['-framerate', '1', '-i', path.join(tmp, '%03d.png'), '-vf', `tile=${cols}x${rows}`, '-frames:v', '1', sheet]);
fs.rmSync(tmp, { recursive: true, force: true });
const written = [sheet];
for (const t of at) {
  const file = path.join(outDir, `${base}.safe-zones-${t}.png`);
  run(['-ss', String(t), '-i', mp4, '-vf', overlay, '-frames:v', '1', file]);
  written.push(file);
}
console.log(JSON.stringify({ mp4, size: `${v?.width}x${v?.height}`, duration: Math.round(duration * 10) / 10, times: times.map((t) => Math.round(t * 10) / 10), written }, null, 2));
