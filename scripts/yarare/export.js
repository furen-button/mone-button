import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { alignAudioToVideo, cacheRoot, dataDir, videosDir } from '../create-video/assets.js';
import { AUDIO_RESAMPLE } from '../create-video/ffmpeg.js';
import { loudnessGain, measureLoudness, volumeFilter } from '../dev-server/lib/loudness.js';
import { toRuby } from '../dev-server/lib/transcribe.js';
import { buildMix } from './mix.js';
import { readJson, root, writeJson } from './project.js';
import { exportSerifTiming } from './serif-timing.js';
import { survivalFor, survivalMaxSec, survivalStreams } from './survival.js';
import { readMetadataSeries } from './scan.js';
import { NON_DEATH_KINDS } from './selection.js';
import { splitSerifChunks } from '../create-video/serif-chunks.js';

const run = promisify(execFile);

// 選んだクリップを createVideo が読める形にする。
//   クリップ JSON … output/yarare/<project>/{all,best,mix}/<base>.json（public/data と同じ形。サイトには出ない）。
//     全部版・厳選版・短くつないだ版をフォルダで分け、プリセットは select.dataDir + mode category で読む（ファイル一覧を持たない）
//   高画質キャッシュ … cache/createVideo/<videoId>/<base>.mp4。手元の長尺から切り出し、
//     -23 LUFS に揃え、音声を映像の長さに合わせる（YouTube から取り直さない）。
//     短くつないだ版の短い所（1〜3 秒）だけは、上げる幅を +3 dB までにする（clipGain）。
//     プロジェクトの loudness.mode が "stream" なら配信ごとに 1 つのゲインにし、小さい声の所の提案を quiet.md に書く
//   --promote のときだけ public/data と public/videos（256x144）にも置き、サイトのボタンにする

const UPLOADER = '梢桃音 / Kozue Mone【にじさんじ】';
const pad6 = (n) => String(Math.floor(n)).padStart(6, '0');
const round3 = (n) => Math.round(n * 1000) / 1000;

/** public/data と同じ規則のファイル名（拡張子なし）。 */
export function clipBase(stream, clip) {
  return `${stream.uploadDate}-${stream.videoId}-${pad6(clip.start)}-${pad6(clip.end)}`;
}

// 叫びとみなす配信の momentary loudness（LUFS）。candidates.js のやられ＋叫びの下限と同じ。
export const BIG_SERIF_LUFS = -12;

/**
 * クリップ JSON に付けるテロップの演出。
 *   deathAt  … やられの秒（クリップ先頭から）。選択の clips[id].deathAt（配信の中の秒）か、id の末尾の秒（検出した暗転の頭）から
 *              deathLeadSec（プロジェクトの telop.deathLeadSec。マリオは倒れて跳ねて落ちるまで約 3.7 秒）戻した秒。
 *              クリアの流れ（kind: clear）には付けない。createVideo の telops.progress.pop がこの時刻で回数を弾ませる。
 *   serifBig … 揺らすセリフのかたまりの番号（半角空白区切り、0 始まり）か true（全部）。選択の clips[id].serifBig があればそれ、
 *              無ければ配信の音量（loudness: readMetadataSeries の形）で、かたまりの表示区間（無ければクリップ全体）の
 *              最大が bigLufs 以上のかたまり。createVideo の telops.serif.shake が揺らす。
 *   announce … 選択の clips[id].announce をそのまま（createVideo の telops.announce が中央に大きく出す）。
 */
export function telopEffects({ id, clip, timing, loudness, bigLufs = BIG_SERIF_LUFS, deathLeadSec = 0 }) {
  const out = {};
  if (!NON_DEATH_KINDS.has(clip.kind)) {
    // id の秒は暗転の頭。倒れてから暗くなるまでのゲームの演出の分（deathLeadSec）だけ戻す。
    const blackout = Number(id.match(/-(\d+(?:\.\d+)?)$/)?.[1]);
    const death = Number(clip.deathAt ?? blackout - deathLeadSec);
    if (Number.isFinite(death)) {
      out.deathAt = round3(death - clip.start);
    }
  }
  if (clip.serifBig !== undefined) {
    if (clip.serifBig !== false) {
      out.serifBig = clip.serifBig;
    }
  } else if (clip.serif && loudness) {
    const peak = (from, to) => {
      let max = -Infinity;
      for (let i = 0; i < loudness.t.length; i++) {
        if (loudness.t[i] >= from && loudness.t[i] <= to) {
          max = Math.max(max, loudness.v[i]);
        }
      }
      return max;
    };
    const chunks = splitSerifChunks(clip.serif);
    if (timing?.cues?.length === chunks.length) {
      // 「」はゲームの文字を書き写したセリフなので声の大きさで揺らさない。
      const big = chunks.map((_, i) => i)
        .filter((i) => !chunks[i].startsWith('「'))
        .filter((i) => peak(clip.start + timing.cues[i].start, clip.start + timing.cues[i].end) >= bigLufs);
      if (big.length > 0) {
        out.serifBig = big;
      }
    } else if (peak(clip.start, clip.end) >= bigLufs) {
      out.serifBig = true;
    }
  }
  if (typeof clip.announce === 'string' && clip.announce) {
    out.announce = clip.announce;
  }
  // serifFit: 'each' … 表示区間ごとに大きさを決める（createVideo の clip.js）。
  if (clip.serifFit === 'each') {
    out.serifFit = 'each';
  }
  return out;
}

/** public/data と同じ形のクリップ JSON を作る。 */
export async function clipJson({ stream, clip, id, project, durationSec, category, progress, survival, serifTiming, telop, generatedAt }) {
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
    // テロップの演出（telopEffects）。deathAt = やられの秒（先頭から）、serifBig = 揺らす叫びのかたまり、announce = 中央の予告。
    ...(telop || {}),
    ruby: serif ? await toRuby(serif.replace(/[{}]/g, '').replace(/\|[0-9A-Fa-f]{6}/g, '')) : '',
    categories: [category],
    clipUrl: `https://youtube.com/watch?v=${stream.videoId}&t=${Math.floor(clip.start)}s`,
    memo: `npm run yarare（${project}）: ${id}${clip.note ? ` ${clip.note}` : ''}`,
    // サイトに置くクリップ（--promote）は自動で作ったものなので、人が確かめるまで dev の要対応（🆕 自動生成）に出す。
    ...(generatedAt ? { autoGenerated: { by: 'yarare', at: generatedAt, source: `${project} ${id}` } } : {}),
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
/**
 * 区間ごとの音量の持ち上げ（選択の clips[id].audioGain = [{ start, end, db }]、クリップ先頭からの秒）を
 * volume の式にする。端は rampSec でなめらかにつなぐ。ゲームの文字を小声で読んだ所など、一部だけ小さいクリップ用。
 */
export function sectionGainFilter(gains, rampSec = 0.15) {
  const parts = (gains || []).filter((g) => Number(g.db) && Number(g.end) > Number(g.start));
  if (parts.length === 0) {
    return null;
  }
  const fmt = (n) => Number(Number(n).toFixed(3)).toString();
  // 区間ごとに「区間内 1、端で 0 へ直線」の重み w を作り、倍率は 1 + (10^(db/20) - 1) * w を掛け合わせる。
  const factors = parts.map((g) => {
    const a = Number(g.start);
    const b = Number(g.end);
    const k = fmt(10 ** (Number(g.db) / 20) - 1);
    const w = `clip(min((t-(${fmt(a - rampSec)}))/${fmt(rampSec)},(${fmt(b + rampSec)}-t)/${fmt(rampSec)}),0,1)`;
    return `(1+${k}*${w})`;
  });
  return `volume='${factors.join('*')}':eval=frame`;
}

// 配信ごとに同じ音量にする（プロジェクトの loudness.mode: "stream"）ときの目安。
// 1 配信の中でクリップごとに -23 LUFS へ揃えると、静かなやられの物音と叫びが同じ大きさになり、配信の中の大小が消える
// （2026-12-21 ユーザーの指摘。レミー城）。配信ごとに 1 つのゲインにして、小さすぎる所だけ audioGain を提案する。
export const STREAM_GAIN_STEP_DB = 0.5;
// 声のかたまりの一番大きい 400ms（momentary の最大）で測る。かたまりの表示区間は声の前後の間も含むので、integrated だと
// 普通の声まで小さく出る（レミー城で 71 本が引っかかった）。声の山の中央値は約 -21 LUFS で、-32 は約 11 LU 下（30 本）。
export const QUIET_LUFS = -32;
export const QUIET_TARGET_LUFS = -22;
export const QUIET_MAX_BOOST_DB = 15;

/**
 * scan の momentary loudness（10Hz、各値は終わりが t の 400ms 窓）から、[start, end] に入る窓の値を返す。
 * 窓は BS.1770 の 75% 重なりのブロックと同じなので、gatedLoudness で integrated を近似できる。
 */
export function momentaryBlocks(series, start, end) {
  const out = [];
  if (!series) {
    return out;
  }
  for (let i = 0; i < series.t.length; i++) {
    if (series.t[i] - 0.4 >= start - 1e-6 && series.t[i] <= end + 1e-6) {
      out.push(series.v[i]);
    }
  }
  return out;
}

/** BS.1770 のゲート（絶対 -70 LUFS・相対 -10 LU）付きの integrated loudness。測れなければ null。 */
export function gatedLoudness(values) {
  const energy = (v) => 10 ** (v / 10);
  const mean = (vs) => 10 * Math.log10(vs.reduce((sum, v) => sum + energy(v), 0) / vs.length);
  const loud = values.filter((v) => v > -70);
  if (loud.length === 0) {
    return null;
  }
  const relative = mean(loud) - 10;
  const gated = loud.filter((v) => v > relative);
  return gated.length ? mean(gated) : null;
}

/**
 * 配信ごとのゲイン（dB）。その配信の書き出すクリップの範囲をつないだ音が -23 LUFS になる値を STREAM_GAIN_STEP_DB に丸める
 * （丸めるのは、クリップを 1 本足し引きしただけで全部の高画質キャッシュを切り直さないため）。
 * ranges は [{ videoId, start, end }]、seriesOf(videoId) は momentary loudness（無ければ null）。
 */
export function streamGains(ranges, seriesOf, target = -23) {
  const blocks = new Map();
  for (const r of ranges) {
    const list = blocks.get(r.videoId) ?? [];
    list.push(...momentaryBlocks(seriesOf(r.videoId), r.start, r.end));
    blocks.set(r.videoId, list);
  }
  const gains = new Map();
  for (const [videoId, values] of blocks) {
    const integrated = gatedLoudness(values);
    if (integrated === null) {
      throw new Error(`${videoId}: 配信の音量（scan の loudness.txt）が無いので、配信ごとのゲインを決められません`);
    }
    gains.set(videoId, {
      integrated: Math.round(integrated * 10) / 10,
      gainDb: Math.round((target - integrated) / STREAM_GAIN_STEP_DB) * STREAM_GAIN_STEP_DB,
    });
  }
  return gains;
}

/**
 * 配信ごとのゲインを掛けた後も小さすぎる声の所（持ち上げの提案）。セリフのあるクリップだけを見る（声の無い静かなやられは
 * 配信の中の大小としてそのままにする）。出る時刻（serifTiming）があればかたまりごと、無ければクリップ全体の、一番大きい
 * momentary がゲイン込みで quietLufs 未満の所に、targetLufs まで（最大 maxDb）上げる audioGain を出す。
 * audioGain を付け済みのクリップ、「」（ゲームの文字）・（）（注釈・物音）のかたまり、前と同じ区間のかたまりは見ない。
 * 戻り値は [{ id, n, serif, sections: [{ start, end, text, lufs, db }] }]（start / end はクリップ先頭からの秒）。
 */
export function quietProposals({ selection, ids, seriesOf, gainOf, quietLufs = QUIET_LUFS, targetLufs = QUIET_TARGET_LUFS,
  maxDb = QUIET_MAX_BOOST_DB }) {
  const out = [];
  ids.forEach((id, index) => {
    const clip = selection.clips[id];
    if (!clip?.serif || Array.isArray(clip.audioGain)) {
      return;
    }
    const gain = gainOf(clip.videoId);
    const timing = clip.serifTiming;
    const cues = timing?.cues?.length && Math.abs((timing.range?.start ?? clip.start) - clip.start) < 1e-3
      ? timing.cues.map((c) => ({ start: c.start, end: c.end, text: c.text }))
      : [{ start: 0, end: round3(clip.end - clip.start), text: clip.serif }];
    const sections = [];
    const seen = new Set();
    for (const cue of cues) {
      const key = `${cue.start}-${cue.end}`;
      if (cue.end - cue.start < 0.4 || seen.has(key) || /^[「（(]/u.test(cue.text.trim())) {
        continue;
      }
      seen.add(key);
      const blocks = momentaryBlocks(seriesOf(clip.videoId), clip.start + cue.start, clip.start + cue.end);
      const peak = blocks.length ? Math.max(...blocks) : null;
      if (peak === null || peak <= -70 || peak + gain >= quietLufs) {
        continue;
      }
      const after = peak + gain;
      sections.push({ ...cue, lufs: Math.round(after * 10) / 10, db: Math.min(maxDb, Math.round(targetLufs - after)) });
    }
    if (sections.length > 0) {
      out.push({ id, n: index + 1, serif: clip.serif, sections });
    }
  });
  return out;
}

/** quietProposals を人が読む文字にする（選択の audioGain にそのまま貼れる形も添える）。 */
export function formatQuietProposals(proposals, gains) {
  const lines = ['# 配信ごとのゲインを掛けた後も小さい声の所（提案。選択の clips[id].audioGain に足すと持ち上がる）', ''];
  for (const [videoId, g] of gains) {
    lines.push(`- ${videoId}: 選んだ範囲 ${g.integrated} LUFS → ${g.gainDb >= 0 ? '+' : ''}${g.gainDb} dB`);
  }
  lines.push('');
  if (proposals.length === 0) {
    lines.push('小さすぎる所はありません。');
  }
  for (const p of proposals) {
    lines.push(`## ${p.n} 回目 ${p.id}「${p.serif.replace(/\s+/gu, ' ')}」`);
    for (const s of p.sections) {
      lines.push(`- ${s.start}〜${s.end} 秒「${s.text}」一番大きい所 ${s.lufs} LUFS → +${s.db} dB`);
    }
    lines.push(`  "audioGain": ${JSON.stringify(p.sections.map((s) => ({ start: s.start, end: s.end, db: s.db })))}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export async function cutClip({ ffmpeg, ffprobe, src, start, end, out, video, audio, maxBoostDb, audioGain, gainDb }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const raw = `${out}.raw.mkv`;
  const tmp = `${out}.tmp.mp4`;
  try {
    // 映像は後段でもう一度エンコードするので、ここでは劣化を抑える（crf 14）。音声は測るまで PCM で持つ。
    // 区間の持ち上げがあれば、割れないよう浮動小数の PCM で持ってから測る。
    const section = sectionGainFilter(audioGain);
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', start.toFixed(3), '-i', src, '-t', (end - start).toFixed(3),
      '-map', '0:v:0', '-map', '0:a:0', ...video, ...(section ? ['-af', section, '-c:a', 'pcm_f32le'] : ['-c:a', 'pcm_s16le']), raw]);
    // gainDb（配信ごとのゲイン）があればそれを掛ける。無ければクリップ自身を -23 LUFS に揃える。
    const gain = Number.isFinite(gainDb)
      ? { gainDb, reason: 'stream' }
      : clipGain(await measureLoudness({ ffmpeg, input: raw }), maxBoostDb);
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

// 選択の audioGain（選択の範囲の先頭からの秒）を、書き出す範囲（mix で頭を詰めた範囲など）の先頭からの秒にずらす。
function shiftedGain(selected, clip) {
  if (!Array.isArray(selected?.audioGain)) {
    return undefined;
  }
  const offset = selected.start - clip.start;
  const duration = clip.end - clip.start;
  return selected.audioGain
    .map((g) => ({ ...g, start: Math.max(0, g.start + offset), end: Math.min(duration, g.end + offset) }))
    .filter((g) => g.end > g.start);
}

const HQ_VIDEO = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p'];
const HQ_AUDIO = ['-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2'];

// 高画質キャッシュの切り出しの記録（<mp4>.cut.json）。ファイル名は範囲を秒に丸めて作るので、確認ページで範囲を 1 秒未満
// 動かしても名前が変わらない。記録した範囲・音量の揃え方と今の選択が違えば切り直す（2026-12-20、レミー城で 14 本が古い範囲のまま描かれた）。
const CUT_VERSION = 1;

/** 切り出しの条件（記録と比べる）。 */
export function cutSpec({ src, start, end, maxBoostDb, audioGain, gainDb }) {
  return {
    v: CUT_VERSION, src: path.resolve(src), start: round3(start), end: round3(end),
    maxBoostDb: maxBoostDb ?? null, audioGain: audioGain?.length ? audioGain : null, video: HQ_VIDEO, audio: HQ_AUDIO,
    // 配信ごとのゲインのときだけ持つ（クリップごとに揃える今までの記録はそのまま使えるように）。
    ...(Number.isFinite(gainDb) ? { gainDb } : {}),
  };
}

const cutRecordPath = (hq) => `${hq}.cut.json`;

function fileStamp(file) {
  const st = fs.statSync(file);
  return { size: st.size, mtimeMs: Math.round(st.mtimeMs) };
}

export function writeCutRecord(hq, spec) {
  writeJson(cutRecordPath(hq), { ...spec, file: fileStamp(hq) });
}

/**
 * 高画質キャッシュが今の条件で切ったものか。'current'（そのまま使う）/ 'stale'（記録と違う・ファイルが変わった）/
 * 'missing'（ファイルが無い）/ 'unknown'（記録が無い。記録を付ける前に切ったもの）。
 */
export function cutState(hq, spec) {
  if (!fs.existsSync(hq)) {
    return 'missing';
  }
  if (!fs.existsSync(cutRecordPath(hq))) {
    return 'unknown';
  }
  const { file, ...recorded } = readJson(cutRecordPath(hq));
  const stamp = fileStamp(hq);
  if (JSON.stringify(recorded) !== JSON.stringify(spec) || file?.size !== stamp.size || file?.mtimeMs !== stamp.mtimeMs) {
    return 'stale';
  }
  return 'current';
}

/**
 * 記録の無い高画質キャッシュが今の範囲で切ったものかを、尺（1 フレーム）と先頭のコマ（長尺の同じ秒と PSNR）で確かめる。
 * 範囲の頭だけ動かして長さが同じ、という直し方も先頭のコマで見分ける。
 */
export async function legacyCutMatches({ ffmpeg, ffprobe, src, hq, start, end }) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'format=duration', '-of', 'csv=p=0', hq]);
  if (Math.abs(Number(stdout.trim()) - (end - start)) > 0.05) {
    return false;
  }
  const { stderr } = await run(ffmpeg, ['-nostdin', '-hide_banner', '-ss', start.toFixed(3), '-i', src, '-i', hq,
    '-filter_complex', '[0:v]scale=320:180,format=gray[a];[1:v]scale=320:180,format=gray[b];[a][b]psnr',
    '-frames:v', '1', '-f', 'null', '-']);
  const m = /average:(inf|[\d.]+)/u.exec(stderr);
  return !!m && (m[1] === 'inf' || Number(m[1]) >= LEGACY_PSNR_DB);
}
// 同じコマ（crf 14 の往復）は 40 dB 以上。ずれたコマは動いている所で 15〜25 dB。
const LEGACY_PSNR_DB = 32;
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
 * 全部版のクリップに付ける生存時間（プロジェクトの survival.lists に all があるときだけ）。やられはその回、
 * クリア（kind: clear）は倒した回の値。createVideo の endcaps.survival（ED 前の集計）は最後に付いたものを読む。
 */
function allListSurvival(ctx, selection) {
  const spec = ctx.project.survival;
  if (!spec?.lists?.includes('all')) {
    return () => undefined;
  }
  const file = path.join(ctx.outDir, 'survival.json');
  if (!fs.existsSync(file)) {
    throw new Error('生存時間がありません（npm run yarare -- survival）');
  }
  const { attempts } = readJson(file);
  const maxSec = survivalMaxSec(attempts);
  const byDeath = new Map(attempts.filter((a) => a.deathId).map((a) => [a.deathId, a]));
  const clear = attempts.find((a) => a.clear);
  const videoIds = new Set(survivalStreams(spec).map((s) => s.videoId));
  return (id) => {
    const clip = selection.clips[id];
    if (!videoIds.has(clip.videoId) || (NON_DEATH_KINDS.has(clip.kind) && clip.kind !== 'clear')) {
      return undefined;
    }
    const a = clip.kind === 'clear' ? clear : byDeath.get(id);
    if (!a) {
      throw new Error(`${id}: 生存時間に無いクリップです（npm run yarare -- survival で測り直してください）`);
    }
    return survivalFor(attempts, a.n, maxSec);
  };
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
  // 叫びの判定に使う配信の音量（scan の loudness.txt）。無ければ serifBig は選択の手書きだけ。
  const loudnessCache = new Map();
  const loudnessOf = (videoId) => {
    if (!loudnessCache.has(videoId)) {
      const file = ctx.signalDir ? path.join(ctx.signalDir(videoId), 'loudness.txt') : null;
      loudnessCache.set(videoId, file && fs.existsSync(file) ? readMetadataSeries(file, 'lavfi.r128.M') : null);
    }
    return loudnessCache.get(videoId);
  };
  // 全部版・厳選版のクリップの終わりを clipTailSec（プロジェクトの設定）だけ延ばす。継ぎ目で音をフェードアウトさせる分、
  // 最後の声が欠けないようにする（範囲は選択のまま、書き出しだけ延ばす）。
  const tailSec = Math.max(0, Number(ctx.project.clipTailSec) || 0);
  const add = (list, id, selected, progress, maxBoostDb, survival) => {
    const clip = tailSec > 0 && ['all', 'best'].includes(list) ? { ...selected, end: round3(selected.end + tailSec) } : selected;
    const stream = streams.get(clip.videoId);
    if (!stream) {
      throw new Error(`${id}: プロジェクトに無い配信です: ${clip.videoId}`);
    }
    const serifTiming = exportSerifTiming(selection.clips[id], clip);
    if (!serifTiming && clip.serif && selection.clips[id]?.serifTiming) {
      staleTiming.add(id);
    }
    const telop = ['all', 'best'].includes(list)
      ? telopEffects({ id, clip, timing: serifTiming, loudness: loudnessOf(clip.videoId),
        bigLufs: ctx.project.telop?.bigLufs, deathLeadSec: ctx.project.telop?.deathLeadSec })
      : undefined;
    entries.push({ list, id, clip, stream, base: clipBase(stream, clip), progress, maxBoostDb, survival, serifTiming, telop });
  };
  // 全部版・厳選版の進行表示は並びの番号。選択の clips[id].progress（false か { index, total }）があればそれにする
  // （最後に足したクリアの流れなど、やられとして数えないクリップ）。
  if (lists.includes('all')) {
    const survivalOf = allListSurvival(ctx, selection);
    selection.all.forEach((id) => add('all', id, selection.clips[id], selection.clips[id].progress, undefined, survivalOf(id)));
  }
  if (lists.includes('best')) {
    selection.best.forEach((id) => add('best', id, selection.clips[id], selection.clips[id].progress));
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

  // 配信ごとに同じ音量にする（loudness.mode: "stream"）。サイトに置く promote は今までどおりクリップごとに -23 LUFS。
  let gains = null;
  if (ctx.project.loudness?.mode === 'stream') {
    const ranges = [...byBase.values()].filter((e) => e.list !== 'promote')
      .map((e) => ({ videoId: e.stream.videoId, start: e.clip.start, end: e.clip.end }));
    gains = streamGains(ranges, loudnessOf);
    for (const [videoId, g] of gains) {
      console.log(`  配信ごとの音量: ${videoId} は選んだ範囲が ${g.integrated} LUFS → ${g.gainDb >= 0 ? '+' : ''}${g.gainDb} dB`);
    }
    const ids = lists.includes('all') ? selection.all : lists.includes('best') ? selection.best : [];
    const proposals = quietProposals({
      selection, ids, seriesOf: loudnessOf, gainOf: (videoId) => gains.get(videoId)?.gainDb ?? 0,
      quietLufs: ctx.project.loudness.quietLufs, targetLufs: ctx.project.loudness.quietTargetLufs,
    });
    const file = path.join(ctx.outDir, 'quiet.md');
    fs.writeFileSync(file, formatQuietProposals(proposals, gains));
    console.log(`  小さい声の所の提案 ${proposals.length} 本（${pathRel(file)}）`);
  }

  for (const list of lists) {
    fs.rmSync(path.join(ctx.outDir, list), { recursive: true, force: true });
    fs.mkdirSync(path.join(ctx.outDir, list), { recursive: true });
  }
  const count = Object.fromEntries(lists.map((list) => [list, 0]));
  for (const e of entries.filter((x) => x.list !== 'promote')) {
    const json = await clipJson({
      stream: e.stream, clip: e.clip, id: e.id, project: ctx.name, durationSec: durations.get(e.stream.videoId), category,
      progress: e.progress, survival: e.survival, serifTiming: e.serifTiming, telop: e.telop,
    });
    writeJson(path.join(ctx.outDir, e.list, `${e.base}.json`), json);
    count[e.list]++;
  }
  let cut = 0;
  const restale = [];
  let adopted = 0;
  for (const e of byBase.values()) {
    const hq = path.join(cacheRoot, e.stream.videoId, `${e.base}.mp4`);
    const src = ctx.sourcePath(e.stream);
    const audioGain = shiftedGain(selection.clips[e.id], e.clip);
    const gainDb = gains && e.list !== 'promote' ? gains.get(e.stream.videoId)?.gainDb : undefined;
    const spec = cutSpec({ src, start: e.clip.start, end: e.clip.end, maxBoostDb: e.maxBoostDb, audioGain, gainDb });
    // 今の条件で切ったものがあれば切らない（記録 <mp4>.cut.json と比べる）。音量の揃え方の実装などを変えたときは recut（--recut）で切り直す。
    let state = recut ? 'stale' : cutState(hq, spec);
    if (state === 'unknown') {
      // 記録を付ける前に切ったもの。範囲が合っていれば記録だけ付ける（音量の揃え方は確かめられないので、変えたときは --recut）。
      // 配信ごとのゲインでは、古いキャッシュ（クリップごとに揃えた音）は使えないので切り直す。
      if (!Number.isFinite(gainDb) && await legacyCutMatches({ ...tools, src, hq, start: e.clip.start, end: e.clip.end })) {
        writeCutRecord(hq, spec);
        adopted++;
        state = 'current';
      } else {
        state = 'stale';
      }
    }
    if (state !== 'current') {
      if (state === 'stale' && !recut) {
        restale.push(e.base);
      }
      await cutClip({
        ...tools, src, start: e.clip.start, end: e.clip.end, out: hq, video: HQ_VIDEO, audio: HQ_AUDIO,
        maxBoostDb: e.maxBoostDb, audioGain, gainDb,
      });
      writeCutRecord(hq, spec);
      cut++;
      if (cut % 20 === 0) {
        console.log(`  高画質キャッシュ ${cut} 件`);
      }
    }
  }
  if (adopted > 0) {
    console.log(`  記録の無い高画質キャッシュ ${adopted} 件は範囲が合っていたので、切り出しの記録だけ付けました`);
  }
  if (restale.length > 0) {
    console.log(`  範囲か音量の揃え方が変わったので切り直しました（${restale.length} 件）: ${restale.join(', ')}`);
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
    const generatedAt = new Date().toISOString();
    const trashedBases = trashedDataBases(path.join(root, 'trash/data'));
    for (const e of entries.filter((x) => x.list === 'promote')) {
      const dst = path.join(dataDir, `${e.base}.json`);
      if (fs.existsSync(dst)) {
        console.log(`  public/data に既にあるので触りません: ${e.base}`);
        continue;
      }
      // dev サイトで削除したクリップ（trash/data に退避）は作り直さない。選択の promote からも外す。
      if (trashedBases.has(e.base)) {
        console.log(`  dev で削除済み（trash/data）なので作りません: ${e.base}（選択の promote から ${e.id} を外してください）`);
        continue;
      }
      // サイト用には progress を付けない（ほかのまとめ動画の進行表示を変えないため）。
      writeJson(dst, await clipJson({
        stream: e.stream, clip: e.clip, id: e.id, project: ctx.name, durationSec: durations.get(e.stream.videoId), category,
        serifTiming: e.serifTiming, generatedAt,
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

/** dev サイトで削除して trash/data に退避したクリップ名（同名が重なったときの <名前>.<時刻>.json も含む）。 */
export function trashedDataBases(dir) {
  if (!fs.existsSync(dir)) {
    return new Set();
  }
  return new Set(fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/(\.\d{10,})?\.json$/u, '')));
}

const LIST_LABEL = { all: '全部版', best: '厳選版', mix: '短くつないだ版' };

const pathRel = (p) => path.relative(process.cwd(), p);
