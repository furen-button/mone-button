#!/usr/bin/env node
// 手元の長尺配信から、1 ネタだけの縦 Shorts を作る（gag-short）。
//
//   npm run gagShort -- --project mario-fall [--only 01-ue-niwa-ue,...] [--sheet]
//
// 1 本の流れ:
//   頭で効果音 → 配信画面の全体 → 落ちていく所はキャラ（色で追う）に寄って追う
//   → 隙間を抜けた所で白い光と効果音、白黒の止め絵（keepColor の枠だけ色を残す）
//   → 反応した所で立ち絵の顔へ寄る（縦に長い枠、Anime4K で拡大）。
// Shorts は終わると頭からくり返すので、映像は終わりで暗くせず、音も切れ目の短いフェードだけにする。
// 音声は止め絵の間も流し続け、顔へ寄るときは同じ時刻の映像に戻るので口と声はずれない。
// 音量は大声をコンプレッサーで抑えてから -14 LUFS（YouTube の基準）に揃え、ピークはリミッターで止める。
// 寄り・追いは createVideo の camera.js（キーフレーム、libplacebo で小数位置の切り出し）を使う。
// 設定は scripts/gag-short/projects/<name>.json。時刻は元動画の秒。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ffmpegLibplaceboStatus, resolveFfmpeg, subtitlesFilter } from '../create-video/ffmpeg.js';
import { cameraFilters, exportEnhance, integerCameraRect, staticCameraFilter } from '../create-video/camera-render.js';
import { cameraRectAt, normalizeCamera } from '../create-video/camera.js';
import { loudnessGain, parseEbur128Summary, volumeFilter } from '../dev-server/lib/loudness.js';
import { buildAss, CANVAS, FACE_FRAME, FRAME, stripEmphasis } from './ass.js';
import { smoothTrack, trackColor } from './track.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FPS = 60;
const SOURCE_SIZE = { width: 1920, height: 1080 };
const ASPECT = '16:9';
const FRAME_SIZE = { width: FRAME.width, height: FRAME.height, fps: FPS };
const FACE_SIZE = { width: FACE_FRAME.width, height: FACE_FRAME.height, fps: FPS };
const FACE_ASPECT = `${FACE_FRAME.width}:${FACE_FRAME.height}`;
// 仕上がりの音量（YouTube の基準）と、リミッターで止めるピーク。
const TARGET_LUFS = -14;
// AAC にするとピークが少し上がるので、true peak -1 dBTP に収まるよう余裕を持たせる。
const LIMIT_DB = -2.5;
// 声の大きさをならす。小さい話し声を最大 +14 dB まで持ち上げ（dynaudnorm、約 2 秒の窓）、
// 大声の反応はコンプレッサーで抑える。素材を -23 LUFS に揃えた後に掛ける。
// 一律の倍率だけだと、後半で叫ぶクリップほど前半の話し声が効果音より 15 dB 以上小さくなった（01）。
const VOICE_LEVELER = 'dynaudnorm=f=200:g=11:p=0.7:m=5:s=0,acompressor=threshold=-20dB:ratio=4:attack=5:release=200:knee=4';
// 終わりから頭へつながるとき、ぷつっと鳴らないだけの短いフェード。
const LOOP_FADE_SEC = 0.03;
// 全体からキャラへ寄るまでの秒。
const ZOOM_IN_SEC = 0.3;
// 顔へ寄った後、終わりまでにゆっくり寄せる倍率。
const FACE_PUSH = 1.06;

function parseArgs(argv) {
  const args = { project: null, only: null, sheet: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--project') {
      args.project = argv[++i];
    } else if (arg === '--only') {
      args.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--sheet') {
      args.sheet = true;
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
  const file = path.join(ROOT, 'scripts/gag-short/projects', `${name}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

// 出力の先頭からの秒に直した 1 本分の計画（カメラのキーフレームはまだ無い）。範囲の矛盾はここで止める。
export function planShort(short) {
  const rel = (sec) => round(sec - short.start);
  const duration = rel(short.end);
  if (!(duration > 0)) {
    throw new Error(`${short.id}: end が start より前です`);
  }
  const { zoom, punch, face } = short;
  if (!zoom || !punch) {
    throw new Error(`${short.id}: zoom / punch を指定してください`);
  }
  const zoomFrom = rel(zoom.from);
  const zoomTo = rel(zoom.to);
  const punchAt = rel(punch.at);
  // face を省くと顔へは寄らず、止め絵のまま end で終わる（faceAt = duration）。
  const faceAt = face ? rel(face.at) : duration;
  if (!(zoomFrom >= 0 && zoomFrom + ZOOM_IN_SEC < zoomTo && zoomTo <= punchAt && punchAt + 0.3 <= faceAt && (!face || faceAt < duration))) {
    throw new Error(`${short.id}: start ≤ zoom.from < zoom.to ≤ punch.at < face.at < end の順にしてください（止め絵は 0.3 秒以上。face を省くときは punch.at から end まで）`);
  }
  // face の枠は中心と横幅だけを使い、縦は顔の枠（FACE_FRAME）の縦横比に伸ばす。
  const faceCrop = face && {
    cx: face.x + face.w / 2,
    cy: face.y + face.h / 2,
    w: face.w,
    h: face.w * FACE_FRAME.height / FACE_FRAME.width,
  };
  if (faceCrop && (faceCrop.cx - faceCrop.w / 2 < 0 || faceCrop.cy - faceCrop.h / 2 < 0
      || faceCrop.cx + faceCrop.w / 2 > SOURCE_SIZE.width || faceCrop.cy + faceCrop.h / 2 > SOURCE_SIZE.height)) {
    throw new Error(`${short.id}: face の枠（縦を ${round(faceCrop.h)}px に伸ばした分）が元映像（${SOURCE_SIZE.width}x${SOURCE_SIZE.height}）からはみ出しています`);
  }
  const serifs = (short.serifs ?? []).map((serif) => ({
    from: round(Math.max(0, serif.from - short.start)),
    to: round(Math.min(duration, serif.to - short.start)),
    text: serif.text,
    big: serif.big === true,
  }));
  return {
    id: short.id,
    start: short.start,
    duration,
    zoom: { from: zoomFrom, to: zoomTo, scale: zoom.scale ?? 2.2 },
    punchAt,
    faceAt,
    freeze: punch.freeze !== false,
    face: faceCrop,
    title: short.title,
    serifs,
    // text は止め絵に重ねる一言（任意。無ければ止め絵だけ）。
    punch: { at: punchAt, hold: round(faceAt - punchAt), text: punch.text ?? null },
    keepColor: keepColorRects(short.id, punch.keepColor),
  };
}

// 止め絵で白黒にしない枠（配信画面の枠 1080x608 の中の px）。偶数 px に丸め、枠の外へはみ出す分は切る。
function keepColorRects(id, rects) {
  return (rects ?? []).map((rect, i) => {
    const x = Math.max(0, Math.floor(rect.x / 2) * 2);
    const y = Math.max(0, Math.floor(rect.y / 2) * 2);
    const w = Math.min(FRAME.width - x, Math.ceil(rect.w / 2) * 2);
    const h = Math.min(FRAME.height - y, Math.ceil(rect.h / 2) * 2);
    if (!(w > 0 && h > 0)) {
      throw new Error(`${id}: punch.keepColor[${i}] が配信画面の枠（${FRAME.width}x${FRAME.height}）の外です`);
    }
    return { x, y, w, h };
  });
}

// カメラのキーフレーム（出力の先頭からの秒）。track は zoom.from からの秒で、元映像に対する比の点。
export function cameraKeyframes(plan, track) {
  const full = { x: 0.5, y: 0.5, zoom: 1 };
  const { zoom } = plan;
  const keyframes = [{ t: 0, ...full, ease: 'smooth' }];
  if (zoom.from > 0) {
    keyframes.push({ t: zoom.from, ...full, ease: 'smooth' });
  }
  const span = zoom.to - zoom.from;
  const follow = track.filter((p) => p.t >= ZOOM_IN_SEC - 1e-6 && p.t <= span + 1e-6);
  if (follow.length === 0) {
    throw new Error(`${plan.id}: zoom の範囲でキャラが見つかりませんでした（track の色・範囲を確かめてください）`);
  }
  follow.forEach((p, i) => {
    const last = i === follow.length - 1;
    keyframes.push({ t: round(zoom.from + p.t), x: clamp01(p.x), y: clamp01(p.y), zoom: zoom.scale, ease: last ? 'cut' : 'linear' });
  });
  // 顔へ寄った後は顔の枠（faceKeyframes）が上を覆うので、配信画面の寄りは最後の点のまま止める。
  return checkedKeyframes(plan.id, keyframes);
}

// 顔の枠のキーフレーム（顔の入力の先頭 = faceAt からの秒）。終わりまでにゆっくり寄せる。
export function faceKeyframes(plan) {
  const { face } = plan;
  const baseWidth = Math.min(SOURCE_SIZE.width, SOURCE_SIZE.height * FACE_FRAME.width / FACE_FRAME.height);
  const frame = { x: face.cx / SOURCE_SIZE.width, y: face.cy / SOURCE_SIZE.height, zoom: baseWidth / face.w };
  return checkedKeyframes(plan.id, [
    { t: 0, ...frame, ease: 'linear' },
    { t: round(plan.duration - plan.faceAt), ...frame, zoom: Math.min(4, frame.zoom * FACE_PUSH), ease: 'linear' },
  ]);
}

function checkedKeyframes(id, keyframes) {
  const normalized = normalizeCamera(keyframes);
  if (normalized.error) {
    throw new Error(`${id}: カメラのキーフレームが不正です: ${normalized.error}`);
  }
  return normalized.keyframes;
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function cameraPlan(keyframes, { libplacebo, workDir, id, duration }) {
  const plan = { applied: true, aspect: ASPECT, keyframes, from: SOURCE_SIZE, backend: libplacebo ? 'libplacebo' : 'sendcmd', fallback: !libplacebo };
  if (!libplacebo) {
    // libplacebo が無いときは crop の枠を毎フレーム sendcmd で変える（整数 px・Lanczos）。
    const lines = [];
    for (let i = 0; i <= Math.ceil(duration * FPS); i++) {
      const rect = integerCameraRect(cameraRectAt(keyframes, i / FPS, SOURCE_SIZE, ASPECT));
      lines.push(`${(i / FPS).toFixed(9)} crop w ${rect.w}, crop h ${rect.h}, crop x ${rect.x}, crop y ${rect.y};`);
    }
    plan.commands = path.join(workDir, `${id}.camera.cmd`);
    fs.writeFileSync(plan.commands, lines.join('\n'));
  }
  return plan;
}

// 入力の番号: 0 = 本編、1 = 止め絵の 1 枚、2 = 顔へ寄った後（face があるときだけ）、その後ろ = 効果音。
export function videoGraph(plan, { camera, freezeRect, assPath, face }) {
  const lines = [`[0:v]${cameraFilters(camera, FRAME_SIZE)}[cam]`];
  let main = '[cam]';
  if (plan.freeze) {
    const freezeFrames = Math.ceil(plan.faceAt * FPS) + 1;
    // 止め絵はその瞬間の寄った枠を白黒にした 1 枚。先頭から faceAt まで流し、punchAt〜faceAt だけ重ねる。
    // keepColor の枠だけは白黒にする前の色を上から戻す（部分カラー）。
    const keep = plan.keepColor;
    const still = `[1:v]trim=end_frame=1,setpts=PTS-STARTPTS,${staticCameraFilter(freezeRect, FRAME_SIZE)}`;
    const gray = 'hue=s=0,eq=brightness=-0.05:contrast=1.08';
    if (keep.length === 0) {
      lines.push(`${still},${gray}[frz1]`);
    } else {
      lines.push(`${still},split=${keep.length + 1}[fg0]${keep.map((_, i) => `[fc${i}]`).join('')}`, `[fg0]${gray}[fk0]`);
      keep.forEach((rect, i) => {
        lines.push(
          `[fc${i}]crop=${rect.w}:${rect.h}:${rect.x}:${rect.y}[fp${i}]`,
          `[fk${i}][fp${i}]overlay=${rect.x}:${rect.y}${i === keep.length - 1 ? '[frz1]' : `[fk${i + 1}]`}`,
        );
      });
    }
    lines.push(
      `[frz1]loop=loop=${freezeFrames}:size=1:start=0,setpts=N/${FPS}/TB[frz]`,
      `[cam][frz]overlay=0:0:enable='between(t,${plan.punchAt},${plan.faceAt})':eof_action=pass[g]`,
    );
    main = '[g]';
  }
  lines.push(
    `color=c=black:s=${CANVAS.width}x${CANVAS.height}:r=${FPS}:d=${plan.duration}[bg]`,
    `[bg]${main}overlay=${FRAME.x}:${FRAME.y}:shortest=1[base]`,
  );
  const finish = `${subtitlesFilter(assPath, path.dirname(assPath))},format=yuv420p[v]`;
  if (!plan.face) {
    lines.push(`[base]${finish}`);
    return lines;
  }
  // 顔の枠は libplacebo なら時刻の式で寄せ、使えなければ先頭の枠で止める（Lanczos）。
  const faceFilters = face.camera.backend === 'libplacebo'
    ? cameraFilters(face.camera, FACE_SIZE, { enhance: face.enhance })
    : cameraFilters(face.camera, FACE_SIZE, { rect: cameraRectAt(face.camera.keyframes, 0, SOURCE_SIZE, FACE_ASPECT) });
  lines.push(
    `[2:v]${faceFilters},setpts=PTS-STARTPTS+${plan.faceAt}/TB[face]`,
    `[base][face]overlay=${FACE_FRAME.x}:${FACE_FRAME.y}:eof_action=pass,${finish}`,
  );
  return lines;
}

// ses は [{ input, at, volume }]（at は出力の先頭からの秒）。masterDb が null なら測る用（ebur128 で終わる）。
export function audioGraph(plan, { gainDb, ses, masterDb }) {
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

async function measureRange({ ffmpeg, input, start, duration }) {
  const { stderr } = await execFileAsync(
    ffmpeg,
    ['-hide_banner', '-nostats', '-ss', String(start), '-t', String(duration), '-i', input, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return parseEbur128Summary(stderr);
}

// 概要欄。createVideo の概要欄（summary.js）と同じ節の並び: 導入文 + 非公式表記 → サイト → 公式チャンネル → 出典 → ハッシュタグ。
export function youtubeText(project, short) {
  const t = Math.floor(short.start);
  const u = project.upload ?? {};
  const lines = [u.intro, '※このチャンネルは非公式のファン制作です。', ''];
  if (u.siteUrl) {
    lines.push('◆ボタンで遊べるサイト「もねボタン」', u.siteUrl, '');
  }
  if (u.officialChannelUrl) {
    lines.push('◆梢桃音さん 公式チャンネル', u.officialChannelUrl, '');
  }
  lines.push('◆出典', project.streamTitle, `https://youtube.com/watch?v=${project.videoId}&t=${t}s`, '');
  lines.push(...(u.footer ?? []), '');
  return lines.filter((line) => line !== undefined && line !== null).join('\n');
}

// アップロード（npm run upload）が読む meta.json。タイトルは帯の文言から強調記号と改行を落とし、末尾を足す。
export function metaJson(project, short, { duration }) {
  const u = project.upload ?? {};
  const title = `${stripEmphasis(short.title).replace(/\n/g, '')}${u.titleSuffix ?? ''}`;
  return {
    output: short.id,
    durationSec: duration,
    tags: u.tags ?? [],
    upload: { title, categoryId: u.categoryId ?? '24', containsSyntheticMedia: false },
    sources: [{ videoId: project.videoId, title: project.streamTitle, url: `https://youtube.com/watch?v=${project.videoId}&t=${Math.floor(short.start)}s` }],
  };
}

async function renderShort({ tools, libplacebo, enhance, project, short, outDir, sheet }) {
  const plan = planShort(short);
  const source = path.join(ROOT, project.source);
  const assPath = path.join(outDir, `${plan.id}.ass`);
  const outPath = path.join(outDir, `${plan.id}.mp4`);
  fs.writeFileSync(assPath, buildAss({ ...plan, tag: project.tag }));

  // short.track で追う範囲・色をその 1 本だけ上書きできる（rgb は項目ごとに重ねる）。
  const raw = await trackColor({
    ffmpeg: tools.ffmpeg, source, from: short.zoom.from, to: short.zoom.to,
    area: short.track?.area ?? project.track.area, rgb: { ...project.track.rgb, ...short.track?.rgb }, sourceSize: SOURCE_SIZE,
  });
  const track = smoothTrack(raw, { duration: plan.zoom.to - plan.zoom.from });
  const keyframes = cameraKeyframes(plan, track);
  const camera = cameraPlan(keyframes, { libplacebo, workDir: outDir, id: plan.id, duration: plan.duration });
  const freezeRect = cameraRectAt(keyframes, plan.punchAt, SOURCE_SIZE, ASPECT);
  const faceKeys = plan.face ? faceKeyframes(plan) : null;
  const faceCamera = faceKeys && { applied: true, aspect: FACE_ASPECT, keyframes: faceKeys, from: SOURCE_SIZE, backend: libplacebo ? 'libplacebo' : 'static', fallback: !libplacebo };
  fs.writeFileSync(path.join(outDir, `${plan.id}.camera.json`), `${JSON.stringify({ backend: camera.backend, keyframes, freezeRect, face: faceKeys && { keyframes: faceKeys, enhance: enhance?.applied ? enhance.upscale : null } }, null, 2)}\n`);

  // 素材を -23 LUFS に揃えてから大声を抑え、効果音を足した全体を一度測って -14 LUFS に合わせる。
  const loudness = await measureRange({ ffmpeg: tools.ffmpeg, input: source, start: plan.start, duration: plan.duration });
  const { gainDb, reason } = loudnessGain(loudness);
  const inputs = [
    '-ss', String(plan.start), '-t', String(plan.duration), '-i', source,
    '-ss', String(short.punch.at), '-t', '0.2', '-i', source,
  ];
  if (plan.face) {
    inputs.push('-ss', String(short.face.at), '-t', String(round(plan.duration - plan.faceAt)), '-i', source);
  }
  // 効果音の入力は本編・止め絵（・顔）の後ろ。
  const seBase = inputs.filter((arg) => arg === '-i').length;
  const ses = [];
  for (const [key, at] of [['start', 0], ['punch', plan.punchAt]]) {
    const se = project.se?.[key];
    if (se && !(key === 'punch' && !plan.freeze)) {
      ses.push({ input: seBase + ses.length, at, volume: se.volume ?? 1 });
      inputs.push('-i', path.join(ROOT, se.file));
    }
  }
  const { stderr: mixLog } = await execFileAsync(tools.ffmpeg, [
    '-hide_banner', '-nostats', ...inputs,
    '-filter_complex', audioGraph(plan, { gainDb, ses, masterDb: null }).join(';'),
    '-map', '[a]', '-f', 'null', '-',
  ], { maxBuffer: 16 * 1024 * 1024 });
  const mix = parseEbur128Summary(mixLog);
  if (!Number.isFinite(mix.integrated)) {
    throw new Error(`${plan.id}: 混ぜた音声の音量を測れませんでした`);
  }
  const masterDb = TARGET_LUFS - mix.integrated;

  const args = ['-hide_banner', '-y', '-nostats', '-loglevel', 'error', ...inputs];
  const graph = [
    ...videoGraph(plan, { camera, freezeRect, assPath, face: { camera: faceCamera, enhance } }),
    ...audioGraph(plan, { gainDb, ses, masterDb }),
  ].join(';');
  args.push(
    '-filter_complex', graph,
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-t', String(plan.duration), '-movflags', '+faststart', outPath,
  );
  const started = Date.now();
  await execFileAsync(tools.ffmpeg, args, { maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(outDir, `${plan.id}.youtube.txt`), youtubeText(project, short));
  fs.writeFileSync(path.join(outDir, `${plan.id}.meta.json`), `${JSON.stringify(metaJson(project, short, { duration: plan.duration }), null, 2)}\n`);
  // upload が mp4 と付随ファイルの組を照合する render.json（version 2 は mp4 の SHA-256 を持つ）。
  const videoSha256 = createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
  fs.writeFileSync(path.join(outDir, `${plan.id}.render.json`), `${JSON.stringify({ version: 2, generator: 'gag-short', video: path.basename(outPath), videoBytes: fs.statSync(outPath).size, videoSha256 }, null, 2)}\n`);
  const final = await measureRange({ ffmpeg: tools.ffmpeg, input: outPath, start: 0, duration: plan.duration });
  console.log(`✅ ${path.relative(ROOT, outPath)}（${plan.duration} 秒、追跡 ${raw.length} 点、カメラ ${camera.backend}、顔 ${!plan.face ? 'なし' : enhance?.applied ? `Anime4K ${enhance.upscale}` : 'Lanczos'}、音量 素材 ${loudness.integrated} LUFS → ${gainDb >= 0 ? '+' : ''}${gainDb} dB・${reason}、仕上がり ${final.integrated} LUFS・true peak ${final.truePeak} dBTP、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);

  if (sheet) {
    const z = plan.zoom;
    const last = plan.duration - 0.1;
    const times = [0.6, z.from + (z.to - z.from) * 0.4, z.to - 0.1, plan.punchAt + 0.25, plan.faceAt + 0.6, plan.duration - 0.8].map((t) => Math.min(t, last));
    const sheetPath = path.join(outDir, `${plan.id}.sheet.png`);
    const inputs = times.flatMap((t) => ['-ss', t.toFixed(3), '-i', outPath]);
    const stack = times.map((_, i) => `[${i}:v]crop=${CANVAS.width}:1440:0:120,scale=540:-2[s${i}]`).join(';');
    await execFileAsync(tools.ffmpeg, [
      '-hide_banner', '-y', '-loglevel', 'error', ...inputs,
      '-filter_complex', `${stack};${times.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${times.length}[o]`,
      '-map', '[o]', '-frames:v', '1', sheetPath,
    ]);
    console.log(`   🖼  ${path.relative(ROOT, sheetPath)}（${times.map((t) => t.toFixed(2)).join(' / ')} 秒）`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = loadProject(args.project);
  const tools = resolveFfmpeg();
  const libplacebo = ffmpegLibplaceboStatus(tools.ffmpeg);
  if (!libplacebo.ok) {
    console.warn(`⚠️ libplacebo が使えないので、寄りは sendcmd + Lanczos（整数 px）で描きます: ${libplacebo.reason}`);
  }
  const outDir = path.join(ROOT, project.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const shorts = project.shorts.filter((s) => !args.only || args.only.includes(s.id));
  if (shorts.length === 0) {
    throw new Error('--only に合う short がありません');
  }
  for (const short of shorts) {
    planShort(short);
  }
  // 顔の枠の拡大に Anime4K（CNN x2）を使う。使えなければ Lanczos で続ける。
  const enhance = libplacebo.ok ? await exportEnhance({ tools, sourceMp4: path.join(ROOT, project.source) }) : null;
  if (!enhance?.applied) {
    console.warn(`⚠️ 顔の枠は Anime4K を使わず Lanczos で拡大します: ${enhance?.reason ?? 'libplacebo が使えません'}`);
  }
  for (const short of shorts) {
    await renderShort({ tools, libplacebo: libplacebo.ok, enhance, project, short, outDir, sheet: args.sheet });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
