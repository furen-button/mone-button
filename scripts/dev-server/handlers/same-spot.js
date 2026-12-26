// 3 画面同時のやられ集の調整ページ（/__cv/same-spot/<名前>/review）。中身は scripts/same-spot。
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { projectRoot } from '../../create-video/config.js';
import { HERE, PROJECTS, SUB_STYLES, applyEdit, listProjects, projectTag, readProject, writeProject } from '../../same-spot/project.js';
import { servePunchFile } from './punch.js';

const NAME = '(?<name>[\\w-]{1,40})';
const FONTS = { Main: 'GenEiGothicP-Heavy.otf', Big: 'RocknRollOne-Regular.ttf', Geki: 'TamanegiKaishoGeki-v7kai.ttf' };
const BUILD = path.join(HERE, 'build.py');
const run = promisify(execFile);
const html = (status, body) => {
  const data = Buffer.from(body);
  return { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, stream: Readable.from([data]), length: data.length };
};
const keysOf = async (name) => JSON.parse((await run('python3', [BUILD, name, '--keys'], { cwd: projectRoot, maxBuffer: 1 << 24 })).stdout);

export function createSameSpotRoutes({ projects = PROJECTS, keys = keysOf } = {}) {
  let job = null; // 描くのは 1 度に 1 つ（場面の描画だけで CPU を使い切るため）
  const find = (name) => (listProjects(projects).includes(name) ? readProject(name, projects) : null);
  const missing = { status: 404, json: { error: '設定がありません。' } };
  const media = (method) => [
    ['proxy/(?<file>[\\w-]+\\.mp4)', (project, file) => [path.join(projectRoot, project.work, 'proxy', file), 'video/mp4']],
    ['peaks/(?<file>[\\w-]+\\.json)', (project, file) => [path.join(projectRoot, project.work, 'proxy', file), 'application/json']],
    ['scene/(?<file>s-[0-9a-f]{12}\\.mp4)', (project, file) => [path.join(projectRoot, project.work, 'work', file), 'video/mp4']],
    ['title/(?<file>(?:p[0-2]|mono)\\.png)', (project, file) => [path.join(projectRoot, project.work, 'work', `title-${file}`), 'image/png']],
    ['(?<file>output\\.mp4)', (project) => [path.join(projectRoot, project.output), 'video/mp4']],
  ].map(([pattern, locate]) => ({
    method, pattern: new RegExp(`^/same-spot/${NAME}/${pattern}$`, 'u'),
    handler: async (req, { name, file }) => { const project = find(name); return project ? servePunchFile(req, ...locate(project, file)) : missing; },
  }));
  return [
    { method: 'GET', pattern: /^\/same-spot\/projects$/u, handler: async () => ({ status: 200, json: { projects: listProjects(projects) } }) },
    { method: 'GET', pattern: /^\/same-spot\/client\.js$/u, handler: async (req) => servePunchFile(req, path.join(HERE, 'client.js'), 'text/javascript; charset=utf-8') },
    { method: 'GET', pattern: /^\/same-spot\/font\/(?<font>Main|Big|Geki)$/u, handler: async (req, { font }) => servePunchFile(req, path.join(projectRoot, 'assets/create-video/fonts', FONTS[font]), 'font/ttf') },
    { method: 'GET', pattern: new RegExp(`^/same-spot/${NAME}/review$`, 'u'),
      handler: async (req, { name }) => {
        const project = find(name);
        if (!project) return missing;
        const lost = Object.keys(project.clips).filter((key) => !fs.existsSync(path.join(projectRoot, project.work, 'proxy', `${key}.json`)));
        if (lost.length) return html(409, `<!doctype html><meta charset="utf-8"><p>軽い映像がまだ無い素材があります（${lost.join('・')}）。次を実行してから読み直してください。</p><pre>npm run sameSpot -- ${name} --prepare</pre>`);
        const base = /^output\/([\w-]+)\.mp4$/u.exec(project.output)?.[1];
        const thumb = base ? `/mone-button/thumb.html?base=${base}` : null;
        const model = JSON.stringify({ name, project, thumb, tag: projectTag(project), styles: SUB_STYLES, state: await keys(name) }).replaceAll('<', '\\u003c');
        return html(200, `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>調整: ${name}</title>
<style>${Object.keys(FONTS).map((font) => `@font-face{font-family:${font};src:url("/__cv/same-spot/font/${font}")}`).join('')}</style></head><body>
<script>window.MODEL = ${model};</script><script type="module" src="/__cv/same-spot/client.js"></script></body></html>`);
      } },
    ...media('GET'), ...media('HEAD'),
    { method: 'GET', pattern: new RegExp(`^/same-spot/${NAME}/state$`, 'u'),
      handler: async (req, { name }) => (find(name) ? { status: 200, json: { ...await keys(name), job: job && { ...job, child: undefined } } } : missing) },
    { method: 'POST', pattern: new RegExp(`^/same-spot/${NAME}/save$`, 'u'),
      handler: async (req, { name }) => {
        const project = find(name);
        if (!project) return missing;
        // ページを開いた後に AI や別のタブが直していたら上書きしない。
        if (req.body?.tag !== projectTag(project)) return { status: 409, json: { error: 'ほかで設定が変わっています。ページを読み直してください。' } };
        if (job?.running) return { status: 409, json: { error: '書き出し中です。終わってから保存してください。' } };
        const next = applyEdit(project, req.body);
        writeProject(name, next, projects);
        return { status: 200, json: { ok: true, tag: projectTag(next), state: await keys(name) } };
      } },
    // body.scene があればその場面だけ、無ければ全部を書き出す。進み具合は /state で見る。
    { method: 'POST', pattern: new RegExp(`^/same-spot/${NAME}/render$`, 'u'),
      handler: async (req, { name }) => {
        const project = find(name);
        if (!project) return missing;
        if (job?.running) return { status: 409, json: { error: 'ほかの書き出しが動いています。' } };
        const scene = req.body?.scene;
        if (scene !== undefined && !(Number.isInteger(scene) && scene >= 0 && scene < project.scenes.length)) return { status: 400, json: { error: '場面の番号が不正です。' } };
        const child = spawn('python3', [BUILD, name, ...(scene === undefined ? [] : ['--scene', String(scene)])], { cwd: projectRoot, stdio: ['ignore', 'pipe', 'pipe'] });
        const current = { name, scene: scene ?? null, running: true, log: '', error: null };
        job = current;
        const add = (chunk) => { current.log = (current.log + chunk).slice(-4000); };
        child.stdout.on('data', add); child.stderr.on('data', add);
        child.on('error', (error) => { current.running = false; current.error = error.message; });
        child.on('close', (code) => { current.running = false; if (code) current.error = current.log.trim().split('\n').at(-1) || '書き出しに失敗しました。'; });
        return { status: 202, json: { ok: true } };
      } },
  ];
}
