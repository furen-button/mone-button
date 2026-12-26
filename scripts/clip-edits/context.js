// プリセットと編集ファイル（config.edits）を読む。CLI と確認ページのサーバーが共有する。
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS, deepMerge, projectRoot } from '../create-video/config.js';
import { clipSourcePathFor } from '../create-video/clip.js';
import { editErrors } from '../create-video/edits.js';
import { collectClips } from '../create-video/select.js';

const PRESET = /^config-([a-z0-9][a-z0-9-]{0,40})\.json$/u;

export function loadContext(preset) {
  const match = PRESET.exec(preset);
  if (!match) {
    throw Object.assign(new Error('プリセット名は config-*.json で指定してください。'), { status: 400 });
  }
  const file = path.join(projectRoot, 'scripts/create-video', preset);
  if (!fs.existsSync(file)) {
    throw Object.assign(new Error(`プリセットがありません: ${preset}`), { status: 404 });
  }
  const config = deepMerge(DEFAULTS, JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!config.edits) {
    throw Object.assign(new Error(`${preset} に edits（編集ファイルのパス）がありません。`), { status: 404 });
  }
  const editsFile = path.join(projectRoot, config.edits);
  const edits = fs.existsSync(editsFile) ? JSON.parse(fs.readFileSync(editsFile, 'utf8')) : {};
  return { preset, slug: match[1], config, clips: collectClips(config), edits, editsFile, cacheDir: path.join(projectRoot, 'cache/clip-edits', match[1]) };
}

export const sourceOf = (ctx, clip) => {
  const hq = clipSourcePathFor(clip, ctx.config);
  return fs.existsSync(hq) ? hq : path.join(projectRoot, 'public/videos', `${clip.base}.mp4`);
};

/** 編集ファイルを書く。クリップの順に並べ、途中で落ちても壊れないよう別名で書いてから替える。 */
export function writeEdits(ctx, edits) {
  const errors = Object.entries(edits).flatMap(([base, edit]) => (
    ctx.clips.some((clip) => clip.base === base) || Object.hasOwn(ctx.edits, base) ? editErrors(edit) : ['選択に無いクリップです'])
    .map((line) => `${base}: ${line}`));
  if (errors.length) {
    throw Object.assign(new Error(errors.join('\n')), { status: 400 });
  }
  const sorted = Object.fromEntries(Object.keys(edits).sort().map((base) => [base, edits[base]]));
  // 1 テロップ・1 加工を 1 行にして、差分を読みやすくする。
  const text = `${JSON.stringify(sorted, null, 2).replace(/\{\n\s+([^{}[\]]*?)\n\s+\}/gu, (_, body) => `{ ${body.replace(/\n\s+/gu, ' ')} }`)}\n`;
  JSON.parse(text);
  fs.writeFileSync(`${ctx.editsFile}.part`, text);
  fs.renameSync(`${ctx.editsFile}.part`, ctx.editsFile);
}
