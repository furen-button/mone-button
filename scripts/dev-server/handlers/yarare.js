import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { resolveFfmpeg } from '../../create-video/ffmpeg.js';
import { loadProject, root } from '../../yarare/project.js';
import { buildReviewPage } from '../../yarare/review.js';
import { applyAndSaveReviewChanges } from '../../yarare/selection.js';
import { parseRange } from './files.js';

// やられ集（yarare）の確認ページを dev サーバから配り、「保存」で選択（projects/<name>.selection.json）へ直接書く。
// ページの形と変更の文字は CLI の review / apply と同じ（docs/feature/0015-review-page.md）。

const PROJECT = '(?<project>[a-zA-Z0-9_-]+)';
const MEDIA_NAME = /^[\w.-]+\.(mp4|jpg)$/u;
const TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg' };
let tools;

function project(name) {
  // 選択のあるプロジェクトだけ（draft の前は確認ページを作れない）。
  if (!fs.existsSync(path.join(root, 'scripts/yarare/projects', `${name}.selection.json`))) {
    throw Object.assign(new Error(`選択がありません: ${name}`), { status: 404 });
  }
  return loadProject(name);
}

export function listProjects(dir = path.join(root, 'scripts/yarare/projects')) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.selection.json'))
    .map((f) => f.slice(0, -'.selection.json'.length))
    .filter((name) => fs.existsSync(path.join(dir, `${name}.json`)))
    .sort();
}

async function reviewPage(req, params) {
  const ctx = project(params.project);
  tools ??= resolveFfmpeg();
  const base = `/__cv/yarare/${params.project}`;
  const { html } = await buildReviewPage({
    ctx,
    ffmpeg: tools.ffmpeg,
    // 既定は選んだものだけ（外した候補のプレビューを作らない）。?all=1 で候補も全部載せる。
    picked: req.query.get('all') !== '1',
    mediaBase: `${base}/media/`,
    saveUrl: `${base}/apply`,
  });
  const body = Buffer.from(html);
  return {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    stream: Readable.from([body]),
    length: body.length,
  };
}

function media(req, params) {
  const ctx = project(params.project);
  const match = MEDIA_NAME.exec(params.name);
  if (!match) {
    return { status: 400, json: { error: 'invalid media name' } };
  }
  const file = path.join(ctx.outDir, 'review', 'media', params.name);
  let size;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) {
      throw new Error('not a file');
    }
    size = stat.size;
  } catch {
    return { status: 404, json: { error: 'not found' } };
  }
  const headers = { 'Content-Type': TYPES[match[1]], 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = parseRange(req.headers.range, size);
  if (range?.invalid) {
    return { status: 416, headers: { 'Content-Range': `bytes */${size}` }, json: { error: 'range not satisfiable' } };
  }
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    return { status: 206, headers, stream: fs.createReadStream(file, { start: range.start, end: range.end }),
      length: range.end - range.start + 1 };
  }
  return { status: 200, headers, stream: fs.createReadStream(file), length: size };
}

function apply(req, params) {
  project(params.project);
  const text = req.body?.text;
  if (typeof text !== 'string' || text.length > 512 * 1024) {
    return { status: 400, json: { error: 'text が必要です' } };
  }
  const result = applyAndSaveReviewChanges(params.project, text);
  return { status: result.ok ? 200 : 400, json: result };
}

export function createYarareRoutes() {
  return [
    { method: 'GET', pattern: /^\/yarare\/projects$/u, handler: async () => ({ status: 200, json: { projects: listProjects() } }) },
    { method: 'GET', pattern: new RegExp(`^/yarare/${PROJECT}/review$`, 'u'), handler: reviewPage },
    { method: 'GET', pattern: new RegExp(`^/yarare/${PROJECT}/media/(?<name>[^/]+)$`, 'u'), handler: async (req, p) => media(req, p) },
    { method: 'HEAD', pattern: new RegExp(`^/yarare/${PROJECT}/media/(?<name>[^/]+)$`, 'u'), handler: async (req, p) => media(req, p) },
    { method: 'POST', pattern: new RegExp(`^/yarare/${PROJECT}/apply$`, 'u'), handler: async (req, p) => apply(req, p) },
  ];
}
