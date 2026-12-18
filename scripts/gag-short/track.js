// 元映像の決まった範囲で、決まった色の画素の重心を追う（マリオの赤い帽子・服など）。
// 返す座標は元映像の幅・高さに対する比（0〜1）。時刻は from からの秒。
import { spawn } from 'node:child_process';

const TRACK_FPS = 30;
// 縮めて数える（元映像の 1/4）。小さいキャラでも数十画素は残る。
const SCALE = 4;

export function trackColor({ ffmpeg, source, from, to, area, rgb, sourceSize }) {
  const width = Math.round(area.w / SCALE);
  const height = Math.round(area.h / SCALE);
  const frameBytes = width * height * 3;
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-v', 'error', '-ss', String(from), '-i', source, '-t', String(to - from), '-an',
      '-vf', `fps=${TRACK_FPS},crop=${area.w}:${area.h}:${area.x}:${area.y},scale=${width}:${height}:flags=area`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ]);
    const points = [];
    let pending = Buffer.alloc(0);
    let index = 0;
    child.stdout.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= frameBytes) {
        const frame = pending.subarray(0, frameBytes);
        pending = pending.subarray(frameBytes);
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 3;
            if (frame[i] >= rgb.rMin && frame[i + 1] <= rgb.gMax && frame[i + 2] <= rgb.bMax && frame[i + 2] >= (rgb.bMin ?? 0)) {
              sumX += x;
              sumY += y;
              count++;
            }
          }
        }
        const t = index / TRACK_FPS;
        if (count >= (rgb.minPixels ?? 4)) {
          points.push({
            t,
            x: (area.x + (sumX / count) * SCALE) / sourceSize.width,
            y: (area.y + (sumY / count) * SCALE) / sourceSize.height,
          });
        }
        index++;
      }
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`色の追跡に失敗しました: ${stderr.trim()}`));
        return;
      }
      resolve(points);
    });
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// 追跡点を中央値でならし、step 秒ごとの点にする。見つからない時刻は直前の点を使う。
export function smoothTrack(points, { duration, step = 0.15, window = 0.2 }) {
  if (points.length === 0) {
    return [];
  }
  const result = [];
  let last = points[0];
  for (let t = 0; t <= duration + 1e-6; t += step) {
    const near = points.filter((p) => Math.abs(p.t - t) <= window);
    if (near.length > 0) {
      last = { t, x: median(near.map((p) => p.x)), y: median(near.map((p) => p.y)) };
    }
    result.push({ t: Math.round(t * 1000) / 1000, x: last.x, y: last.y });
  }
  return result;
}
