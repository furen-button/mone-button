import fs from 'node:fs';
import path from 'node:path';

import { DATA_PATH, OUT_DIR, loadParts, readData, saveData, validateData } from '../../ghost-race/data.js';
import { parseRange } from './files.js';

// もねち算の検証動画のデータ入力ページ（ghost-race.html）の API。
// - GET  /ghost-race/data      data.json・入力の誤り・書き出した動画の一覧
// - POST /ghost-race/data      data.json を置き換えて保存し、parts/ghost-race/rounds.js を作り直す
// - POST /ghost-race/render    scripts/ghost-race を JobManager で走らせる（round = key / 無ければ全部、digest、concat）
// - GET  /ghost-race/file?name= 書き出した mp4 を配る（output/monechi-zan/rounds の直下だけ。Range 対応）

const SCRIPT = 'scripts/ghost-race/index.js';

function renders() {
  if (!fs.existsSync(OUT_DIR)) return [];
  return fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.mp4')).sort().map((name) => ({ name, mtime: fs.statSync(path.join(OUT_DIR, name)).mtimeMs }));
}

async function state() {
  await loadParts();
  const data = readData();
  return { data, problems: validateData(data), renders: renders(), dataPath: path.relative(process.cwd(), DATA_PATH) };
}

function jsonError(error) {
  return { status: error?.status || 400, json: { error: error instanceof Error ? error.message : String(error) } };
}

function serveMp4(req, name) {
  if (typeof name !== 'string' || !/^[\w-]+\.mp4$/u.test(name)) return { status: 404, json: { error: 'not found' } };
  const file = path.join(OUT_DIR, name);
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) return { status: 404, json: { error: 'not found' } };
  const size = fs.statSync(file).size;
  const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = parseRange(req.headers.range, size);
  if (range?.invalid) return { status: 416, headers: { 'Content-Range': `bytes */${size}` }, json: { error: 'range not satisfiable' } };
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    return { status: 206, headers, stream: fs.createReadStream(file, { start: range.start, end: range.end }), length: range.end - range.start + 1 };
  }
  return { status: 200, headers, stream: fs.createReadStream(file), length: size };
}

export function createGhostRaceRoutes(context, manager) {
  const guard = (fn) => async (req, params) => {
    try {
      return await fn(req, params);
    } catch (error) {
      return jsonError(error);
    }
  };
  return [
    { method: 'GET', pattern: /^\/ghost-race\/data$/u, handler: guard(async () => ({ status: 200, json: await state() })) },
    {
      method: 'POST', pattern: /^\/ghost-race\/data$/u,
      handler: guard(async (req) => {
        await saveData(req.body?.data);
        return { status: 200, json: await state() };
      }),
    },
    {
      method: 'POST', pattern: /^\/ghost-race\/render$/u,
      handler: guard(async (req) => {
        const { round, digest = true, concat = false } = req.body || {};
        if (round !== undefined && !/^[a-z0-9-]+$/u.test(round)) throw Object.assign(new Error('round は key'), { status: 400 });
        const argv = [...(round ? ['--round', round] : []), ...(digest ? [] : ['--no-digest']), ...(concat ? ['--concat'] : [])];
        try {
          const job = manager.start({ kind: 'ghost-race', name: round || 'all', argv, logName: `ghost-race-${round || 'all'}`, script: SCRIPT });
          return { status: 200, json: { job } };
        } catch (error) {
          if (error?.status === 409) return { status: 409, json: { error: 'busy', jobId: error.jobId } };
          throw error;
        }
      }),
    },
    ...['GET', 'HEAD'].map((method) => ({
      method, pattern: /^\/ghost-race\/file$/u,
      handler: guard(async (req) => serveMp4(req, req.query.get('name'))),
    })),
  ];
}
