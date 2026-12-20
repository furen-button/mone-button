import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { resolveWhisperConfig } from '../dev-server/lib/transcribe.js';
import { loadEnv } from '../youtube-upload/env.js';
import { loadProject, readJson, writeJson, root } from './project.js';
import { scanVideo, scanAudio, exportChat, probeDuration, readMetadataSeries } from './scan.js';
import { buildStreamCandidates } from './candidates.js';
import { transcribeCandidates, readTranscripts, rangeKey } from './transcribe.js';
import { NON_DEATH_KINDS, applyAndSaveReviewChanges, draftSelection, readSelection, selectionPath, validateSelection, writeSelection } from './selection.js';
import { buildMix, shortRange, shortTargets } from './mix.js';
import { buildReviewPage } from './review.js';
import { exportSelection } from './export.js';
import { joinStreamAttempts, measureSurvival, restartRuns, survivalMaxSec, survivalStreams } from './survival.js';
import { describeTiming, estimateClipTiming, timingTargets } from './serif-timing.js';

const USAGE = `使い方: npm run yarare -- <command> --project <name>

  scan        長尺の配信からゲーム画面の輝度・音量・チャットを取る（初回は 1 時間ほど）
  candidates  やられ（暗転）と叫び（声の山）を突き合わせて候補と点数を作る
  transcribe  候補の範囲だけ Whisper に掛ける [--kinds death+scream,death,scream] [--min-score <n>]
  draft       候補から選択の下書き（全部版＝やられ全部、厳選版＝点数上位）を作る [--best <n>] [--force]
  review      候補と選択（projects/<name>.selection.json）を確認用の HTML にする
              （ふだんは dev サーバの /__cv/yarare/<name>/review で開き、ページの「保存」で直接書く）
              [--picked]（全部版・厳選版・サイトに入れたものだけ載せる。外した候補のプレビューを作らない）
  apply       確認ページの「変更をコピー」の文字を選択に当てる [--file <path>]（省くと標準入力から読む）
  short       全部版のうち厳選以外のやられに、やられの瞬間の 1〜3 秒の範囲（clips[id].short）を付ける [--force]
  timing      厳選のセリフを言っている間だけ出す表示区間（serifTiming）を推定して選択に残す
              [--only <id,...>] [--video <videoId>] [--force]（手で直した source: manual は推定し直さない）
  survival    プロジェクトの survival（配信と倒した秒）から挑戦ごとの生存時間を測り、output/yarare/<name>/survival.json に書く
  export      選択をクリップ JSON（output/yarare/<name>/{all,best,mix}）と高画質キャッシュに書き出す
              [--lists all,best,mix,<mixes の name>] [--promote] [--recut]（mix は short を付けたときだけ既定に入る。
              --recut は書き出す一覧の高画質キャッシュを既にあっても切り直す）`;

/** 全配信の信号を取る。映像は配信ごとに並行で走らせる。 */
async function scan(ctx) {
  const env = loadEnv(root);
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  const { project } = ctx;
  await Promise.all(project.streams.map(async (stream) => {
    const input = ctx.sourcePath(stream);
    if (!fs.existsSync(input)) {
      throw new Error(`配信の動画がありません: ${stream.file}`);
    }
    const dir = ctx.signalDir(stream.videoId);
    const label = stream.videoId;
    const durationSec = probeDuration(ffprobe, input);
    exportChat({ parquet: env.LIVE_CHAT_PARQUET, videoId: stream.videoId, dir, label });
    await scanAudio({ ffmpeg, input, dir, durationSec, label });
    await scanVideo({ ffmpeg, input, dir, durationSec, label, ...project.scan });
  }));
}

/** 信号から候補を作り、output/yarare/<project>/candidates.json に書く。やられには配信をまたいだ通し番号を付ける。 */
function candidates(ctx) {
  const { project } = ctx;
  const all = [];
  for (const stream of project.streams) {
    const dir = ctx.signalDir(stream.videoId);
    const yavgFile = path.join(dir, 'yavg.txt');
    if (!fs.existsSync(yavgFile)) {
      console.warn(`⚠️ ${stream.videoId}: 映像の信号がまだ無いので、やられ（暗転）を使わずに作ります`);
    }
    const yavg = fs.existsSync(yavgFile) ? readMetadataSeries(yavgFile, 'lavfi.signalstats.YAVG') : null;
    const loudness = readMetadataSeries(path.join(dir, 'loudness.txt'), 'lavfi.r128.M');
    const chatFile = path.join(dir, 'chat.json');
    const chat = fs.existsSync(chatFile) ? readJson(chatFile) : null;
    const list = buildStreamCandidates({ stream, yavg, loudness, chat, project });
    all.push(...list);
    const count = (kind) => list.filter((c) => c.kind === kind).length;
    console.log(`  ${stream.videoId}: やられ＋叫び ${count('death+scream')} / 静かなやられ ${count('death')} / 叫びだけ ${count('scream')}`);
  }
  let death = 0;
  for (const c of all) {
    if (c.death) {
      death++;
      c.deathNo = death;
    }
  }
  const file = path.join(ctx.outDir, 'candidates.json');
  writeJson(file, { project: ctx.name, createdAt: new Date().toISOString(), candidates: all });
  console.log(`✅ 候補 ${all.length} 件（やられ ${death} 回）: ${path.relative(root, file)}`);
}

/** 候補の範囲だけ Whisper に掛ける。結果は配信ごとに範囲をキーにして保存し、作り直した候補でも使い回す。 */
async function transcribe(ctx, options) {
  const env = loadEnv(root);
  const config = resolveWhisperConfig(env, root);
  const { ffmpeg } = resolveFfmpeg();
  const { candidates: list } = readJson(path.join(ctx.outDir, 'candidates.json'));
  const kinds = new Set(String(options.kinds ?? 'death+scream,death,scream').split(','));
  const minScore = Number(options['min-score'] ?? 0);
  // 選択で外した候補（別のステージのやられなど）は文字起こししない。
  const { rejected } = readSelection(ctx.name);
  const targets = list.filter((c) => kinds.has(c.kind) && c.score >= minScore && !rejected[c.id]);
  await transcribeCandidates({ ctx, targets, ffmpeg, config });
}

/** 候補と文字起こしから選択の下書きを作る。手で直した選択を消さないよう、既にあれば --force が要る。 */
function draft(ctx, options) {
  const file = selectionPath(ctx.name);
  if (fs.existsSync(file) && !options.force) {
    throw new Error(`選択が既にあります（上書きするなら --force）: ${path.relative(root, file)}`);
  }
  const { candidates: list } = readJson(path.join(ctx.outDir, 'candidates.json'));
  const transcripts = new Map(ctx.project.streams.map((s) => [s.videoId, readTranscripts(ctx.signalDir(s.videoId))]));
  // 外した判断は作り直しても残す（範囲・serif・厳選・promote は作り直す）。
  const { rejected } = readSelection(ctx.name);
  const selection = draftSelection({
    candidates: list,
    transcriptOf: (c) => transcripts.get(c.videoId)?.[rangeKey(c)]?.text ?? '',
    bestCount: Number(options.best ?? 40),
    rejected,
  });
  writeSelection(ctx.name, selection);
  const kept = Object.keys(rejected).length;
  console.log(`✅ 下書き: 全部版 ${selection.all.length} 件・厳選版 ${selection.best.length} 件${kept > 0 ? `（外した ${kept} 件を引き継ぎ）` : ''}（${path.relative(root, file)}）`);
}

/** 候補と選択を HTML にする（output/yarare/<project>/review/index.html）。 */
async function review(ctx, options = {}) {
  const { ffmpeg } = resolveFfmpeg();
  const { html, made, dir } = await buildReviewPage({ ctx, ffmpeg, picked: !!options.picked });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  console.log(`✅ 確認用ページ（プレビュー新規 ${made} 件）: ${path.relative(root, path.join(dir, 'index.html'))}`);
}

/**
 * 全部版のうち厳選以外のやられに、短くつないだ版（mix）用の 1〜3 秒の範囲を付ける。
 * 手で直した範囲を消さないよう、既にあるものは --force のときだけ作り直す。
 */
function short(ctx, options) {
  const selection = readSelection(ctx.name);
  const { candidates: list } = readJson(path.join(ctx.outDir, 'candidates.json'));
  const byId = new Map(list.map((c) => [c.id, c]));
  let made = 0;
  for (const id of shortTargets(selection)) {
    const clip = selection.clips[id];
    if (clip.short && !options.force) {
      continue;
    }
    const c = byId.get(id);
    if (!c) {
      throw new Error(`${id}: 候補にありません（candidates を作り直した後なら draft からやり直してください）`);
    }
    clip.short = shortRange(c);
    made++;
  }
  writeSelection(ctx.name, selection);
  const mix = buildMix(selection, ctx.project.streams.map((s) => s.videoId));
  mix.warnings.forEach((w) => console.log(`  ${w}`));
  const sec = mix.segments.reduce((sum, s) => sum + s.end - s.start, 0);
  const deaths = mix.segments.filter((s) => s.death).length;
  console.log(`✅ 短い範囲 ${made} 件を付けました。短くつないだ版: ${mix.segments.length} 本（やられ ${deaths} 回）・約 ${(sec / 60).toFixed(1)} 分`);
}

/**
 * 入り直す画面（マップなど）の目印の色の列。プロジェクトの survival.restart:
 *   { crop: [x, y, w, h]（元動画の px）, y: [lo, hi], v: [lo, hi], fps（既定 4）, from（既定 最初のやられの 15 分前）, minSec }
 * 配信の from〜clearAt を ffmpeg で読み、cache/yarare/<videoId>/restart-<from>-<to>.tsv に残す（2 時間で 5 分ほど）。
 */
function restartSeries(ctx, spec, deaths, { videoId, clearAt, from: fromSec }) {
  const r = spec.restart;
  const from = Math.max(0, Math.floor(fromSec ?? deaths[0].start - 900));
  const to = Math.ceil((clearAt ?? deaths.at(-1).start) + 5);
  const fps = r.fps ?? 4;
  const [x, y, w, h] = r.crop;
  const file = path.join(ctx.signalDir(videoId), `restart-${from}-${to}-${x}-${y}-${w}-${h}-${fps}.tsv`);
  if (!fs.existsSync(file)) {
    const stream = ctx.project.streams.find((st) => st.videoId === videoId);
    const { ffmpeg } = resolveFfmpeg();
    const tmp = `${file}.y.txt`;
    const tmpV = `${file}.v.txt`;
    console.log(`  ${videoId}: 入り直す画面の目印を読みます（${from}〜${to} 秒）`);
    execFileSync(ffmpeg, ['-v', 'error', '-ss', String(from), '-to', String(to), '-i', ctx.sourcePath(stream), '-an',
      '-vf', `fps=${fps},crop=${w}:${h}:${x}:${y},signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=${tmp},`
        + `metadata=print:key=lavfi.signalstats.VAVG:file=${tmpV}`,
      '-f', 'null', '-'], { stdio: 'inherit' });
    const ys = readMetadataSeries(tmp, 'lavfi.signalstats.YAVG');
    const vs = readMetadataSeries(tmpV, 'lavfi.signalstats.VAVG');
    const rows = Array.from(ys.t, (t, i) => `${(t + from).toFixed(3)}\t${ys.v[i]}\t${vs.v[i]}`);
    fs.writeFileSync(file, `${rows.join('\n')}\n`);
    fs.rmSync(tmp, { force: true });
    fs.rmSync(tmpV, { force: true });
  }
  return fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => {
    const [t, yv, vv] = line.split('\t').map(Number);
    return { t, y: yv, v: vv };
  });
}

/**
 * 挑戦ごとの生存時間を測る。対象はプロジェクトの survival の配信（{ videoId, clearAt } か streams: [{ videoId, clearAt?, from? }]）で、
 * やられは全部版（selection.all）のその配信のもの。倒した回（clearAt）も最後の 1 本として測る。配信をまたぐときは通しの番号にする。
 */
function survival(ctx) {
  const spec = ctx.project.survival;
  const streams = survivalStreams(spec);
  if (streams.length === 0) {
    throw new Error(`${ctx.name}: プロジェクトに survival.videoId（または survival.streams）がありません`);
  }
  const selection = readSelection(ctx.name);
  const { candidates: list } = readJson(path.join(ctx.outDir, 'candidates.json'));
  const byId = new Map(list.map((c) => [c.id, c]));
  const perStream = [];
  let deathCount = 0;
  for (const st of streams) {
    const yavgFile = path.join(ctx.signalDir(st.videoId), 'yavg.txt');
    if (!fs.existsSync(yavgFile)) {
      throw new Error(`${st.videoId}: 映像の信号がありません（npm run yarare -- scan）`);
    }
    const deaths = selection.all
      .filter((id) => selection.clips[id].videoId === st.videoId && !NON_DEATH_KINDS.has(selection.clips[id].kind))
      .map((id) => {
        const c = byId.get(id);
        if (c?.death) {
          return { id, start: c.death.start, sec: c.death.sec };
        }
        // 検出の候補に無い、手で足したやられ。id の秒（暗転の頭）を使う。
        const at = Number(id.slice(st.videoId.length + 1));
        if (!Number.isFinite(at)) {
          throw new Error(`${id}: 候補にやられが無く、id から暗転の秒も読めません`);
        }
        return { id, start: at, sec: null };
      })
      .sort((a, b) => a.start - b.start);
    if (deaths.length === 0 && st.clearAt === null) {
      continue;
    }
    deathCount += deaths.length;
    const yavg = readMetadataSeries(yavgFile, 'lavfi.signalstats.YAVG');
    let restartEnds = null;
    if (spec.restart) {
      const restart = { ...spec.restart, ...(st.restart ?? {}) };
      const runs = restartRuns(restartSeries(ctx, { ...spec, restart }, deaths, st), restart);
      restartEnds = runs.map((r) => r.end);
      console.log(`  ${st.videoId}: 入り直す画面 ${runs.length} 回`);
    }
    const attempts = measureSurvival(yavg, deaths, {
      clearAt: st.clearAt, blackLuma: ctx.project.death?.blackLuma, restartEnds,
    });
    perStream.push({ videoId: st.videoId, attempts, ...(st.elapsed ? { elapsed: st.elapsed } : {}) });
  }
  const attempts = perStream.length === 1 ? perStream[0].attempts : joinStreamAttempts(perStream);
  const clearAt = streams.at(-1).clearAt;
  const file = path.join(ctx.outDir, 'survival.json');
  writeJson(file, {
    project: ctx.name,
    ...(streams.length === 1 ? { videoId: streams[0].videoId } : { videoIds: streams.map((s) => s.videoId) }),
    clearAt, createdAt: new Date().toISOString(), attempts,
  });

  const secs = attempts.map((a) => a.sec).sort((a, b) => a - b);
  const at = (p) => secs[Math.floor(p * (secs.length - 1))].toFixed(1);
  const hms = (sec) => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const label = (a) => `#${a.n}${a.clear ? '（倒した回）' : ''} ${a.sec.toFixed(1)} 秒（${hms(a.start)}〜${hms(a.end)}）`;
  console.log(`  挑戦 ${attempts.length} 本（やられ ${deathCount}${clearAt ? ' + 倒した回 1' : ''}）: 最短 ${at(0)} / 中央 ${at(0.5)} / 最長 ${at(1)} 秒、縦軸の上限 ${survivalMaxSec(attempts)} 秒`);
  for (let k = 0; k < attempts.length; k += 50) {
    const part = attempts.slice(k, k + 50);
    console.log(`  #${k + 1}〜${k + part.length}: 平均 ${(part.reduce((sum, a) => sum + a.sec, 0) / part.length).toFixed(1)} 秒`);
  }
  const byLength = [...attempts].sort((a, b) => a.sec - b.sec);
  console.log(`  短い順: ${byLength.slice(0, 3).map(label).join(' / ')}`);
  console.log(`  長い順: ${byLength.slice(-3).reverse().map(label).join(' / ')}`);
  const fallback = attempts.filter((a) => a.fallback);
  if (fallback.length > 0) {
    console.warn(`  ⚠️ 暗転が見つからず、前のやられの暗転明けから測った挑戦: ${fallback.map((a) => `#${a.n}`).join(', ')}`);
  }
  console.log(`✅ ${path.relative(root, file)}`);
}

/** 選択をクリップ JSON と高画質キャッシュに書き出す。--promote で public/data にも足す。 */
async function exportCommand(ctx, options) {
  const selection = readSelection(ctx.name);
  const problems = validateSelection(selection);
  if (problems.length > 0) {
    throw new Error(`選択に問題があります:\n${problems.join('\n')}`);
  }
  const hasShort = shortTargets(selection).some((id) => selection.clips[id].short);
  const lists = options.lists ? options.lists.split(',').map((x) => x.trim()).filter(Boolean)
    : ['all', 'best', ...(hasShort ? ['mix'] : [])];
  const { ffmpeg, ffprobe } = resolveFfmpeg();
  const durations = new Map(ctx.project.streams.map((s) => [s.videoId, probeDuration(ffprobe, ctx.sourcePath(s))]));
  await exportSelection({
    ctx, selection, tools: { ffmpeg, ffprobe }, durations, promote: !!options.promote, lists, recut: !!options.recut,
  });
}

/**
 * 厳選のセリフ（半角空白で 2 かたまり以上）に、言っている間だけ出す表示区間を推定して clips[id].serifTiming に残す。
 * 推定済みでも範囲かセリフを直したものは推定し直す。1 件ごとに選択を書くので、途中で止まっても推定済みの分は残る。
 */
async function timing(ctx, options) {
  const selection = readSelection(ctx.name);
  const only = options.only ? options.only.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const targets = timingTargets(selection, { only, video: options.video ?? null, force: !!options.force });
  if (targets.length === 0) {
    console.log('推定するクリップはありません（推定済み・セリフが 1 かたまり・手で直したもの）');
    return;
  }
  const { ffmpeg } = resolveFfmpeg();
  const whisper = resolveWhisperConfig(loadEnv(root), root);
  const streams = new Map(ctx.project.streams.map((s) => [s.videoId, s]));
  const rows = [];
  for (const [i, id] of targets.entries()) {
    const clip = selection.clips[id];
    const stream = streams.get(clip.videoId);
    if (!stream) {
      throw new Error(`${id}: プロジェクトに無い配信です: ${clip.videoId}`);
    }
    console.log(`  [${i + 1}/${targets.length}] ${id} ${clip.serif}`);
    try {
      clip.serifTiming = await estimateClipTiming({ ffmpeg, whisper, src: ctx.sourcePath(stream), clip });
    } catch (error) {
      // 子プロセスの stderr（モデルの絶対パス等）は出さない。
      const reason = error.status !== undefined || error.signal ? `推定プロセスが失敗しました（status=${error.status}）` : error.message;
      throw new Error(`${id}: ${reason}`);
    }
    writeSelection(ctx.name, selection);
    rows.push({ id, display: describeTiming(clip, clip.serifTiming), method: clip.serifTiming.method,
      confidence: clip.serifTiming.confidence });
  }
  console.table(rows);
  console.log(`✅ ${rows.length} 件の serifTiming を選択に残しました（export で書き出す）`);
}

/** 確認ページの変更（印・セリフ・出る時刻）を選択に当てる。読めない行があれば何も書かない。 */
function apply(ctx, options) {
  const text = fs.readFileSync(options.file ?? 0, 'utf8');
  const { ok, applied, errors } = applyAndSaveReviewChanges(ctx.name, text);
  for (const line of applied) {
    console.log(`  ${line}`);
  }
  if (!ok) {
    for (const e of errors) {
      console.error(`❌ ${e}`);
    }
    console.error('選択は書き換えていません。');
    process.exitCode = 1;
    return;
  }
  console.log(`✅ ${applied.length} 件を当てた（${path.relative(root, selectionPath(ctx.name))}）`);
}

const COMMANDS = { scan, candidates, transcribe, draft, review, apply, short, timing, survival, export: exportCommand };

/** コマンドライン引数を読んで各段を実行する。 */
export async function cli(argv = process.argv.slice(2)) {
  const { values: v, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      kinds: { type: 'string' },
      'min-score': { type: 'string' },
      promote: { type: 'boolean' },
      lists: { type: 'string' },
      recut: { type: 'boolean' },
      best: { type: 'string' },
      only: { type: 'string' },
      video: { type: 'string' },
      force: { type: 'boolean' },
      picked: { type: 'boolean' },
      file: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const command = positionals[0];
  if (v.help || !command || !COMMANDS[command]) {
    console.log(USAGE);
    if (!v.help) {
      process.exitCode = 1;
    }
    return;
  }
  const ctx = loadProject(v.project);
  await COMMANDS[command](ctx, v);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  });
}
