// 補正済みの映像のキャッシュ（effects.enhance.cache、既定 true）。
//
// 描画の約 9 割は Anime4K の復元（libplacebo）で、テロップ・つなぎ目・音声は軽い（4.7 秒のクリップで補正あり 6.7 秒、無し 0.7 秒）。
// そこで普通の流れの基本フィルタ列（scale → pad → setsar → fps → Anime4K の復元、clip.js の baseChain）を通した映像を
// クリップごとに cache/createVideo/enhanced/<元のフォルダ名>/<元の名前>-<鍵>.mp4 に残し、描き直しではそれを入力にして
// 基本フィルタ列を setsar=1 に置き換える。テロップ・進行表示・つなぎ目・音声のグラフは鍵に入れないので、それらを変えても使い回せる。
//
// 鍵は 元のファイル（パス・大きさ・更新時刻）・基本フィルタ列・シェーダの中身・ffmpeg・エンコード設定・VERSION から作る。
// 範囲を変えると高画質キャッシュの名前が変わるので、そのクリップだけ作り直す。同じ元の名前の古い鍵のファイルは作るときに消す。
// 画質: crf 12 の中間を経るが、最後の crf 23 に対して差は見分けられない（docs/tasks/12-19-enhance-cache.md）。
// 対象外: camera・reframe（前景の切り出しが先）・Real-ESRGAN・補正が効かないクリップ。zoom の切り出し後の CNN 拡大は毎回掛かる。

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { cacheRoot } from './assets.js';

const VERSION = 1;
export const ENHANCE_CACHE_DIR = path.join(cacheRoot, 'enhanced');
const INTERMEDIATE_ARGS = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '12'];
const shaderHashes = new Map();

/** この描画の計画で、補正済みの映像を使えるか。使えないときは理由（ログ用）を返す。 */
export function enhanceCacheSkipReason(plan, config) {
  if (config.effects?.enhance?.cache === false) {
    return 'disabled';
  }
  if (!plan.enhance?.applied || !plan.enhance.restorePreset || plan.enhance.backend === 'realesrgan') {
    return 'no-restore';
  }
  if (!plan.baseChain) {
    return 'not-plain';
  }
  const text = plan.graph.complex ?? plan.graph.vf;
  if (!text || countOccurrences(text, plan.baseChain) !== 1) {
    return 'chain-mismatch';
  }
  return null;
}

/** 補正済みの映像の鍵（16 桁）。 */
export function enhanceCacheKey({ source, chain, shader, ffmpeg, fps }) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify({ v: VERSION, source, chain, shader, ffmpeg, fps, args: INTERMEDIATE_ARGS }));
  return h.digest('hex').slice(0, 16);
}

/** 補正済みの映像を入力にするグラフ（基本フィルタ列を setsar=1 に置き換える。ほかの入力・音声はそのまま）。 */
export function replaceBaseChain(graph, chain) {
  const swap = (text) => text.replace(chain, 'setsar=1');
  return graph.complex ? { ...graph, complex: swap(graph.complex) } : { ...graph, vf: swap(graph.vf) };
}

export function enhanceCachePath(sourceMp4, key, dir = ENHANCE_CACHE_DIR) {
  const folder = path.basename(path.dirname(sourceMp4));
  return path.join(dir, folder, `${path.basename(sourceMp4, path.extname(sourceMp4))}-${key}.mp4`);
}

/**
 * 計画に補正済みの映像を当てる。使えなければ null（ふだんどおり元のファイルから描く）。
 * 戻り値: { input, graph, describe: { path, hit, ms } }。初回はここで補正済みの映像を作る。
 */
export function useEnhanceCache({ tools, plan, sourceMp4, config, size, log = console.log, dir = ENHANCE_CACHE_DIR, run = execFileSync }) {
  if (enhanceCacheSkipReason(plan, config)) {
    return null;
  }
  const stat = fs.statSync(sourceMp4);
  const key = enhanceCacheKey({
    source: { path: path.resolve(sourceMp4), size: stat.size, mtimeMs: Math.round(stat.mtimeMs) },
    chain: plan.baseChain,
    shader: shaderHash(plan.enhance.restorePreset),
    ffmpeg: tools.ffmpeg,
    fps: size.fps,
  });
  const file = enhanceCachePath(sourceMp4, key, dir);
  const started = Date.now();
  const hit = fs.existsSync(file);
  if (!hit) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    removeStale(file);
    const tmp = `${file}.part.mp4`;
    try {
      run(tools.ffmpeg, [
        '-v', 'error', '-y', '-i', sourceMp4,
        '-map', '0:v:0', '-map', '0:a?',
        '-vf', plan.baseChain,
        '-r', String(size.fps), ...INTERMEDIATE_ARGS,
        '-c:a', 'copy',
        tmp,
      ], { stdio: 'inherit' });
      fs.renameSync(tmp, file);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      log(`⚠️ 補正済みの映像を作れませんでした（ふだんどおり描きます）: ${err.message}`);
      return null;
    }
  }
  const ms = Date.now() - started;
  log(`   💾 補正済みの映像: ${hit ? '使い回し' : `作成 ${(ms / 1000).toFixed(1)}s`}（${path.relative(cacheRoot, file)}）`);
  return { input: file, graph: replaceBaseChain(plan.graph, plan.baseChain), describe: { path: file, hit, ms } };
}

function shaderHash(file) {
  if (!shaderHashes.has(file)) {
    let digest = 'missing';
    try {
      digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
    } catch {
      // シェーダが読めなければ libplacebo の側で失敗するので、鍵だけ作っておく。
    }
    shaderHashes.set(file, digest);
  }
  return shaderHashes.get(file);
}

// 同じ元の名前で鍵だけ違う古いファイル（設定やシェーダを変える前のもの）を消す。
function removeStale(file) {
  const dir = path.dirname(file);
  const stem = path.basename(file).replace(/-[0-9a-f]{16}\.mp4$/u, '');
  for (const name of fs.readdirSync(dir)) {
    if (name !== path.basename(file) && name.startsWith(`${stem}-`) && /^-[0-9a-f]{16}\.mp4(\.part\.mp4)?$/u.test(name.slice(stem.length))) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
}

function countOccurrences(text, part) {
  let n = 0;
  for (let i = text.indexOf(part); i !== -1; i = text.indexOf(part, i + part.length)) {
    n++;
  }
  return n;
}
