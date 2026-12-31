#!/usr/bin/env node
// かるたの切り替え画面に出す、元の配信の情報（タイトル・配信日時・サムネイル）。
// cache/karuta-video/videos/<videoId>.json / .jpg に 1 回だけ取る。取れないときは null（札は日付だけで作れる）。
//   node scripts/karuta-video/videos.js --project <name>   まとめて取る（ある分は飛ばす）
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { readAllClips } from '../create-video/select.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'cache/karuta-video/videos');
const PARALLEL = 4;

// 配信の開始時刻（UNIX 秒）を日本時間の「2024/07/25 20:00」にする
export function formatJst(sec) {
  return new Date((sec + 9 * 3600) * 1000).toISOString().slice(0, 16).replaceAll('-', '/').replace('T', ' ');
}

async function fetchThumb(videoId, file) {
  for (const name of ['maxresdefault', 'sddefault', 'hqdefault']) {
    const res = await fetch(`https://i.ytimg.com/vi/${videoId}/${name}.jpg`);
    if (!res.ok) continue;
    fs.writeFileSync(`${file}.tmp`, Buffer.from(await res.arrayBuffer()));
    fs.renameSync(`${file}.tmp`, file);
    return;
  }
  throw new Error('サムネイルが無い');
}

export async function videoInfo(videoId, { dir = DIR } = {}) {
  const json = path.join(dir, `${videoId}.json`);
  const thumb = path.join(dir, `${videoId}.jpg`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    if (!fs.existsSync(thumb)) await fetchThumb(videoId, thumb);
    if (!fs.existsSync(json)) {
      const { stdout } = await run('yt-dlp', ['--no-warnings', '--skip-download', '--ignore-no-formats-error',
        '--print', '%(.{id,title,release_timestamp,timestamp})j', '--', videoId], { timeout: 60000 });
      const info = JSON.parse(stdout);
      fs.writeFileSync(json, `${JSON.stringify({ title: info.title, startedAt: info.release_timestamp ?? info.timestamp ?? null }, null, 2)}\n`);
    }
  } catch (error) {
    console.warn(`⚠️  元の配信の情報が取れない: ${videoId}（${error.message.split('\n')[0]}）`);
  }
  const info = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : {};
  return { title: info.title || null, startedAt: info.startedAt ?? null, thumb: fs.existsSync(thumb) ? thumb : null };
}

export async function videoInfos(videoIds) {
  const queue = [...new Set(videoIds)];
  const result = new Map();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (queue.length) {
      const id = queue.shift();
      result.set(id, await videoInfo(id));
    }
  }));
  return result;
}

async function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' } } });
  if (!/^[\w-]+$/u.test(values.project || '')) throw new Error('--project <name> を指定する');
  const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/karuta-video/projects', `${values.project}.json`), 'utf8'));
  const byBase = new Map(readAllClips().map((c) => [c.base, c]));
  const infos = await videoInfos(project.cards.map((c) => c.source?.videoId || byBase.get(c.clip)?.videoId).filter(Boolean));
  const list = [...infos.values()];
  console.log(`🖼  ${list.length} 本（サムネイル ${list.filter((v) => v.thumb).length}・日時 ${list.filter((v) => v.startedAt).length}）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
