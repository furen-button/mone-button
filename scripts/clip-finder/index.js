#!/usr/bin/env node
// yt-comment-archiver のチャット・コメントから、もねボタンのカテゴリに足せそうなクリップを探す（clip-finder）。
//
//   npm run clipFinder -- [scan] [--update] [--captions 10]   # 探して output/clip-finder/index.html を書く
//   npm run clipFinder -- list [--new] [--category 侍] [--limit 20]  # 直前の scan の候補を JSON で出す（--new はその回に増えた分だけ）
//   npm run clipFinder -- apply --add <id,...> --drop <id,...>  # 選んだ結果を反映し、足したクリップの動画も取る
//   npm run clipFinder -- apply --scene <カテゴリ/videoId/秒,...>  # 候補に無い場面を時刻で足す（秒の 20 秒前〜10 秒後）
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { cacheDir as captionDir, youtubeCaptions } from '../auto-kirinuki/sources.js';
import { toRuby } from '../dev-server/lib/transcribe.js';
import { readJson, root, writeJson } from '../yarare/project.js';
import { buildClip, findCandidates, parseId } from './find.js';
import { pageHtml } from './page.js';
import { RULES } from './rules.js';

const ARCHIVER = process.env.YT_COMMENT_ARCHIVER || path.join(root, '../yt-comment-archiver');
const STATE = path.join(root, 'cache/clip-finder/state.json');
const OUT = path.join(root, 'output/clip-finder');
const DATA = path.join(root, 'public/data');
const NEW_DAYS = 7;
const DOWNLOADS = 3; // 同時に取る本数（1 本 2〜3 分。増やすと YouTube に止められやすい）

export function parseArgs(argv) {
  const args = { command: 'scan', update: false, captions: 10, new: false, category: null, limit: 20, add: [], drop: [], scene: [] };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith('--')) {
    args.command = rest.shift();
  }
  if (!['scan', 'list', 'apply'].includes(args.command)) {
    throw new Error(`知らないコマンドです: ${args.command}`);
  }
  while (rest.length) {
    const a = rest.shift();
    if (a === '--update') {
      args.update = true;
      continue;
    }
    if (a === '--new') {
      args.new = true;
      continue;
    }
    if (!['--captions', '--category', '--limit', '--add', '--drop', '--scene'].includes(a) || rest[0] === undefined) {
      throw new Error(`引数が違います: ${a}`);
    }
    const value = rest.shift();
    if (a === '--captions' || a === '--limit') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) {
        throw new Error(`${a} は 0 以上の整数です`);
      }
      args[a.slice(2)] = n;
    } else if (a === '--category') {
      args.category = value;
    } else {
      args[a.slice(2)] = value.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return args;
}

function loadState() {
  return fs.existsSync(STATE) ? readJson(STATE) : { seen: {}, dismissed: [], noCaptions: {} };
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  writeJson(STATE, state);
}

function loadClips() {
  const read = (dir, deleted) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const { videoId, categories, trimming } = readJson(path.join(dir, f));
      return { name: f.slice(0, -5), videoId, categories, trimming, deleted };
    })
    .filter((c) => c.trimming);
  return [...read(DATA, false), ...read(path.join(root, 'trash/data'), true)];
}

function queryArchive() {
  const result = spawnSync('uv', ['run', '--project', ARCHIVER, 'python', path.join(root, 'scripts/clip-finder/query.py')], {
    input: JSON.stringify({ data: path.join(ARCHIVER, 'data'), pattern: RULES.map((r) => r.pattern).join('|') }),
    encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`yt-comment-archiver のデータを読めません（${ARCHIVER}）\n${result.error?.message ?? result.stderr}`);
  }
  return JSON.parse(result.stdout);
}

function updateArchive() {
  console.log('⬇️ yt-comment-archiver を更新します');
  const result = spawnSync('uv', ['run', 'yt-archive', 'run'], { cwd: ARCHIVER, stdio: 'inherit' });
  return result.status === 0 ? null : `yt-comment-archiver の更新に失敗しました（終了コード ${result.status}）。前回までのデータで探しています。`;
}

/** 候補の前後の発言を自動字幕から付ける。まだ字幕の無い配信は、1 回に limit 本まで取る。 */
async function addSpeech(candidates, state, limit) {
  let left = limit;
  let failures = 0;
  for (const [videoId, list] of Map.groupBy(candidates, (c) => c.videoId)) {
    const cached = fs.existsSync(path.join(captionDir(videoId), 'transcript.youtube.json'));
    if (!cached) {
      // 続けて失敗したら YouTube の制限とみて、その回はやめる。
      if (left <= 0 || failures >= 3 || (state.noCaptions[videoId] ?? 0) >= 3) {
        continue;
      }
      left--;
      fs.mkdirSync(captionDir(videoId), { recursive: true });
    }
    const segments = youtubeCaptions({ id: videoId, videoId });
    if (!cached) {
      await sleep(2000);
    }
    if (!segments) {
      failures++;
      state.noCaptions[videoId] = (state.noCaptions[videoId] ?? 0) + 1;
      continue;
    }
    failures = 0;
    for (const c of list) {
      c.speech = segments.filter((s) => s.end >= c.at - 20 && s.start <= c.at + 3).map((s) => s.text).join(' ').slice(-240);
    }
  }
}

function candidatesNow(state) {
  const archive = queryArchive();
  return { archive, candidates: findCandidates({ rules: RULES, ...archive, clips: loadClips(), dismissed: state.dismissed }) };
}

async function scan({ update, captions }) {
  const warning = update ? updateArchive() : null;
  const state = loadState();
  const first = Object.keys(state.seen).length === 0;
  const { candidates } = candidatesNow(state);
  const now = new Date();
  let added = 0;
  for (const c of candidates) {
    c.newThisRun = !first && !(c.id in state.seen);
    if (!(c.id in state.seen)) {
      // 初回はたまっていた分なので新着にしない。
      state.seen[c.id] = first ? null : now.toISOString();
      added++;
    }
    c.isNew = state.seen[c.id] !== null && now - new Date(state.seen[c.id]) < NEW_DAYS * 86400e3;
  }
  await addSpeech(candidates, state, captions);
  saveState(state);
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'index.html');
  fs.writeFileSync(file, pageHtml({ candidates, updatedAt: now.toLocaleString('ja-JP'), warning }));
  writeJson(path.join(OUT, 'candidates.json'), candidates);
  const counts = Object.entries(Object.groupBy(candidates, (c) => c.category)).map(([k, v]) => `${k} ${v.length}`);
  console.log(`🔎 候補 ${candidates.length} 件（今回増えた分 ${added}）: ${counts.join(' / ')}`);
  console.log(`📄 ${path.relative(root, file)}`);
  if (warning) {
    console.warn(`⚠️ ${warning}`);
    process.exitCode = 1;
  }
}

function list({ new: onlyNew, category, limit }) {
  const all = readJson(path.join(OUT, 'candidates.json'))
    .filter((c) => (!onlyNew || c.newThisRun) && (!category || c.category === category));
  // 発言の分かるもの、書いた人数の多いものから。
  const picked = [...all].sort((a, b) => Boolean(b.speech) - Boolean(a.speech) || b.users - a.users).slice(0, limit);
  console.log(JSON.stringify(picked.map((c) => ({
    id: c.id, title: c.title, uploadDate: c.uploadDate, users: c.users, chat: c.chat, comments: c.comments,
    speech: c.speech ?? null, clip: c.clip,
    url: `https://www.youtube.com/watch?v=${c.videoId}&t=${Math.max(0, c.at - 20)}s`,
  })), null, 1));
  console.error(`${all.length} 件中 ${picked.length} 件`);
}

/** 30 秒窓の動画を public/videos に並列で取る。取り方と検査は npm run download と同じ。失敗した名前を返す。 */
async function downloadVideos(clips) {
  const queue = [...clips];
  const failed = [];
  const worker = async () => {
    for (let clip = queue.shift(); clip; clip = queue.shift()) {
      const { name, data } = clip;
      const lines = [];
      const code = await new Promise((resolve) => {
        const child = spawn('node', ['scripts/download.js', '--video-id', data.videoId, '--start', String(data.trimming.startTime),
          '--end', String(data.trimming.endTime), '--out', path.join(root, 'public/videos', `${name}.mp4`)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', (d) => lines.push(d));
        child.stderr.on('data', (d) => lines.push(d));
        child.on('error', () => resolve(1));
        child.on('close', resolve);
      });
      console.log(`${code === 0 ? '🎞️' : '❌'} ${name}.mp4`);
      if (code !== 0) {
        console.error(Buffer.concat(lines).toString().slice(-600));
        failed.push(name);
      }
    }
  };
  await Promise.all(Array.from({ length: DOWNLOADS }, worker));
  return failed;
}

async function apply({ add, drop, scene }) {
  const state = loadState();
  const { archive, candidates } = candidatesNow(state);
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const now = new Date().toISOString();
  const created = [];
  for (const id of [...add, ...drop, ...scene]) {
    parseId(id);
  }
  for (const id of scene) {
    const key = parseId(id);
    if (!RULES.some((r) => r.category === key.category) || !archive.videos.some((v) => v.videoId === key.videoId)) {
      throw new Error(`カテゴリか配信が見つかりません: ${id}`);
    }
    byId.set(id, { id, ...key, users: 0, chat: [], comments: [], clip: null });
  }
  for (const id of [...add, ...scene]) {
    const c = byId.get(id);
    if (!c) {
      console.warn(`⏭️ 候補にありません（反映済みか、見送り済み）: ${id}`);
      continue;
    }
    if (c.clip) {
      const file = path.join(DATA, `${c.clip}.json`);
      const data = readJson(file);
      data.categories = [...new Set([...data.categories, c.category])];
      writeJson(file, data);
      console.log(`🏷️ ${c.clip} に ${c.category} を足しました`);
      continue;
    }
    const serif = (c.chat[0] ?? c.category).slice(0, 40);
    const { name, data } = buildClip({
      candidate: c, video: archive.videos.find((v) => v.videoId === c.videoId), serif, ruby: await toRuby(serif), now,
    });
    const file = path.join(DATA, `${name}.json`);
    if (fs.existsSync(file)) {
      console.warn(`⏭️ 同じ名前のクリップがあります: ${name}`);
      continue;
    }
    writeJson(file, data);
    created.push({ name, data });
    console.log(`✅ ${name}（${c.category}）`);
  }
  state.dismissed.push(...drop.map(parseId));
  saveState(state);
  console.log(`見送り ${drop.length} 件を記録しました`);
  const failed = await downloadVideos(created);
  if (failed.length > 0) {
    console.error(`❌ 動画を取れなかったもの ${failed.length} 件。npm run download で取り直せます`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = parseArgs(process.argv.slice(2));
  await { scan, apply, list }[args.command](args);
}
