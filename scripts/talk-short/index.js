#!/usr/bin/env node
// 配信の話している場面を、カットでテンポよく詰めた縦 Shorts にする（talk-short）。
//
//   npm run talkShort -- --project mario3-obs-lag [--only 01-obs-lag] [--sheet] [--subs-only]
//
// gag-short（寄り → 止め絵 → 顔の 1 本道）と違い、元動画の区間（cuts）を並べてつなぐ。
// 画面は上下 2 段（上 1080x810 にゲーム画面、下 1080x1110 に顔の寄り）。カットごとに顔の寄り方・ゲーム画面の寄り（キーフレーム）・
// 色（sad / dark）・顔の揺れ・白い光を付ける。
// その上に、視聴者のコメントのカード・流れるチャット・大きな一言・セリフを ASS で重ねる（ass.js）。
// セリフ・コメントなどの時刻は元動画（配信）の秒で書き、カットの並びから出力の秒へ直す（outputTime）。
// 寄りは createVideo の camera.js（libplacebo の時刻の式）、顔の拡大は Anime4K（exportEnhance）、
// 音量の処理（-23 LUFS に揃えて声をならし、効果音を足して -14 LUFS）とアップロードの付随ファイルは gag-short と同じ。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ffmpegLibplaceboStatus, resolveFfmpeg, subtitlesFilter } from '../create-video/ffmpeg.js';
import { cameraFilters, exportEnhance } from '../create-video/camera-render.js';
import { normalizeCamera } from '../create-video/camera.js';
import { loudnessGain, parseEbur128Summary, volumeFilter } from '../dev-server/lib/loudness.js';
import { metaJson, youtubeText } from '../gag-short/index.js';
import { buildAss, CANVAS, DEFAULT_STYLE, FACE, GAME } from './ass.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FPS = 60;
const SOURCE_SIZE = { width: 1920, height: 1080 };
const FONTS_DIR = path.join(ROOT, 'assets/create-video/fonts');
const TARGET_LUFS = -14;
const LIMIT_DB = -2.5;
const VOICE_LEVELER = 'dynaudnorm=f=200:g=11:p=0.7:m=5:s=0,acompressor=threshold=-20dB:ratio=4:attack=5:release=200:knee=4';
// カットの継ぎ目で音がぷつっと鳴らないだけの短いフェード。
const CUT_FADE_SEC = 0.012;
const LOOP_FADE_SEC = 0.03;
// 顔のカットで終わりまでにゆっくり寄せる倍率の既定。
const DEFAULT_PUSH = 1.04;
// カットごとの色。sad は青く沈め、dark は暗くして周りを落とす。
const TINTS = {
  sad: 'hue=s=0.3,colorbalance=rs=-0.08:bs=0.22:rm=-0.06:bm=0.14,eq=brightness=-0.05:contrast=1.05',
  dark: 'eq=brightness=-0.06:saturation=0.85:contrast=1.1,colorbalance=rs=0.06:bs=0.14,vignette=angle=PI/3.2',
  gray: 'hue=s=0',
};

function parseArgs(argv) {
  const args = { project: null, only: null, sheet: false, subsOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--project') {
      args.project = argv[++i];
    } else if (arg === '--only') {
      args.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--sheet') {
      args.sheet = true;
    } else if (arg === '--subs-only') {
      args.subsOnly = true;
    } else {
      throw new Error(`知らない引数です: ${arg}`);
    }
  }
  if (!args.project) {
    throw new Error('--project <name> を指定してください');
  }
  return args;
}

export function loadProject(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/talk-short/projects', `${name}.json`), 'utf8'));
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

// カットの並び（元動画の秒）に出力の秒を付ける。重なり・逆順は止める。
export function layoutCuts(id, cuts) {
  if (!Array.isArray(cuts) || cuts.length === 0) {
    throw new Error(`${id}: cuts を 1 つ以上書いてください`);
  }
  let start = 0;
  return cuts.map((cut, i) => {
    if (!(cut.to > cut.from)) {
      throw new Error(`${id}: cuts[${i}] の to が from より前です`);
    }
    if (i > 0 && cut.from < cuts[i - 1].to - 1e-6) {
      throw new Error(`${id}: cuts[${i}] が前のカットと重なっています（時刻順に並べてください）`);
    }
    const out = { ...cut, index: i, start: round(start), end: round(start + cut.to - cut.from) };
    start = out.end;
    return out;
  });
}

// 元動画の秒を出力の秒にする。カットの外（詰めた所）は、edge が start なら次のカットの頭、end なら前のカットの終わりへ寄せる。
export function outputTime(cuts, t, edge = 'start') {
  for (const cut of cuts) {
    if (t >= cut.from - 1e-6 && t <= cut.to + 1e-6) {
      return round(cut.start + Math.min(Math.max(t, cut.from), cut.to) - cut.from);
    }
  }
  if (edge === 'start') {
    const next = cuts.find((cut) => cut.from > t);
    return next ? next.start : cuts.at(-1).end;
  }
  const prev = cuts.filter((cut) => cut.to < t).at(-1);
  return prev ? prev.end : 0;
}

// 元動画の秒で書いた from / to を出力の秒にする。両端が同じ詰めた所に落ちて長さ 0 になったものは落とす。
function mapRange(cuts, item) {
  const from = outputTime(cuts, item.from, 'start');
  const to = outputTime(cuts, item.to, 'end');
  return to > from ? { ...item, from, to } : null;
}

export function planShort(project, short) {
  const cuts = layoutCuts(short.id, short.cuts);
  const duration = cuts.at(-1).end;
  if (!project.views?.game || !project.views?.face) {
    throw new Error(`${short.id}: project.views に game と face を書いてください`);
  }
  for (const cut of cuts) {
    if (cut.face && !project.views[cut.face]) {
      throw new Error(`${short.id}: cuts[${cut.index}] の face「${cut.face}」が project.views にありません`);
    }
    if (cut.tint && !TINTS[cut.tint]) {
      throw new Error(`${short.id}: cuts[${cut.index}] の tint は ${Object.keys(TINTS).join(' / ')} のどれかにしてください`);
    }
    if (cut.se && !project.se?.[cut.se]) {
      throw new Error(`${short.id}: cuts[${cut.index}] の se「${cut.se}」が project.se にありません`);
    }
  }
  const ranges = (list) => (list ?? []).map((item) => mapRange(cuts, item)).filter(Boolean);
  const chat = (short.chat ?? []).map((item) => ({ ...item, at: outputTime(cuts, item.at, 'start') }));
  return {
    id: short.id,
    title: short.title,
    start: cuts[0].from,
    duration,
    cuts,
    serifs: ranges(short.serifs),
    comments: ranges(short.comments),
    impacts: ranges(short.impacts),
    chat,
  };
}

// impacts の icon を丸枠に入れた、出だしに弾む短い動画（png の mov、透過）を作る。
// 丸と縁は 2 倍の大きさで描いて縮め、縁をなめらかにする。アイコンは形だけを使って白く塗る。
// 弾む間の倍率は badge.pop（1/30 秒ごと）。どの倍率でも同じ大きさのキャンバスの中心に置く。
async function makeBadge(ffmpeg, workDir, item) {
  const b = DEFAULT_STYLE.badge;
  const iconPath = path.join(ROOT, item.icon);
  if (!fs.existsSync(iconPath)) {
    throw new Error(`impacts の icon が見つかりません: ${item.icon}`);
  }
  const color = item.iconColor ?? b.color;
  const key = createHash('sha1').update(JSON.stringify({ icon: item.icon, bytes: fs.statSync(iconPath).size, color, b, v: 1 })).digest('hex').slice(0, 12);
  const out = path.join(workDir, `badge-${key}.mov`);
  if (fs.existsSync(out)) {
    return { path: out, canvas: badgeCanvas(b) };
  }
  const d = b.size * 2;
  const r = d / 2;
  const ring = b.ring * 2;
  const iconSize = Math.round(d * b.iconScale);
  const still = path.join(workDir, `badge-${key}.png`);
  await execFileAsync(ffmpeg, [
    '-hide_banner', '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=white:s=${d}x${d}`,
    '-f', 'lavfi', '-i', `color=c=0x${color}:s=${d}x${d}`,
    '-i', iconPath,
    '-filter_complex', [
      `[0]format=rgba,geq=r=255:g=255:b=255:a='if(lte(hypot(X-${r},Y-${r}),${r}),255,0)'[ring]`,
      `[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${r},Y-${r}),${r - ring}),255,0)'[fill]`,
      `[2]scale=${iconSize}:${iconSize}:force_original_aspect_ratio=decrease,format=rgba,lutrgb=r=255:g=255:b=255[icon]`,
      `[ring][fill]overlay=0:0[c]`,
      `[c][icon]overlay=(W-w)/2:(H-h)/2,scale=${b.size}:${b.size}:flags=lanczos`,
    ].join(';'),
    '-frames:v', '1', still,
  ]);
  const canvas = badgeCanvas(b);
  const frames = [];
  for (const [i, s] of b.pop.entries()) {
    const frame = path.join(workDir, `badge-${key}-${String(i).padStart(2, '0')}.png`);
    const w = Math.max(2, Math.round(b.size * s));
    await execFileAsync(ffmpeg, [
      '-hide_banner', '-y', '-loglevel', 'error', '-i', still,
      '-vf', `scale=${w}:${w}:flags=lanczos,pad=${canvas}:${canvas}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
      '-frames:v', '1', frame,
    ]);
    frames.push(frame);
  }
  await execFileAsync(ffmpeg, [
    '-hide_banner', '-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(workDir, `badge-${key}-%02d.png`),
    '-vf', 'format=rgba', '-c:v', 'png', '-f', 'mov', `${out}.tmp`,
  ]);
  fs.renameSync(`${out}.tmp`, out);
  for (const frame of frames) {
    fs.rmSync(frame);
  }
  return { path: out, canvas };
}

function badgeCanvas(b) {
  return Math.ceil(b.size * Math.max(...b.pop) / 2) * 2;
}

function checkedKeyframes(cut, keyframes) {
  const normalized = normalizeCamera(keyframes);
  if (normalized.error) {
    throw new Error(`cuts[${cut.index}] のキーフレームが不正です: ${normalized.error}`);
  }
  return normalized.keyframes;
}

// 上のゲーム画面のキーフレーム（カットの先頭からの秒）。cut.game があればそれ、無ければ views.game で止める。
export function gameKeyframes(project, cut) {
  if (cut.game) {
    return checkedKeyframes(cut, cut.game.map((k) => ({ ease: 'smooth', ...k })));
  }
  const v = project.views.game;
  return checkedKeyframes(cut, [{ t: 0, x: v.x, y: v.y, zoom: v.zoom, ease: 'linear' }]);
}

// 下の顔の枠のキーフレーム。views の顔（cut.face、既定 face）から、終わりまでに push 倍へゆっくり寄せる。
export function faceKeyframes(project, cut) {
  const v = project.views[cut.face ?? 'face'];
  const push = cut.push ?? DEFAULT_PUSH;
  return checkedKeyframes(cut, [
    { t: 0, x: v.x, y: v.y, zoom: v.zoom, ease: 'linear' },
    { t: round(cut.to - cut.from), x: v.x, y: v.y, zoom: Math.min(4, v.zoom * push), ease: 'linear' },
  ]);
}

// 枠を揺らす。少し拡大してから、時刻の式で切り出す位置を揺らす（はじめ強く、0.5 秒で 1/4 まで弱まる）。
function shakeFilter(px, panel) {
  const w = panel.width + px * 2;
  const h = Math.round((panel.height * w) / panel.width / 2) * 2;
  const my = (h - panel.height) / 2;
  const amp = `${px}*max(0.25,1-t/0.5)`;
  return `scale=${w}:${h},crop=${panel.width}:${panel.height}:'${px}+${amp}*sin(t*97)':'${my}+${amp}*sin(t*71+1.3)*${(my / px).toFixed(3)}'`;
}

function cameraPlan(panel, keyframes) {
  return { applied: true, aspect: `${panel.width}:${panel.height}`, keyframes, from: SOURCE_SIZE, backend: 'libplacebo' };
}

// 1 カット分の映像（上下 2 段の 1080x1920）と音声を中間ファイルにする。
// ゲーム画面はドット絵なので Anime4K を掛けず、顔だけ Anime4K で拡大する。
function cutArgs({ project, cut, enhance, outPath }) {
  const source = path.join(ROOT, project.source);
  const offset = project.sourceOffset ?? 0;
  const duration = round(cut.to - cut.from);
  const size = (panel) => ({ width: panel.width, height: panel.height, fps: FPS });
  const faceChain = [cameraFilters(cameraPlan(FACE, faceKeyframes(project, cut)), size(FACE), { enhance }), cut.shake ? shakeFilter(cut.shake, FACE) : null].filter(Boolean);
  const post = [cut.tint ? TINTS[cut.tint] : null, 'format=yuv420p'].filter(Boolean);
  const video = [
    '[0:v]split[vg][vf]',
    `[vg]${cameraFilters(cameraPlan(GAME, gameKeyframes(project, cut)), size(GAME))}[game]`,
    `[vf]${faceChain.join(',')}[face]`,
    `[game][face]vstack=inputs=2,${post.join(',')}[v]`,
  ];
  const fadeOut = round(duration - CUT_FADE_SEC);
  const audio = `[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=${CUT_FADE_SEC},afade=t=out:st=${fadeOut}:d=${CUT_FADE_SEC}[a]`;
  return [
    '-hide_banner', '-y', '-nostats', '-loglevel', 'error',
    '-ss', String(round(cut.from - offset)), '-t', String(duration), '-i', source,
    '-filter_complex', [...video, audio].join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-r', String(FPS), '-pix_fmt', 'yuv420p',
    '-c:a', 'pcm_s16le', '-ar', '48000', '-t', String(duration), outPath,
  ];
}

// 効果音（出力の秒）: コメントのカード・se 付きの一言・se 付きのカットの頭。
export function soundCues(plan) {
  const cues = [];
  for (const item of plan.comments) {
    cues.push({ key: item.se ?? 'pop', at: item.from });
  }
  for (const item of plan.impacts) {
    if (item.se) {
      cues.push({ key: item.se, at: item.from });
    }
  }
  for (const cut of plan.cuts) {
    if (cut.se) {
      cues.push({ key: cut.se, at: cut.start });
    }
  }
  return cues.sort((a, b) => a.at - b.at);
}

function audioGraph(plan, { gainDb, ses, masterDb }) {
  const gain = volumeFilter(gainDb);
  const lines = [`[0:a]aresample=48000${gain ? `,${gain}` : ''},${VOICE_LEVELER}[a0]`];
  let mixed = '[a0]';
  if (ses.length > 0) {
    ses.forEach((se, i) => {
      const delayMs = Math.round(se.at * 1000);
      lines.push(`[${se.input}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${se.volume}${delayMs > 0 ? `,adelay=${delayMs}:all=1` : ''}[se${i}]`);
    });
    lines.push(`[a0]${ses.map((_, i) => `[se${i}]`).join('')}amix=inputs=${ses.length + 1}:duration=first:normalize=0[mix]`);
    mixed = '[mix]';
  }
  if (masterDb === null) {
    lines.push(`${mixed}ebur128=peak=true[a]`);
    return lines;
  }
  const limit = (10 ** (LIMIT_DB / 20)).toFixed(4);
  lines.push(`${mixed}volume=${masterDb.toFixed(2)}dB,alimiter=limit=${limit}:attack=2:release=60:level=0,afade=t=out:st=${round(plan.duration - LOOP_FADE_SEC)}:d=${LOOP_FADE_SEC}[a]`);
  return lines;
}

async function measure(ffmpeg, input) {
  const { stderr } = await execFileAsync(ffmpeg, ['-hide_banner', '-nostats', '-i', input, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 });
  return parseEbur128Summary(stderr);
}

function srtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

// 英語字幕（YouTube に載せる SRT）。serifs・comments・impacts の `en` を出力の秒で並べる。
// コメントのカードは「[Chat] 」を付ける。`en` の無いもの（訳さない・セリフと同じ文言のカード）は出さない。
// 重なる行は YouTube が積んで出す。
export function englishSrt(plan) {
  const cues = [
    ...plan.serifs.map((x) => ({ ...x, line: x.en })),
    ...plan.comments.map((x) => ({ ...x, line: x.en && `[Chat] ${x.en}` })),
    ...plan.impacts.map((x) => ({ ...x, line: x.en })),
  ].filter((x) => x.line).sort((a, b) => a.from - b.from || b.to - a.to);
  return cues.map((x, i) => `${i + 1}\n${srtTime(x.from)} --> ${srtTime(x.to)}\n${x.line}\n`).join('\n');
}

function writeSubtitles(plan, outDir) {
  const srt = englishSrt(plan);
  if (!srt) {
    return null;
  }
  const srtPath = path.join(outDir, `${plan.id}.en.srt`);
  fs.writeFileSync(srtPath, srt);
  return srtPath;
}

async function renderShort({ tools, enhance, project, short, outDir, sheet }) {
  const plan = planShort(project, short);
  const workDir = path.join(ROOT, 'cache/talk-short', plan.id);
  fs.mkdirSync(workDir, { recursive: true });
  const started = Date.now();

  // カットごとの中間ファイル。設定が同じなら作り直さない。
  const listLines = [];
  for (const cut of plan.cuts) {
    const key = createHash('sha1').update(JSON.stringify({ source: project.source, offset: project.sourceOffset, views: project.views, cut: { ...cut, start: 0, end: 0, index: 0 }, enhance: enhance?.applied ? enhance.upscale : null, v: 2 })).digest('hex').slice(0, 12);
    const cutPath = path.join(workDir, `cut-${String(cut.index).padStart(2, '0')}-${key}.mkv`);
    if (!fs.existsSync(cutPath)) {
      await execFileAsync(tools.ffmpeg, cutArgs({ project, cut, enhance, outPath: `${cutPath}.tmp.mkv` }), { maxBuffer: 64 * 1024 * 1024 });
      fs.renameSync(`${cutPath}.tmp.mkv`, cutPath);
    }
    listLines.push(`file '${cutPath.replace(/'/g, "'\\''")}'`);
  }
  const listPath = path.join(workDir, 'cuts.txt');
  fs.writeFileSync(listPath, `${listLines.join('\n')}\n`);
  const joined = path.join(workDir, 'joined.mkv');
  await execFileAsync(tools.ffmpeg, ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', joined]);

  const assPath = path.join(outDir, `${plan.id}.ass`);
  fs.writeFileSync(assPath, buildAss(plan));

  // 素材を -23 LUFS に揃えて声をならし、効果音を足した全体を測って -14 LUFS に合わせる。
  const loudness = await measure(tools.ffmpeg, joined);
  const { gainDb, reason } = loudnessGain(loudness);
  const inputs = ['-i', joined];
  const ses = [];
  for (const cue of soundCues(plan)) {
    const se = project.se?.[cue.key];
    if (!se) {
      throw new Error(`${plan.id}: 効果音「${cue.key}」が project.se にありません`);
    }
    ses.push({ input: 1 + ses.length, at: cue.at, volume: se.volume ?? 1 });
    inputs.push('-i', path.join(ROOT, se.file));
  }
  const { stderr: mixLog } = await execFileAsync(tools.ffmpeg, [
    '-hide_banner', '-nostats', ...inputs, '-filter_complex', audioGraph(plan, { gainDb, ses, masterDb: null }).join(';'), '-map', '[a]', '-f', 'null', '-',
  ], { maxBuffer: 16 * 1024 * 1024 });
  const mix = parseEbur128Summary(mixLog);
  if (!Number.isFinite(mix.integrated)) {
    throw new Error(`${plan.id}: 混ぜた音声の音量を測れませんでした`);
  }
  const masterDb = TARGET_LUFS - mix.integrated;

  const outPath = path.join(outDir, `${plan.id}.mp4`);
  // アイコンの丸枠は ASS の下に重ねる（下に出す「1名」などの文字が丸に隠れないように）。
  // 弾む短い動画を出る時刻へずらし、最後のコマを消える時刻まで残す。
  const badgeInputs = [];
  const video = [`[0:v]scale=${CANVAS.width}:${CANVAS.height},setsar=1[base0]`];
  const badges = (plan.impacts ?? []).filter((item) => item.icon);
  for (const [i, item] of badges.entries()) {
    const badge = await makeBadge(tools.ffmpeg, workDir, item);
    const input = 1 + ses.length + i;
    badgeInputs.push('-i', badge.path);
    const half = badge.canvas / 2;
    video.push(
      `[${input}:v]tpad=stop_mode=clone:stop_duration=${round(item.to - item.from + 1)},setpts=PTS-STARTPTS+${round(item.from)}/TB[b${i}]`,
      `[base${i}][b${i}]overlay=x=${round(item.x - half)}:y=${round(item.y - half)}:enable='between(t,${round(item.from)},${round(item.to)})':eof_action=pass[base${i + 1}]`,
    );
  }
  video.push(`[base${badges.length}]${subtitlesFilter(assPath, FONTS_DIR)},format=yuv420p[v]`);
  await execFileAsync(tools.ffmpeg, [
    '-hide_banner', '-y', '-nostats', '-loglevel', 'error', ...inputs, ...badgeInputs,
    '-filter_complex', [...video, ...audioGraph(plan, { gainDb, ses, masterDb })].join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(plan.duration), '-movflags', '+faststart', outPath,
  ], { maxBuffer: 64 * 1024 * 1024 });

  const srtPath = writeSubtitles(plan, outDir);
  if (srtPath) {
    console.log(`   💬 ${path.relative(ROOT, srtPath)}`);
  }
  const meta = { id: plan.id, title: plan.title, start: plan.start };
  fs.writeFileSync(path.join(outDir, `${plan.id}.youtube.txt`), youtubeText(project, meta));
  fs.writeFileSync(path.join(outDir, `${plan.id}.meta.json`), `${JSON.stringify(metaJson(project, meta, { duration: plan.duration }), null, 2)}\n`);
  const videoSha256 = createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
  fs.writeFileSync(path.join(outDir, `${plan.id}.render.json`), `${JSON.stringify({ version: 2, generator: 'talk-short', video: path.basename(outPath), videoBytes: fs.statSync(outPath).size, videoSha256, cuts: plan.cuts.map(({ from, to, start, end, face }) => ({ from, to, start, end, face: face ?? 'face' })) }, null, 2)}\n`);
  const final = await measure(tools.ffmpeg, outPath);
  console.log(`✅ ${path.relative(ROOT, outPath)}（${plan.duration} 秒・${plan.cuts.length} カット、効果音 ${ses.length}、顔 ${enhance?.applied ? `Anime4K ${enhance.upscale}` : 'Lanczos'}、音量 素材 ${loudness.integrated} LUFS → ${gainDb >= 0 ? '+' : ''}${gainDb} dB・${reason}、仕上がり ${final.integrated} LUFS・true peak ${final.truePeak} dBTP、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);

  if (sheet) {
    // カットごとに真ん中の 1 コマを並べる（6 列）。
    const times = plan.cuts.map((cut) => round((cut.start + cut.end) / 2));
    const sheetPath = path.join(outDir, `${plan.id}.sheet.png`);
    const cols = 6;
    const rows = Math.ceil(times.length / cols);
    const select = times.map((t) => `lt(prev_pts*TB,${t})*gte(pts*TB,${t})`).join('+');
    await execFileAsync(tools.ffmpeg, [
      '-hide_banner', '-y', '-loglevel', 'error', '-i', outPath,
      '-vf', `select='${select}',scale=360:-2,tile=${cols}x${rows}`, '-frames:v', '1', '-fps_mode', 'vfr', sheetPath,
    ]);
    console.log(`   🖼  ${path.relative(ROOT, sheetPath)}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = loadProject(args.project);
  if (args.subsOnly) {
    // 動画を作り直さずに字幕だけ書く（アップロード済みの mp4 と render.json の SHA を変えない）。
    const outDir = path.join(ROOT, project.outDir);
    fs.mkdirSync(outDir, { recursive: true });
    for (const short of project.shorts.filter((s) => !args.only || args.only.includes(s.id))) {
      const srtPath = writeSubtitles(planShort(project, short), outDir);
      console.log(srtPath ? `💬 ${path.relative(ROOT, srtPath)}` : `${short.id}: en の訳がありません`);
    }
    return;
  }
  const tools = resolveFfmpeg();
  const libplacebo = ffmpegLibplaceboStatus(tools.ffmpeg);
  if (!libplacebo.ok) {
    throw new Error(`talk-short の寄りには libplacebo 入りの ffmpeg が要ります: ${libplacebo.reason}`);
  }
  const outDir = path.join(ROOT, project.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const shorts = project.shorts.filter((s) => !args.only || args.only.includes(s.id));
  if (shorts.length === 0) {
    throw new Error('--only に合う short がありません');
  }
  for (const short of shorts) {
    planShort(project, short);
  }
  const enhance = await exportEnhance({ tools, sourceMp4: path.join(ROOT, project.source) });
  if (!enhance?.applied) {
    console.warn(`⚠️ 寄りは Anime4K を使わず Lanczos で拡大します: ${enhance?.reason ?? '不明'}`);
  }
  for (const short of shorts) {
    await renderShort({ tools, enhance, project, short, outDir, sheet: args.sheet });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
