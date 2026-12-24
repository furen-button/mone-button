// 立ち絵の縦 Shorts の調整ページ（/__cv/tachie/<プロジェクト>/review）。中身は scripts/tachie-short。
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { projectRoot } from '../../create-video/config.js';
import { FONTS, reviewKey } from '../../tachie-short/index.js';
import { buildReviewPage } from '../../tachie-short/review-page.js';
import { PROJECTS, STYLES, applyTiming, listProjects, projectTag, readProject, withTiming, workDirOf, writeProject } from '../../tachie-short/project.js';
import { servePunchFile } from './punch.js';

const NAME = '(?<name>[\\w-]{1,60})';
const MODULES = { 'client.js': 'client.js', 'page.js': 'page.js', 'align.js': 'align.js' };
const dirOf = (file) => path.join(projectRoot, 'scripts/tachie-short', file);
const page = (status, text) => {
  const body = Buffer.from(text);
  return { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, stream: Readable.from([body]), length: body.length };
};

export function createTachieRoutes({ projects = PROJECTS, workDir = workDirOf } = {}) {
  const reviewDir = (name) => path.join(workDir(name), 'review');
  const prepared = (name, project) => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(reviewDir(name), 'review.json'), 'utf8'));
      return data.key === reviewKey(withTiming(project)) ? data : null;
    } catch {
      return null;
    }
  };
  return [
    { method: 'GET', pattern: /^\/tachie\/projects$/u, handler: async () => ({ status: 200, json: { projects: listProjects(projects).filter((name) => prepared(name, readProject(name, projects))) } }) },
    { method: 'GET', pattern: /^\/tachie\/(?<file>[a-z]+\.js)$/u,
      handler: async (req, { file }) => servePunchFile(req, Object.hasOwn(MODULES, file) ? dirOf(MODULES[file]) : null, 'text/javascript; charset=utf-8') },
    { method: 'GET', pattern: /^\/tachie\/font\/(?<font>Telop|Mincho)$/u, handler: async (req, { font }) => servePunchFile(req, path.join(projectRoot, FONTS[font]), 'font/otf') },
    { method: 'GET', pattern: new RegExp(`^/tachie/${NAME}/review$`, 'u'),
      handler: async (req, { name }) => {
        const project = readProject(name, projects);
        const data = prepared(name, project);
        if (!data) {
          return page(409, `<!doctype html><meta charset="utf-8"><p>調整ページの素材がまだ無いか、つなぐ区間が変わっています。次を実行してから読み直してください。</p><pre>npm run tachieShort -- --project ${name} --review</pre>`);
        }
        return page(200, buildReviewPage({ name, project: withTiming(project), tag: projectTag(project), styles: STYLES, masterDb: data.masterDb, words: data.words ?? [] }));
      } },
    { method: 'GET', pattern: new RegExp(`^/tachie/${NAME}/voice\\.wav$`, 'u'), handler: async (req, { name }) => servePunchFile(req, path.join(reviewDir(name), 'voice.wav'), 'audio/wav') },
    { method: 'GET', pattern: new RegExp(`^/tachie/${NAME}/image/(?<key>[\\w-]+)\\.png$`, 'u'),
      handler: async (req, { name, key }) => servePunchFile(req, path.join(reviewDir(name), `${key}.png`), 'image/png') },
    { method: 'GET', pattern: new RegExp(`^/tachie/${NAME}/item/(?<key>[\\w-]+)\\.png$`, 'u'),
      handler: async (req, { name, key }) => {
        const items = readProject(name, projects).items ?? {};
        return servePunchFile(req, Object.hasOwn(items, key) ? path.join(projectRoot, items[key]) : null, 'image/png');
      } },
    { method: 'GET', pattern: new RegExp(`^/tachie/${NAME}/sound/(?<index>\\d{1,3})$`, 'u'),
      handler: async (req, { name, index }) => {
        const file = readProject(name, projects).sounds[Number(index)]?.file;
        return servePunchFile(req, file ? path.join(projectRoot, file) : null, 'audio/mpeg');
      } },
    { method: 'POST', pattern: new RegExp(`^/tachie/${NAME}/save$`, 'u'),
      handler: async (req, { name }) => {
        const project = readProject(name, projects);
        // ページを開いた後に AI や別のタブが直していたら上書きしない。
        if (req.body?.tag !== projectTag(project)) return { status: 409, json: { error: 'ほかで設定が変わっています。ページを読み直してください。' } };
        const next = applyTiming(project, req.body);
        writeProject(name, next, projects);
        return { status: 200, json: { ok: true, tag: projectTag(next) } };
      } },
  ];
}
