#!/usr/bin/env node
// 未カットクリップの自動修正の道具（clip-auto-trim スキル）。
// リポジトリのルートで、dev サーバ（npm run dev）を動かしたまま実行する:
//   node .claude/skills/clip-auto-trim/scripts/auto.mjs <cmd> <base> [...]
// 時刻はすべて「今の public/videos/<base>.mp4 の先頭からの秒」。extend すると先頭がずれるので analyze し直す。
// 作業ファイル（元 JSON の控え・文字起こし・音声）は cache/clip-auto-trim/<base>/ に置く（gitignore 済み）。
// public/data の書き換えはすべて dev サーバの API（/__data/extend・trim・save）を通す。
//
//   list     [--random N] [--batches K] 対象（未カットで autoEdit も「このままで良い」も無い）を並べる
//   warm     <base> [<base>...]       openai-whisper の環境だけ。今の mp4 をまとめて文字起こしし、次の analyze / verify を速くする
//   analyze  <base>                     文字起こし（whisper large-v3）と発話区間。初回に元 JSON を控える
//   context  <base> <from> <to>         YouTube から [from, to] 秒の音声だけ取って文字起こし（窓の外の確認用。負の秒も可）
//   measure  <base> <from> <to>         20ms ごとの音量 dB（境界を決める用）
//   spec     <base> <from> <to>         スペクトログラム PNG を書き出してパスを出す（Read で見る）
//   verify   <base> [from to]           今の mp4（または区間）を文字起こしし直す
//   extend   <base> <startSec> <endSec> 範囲を広げる（YouTube から取り直し。3 分前後かかる）
//   trim     <base> <keepStart> <keepEnd> 波形トリム
//   finalize <base> --serif <s> --note <n> [--ruby <r>] [--transcript <t>] [--dry-run]
//                                       ruby を作って（--ruby で上書き）検査し、serif・ruby・autoEdit を保存する
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const REPO = process.cwd();
const WORK = path.join(REPO, 'cache/clip-auto-trim');
const API = process.env.DEV_SERVER_URL || 'http://localhost:5173';
const FFMPEG_BREW = '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg';
const FFMPEG_FULL = fs.existsSync(FFMPEG_BREW) ? FFMPEG_BREW : 'ffmpeg';

if (!fs.existsSync(path.join(REPO, 'public/data'))) {
  console.error('リポジトリのルートで実行してください');
  process.exit(2);
}

const [cmd, base, ...rest] = process.argv.slice(2);
if (cmd === 'list') {
  await listTargets(process.argv.slice(3));
  process.exit(0);
}
if (cmd === 'warm') {
  warm(process.argv.slice(3));
  process.exit(0);
}
if (!cmd || !base || !/^[\w-]+$/u.test(base)) {
  console.error('usage: auto.mjs <list|analyze|context|measure|spec|verify|extend|trim|finalize> <base> ...');
  process.exit(2);
}

// 未カット（取り込み時の 30 秒窓のまま）で、まだ AI も人も手を付けていないクリップ。
async function listTargets(args) {
  const { isUntrimmedImportWindow } = await import(path.join(REPO, 'scripts/dev-server/lib/clip-review.js'));
  const flags = {};
  for (let i = 0; i < args.length; i += 2) {
    flags[args[i].replace(/^--/u, '')] = Number(args[i + 1]);
  }
  const dataDir = path.join(REPO, 'public/data');
  let targets = fs.readdirSync(dataDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ base: f.slice(0, -5), data: JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) }))
    .filter(({ data }) => isUntrimmedImportWindow(data) && !data.autoEdit && data.review?.trim !== true)
    .map(({ base: b, data }) => ({
      base: b,
      categories: data.categories,
      hasVideo: fs.existsSync(path.join(REPO, 'public/videos', `${b}.mp4`)),
    }));
  if (flags.random > 0) {
    targets = targets.map((t) => ({ t, k: Math.random() })).sort((a, b) => a.k - b.k).slice(0, flags.random).map(({ t }) => t);
  }
  const byCategory = {};
  for (const t of targets) {
    for (const c of t.categories) {
      byCategory[c] = (byCategory[c] ?? 0) + 1;
    }
  }
  console.log(`対象 ${targets.length} 件（mp4 なし ${targets.filter((t) => !t.hasVideo).length} 件）。カテゴリ別: ${JSON.stringify(byCategory)}`);
  const k = flags.batches > 0 ? flags.batches : 1;
  for (let i = 0; i < k; i++) {
    const batch = targets.filter((_, j) => j % k === i);
    if (k > 1) {
      console.log(`--- batch ${i + 1} (${batch.length} 件)`);
    }
    for (const t of batch) {
      console.log(`${t.hasVideo ? '' : '[mp4 なし] '}${t.base} ${JSON.stringify(t.categories)}`);
    }
  }
}

const dataPath = path.join(REPO, 'public/data', `${base}.json`);
const videoPath = path.join(REPO, 'public/videos', `${base}.mp4`);
const dir = path.join(WORK, base);
fs.mkdirSync(dir, { recursive: true });

function loadData() {
  return JSON.parse(fs.readFileSync(dataPath, 'utf8'));
}

function snapshot() {
  const file = path.join(dir, 'before.json');
  if (!fs.existsSync(file)) {
    fs.copyFileSync(dataPath, file);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function run(bin, args, opts = {}) {
  return execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}

function whisperModel() {
  const env = fs.readFileSync(path.join(REPO, '.env.local'), 'utf8');
  const line = env.split('\n').find((l) => l.startsWith('WHISPER_MODEL_PATH='));
  if (!line) {
    throw new Error('WHISPER_MODEL_PATH が .env.local に無い');
  }
  return path.resolve(REPO, line.slice('WHISPER_MODEL_PATH='.length).trim());
}

// whisper は GPU とメモリを食うので、プロセスをまたいで 1 本ずつにする。
function withLock(name, fn) {
  const lock = path.join(WORK, `.${name}.lock`);
  const deadline = Date.now() + 30 * 60 * 1000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 10 * 60 * 1000) {
          fs.rmSync(lock, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`lock ${name} を取れない`);
      }
      execFileSync('sleep', ['0.5']);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

function toWav(input, out, from, to) {
  const args = ['-nostdin', '-v', 'error', '-y', '-i', input];
  if (from !== undefined) {
    args.push('-af', `atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS`);
  }
  args.push('-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', out);
  run('ffmpeg', args);
}

function hasWhisperCli() {
  return spawnSync('whisper-cli', ['--help'], { stdio: 'ignore' }).error?.code !== 'ENOENT';
}

function runOpenaiWhisper(wavs, outDir) {
  withLock('whisper', () => {
    run('whisper', [...wavs, '--model', process.env.WHISPER_MODEL || 'turbo', '--language', 'ja', '--task', 'transcribe',
      '--word_timestamps', 'True', '--condition_on_previous_text', 'False', '--hallucination_silence_threshold', '2',
      '--output_format', 'json', '--output_dir', outDir, '--verbose', 'False'], { stdio: ['ignore', 'ignore', 'pipe'] });
  });
}

// 今の mp4 の音声の名前は cur-<サイズ>-<更新時刻> なので、切り直すと別の名前になり、古い結果は使われない。
function warm(bases) {
  if (hasWhisperCli()) {
    console.log('whisper-cli があるので warm は要りません');
    return;
  }
  const out = path.join(WORK, '_openai');
  const wavs = bases.map((b) => {
    if (!/^[\w-]+$/u.test(b)) {
      throw new Error(`クリップの名前が違います: ${b}`);
    }
    const video = path.join(REPO, 'public/videos', `${b}.mp4`);
    const st = fs.statSync(video);
    const wav = path.join(WORK, b, `cur-${st.size}-${Math.round(st.mtimeMs)}.wav`);
    if (!fs.existsSync(wav)) {
      fs.mkdirSync(path.dirname(wav), { recursive: true });
      toWav(video, wav);
    }
    return wav;
  }).filter((wav) => !fs.existsSync(path.join(out, `${path.basename(wav, '.wav')}.json`)));
  if (wavs.length > 0) {
    runOpenaiWhisper(wavs, out);
  }
  console.log(`warm ok: ${wavs.length} 本を文字起こし`);
}

// whisper-cli（whisper.cpp）が無い環境（WSL）では openai-whisper の whisper を使う。モデルは WHISPER_MODEL（既定 turbo）。
function openaiWhisper(wav, prefix) {
  const name = `${path.basename(wav, path.extname(wav))}.json`;
  const warmed = path.join(WORK, '_openai', name);
  const outDir = `${prefix}-openai`;
  if (!fs.existsSync(warmed)) {
    runOpenaiWhisper([wav], outDir);
  }
  const json = JSON.parse(fs.readFileSync(fs.existsSync(warmed) ? warmed : path.join(outDir, name), 'utf8'));
  return json.segments.map((seg) => ({
    from: seg.words?.[0]?.start ?? seg.start,
    to: seg.words?.at(-1)?.end ?? seg.end,
    text: seg.text.trim(),
  })).filter((seg) => seg.text !== '');
}

function whisper(wav, prefix) {
  if (!hasWhisperCli()) {
    return openaiWhisper(wav, prefix);
  }
  withLock('whisper', () => {
    run('whisper-cli', ['-m', whisperModel(), '-l', 'ja', '-mc', '0', '-np', '-ojf', '-of', prefix, '-f', wav], { stdio: ['ignore', 'ignore', 'ignore'] });
  });
  const json = JSON.parse(fs.readFileSync(`${prefix}.json`, 'utf8'));
  return json.transcription.map((seg) => {
    const toks = seg.tokens.filter((t) => !t.text.startsWith('[_'));
    return {
      from: (toks[0]?.offsets.from ?? seg.offsets.from) / 1000,
      to: (toks.at(-1)?.offsets.to ?? seg.offsets.to) / 1000,
      text: seg.text.trim(),
    };
  }).filter((seg) => seg.text !== '');
}

function envelope(wav) {
  const buf = fs.readFileSync(wav);
  const off = buf.indexOf('data') + 8;
  const n = (buf.length - off) >> 1;
  const win = 320;
  const db = [];
  for (let i = 0; i + win <= n; i += win) {
    let s = 0;
    for (let k = 0; k < win; k++) {
      const v = buf.readInt16LE(off + 2 * (i + k)) / 32768;
      s += v * v;
    }
    db.push(10 * Math.log10(s / win + 1e-12));
  }
  return db;
}

function regions(db, thr = -40, gap = 0.3) {
  const out = [];
  db.forEach((v, i) => {
    if (v < thr) {
      return;
    }
    const t = i * 0.02;
    const last = out.at(-1);
    if (last && t - last[1] <= gap) {
      last[1] = t + 0.02;
      last[2] = Math.max(last[2], v);
    } else {
      out.push([t, t + 0.02, v]);
    }
  });
  return out;
}

const f2 = (x) => x.toFixed(2);

function probeDuration(file) {
  return Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).trim());
}

function videoStamp() {
  const st = fs.statSync(videoPath);
  return `${st.size}-${Math.round(st.mtimeMs)}`;
}

function currentWav() {
  const stamp = videoStamp();
  const wav = path.join(dir, `cur-${stamp}.wav`);
  if (!fs.existsSync(wav)) {
    toWav(videoPath, wav);
  }
  return { wav, stamp };
}

function formatSegments(segs, shift = 0) {
  return segs.map((s) => `  [${f2(s.from + shift)}-${f2(s.to + shift)}] ${s.text}`).join('\n');
}

function formatRegions(regs, shift = 0) {
  return regs.map(([a, b, p]) => `${f2(a + shift)}-${f2(b + shift)}(${p.toFixed(0)})`).join(' ');
}

async function post(route, body) {
  const res = await fetch(`${API}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: API },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`${route} ${res.status}: ${json.error ?? JSON.stringify(json)}`);
  }
  return json;
}

// --dry-run のように値を取らないフラグは true にする。
const BOOLEAN_FLAGS = new Set(['dry-run']);

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) {
      continue;
    }
    const name = args[i].slice(2);
    if (BOOLEAN_FLAGS.has(name)) {
      flags[name] = true;
    } else {
      flags[name] = args[i + 1];
      i++;
    }
  }
  return flags;
}

async function main() {
  if (cmd === 'analyze') {
    const before = snapshot();
    const data = loadData();
    const { wav, stamp } = currentWav();
    const cache = path.join(dir, `analysis-${stamp}.txt`);
    if (fs.existsSync(cache)) {
      process.stdout.write(fs.readFileSync(cache, 'utf8'));
      return;
    }
    const segs = whisper(wav, path.join(dir, `whisper-${stamp}`));
    const regs = regions(envelope(wav));
    const start = data.trimming.startTime;
    const isOriginal = data.trimming.startTime === before.trimming.startTime && data.trimming.endTime === before.trimming.endTime;
    if (isOriginal) {
      fs.writeFileSync(path.join(dir, 'orig-transcript.txt'), segs.map((s) => s.text).join(' '));
    }
    const chatAt = data.liveChat?.at;
    const lines = [
      `base: ${base}`,
      `title: ${data.videoFile?.metadata?.title}`,
      `categories: ${JSON.stringify(data.categories)}`,
      `serif(今): ${data.serif}`,
      `memo: ${(data.memo ?? '').slice(0, 400)}`,
      `mp4: 配信の ${start}〜${data.trimming.endTime} 秒（${f2(probeDuration(videoPath))} 秒）。以下の時刻は mp4 先頭からの秒`,
      `liveChat.at: ${chatAt === undefined ? 'なし' : `${f2(chatAt - start)} 秒（チャットは発話の数秒〜10 秒後に来る）`}`,
      `配信の尺: ${data.videoFile?.metadata?.duration} 秒`,
      'transcript（whisper。時刻は 0.5 秒ほどずれることがある。境界は音量で決める）:',
      formatSegments(segs),
      `発話区間（-40dBFS 超、0.3 秒未満の隙間はつなぐ。括弧は最大 dB）: ${formatRegions(regs)}`,
      '',
    ];
    const text = lines.join('\n');
    fs.writeFileSync(cache, text);
    process.stdout.write(text);
    return;
  }

  if (cmd === 'context') {
    const [from, to] = rest.map(Number);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
      throw new Error('context <base> <from> <to>');
    }
    const data = loadData();
    const absFrom = Math.max(0, data.trimming.startTime + from);
    const absTo = Math.min(data.videoFile?.metadata?.duration ?? Infinity, data.trimming.startTime + to);
    const tag = `ctx-${f2(absFrom)}-${f2(absTo)}`;
    const audio = path.join(dir, `${tag}.m4a`);
    if (!fs.existsSync(audio)) {
      run('yt-dlp', ['-q', '--no-warnings', '-f', 'ba[ext=m4a]/ba', '--download-sections', `*${absFrom}-${absTo}`,
        '-o', path.join(dir, `${tag}.%(ext)s`), `https://www.youtube.com/watch?v=${data.videoId}`]);
      const got = fs.readdirSync(dir).find((f) => f.startsWith(`${tag}.`) && !f.endsWith('.wav') && !f.endsWith('.json'));
      if (got && got !== `${tag}.m4a`) {
        fs.renameSync(path.join(dir, got), audio);
      }
    }
    const wav = path.join(dir, `${tag}.wav`);
    toWav(audio, wav);
    const segs = whisper(wav, path.join(dir, tag));
    const shift = absFrom - data.trimming.startTime;
    fs.writeFileSync(path.join(dir, `${tag}.txt`), segs.map((s) => s.text).join(' '));
    console.log(`context: 配信の ${f2(absFrom)}〜${f2(absTo)} 秒。時刻は今の mp4 先頭からの秒（位置合わせの誤差 ±0.1 秒）`);
    console.log(formatSegments(segs, shift));
    console.log(`発話区間: ${formatRegions(regions(envelope(wav)), shift)}`);
    console.log('（音量は public/videos 側が正規化済みなので、この音声のほうが 10dB ほど大きいことがある）');
    return;
  }

  if (cmd === 'measure') {
    const [from, to] = rest.map(Number);
    const { wav } = currentWav();
    const db = envelope(wav);
    const parts = [];
    for (let i = Math.max(0, Math.round(from / 0.02)); i < Math.min(db.length, Math.round(to / 0.02)); i++) {
      parts.push(`${f2(i * 0.02)}:${db[i].toFixed(0)}`);
    }
    console.log(parts.join(' '));
    return;
  }

  if (cmd === 'spec') {
    const [from, to] = rest.map(Number);
    const { wav } = currentWav();
    const out = path.join(dir, `spec-${f2(from)}-${f2(to)}.png`);
    run(FFMPEG_FULL, ['-nostdin', '-v', 'error', '-y', '-i', wav, '-lavfi',
      `atrim=${from}:${to},asetpts=PTS-STARTPTS,showspectrumpic=s=1600x300:legend=1:fscale=lin:stop=4000:color=intensity`, out]);
    console.log(`${out}（横軸は ${from} 秒からの経過秒）`);
    return;
  }

  if (cmd === 'verify') {
    const { wav, stamp } = currentWav();
    let target = wav;
    if (rest.length >= 2) {
      target = path.join(dir, `verify-${stamp}-${rest[0]}-${rest[1]}.wav`);
      toWav(wav, target, Number(rest[0]), Number(rest[1]));
    }
    const segs = whisper(target, path.join(dir, `verify-${Date.now()}`));
    const shift = rest.length >= 2 ? Number(rest[0]) : 0;
    console.log(`(${f2(probeDuration(rest.length >= 2 ? target : videoPath))} 秒) ${segs.map((s) => s.text).join(' ')}`);
    console.log(formatSegments(segs, shift));
    return;
  }

  if (cmd === 'extend') {
    const [extendStart, extendEnd] = rest.map(Number);
    snapshot();
    const json = await post('/__data/extend', { fileBaseName: base, extendStart, extendEnd });
    console.log(`extend ok: 配信の ${json.updated.trimming.startTime}〜${json.updated.trimming.endTime} 秒（${json.updated.trimming.duration} 秒）。analyze し直すこと`);
    return;
  }

  if (cmd === 'trim') {
    const [keepStart, keepEnd] = rest.map(Number);
    snapshot();
    const json = await post('/__data/trim', { fileBaseName: base, keepStart, keepEnd });
    const t = json.updated.trimming;
    console.log(`trim ok: 配信の ${t.startTime}〜${t.endTime} 秒（${t.duration} 秒）。音量 ${json.loudness?.integrated} LUFS → ${json.loudness?.gainDb} dB`);
    return;
  }

  if (cmd === 'finalize') {
    const flags = parseFlags(rest);
    if (!flags.serif || !flags.note) {
      throw new Error('finalize <base> --serif <s> --note <n> [--transcript <t>]');
    }
    const before = snapshot();
    const { toRuby } = await import(path.join(REPO, 'scripts/dev-server/lib/transcribe.js'));
    const { findLongSerifRuns, findInvalidRubyChars, countHalfwidthPunctuation } = await import(path.join(REPO, 'scripts/dev-server/lib/clip-review.js'));
    const serif = flags.serif;
    const long = findLongSerifRuns(serif);
    if (long.length > 0) {
      throw new Error(`serif に半角スペース無しで 15 字を超える区間: ${long.map((r) => `${r.text}(${r.units})`).join(', ')}`);
    }
    if (countHalfwidthPunctuation(serif) > 0) {
      throw new Error('serif の半角 ! ? は全角 ！ ？ にする');
    }
    // Shorts はスペースごとに改行するので、1 字だけの区間は 1 字の行になる。
    const tinyRuns = serif.split(/[ \n]+/u).filter((run) => run !== '' && [...run].length <= 1);
    if (tinyRuns.length > 0) {
      throw new Error(`serif に 1 字だけの区間があります: ${tinyRuns.join(', ')}（前後とつなぐ）`);
    }
    // toRuby は固有名詞（梢桃音 → こずえももおん）や数詞（三日 → さんにち）を読み違えることがある。
    const ruby = flags.ruby ?? await toRuby(serif);
    const badRuby = findInvalidRubyChars(ruby);
    if (badRuby.length > 0) {
      throw new Error(`ruby に使えない文字: ${badRuby.join(' ')}（ruby=${ruby}）`);
    }
    const data = loadData();
    const changes = [];
    const bt = before.trimming;
    const ct = data.trimming;
    if (bt.startTime !== ct.startTime || bt.endTime !== ct.endTime) {
      changes.push('trim');
    }
    if (before.serif !== serif) {
      changes.push('serif');
    }
    if (before.ruby !== ruby) {
      changes.push('ruby');
    }
    if (changes.length === 0) {
      throw new Error('変更がありません');
    }
    let transcript = flags.transcript;
    if (!transcript) {
      const pieces = [];
      for (const f of fs.readdirSync(dir).filter((x) => /^ctx-.*\.txt$/.test(x)).sort()) {
        const [, a, b] = /^ctx-([\d.]+)-([\d.]+)\.txt$/.exec(f);
        pieces.push(`（配信の ${a}〜${b} 秒）${fs.readFileSync(path.join(dir, f), 'utf8')}`);
      }
      const orig = path.join(dir, 'orig-transcript.txt');
      if (fs.existsSync(orig)) {
        pieces.push(`（元の窓 ${bt.startTime}〜${bt.endTime} 秒）${fs.readFileSync(orig, 'utf8')}`);
      }
      transcript = pieces.join(' ／ ');
    }
    if (transcript.length > 2000) {
      transcript = `${transcript.slice(0, 1999)}…`;
    }
    const at = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Tokyo' }).replace(' ', 'T') + '+09:00';
    const autoEdit = {
      by: 'claude',
      at,
      changes,
      before: { serif: before.serif, ruby: before.ruby, trimming: { startTime: bt.startTime, endTime: bt.endTime, duration: bt.duration } },
      transcript,
      note: flags.note.length > 1000 ? `${flags.note.slice(0, 999)}…` : flags.note,
    };
    if (Object.hasOwn(flags, 'dry-run')) {
      console.log(JSON.stringify({ serif, ruby, autoEdit }, null, 1));
      console.log('（--dry-run なので保存していない）');
      return;
    }
    const json = await post('/__data/save', { fileBaseName: base, serif, ruby, autoEdit });
    console.log(`finalize ok: serif=${json.serif} / ruby=${json.ruby} / changes=${json.autoEdit.changes.join(',')} / 範囲 ${json.trimming.startTime}〜${json.trimming.endTime}（${json.trimming.duration} 秒）`);
    return;
  }

  throw new Error(`unknown command: ${cmd}`);
}

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
