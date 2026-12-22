#!/usr/bin/env node
// 立ち絵の縦 Shorts（tachie-short）。配信の声に、緑幕の立ち絵・動く背景・テロップ（と、任意で配信のワイプ）を合わせる。
//   npm run tachieShort -- --project yonde-mita-dake
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { chromePaths, renderFrameSheets, resolveChrome, sheetKey } from '../lib/chrome-render.js';
import { loudnessGain, parseEbur128Summary } from '../dev-server/lib/loudness.js';
import { metaJson, youtubeText } from '../gag-short/index.js';
import { CANVAS, pageHtml } from './page.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FONT = 'assets/create-video/fonts/LightNovelPOPv2.otf';
const FPS = 30;
const TILE = 4;
const TARGET_LUFS = -14;
const BIG = { maxBuffer: 64 * 1024 * 1024 };

function findImage(pattern) {
  const dir = path.join(ROOT, path.dirname(pattern));
  const prefix = path.basename(pattern).replace(/\*$/, '');
  const hits = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.png'));
  if (hits.length !== 1) throw new Error(`立ち絵が 1 枚に決まりません: ${pattern}（${hits.length} 件）`);
  return path.join(dir, hits[0]);
}

// 緑幕（左上の色）を抜き、縁に残る緑を消す。rgba のバッファを書き換える。
export function keyGreen(rgba) {
  const [br, bg, bb] = rgba;
  const range = bg - Math.max(br, bb);
  if (range < 100) throw new Error('左上が緑幕ではありません');
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
    let a = Math.min(1, Math.max(0, 1 - ((g - Math.max(r, b)) / range) * 1.05));
    if (a < 0.04) a = 0;
    const un = (v, k) => (a ? Math.min(255, Math.max(0, (v - (1 - a) * k) / a)) : 0);
    const [r2, g2, b2] = [un(r, br), un(g, bg), un(b, bb)];
    rgba[i] = r2;
    rgba[i + 1] = Math.min(g2, Math.max(r2, b2));
    rgba[i + 2] = b2;
    rgba[i + 3] = Math.round(a * 255);
  }
  return rgba;
}

function keyedImage(ffmpeg, ffprobe, file, workDir) {
  const out = path.join(workDir, `key-${path.basename(file)}`);
  if (!fs.existsSync(out)) {
    const size = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file]).toString().trim();
    const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], BIG);
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-i', '-', out], { input: keyGreen(raw) });
  }
  return out;
}

async function fetchSource(project, workDir) {
  const { start, duration } = project;
  const out = path.join(workDir, `source-${start}-${duration}.mp4`);
  if (!fs.existsSync(out)) {
    console.log('⏳ 配信の区間を取得');
    const tmp = path.join(workDir, 'source-tmp.mp4');
    await run('yt-dlp', [
      '-q', '--no-warnings', '--force-overwrites', '-S', 'res:1080,vcodec:h264', '-f', 'bv*+ba[ext=m4a]/b', '--merge-output-format', 'mp4',
      '--download-sections', `*${start}-${start + duration}`, '--force-keyframes-at-cuts', '-o', tmp,
      `https://www.youtube.com/watch?v=${project.videoId}`,
    ], { ...BIG, timeout: 300000 });
    fs.renameSync(tmp, out);
  }
  return out;
}

function audioGraph({ duration, sounds }, gainDb, masterDb) {
  const graph = [
    `[1:a]aresample=48000,volume=${gainDb}dB,dynaudnorm=f=250:g=11:m=4,acompressor=threshold=-20dB:ratio=3:attack=5:release=120,afade=t=in:d=0.03,afade=t=out:st=${duration - 0.25}:d=0.25,asetpts=PTS-STARTPTS[voice]`,
    ...sounds.map((s, i) => `[${i + 2}:a]aresample=48000,volume=${s.volume},adelay=${Math.round(s.at * 1000)}:all=1[se${i}]`),
  ];
  const master = masterDb === null ? 'ebur128=peak=true' : `volume=${masterDb.toFixed(2)}dB,alimiter=limit=-2.5dB:level=0:latency=1`;
  graph.push(`[voice]${sounds.map((_, i) => `[se${i}]`).join('')}amix=inputs=${sounds.length + 1}:normalize=0:duration=first,${master}[a]`);
  return graph;
}

async function measure(ffmpeg, args) {
  const { stderr } = await run(ffmpeg, ['-hide_banner', '-nostats', ...args, '-f', 'null', '-'], BIG);
  return parseEbur128Summary(stderr);
}

async function main() {
  const name = process.argv[process.argv.indexOf('--project') + 1];
  if (!process.argv.includes('--project') || !/^[\w-]+$/.test(name ?? '')) throw new Error('--project <名前> を指定してください');
  const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/tachie-short/projects', `${name}.json`), 'utf8'));
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  const chrome = resolveChrome();
  const { fileUrl } = chromePaths(chrome);
  const workDir = path.join(ROOT, 'cache/tachie-short', name);
  const outDir = path.join(ROOT, project.outDir);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const source = await fetchSource(project, workDir);
  const images = Object.fromEntries(Object.entries(project.images).map(([key, im]) => [
    key, { src: fileUrl(keyedImage(ffmpeg, ffprobe, findImage(im.file), workDir)), face: im.face },
  ]));
  const { title, wipe, scenes, telops, calls } = project;
  const html = pageHtml({ project: { title, wipe, scenes, telops, calls }, images, fontUrl: fileUrl(path.join(ROOT, FONT)), fps: FPS, tile: TILE });
  const frames = Math.round(project.duration * FPS);
  const { video } = await renderFrameSheets({
    chrome, dir: path.join(workDir, sheetKey(html)), html, frames, fps: FPS, tile: TILE, ...CANVAS, ffmpeg, opaque: true,
  });

  const { gainDb } = loudnessGain(await measure(ffmpeg, ['-i', source, '-vn', '-af', 'ebur128=peak=true']));
  const inputs = ['-i', video, '-i', source, ...project.sounds.flatMap((s) => ['-i', path.join(ROOT, s.file)])];
  const mix = await measure(ffmpeg, [...inputs, '-filter_complex', audioGraph(project, gainDb, null).join(';'), '-map', '[a]']);
  if (!Number.isFinite(mix.integrated)) throw new Error('混ぜた音声の音量を測れませんでした');
  const [cx, cy, cw, ch] = wipe?.crop ?? [];
  const finish = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]';
  const graph = [
    ...(wipe ? [
      `[1:v]fps=${FPS},crop=${cw}:${ch}:${cx}:${cy},scale=${wipe.size}:${wipe.size}:flags=lanczos,setpts=PTS-STARTPTS[w]`,
      `[0:v][w]overlay=${wipe.x}:${wipe.y}:eof_action=repeat,${finish}`,
    ] : [`[0:v]${finish}`]),
    ...audioGraph(project, gainDb, TARGET_LUFS - mix.integrated),
  ];
  const outPath = path.join(outDir, `${name}.mp4`);
  await run(ffmpeg, [
    '-v', 'error', '-y', ...inputs, '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(project.duration), '-movflags', '+faststart', outPath,
  ], BIG);

  // npm run upload が読む付随ファイル。
  const short = { id: name, title, start: project.start };
  fs.writeFileSync(path.join(outDir, `${name}.youtube.txt`), youtubeText(project, short));
  fs.writeFileSync(path.join(outDir, `${name}.meta.json`), `${JSON.stringify(metaJson(project, short, { duration: project.duration }), null, 2)}\n`);
  const videoSha256 = createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
  fs.writeFileSync(path.join(outDir, `${name}.render.json`), `${JSON.stringify({ version: 2, generator: 'tachie-short', video: `${name}.mp4`, videoBytes: fs.statSync(outPath).size, videoSha256 }, null, 2)}\n`);
  const final = await measure(ffmpeg, ['-i', outPath, '-vn', '-af', 'ebur128=peak=true']);
  console.log(`✅ ${path.relative(ROOT, outPath)}（${project.duration} 秒、${final.integrated} LUFS・true peak ${final.truePeak} dBTP）`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
