#!/usr/bin/env node
// 立ち絵の縦 Shorts（tachie-short）。配信の声に、緑幕の立ち絵・動く背景・テロップ（と、任意で配信のワイプ）を合わせる。
//   npm run tachieShort -- --project yonde-mita-dake
//   npm run tachieShort -- --project yonde-mita-dake --review   # 調整ページの素材だけ作る（動画は書き出さない）
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { ensureRealesrgan } from '../create-video/realesrgan.js';
import { chromePaths, renderFrameSheets, resolveChrome, sheetKey } from '../lib/chrome-render.js';
import { loudnessGain, parseEbur128Summary } from '../dev-server/lib/loudness.js';
import { metaJson, youtubeText } from '../gag-short/index.js';
import { CANVAS, pageHtml } from './page.js';
import { FPS, ROOT, readProject, timingErrors, withTiming, workDirOf } from './project.js';

const run = promisify(execFile);
export const FONTS = { Telop: 'assets/create-video/fonts/LightNovelPOPv2.otf', Mincho: 'assets/create-video/fonts/ShipporiMinchoB1-ExtraBold.ttf' };
const TILE = 4;
const TARGET_LUFS = -14;
// 元のコマは 1920x1080 で、画面では 1.7〜1.95 倍に大きくする。引き伸ばすとぼけるので、先に Real-ESRGAN で 2 倍にする。
const UPSCALE = 2;
const BIG = { maxBuffer: 256 * 1024 * 1024 };

export function findImage(pattern) {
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

// 緑幕のまま 2 倍にする（抜いた後だと、透明な所との境目が荒れる）。
async function upscaledImage(file, workDir) {
  const out = path.join(workDir, `x${UPSCALE}-${path.basename(file)}`);
  if (!fs.existsSync(out)) {
    const { bin, models } = await ensureRealesrgan();
    console.log(`⏳ 立ち絵を ${UPSCALE} 倍に高画質化: ${path.basename(file)}`);
    const tmp = path.join(workDir, 'upscale-tmp.png');
    await run(bin, ['-i', file, '-o', tmp, '-s', String(UPSCALE), '-n', 'realesr-animevideov3', '-m', models], { ...BIG, timeout: 180000 });
    fs.renameSync(tmp, out);
  }
  return out;
}

export function keyedImage(ffmpeg, ffprobe, file, workDir) {
  const out = path.join(workDir, `key-${path.basename(file)}`);
  if (!fs.existsSync(out)) {
    const size = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file]).toString().trim();
    const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], BIG);
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-i', '-', out], { input: keyGreen(raw) });
  }
  return out;
}

// 近い区間（間が 60 秒まで）はまとめて 1 回で取る。
export function fetchSpans(segments) {
  const spans = [];
  for (const [from, to] of segments) {
    const last = spans.at(-1);
    if (last && from >= last[0] && from - last[1] <= 60) last[1] = Math.max(last[1], to);
    else spans.push([from, to]);
  }
  return spans;
}

async function fetchSpan(project, [from, to], workDir) {
  const out = path.join(workDir, `source-${from}-${Number((to - from).toFixed(3))}.mp4`);
  if (!fs.existsSync(out)) {
    console.log(`⏳ 配信の区間を取得: ${from}〜${to}`);
    const tmp = path.join(workDir, `source-tmp-${from}.mp4`);
    await run('yt-dlp', [
      '-q', '--no-warnings', '--force-overwrites', '-S', 'res:1080,vcodec:h264', '-f', 'bv*+ba[ext=m4a]/b', '--merge-output-format', 'mp4',
      '--download-sections', `*${from}-${to}`, '--force-keyframes-at-cuts', '-o', tmp,
      `https://www.youtube.com/watch?v=${project.videoId}`,
    ], { ...BIG, timeout: 300000 });
    fs.renameSync(tmp, out);
  }
  return out;
}

async function fetchSource(project, workDir, ffmpeg) {
  const { segments, start, duration } = project;
  if (!segments) return fetchSpan(project, [start, start + duration], workDir);
  if (project.wipe) throw new Error('segments と wipe は一緒に使えません（つなぐのは音声だけ）');
  const spans = fetchSpans(segments);
  const files = await Promise.all(spans.map((span) => fetchSpan(project, span, workDir)));
  // つなぎ目がプチッと鳴らないよう、区間の頭と終わりを短くフェードする。
  const graph = segments.map(([from, to], i) => {
    const k = spans.findIndex((s) => from >= s[0] && to <= s[1]);
    const len = to - from;
    return `[${k}:a]atrim=${(from - spans[k][0]).toFixed(3)}:${(to - spans[k][0]).toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.015,afade=t=out:st=${(len - 0.03).toFixed(3)}:d=0.03[s${i}]`;
  });
  graph.push(`${segments.map((_, i) => `[s${i}]`).join('')}concat=n=${segments.length}:v=0:a=1[a]`);
  const out = path.join(workDir, 'joined.wav');
  await run(ffmpeg, ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', graph.join(';'), '-map', '[a]', '-ar', '48000', out], BIG);
  return out;
}

function audioGraph({ duration, sounds }, gainDb, masterDb) {
  const graph = [
    `[1:a]aresample=48000,volume=${gainDb}dB,dynaudnorm=f=250:g=11:m=4,acompressor=threshold=-20dB:ratio=3:attack=5:release=120,afade=t=in:d=0.03,afade=t=out:st=${duration - 0.25}:d=0.25,asetpts=PTS-STARTPTS[voice]`,
    ...sounds.map((s, i) => `[${i + 2}:a]aresample=48000,${s.duration ? `atrim=0:${s.duration},afade=t=in:d=0.3,afade=t=out:st=${s.duration - 0.4}:d=0.4,` : ''}volume=${s.volume},adelay=${Math.round(s.at * 1000)}:all=1[se${i}]`),
  ];
  const master = masterDb === null ? 'ebur128=peak=true' : `volume=${masterDb.toFixed(2)}dB,alimiter=limit=-2.5dB:level=0:latency=1`;
  graph.push(`[voice]${sounds.map((_, i) => `[se${i}]`).join('')}amix=inputs=${sounds.length + 1}:normalize=0:duration=first,${master}[a]`);
  return graph;
}

async function measure(ffmpeg, args) {
  const { stderr } = await run(ffmpeg, ['-hide_banner', '-nostats', ...args, '-f', 'null', '-'], BIG);
  return parseEbur128Summary(stderr);
}

export const reviewKey = ({ videoId, segments, start, duration }) => sheetKey(JSON.stringify([videoId, segments ?? null, start, duration]));

// 調整ページの素材: 声だけの音声（音量は書き出しと同じ）、画面用に縮めた立ち絵、語の時刻。
async function prepareReview({ name, project, workDir, ffmpeg, source, blank, gainDb, masterDb }) {
  const dir = path.join(workDir, 'review');
  fs.mkdirSync(dir, { recursive: true });
  const graph = audioGraph({ ...project, sounds: [] }, gainDb, masterDb);
  await run(ffmpeg, ['-v', 'error', '-y', ...blank, '-i', source, '-filter_complex', graph.join(';'), '-map', '[a]', '-ar', '48000', '-t', String(project.duration), '-c:a', 'pcm_s16le', path.join(dir, 'voice.wav')], BIG);
  for (const [key, im] of Object.entries(project.images)) {
    const keyed = path.join(workDir, `key-x${UPSCALE}-${path.basename(findImage(im.file))}`);
    await run(ffmpeg, ['-v', 'error', '-y', '-i', keyed, '-vf', `scale=iw/${UPSCALE}:-1`, path.join(dir, `${key}.png`)], BIG);
  }
  const key = reviewKey(project);
  const old = fs.existsSync(path.join(dir, 'review.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'review.json'), 'utf8')) : null;
  let words = old?.key === key ? old.words : null;
  if (!words) {
    try {
      console.log('⏳ 声を文字起こしして、語の時刻を取る');
      await run('whisper', [path.join(dir, 'voice.wav'), '--model', 'turbo', '--language', 'ja', '--word_timestamps', 'True', '--condition_on_previous_text', 'False', '-f', 'json', '-o', dir], { ...BIG, timeout: 600000 });
      const { segments } = JSON.parse(fs.readFileSync(path.join(dir, 'voice.json'), 'utf8'));
      words = segments.flatMap((s) => (s.words ?? []).map((w) => [w.start, w.end, w.word.trim()]));
    } catch (error) {
      console.warn(`⚠️ 語の時刻は無しで続けます（調整はできます）: ${error.message.split('\n')[0]}`);
      words = null;
    }
  }
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify({ key, masterDb, words }));
  console.log(`✅ 調整ページの素材ができました。npm run dev を動かして /__cv/tachie/${name}/review を開く`);
}

async function main() {
  const name = process.argv[process.argv.indexOf('--project') + 1];
  if (!process.argv.includes('--project')) throw new Error('--project <名前> を指定してください');
  const project = withTiming(readProject(name));
  const errors = timingErrors(project);
  if (errors.length) throw new Error(errors.join('\n'));
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  const chrome = resolveChrome();
  const { fileUrl } = chromePaths(chrome);
  const workDir = workDirOf(name);
  const outDir = path.join(ROOT, project.outDir);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const source = await fetchSource(project, workDir, ffmpeg);
  const images = {};
  for (const [key, im] of Object.entries(project.images)) {
    const file = await upscaledImage(findImage(im.file), workDir);
    images[key] = { src: fileUrl(keyedImage(ffmpeg, ffprobe, file, workDir)), face: im.face, hat: im.hat, density: UPSCALE };
  }
  const { gainDb } = loudnessGain(await measure(ffmpeg, ['-i', source, '-vn', '-af', 'ebur128=peak=true']));
  // 入力の 0 番は映像の場所（audioGraph は声を 1 番から数える）。測るだけのときは無音で埋める。
  const audioInputs = ['-i', source, ...project.sounds.flatMap((s) => ['-i', path.join(ROOT, s.file)])];
  const blank = ['-f', 'lavfi', '-t', '0.1', '-i', 'anullsrc'];
  const mix = await measure(ffmpeg, [...blank, ...audioInputs, '-filter_complex', audioGraph(project, gainDb, null).join(';'), '-map', '[a]']);
  if (!Number.isFinite(mix.integrated)) throw new Error('混ぜた音声の音量を測れませんでした');
  const masterDb = TARGET_LUFS - mix.integrated;
  if (process.argv.includes('--review')) {
    await prepareReview({ name, project, workDir, ffmpeg, source, blank, gainDb, masterDb });
    return;
  }
  const items = Object.fromEntries(Object.entries(project.items ?? {}).map(([key, file]) => [key, fileUrl(path.join(ROOT, file))]));
  const fonts = Object.fromEntries(Object.entries(FONTS).map(([key, file]) => [key, fileUrl(path.join(ROOT, file))]));
  const { title, titleHat, titleLabel, titleTo, telopY, wipe, sets, scenes, telops, calls } = project;
  const html = pageHtml({ project: { title, titleHat, titleLabel, titleTo, telopY, wipe, sets, scenes, telops, calls }, images, items, fonts, fps: FPS, tile: TILE });
  const frames = Math.round(project.duration * FPS);
  const { video } = await renderFrameSheets({
    chrome, dir: path.join(workDir, sheetKey(html)), html, frames, fps: FPS, tile: TILE, ...CANVAS, ffmpeg, opaque: true,
  });

  const inputs = ['-i', video, ...audioInputs];
  const [cx, cy, cw, ch] = wipe?.crop ?? [];
  const finish = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]';
  const graph = [
    ...(wipe ? [
      `[1:v]fps=${FPS},crop=${cw}:${ch}:${cx}:${cy},scale=${wipe.size}:${wipe.size}:flags=lanczos,setpts=PTS-STARTPTS[w]`,
      `[0:v][w]overlay=${wipe.x}:${wipe.y}:eof_action=repeat,${finish}`,
    ] : [`[0:v]${finish}`]),
    ...audioGraph(project, gainDb, masterDb),
  ];
  const outPath = path.join(outDir, `${name}.mp4`);
  await run(ffmpeg, [
    '-v', 'error', '-y', ...inputs, '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(project.duration), '-movflags', '+faststart', outPath,
  ], BIG);

  // npm run upload が読む付随ファイル。
  const short = { id: name, title: project.upload?.title ?? title, start: project.start };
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
