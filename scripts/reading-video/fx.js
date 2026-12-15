// 朗読動画の演出の層（Node 側）。プロジェクトの scenes から、画面に重ねる透過のコマを作る。
//
// コマは fx-page.js を読む fx.html を headless Chrome で描く。1 枚の画像に 1920x1080 のコマを
// TILE x TILE 枚並べ（7680x4320）、ffmpeg の untile でコマに戻す。Chrome は 1 枚 2〜3 秒なので、
// CONCURRENCY 個を並べて走らせる（scripts/lib/chrome-render.js の renderFrameSheets）。
// 他の動画でも使える演出は parts/<名前>/draw.js の Canvas パーツにある。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFrameSheets, sheetKey } from '../lib/chrome-render.js';

const PARTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../parts');
// fx.html が fx-page.js より先に読み込む Canvas パーツ（parts/<名前>/draw.js）
export const FX_PARTS = ['lens-flare', 'sparkle', 'falling-leaves', 'bokeh', 'typewriter-title', 'glitch-text'];
export const PART_SCRIPTS = [path.join(PARTS_DIR, '_canvas/util.js'), ...FX_PARTS.map((n) => path.join(PARTS_DIR, n, 'draw.js'))];

export const FX_FPS = 30;
export const TILE = 4;
const CONCURRENCY = 6;
const W = 1920;
const H = 1080;

const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

// 元動画の秒を出力の秒にした演出の設定。
export function fxConfig(project, { start, duration, layout }) {
  const S = project.scenes || {};
  const o = (v) => Number((v - start).toFixed(3));
  const range = (r) => (r ? { ...r, from: o(r.from), to: o(r.to) } : null);
  const hb = S.heartbeat;
  let beats = [];
  if (hb) {
    for (let k = 0; ; k += 1) {
      const base = hb.from + k * hb.period;
      if (base > hb.to) break;
      beats = beats.concat(hb.beats.map((b) => o(base + b)).filter((b) => b <= o(hb.to)));
    }
  }
  const E = S.erase;
  const End = S.ending;
  return {
    fps: FX_FPS,
    duration: Number(duration.toFixed(3)),
    intro: S.intro ? { ...range(S.intro), lines: S.intro.lines } : null,
    washes: (S.washes || []).map(range),
    // きらめきは読んでいる列の char 字目のあたり（縦の 1 字 = 54px + 字間）
    sparkles: (S.sparkles || []).map((s) => ({ at: o(s.at), x: layout.sparkleX, y: s.char != null ? layout.TEXT_Y + (s.char + 0.5) * 55.08 : layout.sparkleY })),
    flares: (S.flares || []).map(range),
    captions: (S.captions || []).map(range),
    leaves: range(S.leaves),
    heartbeat: hb ? { from: o(hb.from), to: o(hb.to), beats } : null,
    blackout: S.blackout ? {
      from: o(S.blackout.from),
      to: o(S.blackout.to),
      lines: S.blackout.lines.map((l) => ({ ...l, at: o(l.at), crumble: l.crumble ? l.crumble.map(o) : undefined })),
      bursts: (S.blackout.bursts || []).map(([t, s]) => [o(t), s]),
    } : null,
    bokeh: range(S.bokeh),
    erase: E ? { at: o(E.at), stagger: E.stagger, each: E.each, veil: E.veil.map(([t, v]) => [o(t), v]) } : null,
    ending: End ? {
      lines: End.lines.map(range),
      title: End.title ? { ...range(End.title), text: project.title, name: project.name } : null,
    } : null,
  };
}

// 消える直前に画面に出ている台本の列（ffmpeg の帯と同じ位置・同じ濃さ）。
export function eraseColumnsHtml({ columns, colCss, at, scrollAt, layout, lefts }) {
  const { PITCH, PANEL_W, MARGIN, CX } = layout;
  const n = columns.length;
  const x = scrollAt(at);
  const visible = [];
  columns.forEach(([, text, kind], i) => {
    const left = (lefts ? lefts[i] : MARGIN + (n - 1 - i) * PITCH) - x;
    if (left <= -PITCH || left >= PANEL_W) return;
    const X = left + PITCH / 2;
    const alpha = Math.min(Math.max(0.32 + (0.68 * (X - (CX - PITCH * 1.5))) / PITCH, 0.32), 1) * Math.min(Math.max(X / 40, 0), 1);
    visible.push({ i, left, text, kind, alpha });
  });
  return visible.map((c, order) => {
    const spans = [...c.text].map((ch) => `<span>${esc(ch)}</span>`).join('');
    return `<div class="col${c.kind === 'note' ? ' note' : ''}" data-order="${order}" data-alpha="${c.alpha.toFixed(3)}" style="left:${c.left}px;opacity:${c.alpha.toFixed(3)}">${spans}</div>`;
  }).join('\n');
}

export function fxHtml({ faces, config, colCss, eraseHtml, panelUrl, pageUrl, partUrls = [], layout }) {
  const tiles = [];
  for (let k = 0; k < TILE * TILE; k += 1) {
    tiles.push(`<div class="tile" style="left:${(k % TILE) * W}px;top:${Math.floor(k / TILE) * H}px">
<canvas class="base" width="${W}" height="${H}"></canvas>
<div class="erase" style="display:none">${eraseHtml}</div>
<canvas class="over" width="${W}" height="${H}"></canvas></div>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>${faces}
html,body{margin:0;width:${W * TILE}px;height:${H * TILE}px;overflow:hidden;background:transparent}
.tile{position:absolute;width:${W}px;height:${H}px;overflow:hidden}
.tile canvas{position:absolute;left:0;top:0}
.erase{position:absolute;left:${layout.LEFT_W}px;top:${layout.TEXT_Y}px;width:${layout.PANEL_W}px;height:${layout.TEXT_H}px;overflow:hidden;
  background:url('${panelUrl}') 0 -${layout.TEXT_Y}px no-repeat}
${colCss}
.col span{display:inline-block}
</style></head><body>${tiles.join('\n')}
<script>window.FX=${JSON.stringify(config)};</script>
${partUrls.map((u) => `<script src="${u}"></script>`).join('\n')}
<script src="${pageUrl}"></script></body></html>`;
}

// コマを描いて透過の中間動画にする（下回りは scripts/lib/chrome-render.js）。
// 描く内容（HTML・ページと parts のスクリプト・尺）のハッシュごとに cache に残して使い回す。
export async function renderFx({ chrome, work, html, pageSource, duration }) {
  const scripts = PART_SCRIPTS.map((p) => fs.readFileSync(p, 'utf8')).join('\n');
  const key = sheetKey(html, pageSource, scripts, duration);
  return renderFrameSheets({
    chrome, dir: path.join(work, `fx-${key}`), html, frames: Math.ceil(duration * FX_FPS), fps: FX_FPS,
    tile: TILE, width: W, height: H, concurrency: CONCURRENCY, label: '演出のコマ',
  });
}
