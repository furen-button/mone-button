import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { describePunchFx, planPunchFx } from './punch-fx.js';
import { buildSongElements, songSpec } from './song-telop.js';
import { buildSurvivalElements } from './survival.js';
import { assOverrideColor, projectRoot } from './config.js';
import { cacheRoot, downloadHighQuality, videosDir } from './assets.js';
import { applyEditElements, editSes, editVideoFilter, readEdits } from './edits.js';
import { pickMotion } from './motion.js';
import { planSerifTiming } from './serif-chunks.js';
import {
  buildAss,
  elementTextRect,
  fitSingleLineTitle,
  fitShortsTitle,
  formatDate,
  formatTimestamp,
  formatTitleLine,
  makeTextElement,
  resolveTitleText,
} from './ass.js';
import { buildZoomFilterComplex, planZoom, zoomCropFilters } from './effects.js';
import { formatAvoidLog, planSerifAvoidance } from './avoid.js';
import { formatEnhanceLog, planEnhance, restoreFilter, upscaleFilter } from './enhance.js';
import { useEnhanceCache } from './enhance-cache.js';
import { planCamera, cameraFilters } from './camera-render.js';
import { planReframe, reframeFilters } from './reframe.js';
import { renderRealesrgan } from './realesrgan.js';
import { planSerifRange, serifRangeOverrides } from './serif-range.js';
import { AUDIO_RESAMPLE, encodeArgs, ffmpegLibplaceboStatus, probeDuration, subtitlesFilter } from './ffmpeg.js';
import { describeTransition, planClipTransition, transitionAudioGraph, whipFilterChain } from './transition.js';

export function clipSourcePathFor(clip, config, { cacheDir = cacheRoot, existingDir = videosDir } = {}) {
  if (config.source === 'existing') {
    return path.join(existingDir, `${clip.base}.mp4`);
  }
  return path.join(cacheDir, clip.videoId, `${clip.base}.mp4`);
}

export function resolveClipSource(clip, config, { allowDownload = true, log = console.log, tools = null } = {}) {
  if (config.source === 'existing') {
    const sourceMp4 = clipSourcePathFor(clip, config);
    if (!fs.existsSync(sourceMp4)) {
      console.warn(`⚠️ 既存 mp4 が無いためスキップ: ${clip.base}.mp4`);
      return null;
    }
    return sourceMp4;
  }

  const sourceMp4 = clipSourcePathFor(clip, config);
  if (fs.existsSync(sourceMp4)) {
    log(`♻️ キャッシュ再利用: ${clip.base}.mp4`);
  } else if (!allowDownload) {
    return null;
  } else {
    log(`⏬ 高画質ダウンロード中: ${clip.base}`);
    downloadHighQuality(clip, sourceMp4, { normalize: config.normalizeCache !== false, tools });
  }
  return sourceMp4;
}

export async function renderClip({ tools, clip, index, total, config, workDir, size, titleOverride, transition = null, startSe = null }) {
  const sourceMp4 = resolveClipSource(clip, config, { tools });
  if (!sourceMp4) {
    return null;
  }

  const assPath = path.join(workDir, `clip-${String(index).padStart(4, '0')}.ass`);
  const outPath = path.join(workDir, `clip-${String(index).padStart(4, '0')}.mp4`);
  const renderArgs = {
    tools,
    clip,
    index,
    total,
    config,
    size,
    workDir,
    sourceMp4,
    assPath,
    titleOverride,
    transition,
    startSe,
  };
  const prepared = await prepareClipEnhance(renderArgs, await planClipRender(renderArgs));
  const { plan } = prepared;
  // Anime4K の補正までを済ませた映像を残しておき、描き直しではテロップ・つなぎ目だけを焼く（enhance-cache.js）。
  const cached = useEnhanceCache({ tools, plan, sourceMp4, config, size });
  try {
    fs.writeFileSync(assPath, plan.ass);
    execClip(tools.ffmpeg, cached?.input ?? sourceMp4, cached?.graph ?? plan.graph, outPath, config);
  } finally {
    if (prepared.dir) {
      fs.rmSync(prepared.dir, { recursive: true, force: true });
    }
  }
  return {
    path: outPath,
    kind: 'clip',
    clip,
    sourcePath: sourceMp4,
    elements: plan.elements,
    zoom: plan.zoom,
    reframe: plan.reframe,
    camera: plan.camera,
    serifRange: plan.serifRange,
    serifTiming: plan.serifTiming,
    avoid: plan.avoid,
    enhance: cached ? { ...plan.enhance, cache: cached.describe } : plan.enhance,
    transition: describeTransition(plan.transition),
    punchFx: describePunchFx(plan.punchFx),
    startSe: plan.startSe,
    edit: plan.edit,
  };
}

export async function planClipRender({
  tools,
  clip,
  index,
  total,
  config,
  size,
  workDir,
  sourceMp4,
  assPath,
  titleOverride = null,
  plans = {},
  foregroundInput = null,
  probe = null,
  transition = null,
  startSe = null,
  log = console.log,
}) {
  // 縦長の切り出し（reframe）中は、出力座標を前提にした zoom と顔回避を使わない。
  // クリップごとのキーフレーム切り出し（camera）は reframe・zoom・顔回避より優先する。
  const camera = await resolveRenderPlan(plans.camera, () => planCamera({ tools, clip, sourceMp4, config, size, workDir, probe }));
  if (camera?.applied) {
    log(`   🎥 camera: ${camera.aspect} キーフレーム ${camera.keyframes.length} 件（${camera.backend}）`);
    for (const [name, enabled] of [
      ['reframe', clip.data?.effects?.reframe ?? config.effects?.reframe?.enabled],
      ['zoom', clip.data?.effects?.zoom ?? config.effects?.zoom?.enabled],
      ['avoidFace', clip.data?.effects?.avoidFace ?? config.telops?.serif?.avoidFace?.enabled],
    ]) {
      if (enabled) {
        log(`⚠️ camera 中は ${name} をスキップします。`);
      }
    }
  }
  const reframe = camera?.applied ? null : await resolveRenderPlan(plans.reframe, () => planReframe({ tools, clip, sourceMp4, config, size, workDir, probe }));
  if (reframe?.applied) {
    log(`   📱 reframe: ${JSON.stringify(reframe.crop)} 焦点=${reframe.focus.source}`);
    for (const [name, enabled] of [
      ['zoom', clip.data?.effects?.zoom ?? config.effects?.zoom?.enabled],
      ['avoidFace', clip.data?.effects?.avoidFace ?? config.telops?.serif?.avoidFace?.enabled],
    ]) {
      if (enabled) {
        log(`⚠️ reframe 中は ${name} をスキップします。`);
      }
    }
  }
  // ズームの切り出しで顔の出力座標が変わるため、顔回避はズーム計画の後に決める。
  const zoom = (camera?.applied || reframe?.applied) ? null : await resolveRenderPlan(plans.zoom, () => planZoom({ tools, clip, sourceMp4, config, size, workDir }));
  if (zoom?.skip) {
    log(`   🔎 ズーム: なし (${zoom.skip})`);
  } else if (zoom) {
    log(formatZoomLog(zoom));
  }

  // 補正（Anime4K）は出力解像度に揃えた後のフィルタ列に入るだけで、顔検出やテロップの座標には影響しない。
  const enhance = await resolveRenderPlan(plans.enhance, () => planEnhance({ tools, clip, sourceMp4, config, probe, reframe, log }));
  const enhanceLog = formatEnhanceLog(enhance);
  if (enhanceLog) {
    log(enhanceLog);
  }

  const avoid = (camera?.applied || reframe?.applied) ? null : await resolveRenderPlan(plans.avoid, () => planSerifAvoidance({ tools, clip, sourceMp4, config, size, workDir, zoom }));
  const avoidLog = formatAvoidLog(avoid);
  if (avoidLog) {
    log(avoidLog);
  }
  const serifOverrides = avoid?.applied ? { marginL: avoid.marginL, marginR: avoid.marginR } : null;
  const serifRange = planSerifRange({ config, reframe, size });
  const elements = buildClipElements({ clip, index, total, config, size, titleOverride, serifOverrides, serifRange });
  const serifTiming = clipSerifTiming(clip, config);
  if (serifTiming.reason === 'layout') {
    log(`⚠️ serifTiming: ${clip.base} の space-lines は対象外です。`);
  }
  const ass = buildAss(elements, { width: size.width, height: size.height, font: config.font });

  // トランジション（whip）はテロップを焼いた後に掛け、帯もセリフも画面ごと流す。
  // 出る側の窓はセグメントの実尺から決めるので、入りか出がある時だけソースの尺を測る。
  const transitionPlan = transition?.in || transition?.out
    ? planClipTransition({
      side: transition,
      config,
      duration: positiveNumber(probe?.duration) || probeDuration(tools.ffprobe, sourceMp4),
      size,
    })
    : null;
  if (transitionPlan) {
    log(formatTransitionLog(transitionPlan));
  }
  const whip = whipFilterChain(transitionPlan, size.width);
  const duration = config.effects?.punchFx?.enabled && plans.punchFx === undefined
    ? positiveNumber(probe?.duration) || probeDuration(tools.ffprobe, sourceMp4) : 0;
  const punchFx = await resolveRenderPlan(plans.punchFx, () => planPunchFx({
    tools, clip, sourceMp4, config, size, duration, transition: transitionPlan, log,
  }));
  const inputs = transitionPlan?.se ? [transitionPlan.se.file] : [];
  const effects = [];
  const edit = clipEdit(clip, config);
  const editSe = edit?.se?.length ? editSes(edit, projectRoot, positiveNumber(clip.duration) || clip.endTime - clip.startTime, log) : [];
  for (const se of [punchFx?.se, startSe, ...editSe].filter(Boolean)) {
    inputs.push(se.file);
    effects.push({ ...se, index: inputs.length });
  }
  const audio = transitionAudioGraph(transitionPlan, { effects });
  let focusFilter = '';
  if (punchFx?.video) {
    inputs.push(punchFx.video);
    focusFilter = `null[pfxbase];[pfxbase][${inputs.length}:v]`
      + 'overlay=0:0:format=auto:eof_action=pass,format=yuv420p';
  }
  if (foregroundInput) {
    inputs.push(foregroundInput.file);
    foregroundInput = { ...foregroundInput, index: inputs.length };
  }

  const upscale = enhance?.applied && enhance.upscalePreset ? upscaleFilter(enhance, size) : null;
  const baseFilters = camera?.applied ? [cameraFilters(camera, size, { enhance })] : reframe?.applied ? [reframeFilters(reframe, size, { enhance, foregroundInput })] : [
    `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease`,
    `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2`,
    'setsar=1',
    `fps=${size.fps}`,
    // 等倍の線復元は fps を揃えた後（60fps ソースでも出力 fps 分だけ処理）、ズームの切り出しやテロップより前に掛ける。
    ...(enhance?.applied && enhance.restorePreset ? [restoreFilter(enhance), 'setsar=1'] : []),
  ];
  // 補正済みの映像のキャッシュ（enhance-cache.js）が置き換える、普通の流れの基本フィルタ列（scale〜Anime4K の復元）。
  const baseChain = !camera?.applied && !reframe?.applied && !foregroundInput ? baseFilters.join(',') : null;
  // ズームの切り出し後の拡大。補正が効くときだけ lanczos を CNN 拡大に差し替える。
  const editFilter = edit?.fx?.length ? editVideoFilter(edit, size, { zoomAvailable: editZoomAvailable(tools, log) }) : '';
  const subFilter = [editFilter, focusFilter, subtitlesFilter(assPath, config.fontsDir)]
    .filter(Boolean).join(',');

  if (zoom && !zoom.skip && zoom.at > 0) {
    const complex = buildZoomFilterComplex({ baseFilters, subFilter, zoom, size, upscale });
    return {
      zoom,
      camera,
      reframe,
      enhance,
      avoid,
      serifOverrides,
      serifRange,
      serifTiming,
      elements,
      ass,
      transition: transitionPlan,
      punchFx,
      startSe,
      edit: describeEdit(edit, editSe, elements, positiveNumber(clip.duration) || clip.endTime - clip.startTime),
      baseChain,
      graph: {
        complex: whip ? `${complex.replace(/\[v\]$/, '[vtr]')};[vtr]${whip}[v]` : complex,
        audio,
        inputs,
      },
    };
  }

  const vf = [
    ...baseFilters,
    ...(zoom && !zoom.skip ? zoomCropFilters({ zoom, size, upscale }) : []),
    subFilter,
    ...(whip ? [whip] : []),
  ].join(',');

  return {
    zoom,
    camera,
    reframe,
    enhance,
    avoid,
    serifOverrides,
    serifRange,
    serifTiming,
    elements,
    ass,
    transition: transitionPlan,
    punchFx,
    startSe,
    edit: describeEdit(edit, editSe, elements, positiveNumber(clip.duration) || clip.endTime - clip.startTime),
    baseChain,
    graph: foregroundInput || focusFilter
      ? { complex: `${foregroundInput ? '' : '[0:v]'}${vf}[v]`, audio, inputs }
      : { vf, audio, inputs },
  };
}

// 本番と still が前景の準備・失敗時の Anime4K 再計画を共有する。
export async function prepareClipEnhance(args, original, { at = null, render = renderRealesrgan, anime = planEnhance, signal } = {}) {
  if (original.enhance?.backend !== 'realesrgan' || !original.enhance.applied) {
    return { plan: original };
  }
  const plans = Object.fromEntries(['camera', 'reframe', 'zoom', 'avoid', 'enhance', 'punchFx'].map((key) => [key, original[key]]));
  let rendered = null;
  try {
    rendered = await render({ ...args, reframe: original.reframe, setting: original.enhance, at, signal });
    const enhance = { ...original.enhance, frames: rendered.frames, esrMs: rendered.esrMs };
    const plan = await planClipRender({
      ...args, plans: { ...plans, enhance },
      foregroundInput: rendered,
    });
    return { plan, dir: rendered.dir };
  } catch (err) {
    if (rendered?.dir) {
      fs.rmSync(rendered.dir, { recursive: true, force: true });
    }
    if (signal?.aborted) {
      throw err;
    }
    if (original.enhance.required) {
      throw new Error(`補正が必須（effects.enhance.required）ですが Real-ESRGAN を実行できません: ${err.message}`);
    }
    const reason = `Real-ESRGAN: ${err.message}`;
    (args.log || console.warn)(`⚠️ ${reason}。Anime4K へフォールバックします。`);
    const fallback = await anime({ ...args, forceAnime4k: true });
    const enhance = { ...fallback, fallback: true, reason, requestedBackend: 'realesrgan' };
    return { plan: await planClipRender({ ...args, plans: { ...plans, enhance } }) };
  }
}

function editZoomAvailable(tools, log) {
  const status = ffmpegLibplaceboStatus(tools.ffmpeg);
  if (!status.ok) {
    log(`⚠️ 編集の寄りを飛ばします（libplacebo が使えません）: ${status.reason}`);
  }
  return status.ok;
}

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatTransitionLog(plan) {
  const sides = [plan.in ? '入り' : null, plan.out ? '出' : null].filter(Boolean).join('・');
  const se = plan.se ? ` + SE ${path.basename(plan.se.file)}` : '';
  return `   🌀 トランジション: ${plan.type} ${sides} ${plan.half.toFixed(2)}s${se}`;
}

// manifest に残す形。QC は加工と効果音の区間を避けて元と比べる。
// 画面全体を使う文字（big）も絵が元と変わるので、QC が避ける区間（fx）に入れる。
function describeEdit(edit, se, elements, duration) {
  const big = elements.filter((el) => el.big).map((el) => ({ type: `big-${el.big.style}`, from: el.start ?? 0, to: el.end ?? duration }));
  return edit ? { fx: [...(edit.fx ?? []).map(({ type, from, to }) => ({ type, from, to })), ...big], subs: edit.subs?.length ?? 0, se } : null;
}

async function resolveRenderPlan(plan, run) {
  if (plan === false || plan === null) {
    return null;
  }
  if (typeof plan === 'object') {
    return plan;
  }
  return run();
}

export function clipFfmpegArgs(sourceMp4, graph, outPath, config) {
  // トランジションの SE を混ぜるときは音声もグラフで組む。-vf の映像列は [0:v]…[v] に包んで 1 本の filter_complex にする
  // （映像列は split / overlay の内部ラベルを持つが入出力は 1 本ずつなので、そのまま包める）。
  if (graph.audio) {
    const video = graph.complex || `[0:v]${graph.vf}[v]`;
    return [
      '-y',
      '-i', sourceMp4,
      ...(graph.inputs || []).flatMap((input) => ['-i', input]),
      '-filter_complex', `${video};${graph.audio}`,
      '-map', '[v]',
      '-map', '[a]',
      ...encodeArgs(config),
      outPath,
    ];
  }
  const filterArgs = graph.complex
    ? ['-filter_complex', graph.complex, '-map', '[v]', '-map', '0:a?']
    : ['-vf', graph.vf];
  return [
    '-y',
    '-i', sourceMp4,
    ...(graph.inputs || []).flatMap((input) => ['-i', input]),
    ...filterArgs,
    // yt-dlp の区間切り出しで作った 96kHz 音声のソースには、数十 ms の pts の穴
    // （タイムスタンプだけ飛んでサンプルが無い）が混ざる。async 無しで通すと穴が
    // そのまま AAC パケットの長い duration になり、プレイヤーは pts を尊重するので
    // 穴以降の音声が遅れ、連結でクリップごとに積み上がる。min_hard_comp を 1ms に
    // 下げて穴を無音で埋め、pts とサンプル数を一致させる（async=1 だけだと既定の
    // 0.1 秒未満の穴は埋まらず、穴を捨てて音声が早まる）。
    // apad + -shortest は使わない。encodeArgs の -r（CFR）と組み合わさると -shortest が
    // 効かず、無限長になった音声に映像フレームが追従してセグメントが際限なく伸びる。
    '-af', `${AUDIO_RESAMPLE},aformat=sample_fmts=fltp:channel_layouts=stereo`,
    ...encodeArgs(config),
    outPath,
  ];
}

function execClip(ffmpeg, sourceMp4, graph, outPath, config) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.rmSync(outPath, { force: true });
  execFileSync(ffmpeg, clipFfmpegArgs(sourceMp4, graph, outPath, config), { stdio: 'inherit' });
}

function formatZoomLog(zoom) {
  const focus = zoom.focus;
  const note = focus.note ? ` (${focus.note})` : '';
  const peak = Number.isFinite(zoom.peakDb) ? ` peak=${zoom.peakDb.toFixed(1)}dB` : '';
  const range = zoom.mode === 'full' ? '全編' : `${zoom.at.toFixed(2)}s〜`;
  return [
    `   🔎 ズーム: ${range} scale=${zoom.scale}`,
    `焦点=${focus.source}(${focus.x.toFixed(2)},${focus.y.toFixed(2)})${note}`,
    `(${zoom.origin}${peak})`,
  ].join(' ');
}

// タイトル帯の文言とスタイル。format があれば日付と組み合わせ、singleLine なら 1 行に収まる size へ縮める。
// 縮めた size はスタイル側に入れる（makeTextElement は style.size で折り返し幅を測るため）。
function resolveTitleTelop({ clip, config, size, titleOverride }) {
  const style = config.telops.title;
  const title = resolveTitleText({ clip, config, titleOverride });
  if (style.layout === 'date-title') {
    const fit = fitShortsTitle({ title, date: clip.meta?.uploadDate, style, width: size.width });
    return { text: fit.text, style: { ...style, size: fit.size, autoShrink: false } };
  }
  if (!style.format) {
    return { text: title, style };
  }
  const date = clip.meta?.uploadDate;
  if (!style.singleLine) {
    return { text: formatTitleLine(style.format, { date, title }), style };
  }
  const fit = fitSingleLineTitle({ format: style.format, date, title, style, width: size.width, height: size.height });
  return { text: fit.text, style: { ...style, size: fit.size, autoShrink: false } };
}

export function clipEdit(clip, config) {
  return readEdits(config.edits, projectRoot)?.[clip.base] ?? null;
}

export function buildClipElements({ clip, index, total, config, size, titleOverride, serifOverrides = null, serifRange = undefined }) {
  const range = serifRange === undefined ? planSerifRange({ config, size }) : serifRange;
  const meta = clip.meta || {};
  const dateText = formatDate(meta.uploadDate);
  const duration = clip.duration || Math.max(0.1, clip.endTime - clip.startTime);
  const { text: titleText, style: titleStyle } = resolveTitleTelop({ clip, config, size, titleOverride });
  const elements = [];

  elements.push(makeTextElement({
    name: 'title',
    text: titleText,
    style: titleStyle,
    width: size.width,
    height: size.height,
    duration,
  }));
  elements.push(makeTextElement({
    name: 'date',
    text: dateText,
    style: config.telops.date,
    width: size.width,
    height: size.height,
    duration,
    overrides: { outline: 2, outlineColor: '000000', shadow: 1, shadowColor: '000000' },
  }));
  elements.push(makeTextElement({
    name: 'time',
    text: clip.startTime !== undefined ? formatTimestamp(clip.startTime) : '',
    style: config.telops.time,
    width: size.width,
    height: size.height,
    duration,
    overrides: { outline: 2, outlineColor: '000000', shadow: 1, shadowColor: '000000' },
  }));
  const serifAlign = config.telops.serif.alignOverrides?.[clip.base];
  // 登場の演出。motion（本文で選ぶ）があればそれを、無ければ popIn を使う。
  const serifEntrance = (text) => {
    const motion = pickMotion(text, config.telops.serif.motion);
    return motion ? { motion } : serifPopIn(config);
  };
  const serifArgs = {
    name: 'serif',
    text: clip.data.serif || '',
    // クリップごとの align 上書き（telops.serif.alignOverrides）。描画・矩形・QC はこの要素を共有する。
    style: serifAlign ? { ...config.telops.serif, align: serifAlign } : config.telops.serif,
    width: size.width,
    height: size.height,
    duration,
    // 顔回避で左右非対称にする場合は marginL / marginR がここから入る。
    overrides: { layer: 6, ...(serifOverrides || {}), ...serifRangeOverrides(range, size, serifOverrides || {}) },
  };
  const timing = clipSerifTiming(clip, config);
  const song = songSpec(clip, config, duration);
  if (song) {
    elements.push(...buildSongElements({ song, serifElement: makeTextElement(serifArgs), title: serifArgs.text, config, size, duration }));
  } else if (timing.applied && config.telops.serif.enabled) {
    // 一緒に出すかたまりは planSerifTiming で改行結合済み。その本文を手動改行以外では折らずに測り、最小値に揃える。
    // 折り返しを許す autoShrink の大きさで揃えると、大きいまま「やっぱ然/るべき機関か」のように割れる。
    const groups = cueChunkGroups(clip.data.serifTiming);
    const bigCue = timing.cues.map((cue, cueIndex) => groups[cueIndex]?.some((chunk) => serifBigChunk(clip, chunk)) ?? false);
    const visibleIndexes = timing.cues.map((cue, cueIndex) => (cue.end > cue.start ? cueIndex : -1)).filter((cueIndex) => cueIndex >= 0);
    const visibleCues = visibleIndexes.map((cueIndex) => timing.cues[cueIndex]);
    const fitted = visibleCues.map((cue) => makeTextElement({ ...serifArgs, text: cue.text, keepLines: true }));
    const commonSize = Math.min(...fitted.filter(Boolean).map((element) => element.size));
    // クリップ JSON の serifFit: 'each' は、そろえずに表示区間ごとに大きさを決める（短いかたまりは大きく、長いものは
    // 折り返しも許して大きく）。長いかたまりが 1 つだけあって全体が小さくなるクリップ用。
    const each = clip.data?.serifFit === 'each';
    for (const [cueIndex, cue] of visibleCues.entries()) {
      const fade = serifArgs.style.fade;
      const style = {
        ...serifArgs.style, ...(each ? {} : { size: commonSize, autoShrink: false }),
        fade: Array.isArray(fade) ? [cueIndex === 0 ? fade[0] : 0, cueIndex === visibleCues.length - 1 ? fade[1] : 0] : undefined,
      };
      const shake = bigCue[visibleIndexes[cueIndex]] ? serifShake(config) : null;
      elements.push(makeTextElement({
        ...serifArgs, text: cue.text, style, duration: cue.end - cue.start,
        overrides: { ...serifArgs.overrides, start: cue.start, end: cue.end, ...(shake ? { shake } : serifEntrance(cue.text)) },
      }));
    }
  } else {
    const shake = serifBigChunk(clip, 0) && clip.data?.serifBig === true ? serifShake(config) : null;
    elements.push(makeTextElement({
      ...serifArgs, overrides: { ...serifArgs.overrides, ...(shake ? { shake } : serifEntrance(serifArgs.text)) },
    }));
  }

  const progress = clipProgress({ clip, index, total });
  if (progress) {
    const progressText = (config.telops.progress.format || '{i} / {n}')
      .replaceAll('{i}', String(progress.index))
      .replaceAll('{n}', String(progress.total));
    elements.push(centerForPop(makeTextElement({
      name: 'progress',
      text: progressText,
      style: config.telops.progress,
      width: size.width,
      height: size.height,
      duration,
      index: progress.index,
      total: progress.total,
      overrides: { outline: 2, outlineColor: '000000', shadow: 1, shadowColor: '000000', ...progressPop({ clip, config, duration }) },
    }), size));
  }

  const announce = buildAnnounceElement({ clip, config, size, duration });
  if (announce) {
    elements.push(announce);
  }
  elements.push(...buildSurvivalElements({ clip, config, size, duration }));
  // クリップごとの編集（config.edits）。セリフの演出の選び直し・追加のテロップ・図形で描く加工。
  return applyEditElements(elements.filter(Boolean), clipEdit(clip, config), {
    makeText: makeTextElement, serifStyle: config.telops.serif, size, duration,
  });
}

/**
 * やられスタンプ（telops.progress.pop）。クリップ JSON の deathAt（クリップ先頭からの秒）で進行表示を
 * scale 倍に弾ませて戻す（色を変えるなら color）。出入りのホイップに掛からないよう 0.3 秒〜終わりの 0.55 秒前に収める。
 */
export function progressPop({ clip, config, duration }) {
  const pop = config.telops.progress.pop;
  const at = Number(clip.data?.deathAt);
  if (!pop?.enabled || !Number.isFinite(at)) {
    return {};
  }
  const t0 = Math.round(Math.max(0.3, Math.min(at, duration - 0.55)) * 1000);
  const up = Number(pop.upMs ?? 90);
  const down = Number(pop.downMs ?? 260);
  const scale = Math.round(Number(pop.scale ?? 1.6) * 100);
  const color = pop.color ? `\\1c${assOverrideColor(pop.color)}` : '';
  const back = pop.color ? `\\1c${assOverrideColor(config.telops.progress.color || 'FFFFFF')}` : '';
  const grow = (extra, extraBack) => `\\t(${t0},${t0 + up},\\fscx${scale}\\fscy${scale}${extra})\\t(${t0 + up},${t0 + up + down},\\fscx100\\fscy100${extraBack})`;
  return {
    tags: grow(color, back),
    // 箱（box.fit）は色を変えずに一緒に膨らむだけ。
    boxTags: grow('', ''),
    popAt: t0 / 1000,
  };
}

// ASS の \\fscx は揃えの基準点を中心に拡大するので、右上揃えのままだと右上の角から膨らむ。
// 弾ませる要素だけ、今の文字の矩形の中心に中央揃え（\\an5）で置き直し、同じ位置のまま中心で弾ませる。
function centerForPop(element, size) {
  if (!element?.popAt) {
    return element;
  }
  const rect = elementTextRect(element, size.width, size.height);
  return { ...element, align: 'center', textPos: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 } };
}

/**
 * 叫びのセリフ（クリップ JSON の serifBig）。true は全部、配列は半角空白区切りのかたまりの番号（0 始まり）。
 */
export function serifBigChunk(clip, chunk) {
  const big = clip.data?.serifBig;
  return big === true || (Array.isArray(big) && big.includes(chunk));
}

function serifShake(config) {
  const shake = config.telops.serif.shake;
  return shake?.enabled ? { style: shake.style, ...(shake.ghostColor ? { ghostColor: shake.ghostColor } : {}) } : null;
}

// ASS の変形時刻は各 Dialogue の開始から。cue ごとに同じタグを付ければ、その頭で弾む。
function serifPopIn(config) {
  const pop = config.telops.serif.popIn;
  if (!pop?.enabled) {
    return {};
  }
  const from = Math.round((pop.from ?? 0.4) * 100);
  const peak = Math.round((pop.peak ?? 1.18) * 100);
  const ms = Math.round(pop.ms ?? 260);
  const upMs = Math.round(ms * 0.55);
  return {
    popIn: true,
    tags: `\\fscx${from}\\fscy${from}\\t(0,${upMs},\\fscx${peak}\\fscy${peak})\\t(${upMs},${ms},\\fscx100\\fscy100)`,
  };
}

// serifTiming の表示区間を、一緒に出すかたまり（開始・終わりが前と同じ）ごとにまとめた番号の並び。planSerifTiming の cues と同じ順。
function cueChunkGroups(timing) {
  const groups = [];
  (timing?.cues || []).forEach((cue, index, cues) => {
    const previous = cues[index - 1];
    if (previous && previous.start === cue.start && previous.end === cue.end) {
      groups.at(-1).push(index);
    } else {
      groups.push([index]);
    }
  });
  return groups;
}

/**
 * 最後の回の予告（telops.announce）。クリップ JSON の announce の文言を、クリップの頭に画面の中央へ大きく出す。
 * popIn 倍から等倍へ縮んで止まり、sec 秒で消える。
 */
export function buildAnnounceElement({ clip, config, size, duration }) {
  const style = config.telops.announce;
  const text = clip.data?.announce;
  if (!style?.enabled || typeof text !== 'string' || !text) {
    return null;
  }
  const end = Math.min(duration, Number(style.sec ?? 1.8));
  const popIn = Math.round(Number(style.popIn ?? 1.8) * 100);
  return makeTextElement({
    name: 'announce', text, style, width: size.width, height: size.height, duration: end,
    overrides: {
      start: 0, end, layer: 8,
      tags: `\\fscx${popIn}\\fscy${popIn}\\t(0,${Number(style.popMs ?? 220)},\\fscx100\\fscy100)`,
    },
  });
}

/**
 * 進行表示の番号（1 始まり）。既定は並びの何本目か。クリップ JSON の progress で上書きできる:
 * false はそのクリップに出さない、{ index, total } はその番号（total を省けば並びの本数）。
 * npm run yarare の短くつないだ版が、やられだけを数えるのに使う。
 */
export function clipProgress({ clip, index, total }) {
  const p = clip.data?.progress;
  if (p === false) {
    return null;
  }
  if (p && typeof p === 'object' && Number.isInteger(p.index) && p.index > 0) {
    return { index: p.index, total: Number.isInteger(p.total) && p.total > 0 ? p.total : total };
  }
  return { index: index + 1, total };
}

export function clipSerifTiming(clip, config) {
  return planSerifTiming(clip.data?.serif, clip.data?.serifTiming,
    clip.duration || Math.max(0.1, clip.endTime - clip.startTime),
    config.telops?.serif?.timing, config.telops?.serif?.layout);
}
