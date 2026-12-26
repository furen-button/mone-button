// クリップごとの編集の確認ページ（/__cv/edits/<プリセット>/review）。中身は scripts/clip-edits。
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { projectRoot } from '../../create-video/config.js';
import { SE_DIR } from '../../create-video/edits.js';
import { loadContext, sourceOf, writeEdits } from '../../clip-edits/context.js';
import { buildPage, editTag, listSes, pageModel } from '../../clip-edits/page.js';
import { previewPath } from '../../clip-edits/render.js';
import { servePunchFile } from './punch.js';

const run = promisify(execFile);
const PRESET = '(?<preset>config-[a-z0-9][a-z0-9-]{0,40}\\.json)';
const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '../../clip-edits/index.js');
const notFound = (error) => ({ status: 404, json: { error } });

// 描画は CPU を使い切るので 1 本ずつ。別プロセスにして、その間もページを返せるようにする。
let queue = Promise.resolve();
const renderInOrder = (preset, base) => {
  const job = queue.then(() => run(process.execPath, [cli, 'render', '--config', preset, `--only=${base}`], { cwd: projectRoot, maxBuffer: 64 * 1024 * 1024, timeout: 600000 }));
  queue = job.catch(() => {});
  return job;
};

export function createEditsRoutes({ load = loadContext, render = renderInOrder } = {}) {
  const find = (ctx, base) => ctx.clips.find((clip) => clip.base === base) ?? null;
  const previewName = (ctx, clip) => {
    const file = previewPath(ctx, clip);
    return fs.existsSync(file) ? path.basename(file) : null;
  };
  return [
    {
      method: 'GET', pattern: /^\/edits\/presets$/u,
      handler: async () => {
        const dir = path.join(projectRoot, 'scripts/create-video');
        const presets = fs.readdirSync(dir).filter((name) => /^config-[a-z0-9-]+\.json$/u.test(name))
          .filter((name) => { try { return Boolean(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).edits); } catch { return false; } });
        return { status: 200, json: { presets } };
      },
    },
    { method: 'GET', pattern: /^\/edits\/client\.js$/u,
      handler: async (req) => servePunchFile(req, path.join(here, '../../clip-edits/client.js'), 'text/javascript; charset=utf-8') },
    {
      method: 'GET', pattern: new RegExp(`^/edits/${PRESET}/review$`, 'u'),
      handler: async (req, { preset }) => {
        const body = Buffer.from(buildPage(pageModel(load(preset))));
        return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, stream: Readable.from([body]), length: body.length };
      },
    },
    ...['GET', 'HEAD'].flatMap((method) => [
      { method, pattern: new RegExp(`^/edits/${PRESET}/source/(?<base>[\\w-]+)\\.mp4$`, 'u'),
        handler: async (req, { preset, base }) => {
          const ctx = load(preset);
          const clip = find(ctx, base);
          return clip ? servePunchFile(req, sourceOf(ctx, clip), 'video/mp4') : notFound('選択に無いクリップです。');
        } },
      { method, pattern: new RegExp(`^/edits/${PRESET}/preview/(?<file>[\\w-]+\\.[0-9a-f]{12}\\.mp4)$`, 'u'),
        handler: async (req, { preset, file }) => servePunchFile(req, path.join(load(preset).cacheDir, 'preview', file), 'video/mp4') },
      { method, pattern: /^\/edits\/se\/(?<file>[^/]+)$/u,
        handler: async (req, { file }) => {
          const name = decodeURIComponent(file);
          return listSes().includes(name) ? servePunchFile(req, path.join(projectRoot, SE_DIR, name), 'audio/mpeg') : notFound('効果音がありません。');
        } },
    ]),
    {
      method: 'POST', pattern: new RegExp(`^/edits/${PRESET}/save$`, 'u'),
      handler: async (req, { preset }) => {
        const ctx = load(preset);
        const clip = find(ctx, req.body?.base);
        if (!clip) {
          return notFound('選択に無いクリップです。');
        }
        // ページを開いた後に AI や別のタブが直していたら上書きしない。
        if (req.body.tag !== editTag(ctx.edits[clip.base])) {
          return { status: 409, json: { error: 'ほかで編集が変わっています。ページを読み直してください。' } };
        }
        ctx.edits = { ...ctx.edits, [clip.base]: req.body.edit };
        writeEdits(ctx, ctx.edits);
        const saved = load(preset);
        return { status: 200, json: { ok: true, tag: editTag(saved.edits[clip.base]), preview: previewName(saved, clip) } };
      },
    },
    {
      method: 'POST', pattern: new RegExp(`^/edits/${PRESET}/render$`, 'u'),
      handler: async (req, { preset }) => {
        const clip = find(load(preset), req.body?.base);
        if (!clip) {
          return notFound('選択に無いクリップです。');
        }
        try {
          await render(preset, clip.base);
        } catch (error) {
          const line = String(error.stderr ?? error.message).split('\n').findLast((text) => text.includes('失敗')) ?? '描画に失敗しました。';
          return { status: 500, json: { error: line } };
        }
        return { status: 200, json: { ok: true, preview: previewName(load(preset), clip) } };
      },
    },
  ];
}
