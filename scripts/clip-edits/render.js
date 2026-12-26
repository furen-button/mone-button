// 確認用に、編集を当てたクリップを 1 本ずつ描く。設定（プリセット＋編集）と元が同じなら描き直さない。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { renderClip } from '../create-video/clip.js';
import { outputSize, projectRoot } from '../create-video/config.js';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';

// 描き方のコードを変えたら上げる。
const VERSION = 1;

export function previewPath(ctx, clip) {
  const edit = ctx.edits[clip.base] ?? null;
  const { data } = clip;
  const key = crypto.createHash('sha256').update(JSON.stringify([VERSION, edit, ctx.config.telops, ctx.config.effects,
    data.serif, data.serifTiming, data.trimming])).digest('hex').slice(0, 12);
  return path.join(projectRoot, 'cache/clip-edits', ctx.slug, 'preview', `${clip.base}.${key}.mp4`);
}

export async function renderPreview(ctx, clip, { log = () => {} } = {}) {
  const out = previewPath(ctx, clip);
  if (fs.existsSync(out)) {
    return out;
  }
  const dir = path.dirname(out);
  fs.mkdirSync(dir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(dir, '.work-'));
  try {
    const index = ctx.clips.indexOf(clip);
    // つなぎ目（whip）は付けない。それ以外は本番と同じ描き方。
    const size = outputSize(ctx.config);
    const result = await renderClip({ tools: resolveFfmpeg(), clip, index, total: ctx.clips.length, config: ctx.config, workDir, size });
    if (!result) {
      throw new Error(`${clip.base} の元の映像がありません。`);
    }
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${clip.base}.`)) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
    fs.renameSync(result.path, out);
    log(`描画: ${clip.base}`);
    return out;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
