// クリップごとの編集（追加のテロップ・演出・映像の加工・効果音）の道具。説明は CLAUDE.md。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, projectRoot } from '../create-video/config.js';
import { ensureCascade } from '../create-video/effects.js';
import { loadContext, sourceOf } from './context.js';
import { previewPath, renderPreview } from './render.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function whisperPython() {
  const bin = execFileSync('which', ['whisper'], { encoding: 'utf8' }).trim();
  return fs.readFileSync(fs.realpathSync(bin), 'utf8').split('\n')[0].replace(/^#!/u, '').trim();
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  const ctx = loadContext(path.basename(String(opts.config ?? '')));
  const only = opts.only ? new Set(String(opts.only).split(',')) : null;
  const clips = ctx.clips.filter((clip) => !only || only.has(clip.base));
  if (only && clips.length !== only.size) {
    throw new Error('--only に選択対象外の base が含まれています。');
  }
  if (command === 'transcribe') {
    const files = clips.map((clip) => path.join(projectRoot, 'public/videos', `${clip.base}.mp4`));
    execFileSync(whisperPython(), [path.join(here, 'transcribe.py'), '--out', path.join(ctx.cacheDir, 'transcript'),
      ...(opts.model ? ['--model', String(opts.model)] : []), ...files], { stdio: 'inherit' });
  } else if (command === 'faces') {
    fs.mkdirSync(ctx.cacheDir, { recursive: true });
    execFileSync('python3', [path.join(here, 'faces.py'), '--cascade', await ensureCascade(null),
      '--out', path.join(ctx.cacheDir, 'faces.json'), ...ctx.clips.map((clip) => sourceOf(ctx, clip))], { stdio: 'inherit' });
  } else if (command === 'render') {
    // --part 1/3 で分けて並列に回せる。
    const [part, parts] = String(opts.part ?? '1/1').split('/').map(Number);
    const mine = clips.filter((clip, i) => i % parts === part - 1);
    let failed = 0;
    for (const [i, clip] of mine.entries()) {
      const had = fs.existsSync(previewPath(ctx, clip));
      try {
        await renderPreview(ctx, clip);
        console.log(`[${i + 1}/${mine.length}] ${had ? '済み' : '描画'}: ${clip.base}`);
      } catch (error) {
        failed += 1;
        console.error(`[${i + 1}/${mine.length}] 失敗: ${clip.base}: ${error.message}`);
      }
    }
    process.exitCode = failed ? 1 : 0;
  } else {
    throw new Error('使い方: npm run clipEdits -- <transcribe|faces|render> --config config-<slug>.json [--only <base,...>] [--part 1/3]');
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
