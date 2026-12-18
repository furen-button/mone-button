import fs from 'node:fs';
import path from 'node:path';

import { readAllClips } from '../../create-video/select.js';
import { CARD_H, CARD_MARGIN, CARD_W, H, SUB_H, SUB_W, SUB_Y, W, kanaOf } from '../../karuta-video/cards.js';
import { FADE_SEC, KANA_SEC, cardName, cardSpecHash, layoutFor, planCards } from '../../karuta-video/index.js';
import { parseRange } from './files.js';

// もねちかるた（karuta-video）の確認・編集ページ（karuta.html）の API。
// - GET  /karuta/projects                 プロジェクトの一覧
// - GET  /karuta/<project>                 札の一覧（設定・作った動画の状態・場面）と未決定の句
// - POST /karuta/<project>/cards/<i>       札 i（project.cards の添字）の設定を置き換えて保存する
// - POST /karuta/<project>/render          karutaVideo を JobManager で走らせる（only = 仮名の配列。無ければ全体）
// - GET  /karuta/<project>/file?path=      作った動画・コマ・読み札の PNG・高画質キャッシュを配る（Range 対応）

const PROJECT = '(?<project>[a-zA-Z0-9_-]+)';
const SCRIPT = 'scripts/karuta-video/index.js';
const TYPES = { '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg' };
// 1 札の設定で受け付ける項目（それ以外は捨てずにエラーにする）
const CARD_KEYS = new Set(['$comment', 'phrase', 'yomi', 'kana', 'clip', 'source', 'at', 'side', 'card', 'sub', 'subtitles', 'subtitle']);

export function karutaDirs(projectRoot) {
  return {
    projects: path.join(projectRoot, 'scripts/karuta-video/projects'),
    output: path.join(projectRoot, 'output/karuta'),
    cache: path.join(projectRoot, 'cache/karuta-video'),
    hq: path.join(projectRoot, 'cache/createVideo'),
  };
}

export function listKarutaProjects(projectRoot) {
  const dir = karutaDirs(projectRoot).projects;
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
}

function projectPath(projectRoot, name) {
  const file = path.join(karutaDirs(projectRoot).projects, `${name}.json`);
  if (!fs.existsSync(file)) throw Object.assign(new Error(`プロジェクトがありません: ${name}`), { status: 404 });
  return file;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const num = (v, label, { min = -Infinity, max = Infinity, optional = false } = {}) => {
  if (v === undefined || v === null) {
    if (optional) return;
    throw bad(`${label} が必要です`);
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`${label} が数でないか範囲外: ${v}`);
};

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// 札 1 枚の設定を確かめる（書けないものを保存しない）。
export function validateCard(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) throw bad('札はオブジェクトで送る');
  for (const key of Object.keys(card)) if (!CARD_KEYS.has(key)) throw bad(`知らない項目: ${key}`);
  if (typeof card.phrase !== 'string' || !card.phrase.trim()) throw bad('phrase（句）が必要です');
  if (card.yomi !== undefined && typeof card.yomi !== 'string') throw bad('yomi は文字');
  if (!card.clip && !card.source) throw bad('clip か source が必要です');
  if (card.source) {
    const s = card.source;
    if (typeof s.videoId !== 'string' || !/^[\w-]{11}$/u.test(s.videoId)) throw bad('source.videoId が不正');
    num(s.start, 'source.start', { min: 0 });
    num(s.end, 'source.end', { min: 0 });
    if (s.end <= s.start || s.end - s.start > 120) throw bad('source の範囲がおかしい（0〜120 秒）');
  }
  num(card.at, 'at', { min: 0, max: 600, optional: true });
  if (card.side !== undefined && !['left', 'right'].includes(card.side)) throw bad('side は left / right');
  if (card.card !== undefined) {
    num(card.card.x, 'card.x', { min: -CARD_W, max: W, optional: true });
    num(card.card.y, 'card.y', { min: -CARD_H, max: H, optional: true });
    num(card.card.scale, 'card.scale', { min: 0.3, max: 1.5, optional: true });
  }
  if (card.sub !== undefined) {
    num(card.sub.x, 'sub.x', { min: -SUB_W, max: W, optional: true });
    num(card.sub.y, 'sub.y', { min: -SUB_H, max: H, optional: true });
  }
  if (card.subtitles !== undefined) {
    if (!Array.isArray(card.subtitles)) throw bad('subtitles は配列');
    for (const row of card.subtitles) {
      if (!Array.isArray(row) || row.length !== 3) throw bad('subtitles の行は [開始, 終わり, 文字]');
      num(row[0], 'subtitles の開始', { min: 0 });
      num(row[1], 'subtitles の終わり', { min: 0, optional: true });
      if (typeof row[2] !== 'string') throw bad('subtitles の文字');
    }
  }
}

// 句ごとに作った動画の記録（output/karuta/<project>/<NN>-<仮名>.json）
function renderedInfo(projectRoot, name, cardFile, spec) {
  const dir = path.join(karutaDirs(projectRoot).output, name);
  const json = path.join(dir, `${cardFile}.json`);
  if (!fs.existsSync(json)) return null;
  const info = readJson(json);
  const rel = (f) => path.relative(projectRoot, path.join(dir, f));
  return {
    ...info,
    mp4: fs.existsSync(path.join(dir, `${cardFile}.mp4`)) ? rel(`${cardFile}.mp4`) : null,
    png: fs.existsSync(path.join(dir, `${cardFile}.png`)) ? rel(`${cardFile}.png`) : null,
    stale: info.spec !== cardSpecHash(spec),
  };
}

// 場面の高画質キャッシュ（あれば。編集の画面で元の映像として流す）
function cachePathOf(projectRoot, scene) {
  const file = path.join(karutaDirs(projectRoot).hq, scene.videoId, `${scene.base}.mp4`);
  return fs.existsSync(file) ? path.relative(projectRoot, file) : null;
}

export function karutaState(projectRoot, name, { clips = readAllClips() } = {}) {
  const file = projectPath(projectRoot, name);
  const project = readJson(file);
  let planned = [];
  let planError = null;
  try {
    planned = planCards(project, clips);
  } catch (error) {
    planError = error.message;
  }
  const byIndex = new Map(planned.map((c) => [project.cards.indexOf(c.spec), c]));
  const cards = project.cards.map((spec, index) => {
    const p = byIndex.get(index);
    const kana = p?.kana || spec.kana || kanaOf(spec.yomi || spec.phrase || '');
    const fileName = cardName(kana);
    return {
      index,
      kana,
      name: fileName,
      spec,
      layout: p ? layoutFor(p) : null,
      scene: p ? {
        kind: p.clip.kind, base: p.clip.base, videoId: p.clip.videoId, start: p.clip.startTime, end: p.clip.endTime,
        title: p.clip.title, uploadDate: p.clip.uploadDate, cache: cachePathOf(projectRoot, p.clip),
      } : null,
      rendered: renderedInfo(projectRoot, name, fileName, spec),
    };
  });
  const out = path.join(projectRoot, project.output || `output/karuta/${name}.mp4`);
  return {
    name,
    project: { output: project.output, opening: project.opening, assets: project.assets, upload: project.upload },
    cards,
    pending: project.pending || [],
    planError,
    full: fs.existsSync(out) ? { mp4: path.relative(projectRoot, out), mtime: fs.statSync(out).mtimeMs } : null,
    constants: { W, H, CARD_W, CARD_H, CARD_MARGIN, SUB_W, SUB_H, SUB_Y, KANA_SEC, FADE_SEC },
  };
}

export function saveCard(projectRoot, name, index, card) {
  const file = projectPath(projectRoot, name);
  const project = readJson(file);
  if (!Number.isInteger(index) || index < 0 || index >= project.cards.length) throw bad(`札の番号が範囲外: ${index}`);
  validateCard(card);
  project.cards[index] = card;
  // 仮名が重なる・場面が無いなどは planCards で確かめる（保存前）
  planCards(project, readAllClips());
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(project, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

// 配ってよいファイル: 句ごとの出力・全体の mp4・読み札/字幕の PNG・高画質キャッシュ。
export function resolveKarutaFile(projectRoot, name, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  const abs = path.resolve(projectRoot, rel);
  const dirs = karutaDirs(projectRoot);
  const allowed = [path.join(dirs.output, name), path.join(dirs.cache, name), dirs.hq];
  const fullOut = path.join(dirs.output, `${name}.mp4`);
  const inside = abs === fullOut || allowed.some((d) => abs.startsWith(`${d}${path.sep}`));
  if (!inside || !TYPES[path.extname(abs)]) return null;
  try {
    const stat = fs.lstatSync(abs);
    if (!stat.isFile()) return null;
    return { path: abs, size: stat.size, type: TYPES[path.extname(abs)] };
  } catch {
    return null;
  }
}

function serveFile(req, file) {
  const headers = { 'Content-Type': file.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = parseRange(req.headers.range, file.size);
  if (range?.invalid) return { status: 416, headers: { 'Content-Range': `bytes */${file.size}` }, json: { error: 'range not satisfiable' } };
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${file.size}`;
    return { status: 206, headers, stream: fs.createReadStream(file.path, { start: range.start, end: range.end }), length: range.end - range.start + 1 };
  }
  return { status: 200, headers, stream: fs.createReadStream(file.path), length: file.size };
}

function jsonError(error) {
  return { status: error?.status || 400, json: { error: error instanceof Error ? error.message : String(error) } };
}

export function createKarutaRoutes(context, manager) {
  const { projectRoot } = context;
  const guard = (fn) => async (req, params) => {
    try {
      return await fn(req, params);
    } catch (error) {
      return jsonError(error);
    }
  };
  return [
    { method: 'GET', pattern: /^\/karuta\/projects$/u, handler: async () => ({ status: 200, json: { projects: listKarutaProjects(projectRoot) } }) },
    { method: 'GET', pattern: new RegExp(`^/karuta/${PROJECT}$`, 'u'), handler: guard(async (req, p) => ({ status: 200, json: karutaState(projectRoot, p.project) })) },
    {
      method: 'POST', pattern: new RegExp(`^/karuta/${PROJECT}/cards/(?<index>\\d+)$`, 'u'),
      handler: guard(async (req, p) => {
        saveCard(projectRoot, p.project, Number(p.index), req.body?.card);
        return { status: 200, json: karutaState(projectRoot, p.project) };
      }),
    },
    {
      method: 'POST', pattern: new RegExp(`^/karuta/${PROJECT}/render$`, 'u'),
      handler: guard(async (req, p) => {
        projectPath(projectRoot, p.project);
        const only = req.body?.only;
        if (only !== undefined && (!Array.isArray(only) || !only.every((k) => typeof k === 'string' && /^\p{Script=Hiragana}$/u.test(k)))) {
          throw bad('only は仮名 1 字の配列');
        }
        const argv = ['--project', p.project, ...(only?.length ? ['--only', only.join(',')] : [])];
        try {
          const job = manager.start({ kind: 'karuta', name: p.project, argv, logName: `karuta-${p.project}`, script: SCRIPT });
          return { status: 200, json: { job } };
        } catch (error) {
          if (error?.status === 409) return { status: 409, json: { error: 'busy', jobId: error.jobId } };
          throw error;
        }
      }),
    },
    ...['GET', 'HEAD'].map((method) => ({
      method, pattern: new RegExp(`^/karuta/${PROJECT}/file$`, 'u'),
      handler: guard(async (req, p) => {
        const file = resolveKarutaFile(projectRoot, p.project, req.query.get('path'));
        return file ? serveFile(req, file) : { status: 404, json: { error: 'not found' } };
      }),
    })),
  ];
}
