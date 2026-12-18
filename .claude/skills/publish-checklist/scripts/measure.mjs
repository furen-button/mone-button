#!/usr/bin/env node
// 公開前チェックリスト用に、完成した mp4 を測る。
//   node .claude/skills/publish-checklist/scripts/measure.mjs <mp4> [--frames 12] [--out <dir>]
// 標準出力に JSON を 1 つ出し、<out>/<名前>.check-sheet.png（等間隔のコマ）と
// <out>/<名前>.check-frames/（顔検出に使ったコマ）を書く。out の既定は mp4 と同じ所。
// 測るもの: 映像・音声の形式、音量（ebur128）、音量の突出（効果音・叫び）、無音・黒・フリーズ、
// 顔の大きさ（アニメ顔検出）、隣の .ass があれば文字の大きさ（画面の高さ比）。
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mp4 = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a) && a.endsWith('.mp4'));
if (!mp4 || !fs.existsSync(mp4)) {
  console.error('使い方: measure.mjs <mp4> [--frames 12] [--out <dir>]');
  process.exit(2);
}
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const frameCount = Number(opt('frames', 12));
const outDir = opt('out', path.dirname(mp4));
const base = path.basename(mp4, '.mp4');
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const FF = process.env.FFMPEG_BIN || 'ffmpeg';

const ff = (a) => spawnSync(FF, ['-hide_banner', '-nostats', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr;
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

// 形式
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', mp4], { encoding: 'utf8' }));
const v = probe.streams.find((s) => s.codec_type === 'video');
const a = probe.streams.find((s) => s.codec_type === 'audio');
const duration = Number(probe.format.duration);
const [fn, fd] = (v?.avg_frame_rate || '0/1').split('/').map(Number);
const format = {
  width: v?.width, height: v?.height, orientation: v && v.height > v.width ? 'vertical' : 'horizontal',
  fps: round(fn / fd, 2), duration: round(duration, 2), videoCodec: v?.codec_name,
  audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels } : null,
  sizeMB: round(Number(probe.format.size) / 1048576, 1),
};

// 音量: 全体と、0.1 秒ごとの momentary から突出した所（効果音・叫び）を拾う
let loudness = null;
if (a) {
  const log = ff(['-v', 'verbose', '-i', mp4, '-map', '0:a', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-']);
  const moments = [...log.matchAll(/t:\s*([\d.]+)\s+TARGET.*?M:\s*(-?[\d.]+|-inf)/g)]
    .map((m) => ({ t: Number(m[1]), m: m[2] === '-inf' ? -120 : Number(m[2]) }));
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const num = (re) => { const m = summary.match(re); return m ? Number(m[1]) : null; };
  const audible = moments.filter((x) => x.m > -50).map((x) => x.m);
  const typical = median(audible);
  // 0.5 秒窓ごとの最大を出し、普段の大きさ（中央値）より 6 LU 以上大きい所を突出とする。
  const windows = [];
  for (let t = 0; t < duration; t += 0.5) {
    const xs = moments.filter((x) => x.t > t && x.t <= t + 0.5).map((x) => x.m);
    if (xs.length) windows.push({ t: round(t, 1), max: Math.max(...xs) });
  }
  const spikes = windows.filter((w) => typical != null && w.max >= typical + 6)
    .reduce((acc, w) => { const last = acc.at(-1); if (last && w.t - last.to <= 0.5) { last.to = w.t + 0.5; last.max = Math.max(last.max, w.max); } else acc.push({ from: w.t, to: w.t + 0.5, max: w.max }); return acc; }, [])
    .map((s) => ({ from: round(s.from, 1), to: round(s.to, 1), maxM: round(s.max), overTypicalLU: round(s.max - typical) }));
  loudness = {
    integratedLUFS: num(/I:\s*(-?[\d.]+) LUFS/), lra: num(/LRA:\s*([\d.]+) LU/), truePeakDBTP: num(/Peak:\s*(-?[\d.]+) dBFS/),
    typicalMomentaryLUFS: round(typical), maxMomentaryLUFS: round(Math.max(...moments.map((x) => x.m))),
    spikes: spikes.slice(0, 30),
  };
}

// 無音・黒・フリーズ
const ranges = (log, key) => [...log.matchAll(new RegExp(`${key}_start:\\s*([\\d.]+)[\\s\\S]*?${key}_end:\\s*([\\d.]+)`, 'g'))]
  .map((m) => ({ from: round(Number(m[1])), to: round(Number(m[2])) }));
const silence = a ? ranges(ff(['-i', mp4, '-map', '0:a', '-af', 'silencedetect=n=-45dB:d=1', '-f', 'null', '-']), 'silence') : [];
const vlog = ff(['-i', mp4, '-map', '0:v', '-vf', 'blackdetect=d=0.5:pic_th=0.95,freezedetect=n=0.003:d=2', '-f', 'null', '-']);
const black = [...vlog.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ from: round(Number(m[1])), to: round(Number(m[2])) }));
const freeze = [...vlog.matchAll(/freeze_start: ([\d.]+)[\s\S]*?freeze_end: ([\d.]+)/g)].map((m) => ({ from: round(Number(m[1])), to: round(Number(m[2])) }));

// 等間隔のコマ（頭と終わりの 0.5 秒は避ける）
const framesDir = path.join(outDir, `${base}.check-frames`);
fs.rmSync(framesDir, { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });
const times = Array.from({ length: frameCount }, (_, i) => round(0.5 + ((duration - 1) * i) / Math.max(1, frameCount - 1), 2));
const frameFiles = times.map((t, i) => {
  const file = path.join(framesDir, `${String(i + 1).padStart(2, '0')}-t${t}.png`);
  spawnSync(FF, ['-v', 'error', '-y', '-ss', String(t), '-i', mp4, '-frames:v', '1', file]);
  return file;
});

// 顔の大きさ（画面の高さに対する顔の枠の高さ）
let faces = null;
const cascade = path.join(repo, 'cache/createVideo/models/lbpcascade_animeface.xml');
const detector = path.join(repo, 'scripts/create-video/detect_anime_face.py');
if (fs.existsSync(cascade)) {
  const r = spawnSync('python3', [detector, '--cascade', cascade, ...frameFiles], { encoding: 'utf8' });
  if (r.status === 0) {
    const per = JSON.parse(r.stdout).map((x, i) => {
      const big = x.faces.sort((p, q) => q.h - p.h)[0];
      return { t: times[i], faceHeight: big ? round(big.h / format.height, 3) : null, count: x.faces.length };
    });
    const hs = per.map((p) => p.faceHeight).filter((h) => h != null);
    faces = { detectedFrames: hs.length, frames: per.length, minHeight: hs.length ? Math.min(...hs) : null, medianHeight: median(hs), perFrame: per };
  }
}

// コマの一覧（時刻入り）
const sheet = path.join(outDir, `${base}.check-sheet.png`);
const cols = format.orientation === 'vertical' ? 6 : 4;
const tileW = format.orientation === 'vertical' ? 270 : 480;
const labelDir = path.join(framesDir, 'labelled');
fs.mkdirSync(labelDir, { recursive: true });
frameFiles.forEach((f, i) => spawnSync(FF, ['-v', 'error', '-y', '-i', f, '-vf',
  `scale=${tileW}:-2,drawtext=text='${times[i]}s':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6`,
  path.join(labelDir, path.basename(f))]));
const rows = Math.ceil(frameFiles.length / cols);
spawnSync(FF, ['-v', 'error', '-y', '-pattern_type', 'glob', '-i', path.join(labelDir, '*.png'),
  '-vf', `tile=${cols}x${rows}:padding=4`, '-frames:v', '1', sheet]);
fs.rmSync(labelDir, { recursive: true, force: true });

// 文字の大きさ: 隣の .ass（字幕を焼いたもの）から、使われているスタイルと \fs の大きさを画面の高さ比で出す
const textSizes = [];
for (const file of fs.readdirSync(path.dirname(mp4)).filter((f) => f.startsWith(base) && f.endsWith('.ass') && !/mask|thumbnail/.test(f))) {
  const text = fs.readFileSync(path.join(path.dirname(mp4), file), 'utf8');
  const playY = Number(text.match(/PlayResY:\s*(\d+)/)?.[1] || format.height);
  const styles = Object.fromEntries([...text.matchAll(/^Style:\s*([^,]+),[^,]*,([\d.]+)/gm)].map((m) => [m[1], Number(m[2])]));
  const used = new Map();
  for (const m of text.matchAll(/^Dialogue:[^,]*,[^,]*,[^,]*,([^,]+),(?:[^,]*,){5}(.*)$/gm)) {
    const body = m[2];
    if (/\\p[1-9]/.test(body)) continue; // 図形（\p1 …）の行は文字ではない
    const plain = body.replace(/\{[^}]*\}/g, '').replace(/\\N/g, '').trim();
    if (!plain) continue;
    const fs_ = [...body.matchAll(/\\fs([\d.]+)/g)].map((x) => Number(x[1]));
    const size = fs_.length ? Math.max(...fs_) : styles[m[1]];
    const prev = used.get(m[1]) || { style: m[1], sizes: new Set(), sample: plain.slice(0, 16) };
    prev.sizes.add(size);
    used.set(m[1], prev);
  }
  for (const u of used.values()) {
    const sizes = [...u.sizes].filter(Number.isFinite);
    textSizes.push({ file, style: u.style, minPx: Math.min(...sizes), maxPx: Math.max(...sizes), minHeightRatio: round(Math.min(...sizes) / playY, 3), sample: u.sample });
  }
}
textSizes.sort((p, q) => p.minHeightRatio - q.minHeightRatio);

const neighbours = fs.readdirSync(path.dirname(mp4)).filter((f) => f.startsWith(`${base}.`) && f !== `${base}.mp4`);
console.log(JSON.stringify({
  mp4, format, loudness, silence, black, freeze, faces, textSizes,
  sheet, framesDir, captions: neighbours.filter((f) => f.endsWith('.srt')), neighbours,
}, null, 2));
