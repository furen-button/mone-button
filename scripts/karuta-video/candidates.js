#!/usr/bin/env node
// 札の案（まだ札にしていない句）の読み書きと、確認用の動画の取得。
// 案は scripts/karuta-video/candidates/<project>.json に置き、karuta.html の「案を選ぶ」で見て選ぶ。
//   node scripts/karuta-video/candidates.js --project mone-karuta-2025
// クリップのある案はサイトの動画（public/videos）を流すので取らない。配信の秒だけの案（at）は、
// 前後を小さい画質で cache/karuta-video/<project>/candidates/ に取る（あれば飛ばす。3 本ずつ並行）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PARALLEL = 3;
const TIMEOUT_MS = 120_000;

// 確認用の動画に入れる範囲（言った秒の前後）
export const PREVIEW_BEFORE = 10;
export const PREVIEW_AFTER = 20;

export const CHOICES = ['', '採用', '検討', '見送り'];
export const ROUNDS = ['第1回', '第2回', '第3回', '予備'];
// ページから書き換えてよい項目
const EDITABLE = new Set(['phrase', 'round', 'choice', 'memo', 'range']);

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export const candidatesPath = (root, project) => path.join(root, 'scripts/karuta-video/candidates', `${project}.json`);

export function readCandidates(root, project) {
  const file = candidatesPath(root, project);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { candidates: [] };
}

export const previewStart = (c) => Math.max(0, Math.floor(c.at) - PREVIEW_BEFORE);

export function previewPath(root, project, c) {
  return path.join(root, 'cache/karuta-video', project, 'candidates', `${c.videoId}-${String(previewStart(c)).padStart(6, '0')}.mp4`);
}

export function validatePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('変更はオブジェクトで送る');
  for (const key of Object.keys(patch)) if (!EDITABLE.has(key)) throw bad(`変えられない項目: ${key}`);
  if ('phrase' in patch && (typeof patch.phrase !== 'string' || !patch.phrase.trim())) throw bad('phrase（句）が空です');
  if ('round' in patch && !ROUNDS.includes(patch.round)) throw bad(`回が不正: ${patch.round}`);
  if ('choice' in patch && !CHOICES.includes(patch.choice)) throw bad(`選択が不正: ${patch.choice}`);
  if ('memo' in patch && typeof patch.memo !== 'string') throw bad('memo は文字');
  if ('range' in patch && patch.range !== null) {
    const r = patch.range;
    if (!Array.isArray(r) || r.length !== 2 || !r.every((v) => v === null || (Number.isFinite(v) && v >= 0))) throw bad('range は [開始, 終わり]（配信の秒）');
    if (r[0] !== null && r[1] !== null && r[1] <= r[0]) throw bad('終わりは開始より後にする');
  }
}

export function saveCandidate(root, project, id, patch) {
  validatePatch(patch);
  const data = readCandidates(root, project);
  const target = data.candidates.find((c) => c.id === id);
  if (!target) throw bad(`案がありません: ${id}`, 404);
  Object.assign(target, patch);
  for (const key of ['choice', 'memo', 'range']) if (!target[key]) delete target[key];
  const file = candidatesPath(root, project);
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
  return target;
}

// 配信の区間を確認用の小さい画質で取る。戻り値は失敗の理由（成功なら null）。
export function fetchSection({ videoId, start, end }, file) {
  const tmp = file.replace(/\.mp4$/u, '.part.mp4');
  const args = ['-q', '--no-warnings', '-f', 'bv*[height<=360][vcodec^=avc1]+ba[ext=m4a]/b[height<=360]/b',
    '--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts', '--force-overwrites',
    '--merge-output-format', 'mp4', '-o', tmp, `https://www.youtube.com/watch?v=${videoId}`];
  return new Promise((resolve) => {
    const child = spawn('yt-dlp', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve(e.message));
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(tmp)) {
        fs.renameSync(tmp, file);
        resolve(null);
      } else resolve(err.trim().split('\n').at(-1) || `終了コード ${code}`);
    });
  });
}

const fetchPreview = (c, file) => fetchSection({ videoId: c.videoId, start: previewStart(c), end: Math.ceil(c.at) + PREVIEW_AFTER }, file);

// 切り抜く範囲を直すための、前後を広めに取った映像（あれば取り直さない）
export const WINDOW_PAD = 30;
const windowJobs = new Map();
export async function rangeWindow(root, project, { videoId, start, end }) {
  const from = Math.max(0, Math.floor(start) - WINDOW_PAD);
  const to = Math.ceil(end) + WINDOW_PAD;
  const file = path.join(root, 'cache/karuta-video', project, 'windows', `${videoId}-${from}-${to}.mp4`);
  if (!fs.existsSync(file)) {
    if (!windowJobs.has(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const job = fetchSection({ videoId, start: from, end: to }, file)
        .then((error) => (error ? fetchSection({ videoId, start: from, end: to }, file) : null))
        .finally(() => windowJobs.delete(file));
      windowJobs.set(file, job);
    }
    const error = await windowJobs.get(file);
    if (error) throw bad(`前後の映像が取れない: ${error}`, 502);
  }
  return { path: path.relative(root, file), start: from };
}

async function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' } } });
  if (!values.project || !/^[\w-]+$/u.test(values.project)) throw new Error('--project <名前> が必要です');
  const todo = readCandidates(ROOT, values.project).candidates
    .filter((c) => !c.clip).map((c) => [c, previewPath(ROOT, values.project, c)]).filter(([, f]) => !fs.existsSync(f));
  console.log(`取る動画 ${todo.length} 本`);
  let failed = 0;
  const worker = async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      const [c, file] = next;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // googlevideo が一時的に 403 を返すことがあるので 1 回だけ取り直す
      const error = (await fetchPreview(c, file)) && (await fetchPreview(c, file));
      if (error) failed += 1;
      console.log(`${error ? '❌' : '✅'} ${c.kana} ${c.phrase}${error ? `（${error}）` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (failed) {
    console.error(`${failed} 本を取れなかった。もう一度走らせると、無い分だけ取り直す`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
