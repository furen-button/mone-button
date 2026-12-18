import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cacheRoot, optionalAsset } from './assets.js';
import { stripEmphasis } from './ass.js';
import { projectRoot } from './config.js';
import { splitSerifChunks } from './serif-chunks.js';
import { speechRegions } from './serif-align.js';
import { estimateTimingFromWav, wavSamples } from './serif-timing.js';
import { resolveWhisperConfig } from '../dev-server/lib/transcribe.js';
import { loadEnv } from '../youtube-upload/env.js';
import { chromePaths, renderFrameSheets, resolveChrome, sheetKey } from '../lib/chrome-render.js';

const PART_SCRIPTS = ['_canvas/util.js', 'focus-lines/draw.js']
  .map((file) => path.join(projectRoot, 'parts', file));
const TILE = 4;
const round = (value) => Math.round(value * 1000) / 1000;

// 確認ページも同じキーで照合し、古い推定を表示しない。
export function punchCacheKey({ clip, sourceMp4, duration, start = 0 }) {
  const serif = stripEmphasis(String(clip.data?.serif || ''));
  const stat = fs.statSync(sourceMp4);
  return sheetKey(JSON.stringify({
    version: 1, serif, start, duration, sourceMp4, bytes: stat.size, mtime: stat.mtimeMs,
    startTime: clip.startTime, endTime: clip.endTime,
  }));
}

// 1 かたまりなら真ん中で分け、後半の言い始めを推定する。
export function punchSerif(serif) {
  const plain = stripEmphasis(String(serif || ''));
  if (splitSerifChunks(plain).length >= 2) {
    return plain;
  }
  const chars = [...plain.replace(/\s+/gu, '')];
  if (chars.length < 4) {
    return null;
  }
  const middle = Math.ceil(chars.length / 2);
  return `${chars.slice(0, middle).join('')} ${chars.slice(middle).join('')}`;
}

// 音声は完成動画ではなく、そのクリップを描画するソースの区間から取る。
export async function estimatePunch({
  tools, clip, sourceMp4, duration, start = 0, log = console.warn,
}, {
  cacheDir = path.join(cacheRoot, 'punch'),
  extract = execFileSync,
  estimate = estimateTimingFromWav,
  regions = speechRegions,
  samples = wavSamples,
  whisperConfig = () => resolveWhisperConfig(loadEnv(projectRoot), projectRoot),
} = {}) {
  const serif = stripEmphasis(String(clip.data?.serif || ''));
  const key = punchCacheKey({ clip, sourceMp4, duration, start });
  const cachePath = path.join(cacheDir, `${clip.base}.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (cached.key === key) {
      return cached;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) {
      throw error;
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mone-punch-'));
  let result;
  try {
    const wav = path.join(dir, 'audio.wav');
    extract(tools.ffmpeg, [
      '-nostdin', '-v', 'error', '-y', '-ss', String(start), '-t', String(duration),
      '-i', sourceMp4, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav,
    ], { stdio: 'pipe' });
    const serifToEstimate = punchSerif(serif);
    if (serifToEstimate) {
      try {
        const timing = await estimate({
          whisper: whisperConfig(), wav, dir, serif: serifToEstimate, duration, minShowSec: 0.3,
        });
        const last = timing.cues.at(-1);
        if (last && last.end > last.start) {
          result = { punch: last.start, punchEnd: last.end, method: `whisper:${timing.method}` };
        }
      } catch (error) {
        const reason = error.status === undefined ? error.message : `status=${error.status}`;
        log(`⚠️ オチの推定（${clip.base}）: ${reason}。発話区間を使います。`);
      }
    }
    if (!result) {
      const last = regions(samples(fs.readFileSync(wav)))
        .filter((region) => region.end - region.start >= 0.25).at(-1);
      result = last
        ? { punch: last.start, punchEnd: last.end, method: 'speech' }
        : { punch: Math.max(0, duration - 1.5), punchEnd: duration, method: 'fallback' };
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  result = { ...result, punch: round(result.punch), punchEnd: round(result.punchEnd) };
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cachePath, `${JSON.stringify({ ...result, key, serif, start, duration }, null, 2)}\n`);
  return result;
}

// 時刻はすべてクリップ先頭から。集中線はトランジションの内側、テロップの裏に描く。
export function punchEvents({ setting, override = {}, timing, duration, transition, size }) {
  if (!setting?.enabled || override.off) {
    return null;
  }
  const punch = Math.min(duration, Math.max(0, override.punch ?? timing.punch));
  const punchEnd = Math.min(duration, Math.max(punch, override.punchEnd ?? timing.punchEnd));
  const { enabled, minSec, maxSec, tail, centerY, ...style } = setting.focus;
  const from = Math.max(punch, transition?.in?.end ?? 0);
  const to = Math.min(transition?.out?.start ?? duration,
    Math.max(punch + minSec, Math.min(punchEnd + tail, punch + maxSec)));
  return {
    punch, punchEnd,
    method: override.punch !== undefined || override.punchEnd !== undefined ? 'override' : timing.method,
    focus: enabled && to > from ? {
      ...style, from, to, x: size.width / 2, y: size.height * (override.focusY ?? centerY),
      w: size.width, h: size.height,
    } : null,
    se: setting.se && override.se !== false
      ? { ...setting.se, at: Math.max(0, punch - setting.se.lead) } : null,
  };
}

export function focusHtml({ focus, size, partUrls }) {
  const { width, height, fps } = size;
  const canvases = Array.from({ length: TILE * TILE }, (_, index) =>
    `<canvas width="${width}" height="${height}" style="position:absolute;left:${index % TILE * width}px;top:${Math.floor(index / TILE) * height}px"></canvas>`);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width * TILE}px;height:${height * TILE}px;overflow:hidden;background:transparent}
</style></head><body>${canvases.join('')}
${partUrls.map((url) => `<script src="${url}"></script>`).join('\n')}
<script>
const focus = ${JSON.stringify(focus)};
const first = Number(new URLSearchParams(location.search).get('first') || 0);
[...document.querySelectorAll('canvas')].forEach((canvas, index) => {
  const frame = first + index;
  Parts['focus-lines'].draw(canvas.getContext('2d'), frame / ${fps}, focus, frame);
});
</script></body></html>`;
}

export async function renderPunchFocus({ focus, duration, size, tools }, {
  chrome = resolveChrome,
  render = renderFrameSheets,
  scripts = PART_SCRIPTS,
  cacheDir = path.join(cacheRoot, 'punch-fx'),
} = {}) {
  const chromeBin = chrome();
  const html = focusHtml({ focus, size, partUrls: scripts.map(chromePaths(chromeBin).fileUrl) });
  const frames = Math.ceil(duration * size.fps);
  const key = sheetKey(html, ...scripts.map((file) => fs.readFileSync(file, 'utf8')), frames);
  const dir = path.join(cacheDir, key);
  const video = path.join(dir, 'fx.mkv');
  if (fs.existsSync(video)) {
    return { video, dir };
  }
  return render({
    chrome: chromeBin, dir, html, frames, fps: size.fps, tile: TILE,
    width: size.width, height: size.height, concurrency: 6,
    label: 'オチの集中線', ffmpeg: tools.ffmpeg,
  });
}

export async function planPunchFx(args, { estimate = estimatePunch, render = renderPunchFocus } = {}) {
  const setting = args.config.effects?.punchFx;
  const override = setting?.overrides?.[args.clip.base] || {};
  if (!setting?.enabled || override.off) {
    return null;
  }
  const timing = override.punch !== undefined && override.punchEnd !== undefined
    ? { punch: override.punch, punchEnd: override.punchEnd, method: 'override' }
    : await estimate(args);
  const event = punchEvents({ ...args, setting, override, timing });
  if (event.se) {
    const file = optionalAsset(event.se.file, 'オチの SE');
    event.se = file ? { ...event.se, file } : null;
  }
  if (event.focus) {
    event.video = (await render({ ...args, focus: event.focus })).video;
  }
  args.log?.(`   💥 オチ: ${event.punch.toFixed(2)}〜${event.punchEnd.toFixed(2)}s（${event.method}）`);
  return event;
}

export function describePunchFx(plan) {
  if (!plan) {
    return null;
  }
  const { punch, punchEnd, method, focus, se } = plan;
  return { punch, punchEnd, method, focus, se };
}
