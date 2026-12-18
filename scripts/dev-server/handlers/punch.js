import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { projectRoot } from '../../create-video/config.js';
import { resolveFfmpeg } from '../../create-video/ffmpeg.js';
import {
  buildPunchReview, createDurationReader, listPunchPresets, punchReviewSource,
  readPunchPreset, savePunchOverrides,
} from '../../create-video/punch-review.js';
import { buildPunchReviewPage } from '../../create-video/punch-review-page.js';
import { pcmPeaks } from '../../yarare/review.js';
import { parseRange } from './files.js';

const run = promisify(execFile);
const PRESET = '(?<preset>config-[a-z0-9][a-z0-9-]{0,40}\\.json)';
const PARTS = new Set(['_canvas/util.js', 'focus-lines/draw.js']);

export function servePunchFile(req, file, type) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return { status: 404, json: { error: 'ファイルがありません。' } };
  }
  const size = fs.statSync(file).size;
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = parseRange(req.headers.range, size);
  if (range?.invalid) {
    return { status: 416, headers: { 'Content-Range': `bytes */${size}` }, json: { error: '範囲が不正です。' } };
  }
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    return {
      status: 206, headers, stream: fs.createReadStream(file, range),
      length: range.end - range.start + 1,
    };
  }
  return { status: 200, headers, stream: fs.createReadStream(file), length: size };
}

export function createPeaksReader(root, extract = async (file) => {
  const { ffmpeg } = resolveFfmpeg();
  const { stdout } = await run(ffmpeg, [
    '-nostdin', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
  ], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  return pcmPeaks(stdout, 8000);
}) {
  const pending = new Map();
  return async (source) => {
    const stat = fs.statSync(source);
    const key = createHash('sha256').update(JSON.stringify({
      version: 1, source, mtime: stat.mtimeMs, size: stat.size,
    })).digest('hex');
    const file = path.join(root, 'cache/createVideo/punch-review', `${key}.peaks`);
    if (fs.existsSync(file)) {
      return file;
    }
    if (!pending.has(key)) {
      pending.set(key, (async () => {
        const peaks = await extract(source);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, peaks);
        return file;
      })().finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}

export function createPunchRoutes({
  projectRoot: root = projectRoot,
  durationOf = createDurationReader(),
  peaksOf = createPeaksReader(root),
} = {}) {
  const load = (preset) => readPunchPreset(preset, root);
  const media = async (req, { preset, base, extension }) => {
    const source = punchReviewSource(load(preset), base);
    if (!source) {
      return { status: 404, json: { error: '選択内のソース動画がありません。' } };
    }
    return servePunchFile(req, extension === 'peaks' ? await peaksOf(source) : source,
      extension === 'peaks' ? 'application/octet-stream' : 'video/mp4');
  };
  const se = async (req, { preset }) => {
    const setting = load(preset).config.effects.punchFx.se;
    const file = setting?.file ? path.resolve(root, setting.file) : null;
    const type = { '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' }[path.extname(file || '')]
      || 'audio/mpeg';
    return servePunchFile(req, file, type);
  };
  return [
    {
      method: 'GET', pattern: /^\/punch\/presets$/u,
      handler: async () => ({ status: 200, json: { presets: listPunchPresets(root) } }),
    },
    {
      method: 'GET', pattern: new RegExp(`^/punch/${PRESET}/review$`, 'u'),
      handler: async (req, { preset }) => {
        const html = buildPunchReviewPage(buildPunchReview(load(preset), durationOf));
        const body = Buffer.from(html);
        return {
          status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          stream: Readable.from([body]), length: body.length,
        };
      },
    },
    ...['GET', 'HEAD'].map((method) => ({
      method, pattern: new RegExp(`^/punch/${PRESET}/media/(?<base>[\\w-]+)\\.(?<extension>mp4|peaks)$`, 'u'),
      handler: media,
    })),
    {
      method: 'GET', pattern: /^\/punch\/parts\/(?<file>.+)$/u,
      handler: async (req, { file }) => PARTS.has(file)
        ? servePunchFile(req, path.join(root, 'parts', file), 'text/javascript; charset=utf-8')
        : { status: 404, json: { error: 'パーツがありません。' } },
    },
    ...['GET', 'HEAD'].map((method) => ({
      method, pattern: new RegExp(`^/punch/se/${PRESET}$`, 'u'), handler: se,
    })),
    {
      method: 'POST', pattern: new RegExp(`^/punch/${PRESET}/save$`, 'u'),
      handler: async (req, { preset }) => {
        const result = savePunchOverrides(load(preset), req.body, durationOf);
        return { status: result.ok ? 200 : 400, json: result };
      },
    },
  ];
}
