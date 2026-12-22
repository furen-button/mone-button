#!/usr/bin/env node
// 配信の 1 場面を、チルな見た目の横の切り抜きにする（chill-kirinuki）。
//
//   npm run chillKirinuki -- --project kusomaro-kanyouku [--shorts] [--sheet] [--subs-only]
//
// --shorts で縦（1080x1920）の Shorts にする（プロジェクトの shorts。配置は shorts-ass.js）。
// 高画質キャッシュ（createVideo と同じ cache/createVideo/<videoId>/<base>.mp4）から区間（cuts）を取り、
// ゆっくり寄るカメラ（camera.js・Anime4K）で切り出してディゾルブでつなぐ。全体は暖かく柔らかい色、うっすら光をにじませ、
// 周辺を落として粒子を少し足す。頭は 1 コマ目をぼかしたタイトル、終わりは最後のコマをぼかした終了画面。
// テロップは ass.js（前振り → オチの単語を後から大きく → 返し）。時刻はプロジェクトでは素材の mp4 の先頭からの秒で書き、
// カットの並びから出力の秒へ直す（outputTime）。音量は全体を -16 LUFS に合わせて -2 dBTP で止める。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ffmpegLibplaceboStatus, resolveFfmpeg, subtitlesFilter } from '../create-video/ffmpeg.js';
import { cameraFilters, exportEnhance } from '../create-video/camera-render.js';
import { normalizeCamera } from '../create-video/camera.js';
import { downloadHighQuality } from '../create-video/assets.js';
import { parseEbur128Summary } from '../dev-server/lib/loudness.js';
import { metaJson, youtubeText } from '../gag-short/index.js';
import { buildAss, CANVAS } from './ass.js';
import { buildShortsAss, panelRect } from './shorts-ass.js';
import { buildEnSrt, buildJaSrt } from './subs.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FPS = 30;
const SOURCE_SIZE = { width: 1920, height: 1080 };
const FONTS_DIR = path.join(ROOT, 'assets/create-video/fonts');
const XFADE_SEC = 0.8;
const TARGET_LUFS = -16;
// Shorts はほかの縦のツール（gag-short・talk-short）と揃える。
const SHORTS_TARGET_LUFS = -14;
// -14 LUFS だと AAC にした後に約 1 dB 上ぶれして -1 dBTP を超えたので、Shorts は低めで止める。
const SHORTS_LIMIT_DB = -3;
const LIMIT_DB = -2;
// 効果音は声（素材 -23 LUFS）よりこれだけ小さく。
const SE_BELOW_VOICE_LU = 9;
const GRADE = [
  'eq=contrast=0.93:brightness=0.015:saturation=0.95:gamma=1.03',
  'colorbalance=rs=0.035:bs=-0.025:rm=0.025:bm=-0.015:rh=0.02:bh=-0.01',
].join(',');

function parseArgs(argv) {
  const args = { project: null, sheet: false, subsOnly: false, shorts: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project') {
      args.project = argv[++i];
    } else if (argv[i] === '--sheet') {
      args.sheet = true;
    } else if (argv[i] === '--subs-only') {
      args.subsOnly = true;
    } else if (argv[i] === '--shorts') {
      args.shorts = true;
    } else {
      throw new Error(`知らない引数です: ${argv[i]}`);
    }
  }
  if (!args.project) {
    throw new Error('--project <name> を指定してください');
  }
  return args;
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

// カットに出力の秒を付ける。2 本目からは前とディゾルブで重なる分だけ早く始まる。
export function layoutCuts(cuts, introSec) {
  let start = 0;
  return cuts.map((cut, i) => {
    if (!(cut.to > cut.from) || (i > 0 && cut.from < cuts[i - 1].to)) {
      throw new Error(`cuts[${i}] の範囲が不正です`);
    }
    const length = round(cut.to - cut.from);
    if (i > 0) {
      start = round(start - XFADE_SEC);
    }
    const laid = { ...cut, index: i, length, contentStart: start, start: round(introSec + start), end: round(introSec + start + length) };
    start = round(start + length);
    return laid;
  });
}

export function outputTime(cuts, t) {
  const cut = cuts.find((c) => t >= c.from - 1e-6 && t <= c.to + 1e-6);
  if (!cut) {
    throw new Error(`${t} 秒はどのカットにも入っていません（カットした所のテロップは消してください）`);
  }
  return round(cut.start + (t - cut.from));
}

// shorts: 縦の Shorts。頭のタイトル画面と終了画面は付けず（終わりは頭へつなぐ）、cuts は shorts.cuts があればそれ。
// カットの外に落ちるクソマロ・ひとことは落とす（横はエラーにする）。
export function planVideo(project, { shorts = false } = {}) {
  const s = shorts ? (project.shorts ?? {}) : null;
  const introSec = shorts ? 0 : (project.intro?.sec ?? 0);
  const cuts = layoutCuts(s?.cuts ?? project.cuts, introSec);
  const map = (t) => outputTime(cuts, t);
  const inCuts = (t) => cuts.some((c) => t >= c.from - 1e-6 && t <= c.to + 1e-6);
  const contentEnd = cuts.at(-1).end;
  // shorts.replace（{ 元の文: Shorts での文 }）で前振り・返しの文を Shorts だけ変える。
  const rewrite = (text) => (text && s?.replace?.[text]) ?? text;
  const sourceMaros = (shorts ? project.maros.filter((m) => inCuts(m.setupFrom) && inCuts(m.end)) : project.maros)
    .map((m) => ({ ...m, setup: rewrite(m.setup), reply: rewrite(m.reply) }));
  const maros = sourceMaros.map((m, i) => ({
    ...m, no: i + 1,
    setupFrom: map(m.setupFrom), setupTo: map(m.setupTo), punchAt: map(m.punchAt),
    replyFrom: m.reply ? map(m.replyFrom) : null, replyTo: m.reply ? map(m.replyTo) : null, end: map(m.end),
  }));
  for (const m of maros) {
    if (!(m.setupFrom <= m.setupTo && m.setupTo <= m.punchAt && m.punchAt < m.end)) {
      throw new Error(`maros[${m.no - 1}]（${m.punch}）の時刻の順番がおかしいです`);
    }
  }
  const sourceAsides = (project.asides ?? []).filter((a) => !shorts || (inCuts(a.from) && inCuts(a.to)));
  const asides = sourceAsides.map((a) => ({ ...a, from: map(a.from), to: map(a.to) }));
  const endscreen = shorts ? null : project.endscreen;
  return {
    id: shorts ? (s.id ?? `${project.id}-shorts`) : project.id,
    shorts,
    title: s?.title ?? project.intro?.title ?? '',
    panel: s?.panel,
    breaks: s?.breaks,
    fullscreen: s?.fullscreen,
    punch: s?.punch,
    shout: s?.shout,
    shoutDelay: s?.shoutDelay,
    intro: shorts ? null : project.intro,
    credit: shorts ? null : project.credit,
    endscreen,
    cuts, maros, asides, contentEnd,
    duration: round(contentEnd + (endscreen?.sec ?? 0)),
  };
}

function cameraFor(project, cut) {
  const c = project.camera;
  const [z0, z1] = Array.isArray(c.zoom) ? c.zoom : [c.zoom, c.zoom];
  const normalized = normalizeCamera([
    { t: 0, x: c.x, y: c.y, zoom: z0, ease: 'linear' },
    { t: cut.length, x: c.x, y: c.y, zoom: z1, ease: 'linear' },
  ]);
  if (normalized.error) {
    throw new Error(`camera が不正です: ${normalized.error}`);
  }
  return { applied: true, aspect: '16:9', keyframes: normalized.keyframes, from: SOURCE_SIZE, backend: 'libplacebo' };
}

// 姿（演者・マスコット）の範囲を白く塗ったマスクの ASS。端は blur でぼかす。座標は出力（1920x1080）。
export function maskAss(keep) {
  const pts = keep.polygon;
  const path = `m ${pts[0][0]} ${pts[0][1]} ${pts.slice(1).map(([x, y]) => `l ${x} ${y}`).join(' ')}`;
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${CANVAS.width}`, `PlayResY: ${CANVAS.height}`, '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Mask,Arial,10,&H00FFFFFF,&H00FFFFFF,&H00FFFFFF,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,9:59:59.00,Mask,,0,0,0,,{\\an7\\pos(0,0)\\blur${keep.feather ?? 24}\\p1}${path}{\\p0}`, '',
  ].join('\n');
}

// 終了画面の間も最後のカットの続きを流す秒数（endscreen.playThrough）。流さなければ最後のコマで止める。
function playThroughSec(plan) {
  return plan.endscreen?.playThrough ? (plan.endscreen.sec ?? 0) : 0;
}

export function videoGraph(project, plan, { enhance, assPath, maskPath = null }) {
  const { cuts, contentEnd } = plan;
  const introSec = plan.intro?.sec ?? 0;
  const endSec = plan.endscreen?.sec ?? 0;
  const through = playThroughSec(plan);
  const lines = [`[0:v]split=${cuts.length}${cuts.map((_, i) => `[s${i}]`).join('')}`];
  for (const cut of cuts) {
    lines.push(`[s${cut.index}]trim=start=${cut.from}:end=${round(cut.to + (cut.index === cuts.length - 1 ? through : 0))},setpts=PTS-STARTPTS,${cameraFilters(cameraFor(project, cut), { ...CANVAS, fps: FPS }, { enhance })},settb=AVTB,format=yuv420p[c${cut.index}]`);
  }
  let last = '[c0]';
  for (const cut of cuts.slice(1)) {
    lines.push(`${last}[c${cut.index}]xfade=transition=fade:duration=${XFADE_SEC}:offset=${cut.contentStart}[x${cut.index}]`);
    last = `[x${cut.index}]`;
  }
  const blurSmall = 'scale=480:270,gblur=sigma=6,scale=1920:1080:flags=bicubic';
  lines.push(
    `${last}tpad=start_duration=${introSec}:start_mode=clone:stop_duration=${round(endSec - through)}:stop_mode=clone,format=yuv420p,split[raw][forGrade]`,
    `[forGrade]${GRADE},format=yuv420p[g]`,
    // うっすら光をにじませる（明るさだけ screen、色は元のまま）。
    '[g]split[ga][gb]',
    '[gb]scale=960:540,gblur=sigma=12,scale=1920:1080:flags=bicubic[gbb]',
    '[ga][gbb]blend=c0_mode=screen:c0_opacity=0.10:c1_mode=normal:c1_opacity=0:c2_mode=normal:c2_opacity=0,vignette=angle=PI/6,noise=c0s=5:c0f=t,format=yuv420p[bg]',
    // 姿の部分は色を変えない: 補正前の映像をマスクで切り抜いて上に重ねる。
    ...(maskPath ? [
      `color=c=black:s=${CANVAS.width}x${CANVAS.height}:r=${FPS}:d=${plan.duration},${subtitlesFilter(maskPath, FONTS_DIR)},format=gray[mask]`,
      '[raw][mask]alphamerge[keep]',
      '[bg][keep]overlay=format=auto:shortest=1,format=yuv420p[graded]',
    ] : ['[raw]nullsink', '[bg]null[graded]']),
  );
  if (plan.shorts) {
    // 縦: 真ん中の縦長の所を大きくぼかして暗くした背景を画面いっぱいに敷き、姿のまわりを切り出した映像（panel）を重ねる。
    const panel = panelRect(plan.panel);
    const bgW = Math.round((CANVAS.height * 9) / 16 / 2) * 2;
    lines.push(
      '[graded]split[pv][bv]',
      `[bv]crop=${bgW}:${CANVAS.height}:${Math.round((CANVAS.width - bgW) / 2)}:0,scale=270:480,gblur=sigma=12,scale=1080:1920:flags=bicubic,eq=brightness=-0.30:saturation=0.55,format=yuv420p[bgv]`,
      `[pv]crop=${panel.srcWidth}:${CANVAS.height}:${panel.srcX}:0,scale=${panel.width}:${panel.height}:flags=lanczos,format=yuv420p[pnl]`,
      `[bgv][pnl]overlay=${panel.x}:${panel.y}:format=auto,${subtitlesFilter(assPath, FONTS_DIR)},format=yuv420p[v]`,
    );
    return lines;
  }
  lines.push(
    '[graded]split=3[main][bi][be]',
    `[bi]${blurSmall},eq=brightness=-0.05,format=yuva420p,fade=t=out:st=${round(introSec - 1.1)}:d=1.3:alpha=1[blurIn]`,
    `[be]${blurSmall},eq=brightness=-0.12:saturation=0.8,format=yuva420p,fade=t=in:st=${contentEnd}:d=1.2:alpha=1[blurEnd]`,
    '[main][blurIn]overlay=format=auto[m1]',
    '[m1][blurEnd]overlay=format=auto[m2]',
    `[m2]fade=t=in:st=0:d=1.2,${subtitlesFilter(assPath, FONTS_DIR)},format=yuv420p[v]`,
  );
  return lines;
}

function audioGraph(plan, { ses, masterDb }) {
  const { cuts, contentEnd, duration } = plan;
  const introSec = plan.intro?.sec ?? 0;
  const lines = [`[0:a]aresample=48000,aformat=channel_layouts=stereo,asplit=${cuts.length}${cuts.map((_, i) => `[as${i}]`).join('')}`];
  const through = playThroughSec(plan);
  for (const cut of cuts) {
    lines.push(`[as${cut.index}]atrim=start=${cut.from}:end=${round(cut.to + (cut.index === cuts.length - 1 ? through : 0))},asetpts=PTS-STARTPTS[ac${cut.index}]`);
  }
  let last = '[ac0]';
  for (const cut of cuts.slice(1)) {
    lines.push(`${last}[ac${cut.index}]acrossfade=d=${XFADE_SEC}:c1=qsin:c2=qsin[ax${cut.index}]`);
    last = `[ax${cut.index}]`;
  }
  const delay = Math.round(introSec * 1000);
  lines.push(`${last}afade=t=in:d=0.15,afade=t=out:st=${through > 0 ? round(duration - introSec - 3) : round(contentEnd - introSec - 0.7)}:d=${through > 0 ? 3 : 0.7}${delay > 0 ? `,adelay=${delay}:all=1` : ''}[voice]`);
  let mixed = '[voice]';
  if (ses.length > 0) {
    // 同じ効果音を何度も鳴らすので、入力ごとに回数分へ分ける。
    for (const input of [...new Set(ses.map((se) => se.input))]) {
      const idx = ses.map((se, i) => (se.input === input ? i : -1)).filter((i) => i >= 0);
      lines.push(`[${input}:a]aresample=48000,aformat=channel_layouts=stereo,asplit=${idx.length}${idx.map((i) => `[sein${i}]`).join('')}`);
    }
    ses.forEach((se, i) => {
      lines.push(`[sein${i}]volume=${se.volume.toFixed(4)},adelay=${Math.round(se.at * 1000)}:all=1[se${i}]`);
    });
    lines.push(`[voice]${ses.map((_, i) => `[se${i}]`).join('')}amix=inputs=${ses.length + 1}:duration=first:normalize=0[mix]`);
    mixed = '[mix]';
  }
  if (masterDb === null) {
    lines.push(`${mixed}ebur128=peak=true[a]`);
    return lines;
  }
  const limit = (10 ** ((plan.shorts ? SHORTS_LIMIT_DB : LIMIT_DB) / 20)).toFixed(4);
  lines.push(`${mixed}volume=${masterDb.toFixed(2)}dB,alimiter=limit=${limit}:attack=2:release=80:level=0,apad=whole_dur=${duration}[a]`);
  return lines;
}

async function measureFile(ffmpeg, input) {
  const { stderr } = await execFileAsync(ffmpeg, ['-hide_banner', '-nostats', '-i', input, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 });
  return parseEbur128Summary(stderr);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/chill-kirinuki/projects', `${args.project}.json`), 'utf8'));
  const plan = planVideo(project, { shorts: args.shorts });
  const outDir = path.join(ROOT, project.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  // 字幕ファイル（日本語 = 慣用句と解説、英語 = テロップの訳と慣用句）。動画を作り直さなくても書ける。
  for (const [lang, text] of [['ja', buildJaSrt(plan)], ['en', buildEnSrt(plan)]]) {
    const srtPath = path.join(outDir, `${plan.id}.${lang}.srt`);
    fs.writeFileSync(srtPath, text);
    console.log(`📝 ${path.relative(ROOT, srtPath)}`);
  }
  if (args.subsOnly) {
    return;
  }
  const tools = resolveFfmpeg();
  const libplacebo = ffmpegLibplaceboStatus(tools.ffmpeg);
  if (!libplacebo.ok) {
    throw new Error(`カメラの寄りには libplacebo 入りの ffmpeg が要ります: ${libplacebo.reason}`);
  }
  const source = path.join(ROOT, project.source);
  if (!fs.existsSync(source) && project.download) {
    // 高画質を区間で取る（createVideo と同じ取り方・-23 LUFS）。
    console.log(`📥 ${project.videoId} ${project.download.start}〜${project.download.end} 秒`);
    downloadHighQuality({ videoId: project.videoId, startTime: project.download.start, endTime: project.download.end }, source, { normalize: true, tools });
  }
  if (!fs.existsSync(source)) {
    throw new Error(`素材がありません: ${project.source}（createVideo の --source cache で取ってください）`);
  }
  const started = Date.now();
  const enhance = await exportEnhance({ tools, sourceMp4: source });
  if (!enhance?.applied) {
    console.warn(`⚠️ Anime4K を使わず Lanczos で拡大します: ${enhance?.reason ?? '不明'}`);
  }

  const assPath = path.join(outDir, `${plan.id}.ass`);
  fs.writeFileSync(assPath, plan.shorts ? buildShortsAss(plan) : buildAss(plan));
  let maskPath = null;
  if (project.keepColor?.polygon) {
    maskPath = path.join(outDir, `${plan.id}.mask.ass`);
    fs.writeFileSync(maskPath, maskAss(project.keepColor));
  }

  // 効果音: タイトルとオチごとに 1 回。大きさは声との差で決める。
  const ses = [];
  const inputs = ['-i', source];
  // タイトルの音は intro.se があればそれ、無ければオチと同じ se。
  const voice = await measureFile(tools.ffmpeg, source);
  const target = (Number.isFinite(voice.integrated) ? voice.integrated : -23) - SE_BELOW_VOICE_LU;
  const seInputs = new Map();
  const addSe = async (file, fallbackVolume, times) => {
    if (!file || times.length === 0) {
      return;
    }
    if (!seInputs.has(file)) {
      const seLoud = await measureFile(tools.ffmpeg, path.join(ROOT, file));
      const volume = Number.isFinite(seLoud.integrated) ? 10 ** ((target - seLoud.integrated) / 20) : (fallbackVolume ?? 0.2);
      inputs.push('-i', path.join(ROOT, file));
      seInputs.set(file, { input: inputs.filter((a) => a === '-i').length - 1, volume });
    }
    const { input, volume } = seInputs.get(file);
    for (const at of times) {
      ses.push({ input, at, volume });
    }
  };
  const introSe = project.intro?.se ?? project.se;
  await addSe(introSe?.file, introSe?.volume, plan.intro ? [introSe?.at ?? 0.6] : []);
  await addSe(project.se?.file, project.se?.volume, plan.maros.map((m) => m.punchAt));
  const { stderr: mixLog } = await execFileAsync(tools.ffmpeg, [
    '-hide_banner', '-nostats', ...inputs, '-filter_complex', audioGraph(plan, { ses, masterDb: null }).join(';'), '-map', '[a]', '-f', 'null', '-',
  ], { maxBuffer: 16 * 1024 * 1024 });
  const mix = parseEbur128Summary(mixLog);
  if (!Number.isFinite(mix.integrated)) {
    throw new Error('混ぜた音声の音量を測れませんでした');
  }
  const masterDb = (plan.shorts ? SHORTS_TARGET_LUFS : TARGET_LUFS) - mix.integrated;

  const outPath = path.join(outDir, `${plan.id}.mp4`);
  await execFileAsync(tools.ffmpeg, [
    '-hide_banner', '-y', '-nostats', '-loglevel', 'error', ...inputs,
    '-filter_complex', [...videoGraph(project, plan, { enhance, assPath, maskPath }), ...audioGraph(plan, { ses, masterDb })].join(';'),
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(plan.duration), '-movflags', '+faststart', outPath,
  ], { maxBuffer: 64 * 1024 * 1024 });

  const start = project.sourceStart + project.cuts[0].from;
  const upload = plan.shorts ? { ...project.upload, ...project.shorts?.upload } : project.upload;
  const meta = { id: plan.id, title: upload?.title ?? plan.id, start };
  const uploadProject = { ...project, upload };
  fs.writeFileSync(path.join(outDir, `${plan.id}.youtube.txt`), youtubeText(uploadProject, meta));
  fs.writeFileSync(path.join(outDir, `${plan.id}.meta.json`), `${JSON.stringify(metaJson(uploadProject, meta, { duration: plan.duration }), null, 2)}\n`);
  const videoSha256 = createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
  fs.writeFileSync(path.join(outDir, `${plan.id}.render.json`), `${JSON.stringify({
    version: 2, generator: 'chill-kirinuki', video: path.basename(outPath), videoBytes: fs.statSync(outPath).size, videoSha256,
    cuts: plan.cuts.map(({ from, to, start: s, end }) => ({ from: round(project.sourceStart + from), to: round(project.sourceStart + to), start: s, end })),
  }, null, 2)}\n`);
  const final = await measureFile(tools.ffmpeg, outPath);
  console.log(`✅ ${path.relative(ROOT, outPath)}（${plan.duration} 秒・${plan.cuts.length} カット・クソマロ ${plan.maros.length} 通、${enhance?.applied ? `Anime4K ${enhance.upscale}` : 'Lanczos'}、仕上がり ${final.integrated} LUFS・true peak ${final.truePeak} dBTP、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);

  if (args.sheet) {
    // タイトル・オチが出きった所・返し・終了画面を並べる。
    const times = [...(plan.intro ? [1.8] : []), ...plan.maros.flatMap((m) => [round(m.punchAt + 1.2)]), ...(plan.asides.map((a) => round(a.from + 0.8))), ...(plan.endscreen ? [round(plan.contentEnd + 2.5)] : [])];
    const cols = plan.shorts ? 5 : 3;
    const rows = Math.ceil(times.length / cols);
    const select = times.map((t) => `lt(prev_pts*TB,${t})*gte(pts*TB,${t})`).join('+');
    const sheetPath = path.join(outDir, `${plan.id}.sheet.png`);
    await execFileAsync(tools.ffmpeg, [
      '-hide_banner', '-y', '-loglevel', 'error', '-i', outPath,
      '-vf', `select='${select}',scale=${plan.shorts ? 360 : 640}:-2,tile=${cols}x${rows}`, '-frames:v', '1', '-fps_mode', 'vfr', sheetPath,
    ]);
    console.log(`   🖼  ${path.relative(ROOT, sheetPath)}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
