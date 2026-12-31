import fs from 'node:fs';
import path from 'node:path';

import { readAllClips } from '../../create-video/select.js';
import { CARD_H, CARD_MARGIN, CARD_W, FACE_H, FACE_W, FONT_FILES, H, SUB_H, SUB_W, SUB_Y, W, kanaOf, speakerColor } from '../../karuta-video/cards.js';
import { previewPath, previewStart, rangeWindow, readCandidates, saveCandidate } from '../../karuta-video/candidates.js';
import { FADE_SEC, KANA_SEC, cardName, cardSpecHash, layoutFor, planCards, sourceCache, speakerIconFile } from '../../karuta-video/index.js';
import { parseRange } from './files.js';

// もねちかるた（karuta-video）の確認・編集ページ（karuta.html）の API。
// - GET  /karuta/projects                 プロジェクトの一覧
// - GET  /karuta/<project>                 札の一覧（設定・作った動画の状態・場面）と未決定の句
// - POST /karuta/<project>/cards/<i>       札 i（project.cards の添字）の設定を置き換えて保存する
// - POST /karuta/<project>/style           全部の札に効く設定（フォント・話者の色）を保存する
// - POST /karuta/<project>/window          切り抜く範囲を直すための前後の映像を取る（あれば取り直さない）
// - POST /karuta/<project>/render          karutaVideo を JobManager で走らせる（only = 仮名の配列。無ければ全体）
// - GET  /karuta/<project>/candidates     札の案の一覧（確認用の動画の有無つき）
// - POST /karuta/<project>/candidates/<id> 案の選択・回・句・メモ・使う範囲を保存する
// - GET  /karuta/<project>/file?path=      作った動画・コマ・読み札の PNG・高画質キャッシュを配る（Range 対応）

const PROJECT = '(?<project>[a-zA-Z0-9_-]+)';
const SCRIPT = 'scripts/karuta-video/index.js';
const TYPES = { '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg' };
// 1 札の設定で受け付ける項目（それ以外は捨てずにエラーにする）
const CARD_KEYS = new Set(['$comment', 'phrase', 'yomi', 'kana', 'clip', 'source', 'at', 'side', 'card', 'sub', 'subtitles', 'subtitle', 'textSize', 'reading', 'boost', 'zoom', 'picture']);
const FONT_FILE = /^[\w.-]+\.(?:ttf|otf)$/u;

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

function checkSource(s) {
  if (typeof s.videoId !== 'string' || !/^[\w-]{11}$/u.test(s.videoId)) throw bad('source.videoId が不正');
  num(s.start, 'source.start', { min: 0 });
  num(s.end, 'source.end', { min: 0 });
  if (s.end <= s.start || s.end - s.start > 120) throw bad('source の範囲がおかしい（0〜120 秒）');
}

// 札 1 枚の設定を確かめる（書けないものを保存しない）。
export function validateCard(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) throw bad('札はオブジェクトで送る');
  for (const key of Object.keys(card)) if (!CARD_KEYS.has(key)) throw bad(`知らない項目: ${key}`);
  if (typeof card.phrase !== 'string' || !card.phrase.trim()) throw bad('phrase（句）が必要です');
  if (card.yomi !== undefined && typeof card.yomi !== 'string') throw bad('yomi は文字');
  if (!card.clip && !card.source) throw bad('clip か source が必要です');
  if (card.source) checkSource(card.source);
  num(card.at, 'at', { min: 0, max: 600, optional: true });
  if (card.side !== undefined && !['left', 'center', 'right'].includes(card.side)) throw bad('side は left / center / right');
  num(card.textSize, 'textSize', { min: 30, max: 300, optional: true });
  if (card.card !== undefined) {
    num(card.card.x, 'card.x', { min: -CARD_W, max: W, optional: true });
    num(card.card.y, 'card.y', { min: -CARD_H, max: H, optional: true });
    num(card.card.scale, 'card.scale', { min: 0.3, max: 1.5, optional: true });
  }
  if (card.sub !== undefined) {
    num(card.sub.x, 'sub.x', { min: -SUB_W, max: W, optional: true });
    num(card.sub.y, 'sub.y', { min: -SUB_H, max: H, optional: true });
  }
  if (card.boost !== undefined) {
    if (!Array.isArray(card.boost)) throw bad('boost は配列');
    for (const row of card.boost) {
      if (!Array.isArray(row) || row.length !== 3) throw bad('boost の行は [開始, 終わり, dB]');
      num(row[0], 'boost の開始', { min: 0 });
      num(row[1], 'boost の終わり', { min: row[0] });
      num(row[2], 'boost の dB', { min: -30, max: 30 });
    }
  }
  if (card.zoom !== undefined) {
    num(card.zoom?.from, 'zoom.from', { min: 0, max: 600 });
    num(card.zoom.x, 'zoom.x', { min: 0, max: W });
    num(card.zoom.y, 'zoom.y', { min: 0, max: H });
    num(card.zoom.scale, 'zoom.scale', { min: 1, max: 4 });
  }
  if (card.picture !== undefined) {
    const { videoId, at, crop, x, y, w, from, to } = card.picture || {};
    if (!/^[\w-]{11}$/u.test(videoId || '')) throw bad('picture.videoId が不正');
    num(at, 'picture.at', { min: 0 });
    for (const key of ['x', 'y', 'w', 'h']) num(crop?.[key], `picture.crop.${key}`, { min: 0, max: W });
    num(x, 'picture.x', { min: 0, max: W });
    num(y, 'picture.y', { min: 0, max: H });
    num(w, 'picture.w', { min: 20, max: W });
    num(from, 'picture.from', { min: 0, max: 600, optional: true });
    num(to, 'picture.to', { min: 0, max: 600, optional: true });
  }
  if (card.reading !== undefined) {
    const { from, title, avatar } = card.reading || {};
    num(from, 'reading.from', { min: 0, max: 600 });
    if (title !== undefined && typeof title !== 'string') throw bad('reading.title は文字');
    num(avatar?.x, 'reading.avatar.x', { min: 0, max: W });
    num(avatar?.y, 'reading.avatar.y', { min: 0, max: H });
    num(avatar?.w, 'reading.avatar.w', { min: 100, max: W - avatar.x });
    num(avatar?.h, 'reading.avatar.h', { min: 100, max: H - avatar.y });
  }
  if (card.subtitles !== undefined) {
    if (!Array.isArray(card.subtitles)) throw bad('subtitles は配列');
    for (const row of card.subtitles) {
      if (!Array.isArray(row) || row.length < 3 || row.length > 4) throw bad('subtitles の行は [開始, 終わり, 文字, 設定?]');
      num(row[0], 'subtitles の開始', { min: 0 });
      num(row[1], 'subtitles の終わり', { min: 0, optional: true });
      if (typeof row[2] !== 'string') throw bad('subtitles の文字');
      if (row.length === 4) {
        const o = row[3];
        if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some((k) => !['kind', 'speaker', 'icon', 'x', 'y'].includes(k))) throw bad('subtitles の設定は { kind, speaker, icon, x, y }');
        if (o.icon !== undefined && o.icon !== true) throw bad('icon は true だけ');
        num(o.x, 'subtitles の x', { min: -SUB_W, max: W, optional: true });
        num(o.y, 'subtitles の y', { min: -SUB_H, max: H, optional: true });
        if (o.kind !== undefined && o.kind !== 'comment') throw bad('kind は comment だけ');
        if (o.speaker !== undefined && typeof o.speaker !== 'string') throw bad('speaker は文字');
      }
    }
  }
}

// 句ごとに作った動画の記録（output/karuta/<project>/<NN>-<仮名>.json）
function renderedInfo(projectRoot, name, cardFile, spec, project) {
  const dir = path.join(karutaDirs(projectRoot).output, name);
  const json = path.join(dir, `${cardFile}.json`);
  if (!fs.existsSync(json)) return null;
  const info = readJson(json);
  const rel = (f) => path.relative(projectRoot, path.join(dir, f));
  return {
    ...info,
    mp4: fs.existsSync(path.join(dir, `${cardFile}.mp4`)) ? rel(`${cardFile}.mp4`) : null,
    png: fs.existsSync(path.join(dir, `${cardFile}.png`)) ? rel(`${cardFile}.png`) : null,
    stale: info.spec !== cardSpecHash(spec, project),
  };
}

// 場面の高画質キャッシュ（あれば。編集の画面で元の映像として流す）と、その先頭が配信の何秒か
function cacheOf(projectRoot, scene) {
  if (scene.kind === 'source') {
    const { file, range } = sourceCache(scene, karutaDirs(projectRoot).hq);
    return range ? { cache: path.relative(projectRoot, file), cacheStart: range.start } : { cache: null, cacheStart: null };
  }
  const file = path.join(karutaDirs(projectRoot).hq, scene.videoId, `${scene.base}.mp4`);
  return fs.existsSync(file) ? { cache: path.relative(projectRoot, file), cacheStart: scene.startTime } : { cache: null, cacheStart: null };
}

const fontDir = (projectRoot) => path.join(projectRoot, 'assets/create-video/fonts');
const listFonts = (projectRoot) => (fs.existsSync(fontDir(projectRoot)) ? fs.readdirSync(fontDir(projectRoot)).filter((f) => FONT_FILE.test(f)).sort() : []);

// 全部の札に効く設定（フォント・話者の色）を保存する。使っている話者は消せない。
export function saveStyle(projectRoot, name, { fonts, speakers } = {}) {
  const file = projectPath(projectRoot, name);
  const project = readJson(file);
  if (fonts !== undefined) {
    if (!fonts || typeof fonts !== 'object' || Array.isArray(fonts)) throw bad('fonts はオブジェクト');
    const known = listFonts(projectRoot);
    for (const [k, v] of Object.entries(fonts)) if (!['brush', 'pop'].includes(k) || !known.includes(v)) throw bad(`フォントが無い: ${k} ${v}`);
    project.assets = { ...project.assets, fonts };
  }
  if (speakers !== undefined) {
    if (!speakers || typeof speakers !== 'object' || Array.isArray(speakers)) throw bad('speakers はオブジェクト');
    for (const [k, v] of Object.entries(speakers)) if (!k.trim() || !/^#[0-9a-f]{6}$/iu.test(v)) throw bad(`話者の名前か色（#RRGGBB）が不正: ${k} ${v}`);
    project.speakers = speakers;
  }
  checkSpeakers(project, projectRoot);
  writeProject(file, project);
}

function checkSpeakers(project, projectRoot) {
  for (const c of project.cards) {
    for (const row of c.subtitles || []) {
      try {
        speakerColor(row[3]?.speaker, project.speakers);
        if (row[3]?.icon) speakerIconFile(row[3].speaker, project, projectRoot);
      } catch (error) {
        throw bad(`${c.phrase}: ${error.message}`);
      }
    }
  }
}

function writeProject(file, project) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(project, null, 2)}\n`);
  fs.renameSync(tmp, file);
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
        title: p.clip.title, uploadDate: p.clip.uploadDate, ...cacheOf(projectRoot, p.clip),
      } : null,
      rendered: renderedInfo(projectRoot, name, fileName, spec, project),
    };
  });
  const out = path.join(projectRoot, project.output || `output/karuta/${name}.mp4`);
  return {
    name,
    project: { output: project.output, opening: project.opening, assets: project.assets, upload: project.upload },
    speakers: project.speakers || {},
    speakerIcons: project.speakerIcons || {},
    fonts: { list: listFonts(projectRoot), brush: project.assets?.fonts?.brush || FONT_FILES.brush, pop: project.assets?.fonts?.pop || FONT_FILES.pop },
    cards,
    pending: project.pending || [],
    planError,
    full: fs.existsSync(out) ? { mp4: path.relative(projectRoot, out), mtime: fs.statSync(out).mtimeMs } : null,
    constants: { W, H, CARD_W, CARD_H, CARD_MARGIN, SUB_W, SUB_H, SUB_Y, FACE_W, FACE_H, KANA_SEC, FADE_SEC },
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
  checkSpeakers(project, projectRoot);
  writeProject(file, project);
}

// 配ってよいファイル: 句ごとの出力・全体の mp4・読み札/字幕の PNG・高画質キャッシュ。
export function resolveKarutaFile(projectRoot, name, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  const abs = path.resolve(projectRoot, rel);
  const dirs = karutaDirs(projectRoot);
  const allowed = [path.join(dirs.output, name), path.join(dirs.cache, name), dirs.hq, path.join(projectRoot, 'assets/create-video/icons/speakers')];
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

// 札の案。クリップの無い案には、確認用の動画（あれば）と、その先頭が配信の何秒かを付ける。
export function candidateView(projectRoot, name, c) {
  if (c.clip) return { ...c, preview: null };
  const file = previewPath(projectRoot, name, c);
  return { ...c, preview: { path: fs.existsSync(file) ? path.relative(projectRoot, file) : null, start: previewStart(c) } };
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
      method: 'POST', pattern: new RegExp(`^/karuta/${PROJECT}/style$`, 'u'),
      handler: guard(async (req, p) => {
        saveStyle(projectRoot, p.project, req.body);
        return { status: 200, json: karutaState(projectRoot, p.project) };
      }),
    },
    {
      method: 'POST', pattern: new RegExp(`^/karuta/${PROJECT}/window$`, 'u'),
      handler: guard(async (req, p) => {
        projectPath(projectRoot, p.project);
        const { videoId, start, end } = req.body || {};
        checkSource({ videoId, start, end });
        return { status: 200, json: await rangeWindow(projectRoot, p.project, { videoId, start, end }) };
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
    {
      method: 'GET', pattern: new RegExp(`^/karuta/${PROJECT}/candidates$`, 'u'),
      handler: guard(async (req, p) => {
        projectPath(projectRoot, p.project);
        const { candidates } = readCandidates(projectRoot, p.project);
        return { status: 200, json: { candidates: candidates.map((c) => candidateView(projectRoot, p.project, c)) } };
      }),
    },
    {
      method: 'POST', pattern: new RegExp(`^/karuta/${PROJECT}/candidates/(?<id>[\\w-]+)$`, 'u'),
      handler: guard(async (req, p) => {
        projectPath(projectRoot, p.project);
        return { status: 200, json: candidateView(projectRoot, p.project, saveCandidate(projectRoot, p.project, p.id, req.body)) };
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
