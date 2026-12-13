import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { alignAudioToVideo, cacheRoot, dataDir, videosDir } from '../create-video/assets.js';
import { AUDIO_RESAMPLE } from '../create-video/ffmpeg.js';
import { loudnessGain, measureLoudness, volumeFilter } from '../dev-server/lib/loudness.js';
import { toRuby } from '../dev-server/lib/transcribe.js';
import { buildMix } from './mix.js';
import { readJson, writeJson } from './project.js';
import { exportSerifTiming } from './serif-timing.js';
import { survivalFor, survivalMaxSec } from './survival.js';

const run = promisify(execFile);

// 選んだクリップを createVideo が読める形にする。
//   クリップ JSON … output/yarare/<project>/{all,best,mix}/<base>.json（public/data と同じ形。サイトには出ない）。
//     全部版・厳選版・短くつないだ版をフォルダで分け、プリセットは select.dataDir + mode category で読む（ファイル一覧を持たない）
//   高画質キャッシュ … cache/createVideo/<videoId>/<base>.mp4。手元の長尺から切り出し、
//     -23 LUFS に揃え、音声を映像の長さに合わせる（YouTube から取り直さない）。
//     短くつないだ版の短い所（1〜3 秒）だけは、上げる幅を +3 dB までにする（clipGain）
//   --promote のときだけ public/data と public/videos（256x144）にも置き、サイトのボタンにする

const UPLOADER = '梢桃音 / Kozue Mone【にじさんじ】';
const pad6 = (n) => String(Math.floor(n)).padStart(6, '0');
const round3 = (n) => Math.round(n * 1000) / 1000;

/** public/data と同じ規則のファイル名（拡張子なし）。 */
export function clipBase(stream, clip) {
  return `${stream.uploadDate}-${stream.videoId}-${pad6(clip.start)}-${pad6(clip.end)}`;
}

/** public/data と同じ形のクリップ JSON を作る。 */
export async function clipJson({ stream, clip, id, project, durationSec, category, progress, survival, serifTiming }) {
  const serif = clip.serif ?? '';
  return {
    // createVideo の進行表示（「やられ N 回目」）の上書き。false は出さない、{ index, total } はその番号。
    ...(progress !== undefined ? { progress } : {}),
    // createVideo の telops.survival / endcaps.survival が読む、挑戦ごとの生存時間（survival.js の survivalFor）。
    ...(survival ? { survival } : {}),
    videoId: stream.videoId,
    serif,
    // セリフを言っている間だけ出す表示区間（npm run yarare -- timing。選択の範囲・セリフと合うものだけ）。
    ...(serifTiming ? { serifTiming } : {}),
    ruby: serif ? await toRuby(serif.replace(/[{}]/g, '').replace(/\|[0-9A-Fa-f]{6}/g, '')) : '',
    categories: [category],
    clipUrl: `https://youtube.com/watch?v=${stream.videoId}&t=${Math.floor(clip.start)}s`,
    memo: `npm run yarare（${project}）: ${id}${clip.note ? ` ${clip.note}` : ''}`,
    trimming: {
      startTime: round3(clip.start),
      endTime: round3(clip.end),
      duration: round3(clip.end - clip.start),
    },
    videoFile: {
      metadata: {
        videoId: stream.videoId,
        title: stream.title,
        duration: Math.round(durationSec),
        thumbnail: `https://i.ytimg.com/vi/${stream.videoId}/maxresdefault.jpg`,
        uploader: UPLOADER,
        uploadDate: stream.uploadDate.replaceAll('-', ''),
        url: `https://www.youtube.com/watch?v=${stream.videoId}`,
      },
    },
  };
}

// 短くつないだ版の短い所で、音量を上げる幅の上限（dB）。下げる方はクリップごとに -23 LUFS まで下げる。
export const MIX_SHORT_MAX_BOOST_DB = 3;

/**
 * 切り出す 1 本に掛けるゲイン。そのクリップ自身を -23 LUFS に揃える（上げるときは true peak -2 dBTP で止める）。
 * maxBoostDb を渡すと、上げる幅をそこまでにする。1〜3 秒の静かなやられは、そのまま揃えると最大 +7 dB 上がり、
 * 中のゲーム音や物音まで大きくなったため（#19 の 4184 秒: 本体 -31 LUFS、先頭 0.1 秒の音が momentary -13 に）。
 * 配信全体で 1 つのゲインにする案は、叫びから始まる短い所が厳選の叫びより約 10 dB 大きく残って不採用（12-10 のタスク文書）。
 */
export function clipGain(measured, maxBoostDb) {
  const gain = loudnessGain(measured);
  if (maxBoostDb !== undefined && gain.gainDb > maxBoostDb) {
    return { gainDb: maxBoostDb, reason: 'boost-cap' };
  }
  return gain;
}

/** 長尺の [start, end] を切り出し、音量を -23 LUFS に揃えた mp4 を書く（maxBoostDb は clipGain）。 */
export async function cutClip({ ffmpeg, ffprobe, src, start, end, out, video, audio, maxBoostDb }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const raw = `${out}.raw.mkv`;
  const tmp = `${out}.tmp.mp4`;
  try {
    // 映像は後段でもう一度エンコードするので、ここでは劣化を抑える（crf 14）。音声は測るまで PCM で持つ。
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', start.toFixed(3), '-i', src, '-t', (end - start).toFixed(3),
      '-map', '0:v:0', '-map', '0:a:0', ...video, '-c:a', 'pcm_s16le', raw]);
    const gain = clipGain(await measureLoudness({ ffmpeg, input: raw }), maxBoostDb);
    const af = [AUDIO_RESAMPLE, volumeFilter(gain.gainDb)].filter(Boolean).join(',');
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-i', raw, '-c:v', 'copy', '-af', af, ...audio,
      '-movflags', '+faststart', tmp]);
    fs.renameSync(tmp, out);
    alignAudioToVideo({ ffmpeg, ffprobe, filePath: out });
    return gain;
  } finally {
    fs.rmSync(raw, { force: true });
    fs.rmSync(tmp, { force: true });
  }
}

const HQ_VIDEO = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p'];
const HQ_AUDIO = ['-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2'];
// public/videos（サイト用）は download.js と同じ 256x144・crf 28・AAC 96k。
const SITE_VIDEO = ['-vf', 'scale=256:144', '-c:v', 'libx264', '-crf', '28', '-pix_fmt', 'yuv420p'];
const SITE_AUDIO = ['-c:a', 'aac', '-b:a', '96k', '-ac', '2'];

export const EXPORT_LISTS = ['all', 'best', 'mix'];

/**
 * mix（短くつないだ版）の並びを作り、クリップ JSON の progress と survival を付ける。
 * spec はプロジェクトの mixes の 1 件（{ name, videos, survival }）。'mix' は { name: 'mix' }（全配信・生存時間なし）。
 * spec.survival なら survivalData（survival.json）の挑戦の番号でやられを数え、各やられにその回の生存時間を、
 * 倒した回は倒した秒より後の最初のやられでないクリップ（倒した後の場面）に付ける。
 */
export function planMix(selection, videoOrder, spec = { name: 'mix' }, survivalData = null) {
  const mix = buildMix(selection, videoOrder, { videos: spec.videos ?? null });
  const warnings = [...mix.warnings];
  if (!spec.survival) {
    return { segments: mix.segments, warnings };
  }
  if (!survivalData) {
    throw new Error(`${spec.name}: 生存時間がありません（npm run yarare -- survival）`);
  }
  if (spec.videos && !spec.videos.includes(survivalData.videoId)) {
    throw new Error(`${spec.name}: 生存時間の配信（${survivalData.videoId}）が videos にありません`);
  }
  const { attempts } = survivalData;
  const maxSec = survivalMaxSec(attempts);
  const byDeath = new Map(attempts.filter((a) => a.deathId).map((a) => [a.deathId, a]));
  const deathCount = attempts.filter((a) => !a.clear).length;
  for (const seg of mix.segments.filter((s) => s.death && s.videoId === survivalData.videoId)) {
    const a = byDeath.get(seg.deathId);
    if (!a) {
      throw new Error(`${seg.deathId}: 生存時間に無いやられです（npm run yarare -- survival で測り直してください）`);
    }
    // カウンターも挑戦の番号に揃える（重なりで 2 回のやられが 1 本になっても、グラフの棒と番号がずれないように）。
    seg.progress = { index: a.n, total: deathCount };
    seg.survival = survivalFor(attempts, a.n, maxSec);
  }
  const shown = new Set(mix.segments.filter((s) => s.death).map((s) => s.deathId));
  const hidden = attempts.filter((a) => a.deathId && !shown.has(a.deathId));
  if (hidden.length > 0) {
    warnings.push(`並びに入らなかったやられ（カウンターが飛ぶ）: ${hidden.map((a) => `#${a.n}`).join(', ')}`);
  }
  const clear = attempts.find((a) => a.clear);
  if (clear) {
    const seg = mix.segments.find((s) => s.videoId === survivalData.videoId && s.end > clear.end);
    if (!seg || seg.death) {
      warnings.push(`倒した秒（${clear.end}）の後にやられでないクリップが無いので、倒した回の生存時間を付けません`);
    } else {
      seg.survival = survivalFor(attempts, clear.n, maxSec);
    }
  }
  return { segments: mix.segments, warnings };
}

/**
 * 選択を書き出す。lists（all / best / mix）のフォルダは毎回作り直す（選択から外したものが残らないように）。
 *   all  … 全部版（やられ全部、選択の範囲）
 *   best … 厳選版（選択の範囲）
 *   mix  … 全部版を短くつないだ版（厳選は選択の範囲、ほかは clips[id].short の 1〜3 秒。progress 付き。
 *          短い所は音量を上げる幅を MIX_SHORT_MAX_BOOST_DB までにする）
 *   mix-… … プロジェクトの mixes で決める mix の仲間（配信を絞る videos、生存時間を付ける survival。planMix）
 * 書き出す 1 本は (一覧, id, 範囲)。同じ id でも mix の短い範囲は別のファイル名になる。
 * 高画質キャッシュは既にあれば切らない。recut なら書き出す一覧の分を切り直す（音量の揃え方を変えたときなど）。
 */
export async function exportSelection({
  ctx, selection, tools, durations, promote = false, category = 'やられ', lists = EXPORT_LISTS, recut = false,
}) {
  // mix の仲間（プロジェクトの mixes。例: キャプテンクルール戦だけで生存時間付きの mix-krool）。
  const mixSpecs = new Map([['mix', { name: 'mix' }]]);
  for (const spec of ctx.project.mixes ?? []) {
    if (!/^mix-[a-z0-9-]+$/.test(spec.name ?? '')) {
      throw new Error(`mixes の name は mix- で始まる英小文字・数字・- にしてください: ${spec.name}`);
    }
    mixSpecs.set(spec.name, spec);
  }
  const known = [...EXPORT_LISTS, ...mixSpecs.keys()].filter((x, i, a) => a.indexOf(x) === i);
  for (const list of lists) {
    if (!known.includes(list)) {
      throw new Error(`知らない一覧です: ${list}（${known.join(' / ')}）`);
    }
  }
  const streams = new Map(ctx.project.streams.map((s) => [s.videoId, s]));
  const entries = [];
  const staleTiming = new Set();
  const add = (list, id, clip, progress, maxBoostDb, survival) => {
    const stream = streams.get(clip.videoId);
    if (!stream) {
      throw new Error(`${id}: プロジェクトに無い配信です: ${clip.videoId}`);
    }
    const serifTiming = exportSerifTiming(selection.clips[id], clip);
    if (!serifTiming && clip.serif && selection.clips[id]?.serifTiming) {
      staleTiming.add(id);
    }
    entries.push({ list, id, clip, stream, base: clipBase(stream, clip), progress, maxBoostDb, survival, serifTiming });
  };
  if (lists.includes('all')) {
    selection.all.forEach((id) => add('all', id, selection.clips[id]));
  }
  if (lists.includes('best')) {
    selection.best.forEach((id) => add('best', id, selection.clips[id]));
  }
  for (const list of lists.filter((x) => mixSpecs.has(x))) {
    const spec = mixSpecs.get(list);
    const survivalFile = path.join(ctx.outDir, 'survival.json');
    const survivalData = spec.survival && fs.existsSync(survivalFile) ? readJson(survivalFile) : null;
    const mix = planMix(selection, ctx.project.streams.map((s) => s.videoId), spec, survivalData);
    mix.warnings.forEach((w) => console.log(`  ${list}: ${w}`));
    for (const seg of mix.segments) {
      add(list, seg.id, { ...selection.clips[seg.id], start: seg.start, end: seg.end, serif: seg.serif }, seg.progress,
        seg.full ? undefined : MIX_SHORT_MAX_BOOST_DB, seg.survival);
    }
  }
  if (promote) {
    selection.promote.forEach((id) => add('promote', id, selection.clips[id]));
  }
  if (staleTiming.size > 0) {
    console.log(`  範囲かセリフが変わったので serifTiming を付けません（npm run yarare -- timing で付け直す）: ${[...staleTiming].join(', ')}`);
  }
  // 同じファイル名は同じ id・同じ範囲・同じ音量の揃え方のときだけ許す（高画質キャッシュを共有する）。
  const byBase = new Map();
  for (const e of entries) {
    const prev = byBase.get(e.base);
    if (!prev) {
      byBase.set(e.base, e);
    } else if (prev.id !== e.id || prev.clip.start !== e.clip.start || prev.clip.end !== e.clip.end
      || prev.maxBoostDb !== e.maxBoostDb) {
      throw new Error(`ファイル名が重なります: ${e.base}（${prev.id} と ${e.id}）`);
    }
  }

  for (const list of lists) {
    fs.rmSync(path.join(ctx.outDir, list), { recursive: true, force: true });
    fs.mkdirSync(path.join(ctx.outDir, list), { recursive: true });
  }
  const count = Object.fromEntries(lists.map((list) => [list, 0]));
  for (const e of entries.filter((x) => x.list !== 'promote')) {
    const json = await clipJson({
      stream: e.stream, clip: e.clip, id: e.id, project: ctx.name, durationSec: durations.get(e.stream.videoId), category,
      progress: e.progress, survival: e.survival, serifTiming: e.serifTiming,
    });
    writeJson(path.join(ctx.outDir, e.list, `${e.base}.json`), json);
    count[e.list]++;
  }
  let cut = 0;
  for (const e of byBase.values()) {
    const hq = path.join(cacheRoot, e.stream.videoId, `${e.base}.mp4`);
    // 既にあれば切らない。音量の揃え方などを変えたときは recut（--recut）で書き出す一覧の分を切り直す。
    if (recut || !fs.existsSync(hq)) {
      await cutClip({
        ...tools, src: ctx.sourcePath(e.stream), start: e.clip.start, end: e.clip.end, out: hq, video: HQ_VIDEO, audio: HQ_AUDIO,
        maxBoostDb: e.maxBoostDb,
      });
      cut++;
      if (cut % 20 === 0) {
        console.log(`  高画質キャッシュ ${cut} 件`);
      }
    }
  }
  const baseOf = {};
  for (const e of entries.filter((x) => x.list === 'all' || x.list === 'best')) {
    baseOf[e.id] = e.base;
  }
  if (Object.keys(baseOf).length > 0) {
    writeJson(path.join(ctx.outDir, 'bases.json'), baseOf);
  }
  const summary = lists.map((list) => `${LIST_LABEL[list] ?? list} ${count[list]} 件`).join('・');
  console.log(`✅ ${summary}（${pathRel(ctx.outDir)}/{${lists.join(',')}}）、高画質キャッシュを新しく ${cut} 件切り出し`);

  if (promote) {
    for (const e of entries.filter((x) => x.list === 'promote')) {
      const dst = path.join(dataDir, `${e.base}.json`);
      if (fs.existsSync(dst)) {
        console.log(`  public/data に既にあるので触りません: ${e.base}`);
        continue;
      }
      // サイト用には progress を付けない（ほかのまとめ動画の進行表示を変えないため）。
      writeJson(dst, await clipJson({
        stream: e.stream, clip: e.clip, id: e.id, project: ctx.name, durationSec: durations.get(e.stream.videoId), category,
        serifTiming: e.serifTiming,
      }));
      await cutClip({
        ...tools, src: ctx.sourcePath(e.stream), start: e.clip.start, end: e.clip.end,
        out: path.join(videosDir, `${e.base}.mp4`), video: SITE_VIDEO, audio: SITE_AUDIO,
      });
      console.log(`  サイトに追加: ${e.base}`);
    }
  }
  return baseOf;
}

const LIST_LABEL = { all: '全部版', best: '厳選版', mix: '短くつないだ版' };

const pathRel = (p) => path.relative(process.cwd(), p);
