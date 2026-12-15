// 朗読動画の演出の層（Node 側）。プロジェクトの scenes から、画面に重ねる透過のコマを作る。
//
// コマは fx-page.js を読む fx.html を headless Chrome で描く。1 枚の画像に 1920x1080 のコマを
// TILE x TILE 枚並べ（7680x4320）、ffmpeg の untile でコマに戻す。Chrome は 1 枚 2〜3 秒なので、
// CONCURRENCY 個を並べて走らせる。描いたコマは設定のハッシュごとに cache に残して使い回す。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

export function fxHtml({ faces, config, colCss, eraseHtml, panelUrl, pageUrl, layout }) {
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
<script src="${pageUrl}"></script></body></html>`;
}

// コマを描く。戻り値は ffmpeg の入力に渡す連番のパターン。
export async function renderFx({ chrome, hostPath, fileUrl, work, html, pageSource, duration }) {
  const key = createHash('sha256').update(html).update(pageSource).update(String(duration)).digest('hex').slice(0, 12);
  const dir = path.join(work, `fx-${key}`);
  const frames = Math.ceil(duration * FX_FPS);
  const sheets = Math.ceil(frames / (TILE * TILE));
  const sheetPath = (i) => path.join(dir, `fx-${String(i).padStart(5, '0')}.png`);
  fs.mkdirSync(dir, { recursive: true });
  const htmlPath = path.join(dir, 'fx.html');
  fs.writeFileSync(htmlPath, html);
  const todo = [];
  for (let i = 0; i < sheets; i += 1) if (!fs.existsSync(sheetPath(i))) todo.push(i);
  if (todo.length) console.log(`✨ 演出のコマを描画: ${todo.length}/${sheets} 枚（1 枚 ${TILE * TILE} コマ）`);
  else console.log(`✨ 演出のコマは描画済み（${path.basename(dir)}）`);
  const url = fileUrl(htmlPath);
  let done = 0;
  const one = (i) => new Promise((resolve, reject) => {
    const png = sheetPath(i);
    const tmp = path.join(dir, `tmp-${i}.png`);
    fs.rmSync(tmp, { force: true });
    const child = spawn(chrome, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--default-background-color=00000000', '--virtual-time-budget=15000',
      `--window-size=${W * TILE},${H * TILE}`, `--screenshot=${hostPath(tmp)}`, `${url}?first=${i * TILE * TILE}`,
    ], { stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.on('exit', () => {
      clearTimeout(timer);
      if (!fs.existsSync(tmp)) {
        reject(new Error(`演出のコマの描画に失敗: ${i}`));
        return;
      }
      fs.renameSync(tmp, png);
      done += 1;
      if (done % 20 === 0 || done === todo.length) process.stdout.write(`  ${done}/${todo.length}\n`);
      resolve();
    });
  });
  const queue = [...todo];
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length) await one(queue.shift());
  }));
  // 重ねるときに速いよう、コマを透過つき yuv の中間動画にまとめる（PNG のまま重ねると数倍遅い）
  const video = path.join(dir, 'fx.mkv');
  if (todo.length || !fs.existsSync(video)) {
    console.log('✨ 演出のコマを中間動画にまとめる');
    execFileSync(process.env.FFMPEG_BIN || 'ffmpeg', [
      // Chrome は透明な所の無いコマを rgb24 で書くので、途中で形式が変わってもフィルタを作り直さない
      // （作り直すと N が 0 に戻って、そこから先のコマが捨てられる）
      '-y', '-v', 'error', '-reinit_filter', '0', '-framerate', `${FX_FPS}/${TILE * TILE}`, '-i', path.join(dir, 'fx-%05d.png'),
      '-vf', `format=rgba,untile=${TILE}x${TILE},setpts=N/${FX_FPS}/TB,format=yuva420p`,
      '-c:v', 'ffv1', '-threads', '8', '-slices', '16', `${video}.tmp.mkv`,
    ], { stdio: 'inherit' });
    fs.renameSync(`${video}.tmp.mkv`, video);
  }
  return { video, sheets, dir };
}
