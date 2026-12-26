// 設定（projects/<name>.json）の読み書きと検査。書き出し（index.js）と調整ページの API が使う。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { glyphs } from './align.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const FPS = 30;
export const PROJECTS = path.join(ROOT, 'scripts/tachie-short/projects');
export const STYLES = ['pink', 'hot', 'blue', 'red', 'green', 'boss', 'mincho'];
const NAME = /^[\w-]+$/;

export const workDirOf = (name) => path.join(ROOT, 'cache/tachie-short', name);

export const listProjects = (dir = PROJECTS) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

export function readProject(name, dir = PROJECTS) {
  if (!NAME.test(name ?? '')) throw Object.assign(new Error('プロジェクトの名前が不正です'), { status: 400 });
  const file = path.join(dir, `${name}.json`);
  if (!fs.existsSync(file)) throw Object.assign(new Error(`プロジェクトがありません: ${name}`), { status: 404 });
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// segments（配信の秒の [from, to]）があれば、離れた区間を順につなぐ。start と duration はそこから決まる。
export function withTiming(project) {
  if (!project.segments) return project;
  const total = project.segments.reduce((sum, [from, to]) => sum + to - from, 0);
  return { ...project, start: project.segments[0][0], duration: Math.floor(total * FPS + 1e-6) / FPS };
}

// 調整ページで変わる所だけの印。ほかで直されたら保存を断る。
const editable = ({ telops, scenes, sounds }) => ({ telops, scenes, sounds });
export const projectTag = (project) => crypto.createHash('sha256').update(JSON.stringify(editable(project))).digest('hex').slice(0, 16);

export function timingErrors(project) {
  const { telops, scenes, sounds, images, duration } = withTiming(project);
  const errors = [];
  const num = (v) => Number.isFinite(v) && v >= 0;
  telops.forEach((t, i) => {
    const at = `テロップ ${i + 1}`;
    if (!Array.isArray(t.lines) || !t.lines.length || !t.lines.every((l) => typeof l === 'string' && l && l.length <= 20)) { errors.push(`${at}: 文字がありません`); return; }
    if (!num(t.from) || !num(t.to) || t.from >= t.to || t.to > duration + 0.01) errors.push(`${at}: 時刻が不正です`);
    if (i && t.from < telops[i - 1].to - 1e-6) errors.push(`${at}: 前のテロップと重なっています`);
    if (t.style !== undefined && !STYLES.includes(t.style)) errors.push(`${at}: 色が不正です`);
    if (t.chars === undefined) {
      if (!num(t.speak)) errors.push(`${at}: speak が不正です`);
    } else if (!Array.isArray(t.chars) || t.chars.length !== glyphs(t).length
      || !t.chars.every((v, k) => num(v) && v < t.to - t.from && (!k || v >= t.chars[k - 1]))) errors.push(`${at}: 文字ごとの時刻が不正です`);
  });
  if (scenes[0]?.at !== 0) errors.push('最初の場面は 0 秒から始めてください');
  scenes.forEach((s, i) => {
    if (!Object.hasOwn(images, s.image)) errors.push(`場面 ${i + 1}: 立ち絵がありません`);
    if (!num(s.at) || s.at >= duration || (i && s.at <= scenes[i - 1].at)) errors.push(`場面 ${i + 1}: 時刻が不正です`);
  });
  sounds.forEach((s, i) => {
    if (!num(s.at) || s.at >= duration || !num(s.volume) || s.volume > 2) errors.push(`効果音 ${i + 1}: 時刻か音量が不正です`);
  });
  return errors;
}

// ページから来た telops・scenes・sounds を、知っている項目だけ取り込む。場面と効果音は数と中身を変えられない。
export function applyTiming(project, body) {
  const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!['telops', 'scenes', 'sounds'].every((k) => Array.isArray(body?.[k]) && body[k].length === project[k].length && body[k].every((v) => v && typeof v === 'object'))) fail('数が合いません。ページを読み直してください。');
  const next = {
    ...project,
    telops: project.telops.map((t, i) => {
      const { from, to, lines, style, chars } = body.telops[i];
      const merged = { ...t, from, to, lines };
      if (style !== undefined) merged.style = style;
      if (chars) {
        delete merged.speak;
        merged.chars = chars;
      } else {
        delete merged.chars;
        merged.speak = body.telops[i].speak;
      }
      return merged;
    }),
    scenes: project.scenes.map((s, i) => ({ ...s, at: body.scenes[i].at, image: body.scenes[i].image })),
    sounds: project.sounds.map((s, i) => ({ ...s, at: body.sounds[i].at, volume: body.sounds[i].volume })),
  };
  const errors = timingErrors(next);
  if (errors.length) fail(errors.join('\n'));
  return next;
}

// 1 テロップ・1 場面を 1 行にして、差分を読みやすくする。
export function formatProject(project) {
  const flat = (v) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'));
  const inline = (v) => {
    if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
    if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }`;
    return JSON.stringify(v);
  };
  const write = (v, depth) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    if (depth >= 2 && entries.every(([, x]) => flat(x))) return inline(Array.isArray(v) ? v : Object.fromEntries(entries));
    const pad = '  '.repeat(depth + 1);
    const [open, close] = Array.isArray(v) ? '[]' : '{}';
    const rows = entries.map(([k, x]) => `${pad}${Array.isArray(v) ? '' : `${JSON.stringify(k)}: `}${write(x, depth + 1)}`);
    return `${open}\n${rows.join(',\n')}\n${'  '.repeat(depth)}${close}`;
  };
  return `${write(project, 0)}\n`;
}

export function writeProject(name, project, dir = PROJECTS) {
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(`${file}.part`, formatProject(project));
  fs.renameSync(`${file}.part`, file);
}
