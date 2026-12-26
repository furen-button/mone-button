// 設定（projects/<名前>.json）の読み書きと検査。画面・API・テストから使う。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECTS = path.join(HERE, 'projects');
export const SUB_STYLES = ['', 'yell', 'big', 'full', 'small'];
export const SHOUT_KINDS = ['shake', 'face', 'red'];

export const listProjects = (dir = PROJECTS) => fs.readdirSync(dir).filter((name) => /^[\w-]+\.json$/u.test(name)).map((name) => name.slice(0, -5)).sort();
export const readProject = (name, dir = PROJECTS) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
export const projectTag = (project) => createHash('sha256').update(JSON.stringify(project)).digest('hex').slice(0, 16);

export function writeProject(name, project, dir = PROJECTS) {
  const file = path.join(dir, `${name}.json`);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(project, null, 1)}\n`);
  fs.renameSync(temporary, file);
}

const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
const num = (value, label, min = 0, max = 100000) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(`${label} の値が不正です。`);
  return Math.round(value * 1000) / 1000;
};
// 中かっこと円記号は字幕の命令になるので通さない。
const text = (value, label, empty = true) => {
  if (typeof value !== 'string' || value.length > 200 || /[{}\\\r]/u.test(value) || (!empty && !value.trim())) fail(`${label} の文字が不正です。`);
  return value;
};
const list = (value, label, max = 100) => (Array.isArray(value) && value.length <= max ? value : fail(`${label} の形が不正です。`));
const range = ([from, to], label) => {
  const pair = [num(from, label), num(to, label)];
  if (pair[1] - pair[0] < 0.05) fail(`${label} は終わりを始まりより後にしてください。`);
  return pair;
};

/** 画面から届いた場面とクリップを確かめて、保存する設定を返す。画面で直せる所だけを受け取る。 */
export function applyEdit(project, body) {
  const clips = Object.fromEntries(Object.entries(project.clips).map(([key, clip]) => {
    const next = body.clips?.[key];
    if (!next) return [key, clip];
    const merged = { ...clip };
    if (next.death !== undefined && next.death !== null) merged.death = num(next.death, `${key} の止め絵`);
    if (next.pass) merged.pass = true; else delete merged.pass;
    if (next.missY !== undefined) merged.missY = Math.round(num(next.missY, `${key} の「ミス！」の高さ`, 80, 480));
    for (const field of ['cause', 'miss']) {
      if (next[field]) merged[field] = text(next[field], `${key} の「${field === 'miss' ? 'ミス！' : '原因'}」`); else delete merged[field];
    }
    if (next.ring !== undefined) merged.ring = Math.round(num(next.ring, `${key} の輪の大きさ`, 40, 200));
    if (next.spot) {
      const [x, y] = list(next.spot, `${key} のやられた場所`, 2).map((v) => Math.round(num(v, `${key} のやられた場所`, 0, 1920)));
      if (y === undefined || y > 1080) fail(`${key} のやられた場所が画面の外です。`);
      merged.spot = [x, y];
    }
    if (next.face) {
      const [x, y, w] = list(next.face, `${key} の顔の位置`, 3).map((v) => Math.round(num(v, `${key} の顔の位置`, 0, 1920)));
      if (w < 100 || x + w > 1920 || y + w * 0.84375 > 1080) fail(`${key} の顔の位置が画面の外です。`);
      merged.face = [x, y, w];
    }
    return [key, merged];
  }));
  const clipKey = (key) => (Object.hasOwn(clips, key) ? key : fail(`素材 ${key} がありません。`));
  const bgm = (key) => (Object.hasOwn(project.bgm, key) ? key : fail('曲がありません。'));
  const speaker = (name, label) => (Object.hasOwn(project.colors, name) ? name : fail(`${label} の話している人が不正です。`));
  const ids = new Set();
  const scenes = list(body.scenes, '場面', 200).map((scene, index) => {
    const label = `場面 ${index + 1}`;
    if (!/^[\w-]{1,20}$/u.test(scene.id) || ids.has(scene.id)) fail(`${label} の id が不正です。`);
    ids.add(scene.id);
    const base = { id: scene.id, type: scene.type, bgm: bgm(scene.bgm) };
    const subs = (extra) => list(scene.subs, `${label} の字幕`).map((sub) => {
      const [from, to] = range([sub.from, sub.to], `${label} の字幕「${sub.text}」`);
      return { ...extra(sub), from, to, text: text(sub.text, `${label} の字幕`, false) };
    });
    if (scene.type === 'trio') {
      const panes = list(scene.panes, `${label} の画面`, 3).map((pane) => ({ clip: clipKey(pane.clip), start: num(pane.start, `${label} の始まり`) }));
      if (panes.length !== 3) fail(`${label} は 3 画面にしてください。`);
      if (!scene.ending) panes.forEach((pane) => {
        const { death } = clips[pane.clip];
        if (death === undefined || death - pane.start < 0.3) fail(`${label}: ${clips[pane.clip].who} の始まりが、止め絵より後ろです。`);
      });
      return {
        ...base, panes, tail: num(scene.tail, `${label} の残す秒`, 0.5, 60), caption: text(scene.caption, label),
        subs: subs((sub) => ({ pane: [0, 1, 2].includes(sub.pane) ? sub.pane : null, ...(sub.style === 'yell' && sub.pane !== null ? { style: 'yell' } : {}) })), ...(scene.ending ? { ending: true } : {}),
      };
    }
    if (scene.type === 'solo') {
      const cuts = list(scene.cuts, `${label} の範囲`).map((cut) => range(cut, `${label} の使う範囲`)).sort((a, b) => a[0] - b[0]);
      if (!cuts.length) fail(`${label} に使う範囲がありません。`);
      cuts.forEach((cut, i) => { if (i && cut[0] < cuts[i - 1][1]) fail(`${label} の使う範囲が重なっています。`); });
      return {
        ...base, clip: clipKey(scene.clip), cuts, subs: subs((sub) => ({ ...(sub.who ? { who: speaker(sub.who, label) } : {}), style: SUB_STYLES.includes(sub.style) ? sub.style : '' })),
        label: text(scene.label, label), zooms: list(scene.zooms, `${label} の寄り`).map((zoom) => range(zoom, `${label} の寄り`)), ...(scene.mood === 'fast' ? { mood: 'fast' } : {}),
        ...(scene.shouts ? { shouts: list(scene.shouts, `${label} の大声の演出`).map((item) => { const [from, to] = range([item.from, item.to], `${label} の大声の演出`); return { from, to, kind: SHOUT_KINDS.includes(item.kind) ? item.kind : fail(`${label} の大声の演出の種類が不正です。`) }; }) } : {}),
        ...(scene.replay === undefined ? {} : { replay: scene.replay === '' ? '' : clipKey(scene.replay) }),
        ...(scene.replayLabel === undefined ? {} : { replayLabel: text(scene.replayLabel, label) }),
      };
    }
    const cardText = { top: text(scene.top, label), main: text(scene.main, label, false), sub: text(scene.sub, label), duration: num(scene.duration, `${label} の長さ`, 0.8, 30) };
    if (scene.type === 'card') {
      const { look, faces } = project.scenes.find((item) => item.id === scene.id) ?? {}; // 題名の演出と顔は設定でだけ変える
      return { ...base, ...cardText, ...(scene.title ? { title: true } : {}), ...(look ? { look, faces } : {}) };
    }
    if (scene.type === 'hours') {
      const old = project.scenes.find((item) => item.id === scene.id && item.type === 'hours') ?? fail(`${label} は足せません。`);
      return { ...base, ...cardText, rows: list(scene.rows, label, 3).map((row, i) => [old.rows[i][0], text(row[1], label, false)]), back: old.back };
    }
    return fail(`${label} の種類が不正です。`);
  });
  if (!scenes.some((scene) => scene.type === 'trio')) fail('3 画面の場面を 1 つは残してください。');
  return { ...project, clips, scenes };
}
