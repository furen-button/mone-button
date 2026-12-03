import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cacheRoot } from './assets.js';
import { reframeSourceFilters } from './reframe.js';

export const realesrganUrl = 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip';
export const realesrganSha256 = 'e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a';
export const temporaryLimit = 2 * 1024 ** 3;
// 前景の中間動画の色。createVideo の対象（minSourceHeight 720 以上の YouTube 1080p）は BT.709 / tv。
export const BT709_TAGS = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const execAsync = promisify(execFile);

// 取得・展開・実行の注入口。テストでは通信も GPU も使わない。
export async function runProcess(bin, args, options = {}) {
  return execAsync(bin, args, { maxBuffer: 16 * 1024 ** 2, ...options });
}

export async function ensureRealesrgan({
  env = process.env, platform = process.platform,
  root = path.join(cacheRoot, 'tools', 'realesrgan'),
  fetchZip = fetch, run = runProcess, expectedSha256 = realesrganSha256,
} = {}) {
  const bin = env.REALESRGAN_BIN || path.join(root, 'realesrgan-ncnn-vulkan');
  const models = env.REALESRGAN_MODELS || path.join(path.dirname(bin), 'models');
  const check = (candidateBin = bin, candidateModels = models) => {
    fs.accessSync(candidateBin, fs.constants.X_OK);
    for (const ext of ['param', 'bin']) {
      for (const scale of [2, 3, 4]) {
        fs.accessSync(path.join(candidateModels, `realesr-animevideov3-x${scale}.${ext}`), fs.constants.R_OK);
      }
    }
  };
  if (fs.existsSync(bin) || env.REALESRGAN_BIN) {
    check();
    return { bin, models };
  }
  if (platform !== 'darwin') {
    throw new Error('macOS 以外では REALESRGAN_BIN とモデルの指定が必要です。');
  }
  fs.mkdirSync(path.dirname(root), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(root), 'realesrgan-download-'));
  try {
    console.log(`⬇️ Real-ESRGAN を取得中: ${realesrganUrl}`);
    const response = await fetchZip(realesrganUrl);
    if (!response.ok) {
      throw new Error(`Real-ESRGAN zip: HTTP ${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
      throw new Error('Real-ESRGAN zip の SHA-256 が一致しません。');
    }
    const zip = path.join(staging, 'release.zip');
    const extracted = path.join(staging, 'extracted');
    fs.writeFileSync(zip, bytes);
    await run('unzip', ['-q', zip, '-d', extracted]);
    fs.chmodSync(path.join(extracted, 'realesrgan-ncnn-vulkan'), 0o755);
    // 検証済みの展開物だけを公開する。
    check(path.join(extracted, 'realesrgan-ncnn-vulkan'), env.REALESRGAN_MODELS || path.join(extracted, 'models'));
    fs.renameSync(extracted, root);
    check();
    return { bin, models };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

// PNG は非圧縮 RGBA より余裕を持って見積もり、残り 1 GiB を中間動画と連結用に確保する。
export function chunkFrameCount(crop, scale, retainedBytes = 0, limit = temporaryLimit) {
  const perFrame = (crop.w * crop.h * (scale ** 2 + 1) * 4 + 65536) * 1.1;
  const count = Math.floor((limit - 1024 ** 3 - retainedBytes) / perFrame);
  if (count < 1) {
    throw new Error('Real-ESRGAN 一時ディスク上限（2 GiB）を超えます。');
  }
  return Math.min(48, count);
}

function directoryBytes(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).reduce((sum, entry) => {
    return sum + (entry.isFile() ? fs.statSync(path.join(entry.parentPath, entry.name)).size : 0);
  }, 0);
}

// チャンクごとに先頭から同じ fps 列へ流す。入力シークや fps 前の trim を使うと、
// start_time=0.0167 のキャッシュでフレームの選択位相が変わるので、select は必ず fps の後に置く。
export async function renderRealesrgan({
  tools, sourceMp4, reframe, size, setting, workDir, at = null,
  ensure = ensureRealesrgan, run = runProcess, log = console.log, signal,
}) {
  const dir = fs.mkdtempSync(path.join(workDir, 'realesrgan-'));
  let frames = 0;
  let esrMs = 0;
  let firstPts = null;
  try {
    const { bin, models } = await ensure();
    const chunks = [];
    let offset = at === null ? 0 : Math.ceil(at * size.fps - 1e-7);
    while (true) {
      const retained = directoryBytes(dir);
      const capacity = chunkFrameCount(reframe.crop, setting.scale, retained);
      const count = at === null ? capacity : 1;
      const input = path.join(dir, 'input');
      const output = path.join(dir, 'output');
      fs.mkdirSync(input);
      fs.mkdirSync(output);
      const pattern = 'f_%08d.png';
      const select = at === null ? `select='gte(n,${offset})*lt(n,${offset + count})'` : `select='gte(t,${at})'`;
      const extraction = await run(tools.ffmpeg, [
        '-hide_banner', '-y', '-i', sourceMp4,
        '-vf', `${reframeSourceFilters(reframe, size)},${select},showinfo`,
        '-frames:v', String(count), '-fps_mode', 'passthrough', path.join(input, pattern),
      ], { signal });
      const actual = fs.readdirSync(input).filter((file) => file.endsWith('.png')).length;
      if (actual === 0) {
        fs.rmSync(input, { recursive: true });
        fs.rmSync(output, { recursive: true });
        break;
      }
      if (firstPts === null) {
        const match = String(extraction.stderr).match(/\bn:\s*0\s+pts:.*?pts_time:([\d.e+-]+)/u);
        if (!match) {
          throw new Error('前景の fps PTS を取得できません。');
        }
        firstPts = Number(match[1]);
      }
      const started = Date.now();
      await run(bin, [
        '-i', input, '-o', output, '-n', setting.model, '-s', String(setting.scale),
        '-t', String(setting.tile), '-m', models, '-f', 'png',
      ], { signal });
      esrMs += Date.now() - started;
      if (fs.readdirSync(output).filter((file) => file.endsWith('.png')).length !== actual) {
        throw new Error('Real-ESRGAN の出力フレーム数が一致しません。');
      }
      if (directoryBytes(dir) > temporaryLimit) {
        throw new Error('Real-ESRGAN 一時ディスク上限（2 GiB）を超えました。');
      }
      const chunk = path.join(dir, `chunk-${chunks.length}.mkv`);
      const fg = reframe.foreground;
      // RGB の PNG から YUV へ戻す行列を明示する。省略すると swscale は BT.601 で変換し、タグも付かないので、
      // BT.709 のソースより紫・ピンクが明るくなり（龍のクリップで Y 平均 +4.8）、Anime4K のクリップと
      // 連結した所で色のタグが変わって QC の ebur128 がフィルタの作り直しで途中から測り直していた。
      // Real-ESRGAN の PNG は primaries / transfer を持たず、フレームの値が出力オプションより優先されるので setparams で付ける。
      await run(tools.ffmpeg, [
        '-v', 'error', '-y', '-framerate', String(size.fps), '-i', path.join(output, pattern),
        '-vf', `scale=${fg.w}:${fg.h}:flags=lanczos:out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709,setsar=1`,
        '-frames:v', String(actual), '-c:v', 'libx264', '-qp', '0', '-preset', 'fast',
        '-pix_fmt', 'yuv420p', ...BT709_TAGS, chunk,
      ], { signal });
      fs.rmSync(input, { recursive: true });
      fs.rmSync(output, { recursive: true });
      chunks.push(chunk);
      frames += actual;
      offset += actual;
      if (actual < count || at !== null) {
        break;
      }
    }
    if (!frames) {
      throw new Error('Real-ESRGAN の対象フレームがありません。');
    }
    // 中間動画は可逆 H.264。連結は再圧縮せず、PNG と併存する量を制限する。
    const list = path.join(dir, 'concat.txt');
    fs.writeFileSync(list, chunks.map((file) => `file '${path.basename(file)}'`).join('\n'));
    const file = path.join(dir, 'foreground.mkv');
    if (directoryBytes(dir) * 2 > temporaryLimit) {
      throw new Error('Real-ESRGAN 連結時の一時ディスク上限（2 GiB）を超えます。');
    }
    await run(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'concat', '-safe', '1', '-i', list, '-c', 'copy', file], { signal });
    for (const chunk of chunks) {
      fs.rmSync(chunk);
    }
    log(`   ✨ Real-ESRGAN: ${frames} フレーム / ESR ${(esrMs / 1000).toFixed(2)} 秒`);
    return { file, dir, firstPts, frames, esrMs };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
