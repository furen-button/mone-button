// 切り抜き 1 本の下書き動画を書き出す。範囲の素材を 1 回だけ読み、30fps にしてから
// 残す区間のコマ（select）と音（1 コマぶんずつの aselect）を選んでつなぎ、寄りを重ねてテロップを焼く。
// カットの端は 1/30 秒の格子に寄せてあるので、映像と音声は区間ごとに同じコマ数になり、つないでもずれない。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { subtitlesFilter } from '../create-video/ffmpeg.js';
import { root } from '../yarare/project.js';
import { buildAss } from './ass.js';
import { FPS, snap } from './edit.js';

const run = promisify(execFile);
const FONTS_DIR = path.join(root, 'assets/create-video/fonts');
const RENDER_VERSION = 1;

/** 残す区間（出力の秒の start / end と配信の秒の from / to）を、範囲の頭（base）からの秒の select 式にする。 */
export function selectExpr(cuts, base) {
  const half = 0.5 / FPS;
  return cuts.map((c) => `between(t,${(c.from - base - half).toFixed(4)},${(c.to - base - half - 1e-4).toFixed(4)})`).join('+');
}

/** 寄り（元映像の幅・高さ比の焦点と倍率）の切り出し枠。枠は元映像の内側に収める。 */
export function zoomCrop({ zoom, x, y }, { width, height }) {
  const w = Math.round(width / zoom / 2) * 2;
  const h = Math.round(height / zoom / 2) * 2;
  const cx = Math.min(Math.max(x * width - w / 2, 0), width - w);
  const cy = Math.min(Math.max(y * height - h / 2, 0), height - h);
  return { w, h, x: Math.round(cx), y: Math.round(cy) };
}

/**
 * ffmpeg の引数。clip は { cuts（layoutCuts 済み）, zooms（出力の秒）, duration }、size は出力の大きさ、srcSize は元映像の大きさ。
 * 寄りは倍率と焦点の組ごとに 1 本の枝を作り、元映像の解像度で切り出してから拡大し、出力の秒の enable で上に重ねる。
 */
export function renderArgs({ source, offset, clip, assPath, outPath, size, srcSize }) {
  const base = snap(clip.cuts[0].from - 0.2);
  const span = clip.cuts.at(-1).to - base + 0.3;
  const select = selectExpr(clip.cuts, base);
  const groups = new Map();
  for (const z of clip.zooms) {
    const key = `${z.zoom}:${z.x}:${z.y}`;
    groups.set(key, [...(groups.get(key) ?? []), z]);
  }
  const scale = `scale=${size.width}:${size.height}:flags=bicubic,setsar=1`;
  const lines = groups.size
    ? [`[0:v]fps=${FPS},select='${select}',setpts=N/${FPS}/TB,split=${groups.size + 1}[vs]${[...groups.keys()].map((_, i) => `[zs${i}]`).join('')}`, `[vs]${scale}[v0]`]
    : [`[0:v]fps=${FPS},select='${select}',setpts=N/${FPS}/TB,${scale}[v0]`];
  let last = '[v0]';
  [...groups.values()].forEach((zs, i) => {
    const crop = zoomCrop(zs[0], srcSize);
    const enable = zs.map((z) => `between(t,${z.from.toFixed(3)},${z.to.toFixed(3)})`).join('+');
    lines.push(`[zs${i}]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${size.width}:${size.height}:flags=lanczos[zv${i}]`);
    lines.push(`${last}[zv${i}]overlay=0:0:enable='${enable}'[vz${i}]`);
    last = `[vz${i}]`;
  });
  lines.push(`${last}${subtitlesFilter(assPath, FONTS_DIR)},format=yuv420p[v]`);
  const samples = 48000 / FPS;
  lines.push(`[0:a]aresample=48000,aformat=channel_layouts=stereo,asetnsamples=n=${samples}:p=0,aselect='${select}',asetpts=N/SR/TB,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]`);
  return [
    '-hide_banner', '-y', '-nostdin', '-loglevel', 'error',
    '-ss', (base - offset).toFixed(3), '-t', span.toFixed(3), '-i', source,
    '-filter_complex', lines.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-r', String(FPS), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', clip.duration.toFixed(3), '-movflags', '+faststart', outPath,
  ];
}

/**
 * 1 本を書き出す。内容（カット・テロップ・寄り・見出し・大きさ）が前回と同じで mp4 があれば作り直さない。
 * clip は出力の秒に直した { id, title, cuts, telops, notes, zooms, duration, posterAt }。
 */
export async function renderClip({ tools, source, offset, clip, dir, size, srcSize }) {
  fs.mkdirSync(dir, { recursive: true });
  const outPath = path.join(dir, `${clip.id}.mp4`);
  const assPath = path.join(dir, `${clip.id}.ass`);
  const posterPath = path.join(dir, `${clip.id}.jpg`);
  const ass = buildAss(clip);
  const key = createHash('sha1').update(JSON.stringify({ v: RENDER_VERSION, source, offset, size, cuts: clip.cuts, zooms: clip.zooms, ass })).digest('hex').slice(0, 16);
  const metaPath = path.join(dir, `${clip.id}.json`);
  const prev = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : null;
  if (prev?.key === key && fs.existsSync(outPath)) {
    return { skipped: true, outPath };
  }
  fs.writeFileSync(assPath, ass);
  const started = Date.now();
  await run(tools.ffmpeg, renderArgs({ source, offset, clip, assPath, outPath: `${outPath}.tmp.mp4`, size, srcSize }), { maxBuffer: 64 * 1024 * 1024 });
  fs.renameSync(`${outPath}.tmp.mp4`, outPath);
  await run(tools.ffmpeg, ['-hide_banner', '-y', '-loglevel', 'error', '-ss', String(Math.max(0, clip.posterAt)), '-i', outPath, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', posterPath]);
  fs.writeFileSync(metaPath, `${JSON.stringify({ ...clip, key, renderedAt: new Date().toISOString(), renderSec: Math.round((Date.now() - started) / 100) / 10 }, null, 2)}\n`);
  return { skipped: false, outPath, sec: (Date.now() - started) / 1000 };
}
