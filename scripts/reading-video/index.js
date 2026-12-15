#!/usr/bin/env node
// 配信での朗読・台本の読み上げを、外郎売まとめ（FqXl6EicxFA）と同じレイアウトの横動画にする。
//
//   npm run readingVideo -- --project anka-rojo-yakiniku [--from <秒>] [--limit <秒>] [--out <mp4>] [--title <text>] [--meta-only]
//
// mp4 の隣に npm run upload 用の .youtube.txt / .meta.json / .render.json も書く。--meta-only は動画を作らずにこれだけ書き直す。
//
// 画面: 左 1080x1080 に配信の立ち絵の切り出し（上の余白は白）、右 840 幅に紫の見出し（題名・日付・名前）と
// 青海波の帯、紺の市松の上に縦書きの台本。台本は列ごとの読み始めの秒に合わせて 1 列ずつ右へ送り、
// 次に読む列は左端に薄く出す。ルビは付けない。
//
// 縦書き（約物の縦の形・ト書きの字の大きさ）はブラウザに任せる: 台本の全列を横一列に並べた透過 PNG と
// パネルの背景 PNG を headless Chrome で 1 回だけ描き、ffmpeg の crop の x を時刻の式で動かして流す。
// Chrome は CHROME_BIN、無ければ Linux / macOS / WSL から見た Windows の Chrome を順に探す。
// 台本のフォントは assets/create-video/fonts/ShipporiMinchoB1-{ExtraBold,Bold}.ttf（Google Fonts・OFL、gitignore 済み）。
// 設定は scripts/reading-video/projects/<name>.json。時刻は元動画の秒。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eraseColumnsHtml, FX_FPS, fxConfig, fxHtml, renderFx } from './fx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FONT_DIR = path.join(ROOT, 'assets/create-video/fonts');
const FONTS = { 800: 'ShipporiMinchoB1-ExtraBold.ttf', 700: 'ShipporiMinchoB1-Bold.ttf' };
const CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe',
  '/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

// 画面の割り付け（1920x1080）
const FPS = 60;
const LEFT_W = 1080;
const PANEL_W = 1920 - LEFT_W;
const HEADER_H = 118;
const WAVE_H = 34;
const TEXT_Y = 176;
const TEXT_H = 884; // 本文 54px で 16 字、ト書き 36px で 22 字ほど入る
const PITCH = 84; // 列の間隔
const CX = 250; // 読んでいる列の中心（パネル左端から）
const MARGIN = PANEL_W + PITCH; // 帯の両端の余白（切り出しの x が負にならないように）
const SCROLL_SEC = 0.7; // 1 列ぶん送る時間
const SCROLL_LEAD = 0.35; // 読み始めのどれだけ前から送るか
const FADE_IN = 0.6;
const FADE_OUT = 1.2;
const LOUDNESS = -16;

// パネルの地の色（場面ごとに切り替える）。a/b は市松の 2 色、glow は上から、dusk は下からの光。
export const PALETTES = {
  night: { a: '#1d1b47', b: '#24225a' },
  warm: { a: '#4a2616', b: '#58301c', glow: 'rgba(255,170,90,.24)' },
  dust: { a: '#3b3428', b: '#473f31' },
  sepia: { a: '#3a2a1b', b: '#463321' },
  dusk: { a: '#2b2452', b: '#362c62', dusk: 'rgba(255,140,100,.2)' },
};

// 台本の列（帯と、消える演出の写しで共有する）
const COL_CSS = `.col{position:absolute;top:0;width:${PITCH}px;height:${TEXT_H}px;writing-mode:vertical-rl;text-orientation:mixed;
  display:flex;align-items:center;justify-content:flex-start;
  font-family:'Shippori';font-weight:800;font-size:54px;line-height:${PITCH}px;color:#fbf8ff;letter-spacing:.02em;
  text-shadow:0 0 6px rgba(8,6,30,.9),0 2px 3px rgba(8,6,30,.8)}
.note{font-weight:700;font-size:36px;color:#bfaee8;padding-top:10px}`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (key === 'meta-only') {
      opts.metaOnly = true;
      continue;
    }
    if (!['project', 'from', 'limit', 'out', 'title'].includes(key)) throw new Error(`不明な引数: ${argv[i]}`);
    opts[key] = argv[i + 1];
    i += 1;
  }
  if (!opts.project) throw new Error('--project <name> を指定する（scripts/reading-video/projects/<name>.json）');
  return opts;
}

function resolveChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const found = CHROME_CANDIDATES.find((c) => fs.existsSync(c));
  if (!found) throw new Error('Chrome が見つからない。CHROME_BIN で実行ファイルを指定する。');
  return found;
}

const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

function makeShooter(chrome) {
  // WSL から Windows の Chrome を使うときはパスを Windows の形にする。
  const windows = chrome.endsWith('.exe');
  const hostPath = (p) => (windows ? execFileSync('wslpath', ['-w', p]).toString().trim() : p);
  const fileUrl = (p) => (windows ? `file:///${hostPath(p).replaceAll('\\', '/')}` : `file://${p}`);
  const shot = (dir, name, html, w, h) => {
    const htmlPath = path.join(dir, `${name}.html`);
    const png = path.join(dir, `${name}.png`);
    fs.writeFileSync(htmlPath, html);
    fs.rmSync(png, { force: true });
    execFileSync(chrome, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--default-background-color=00000000', '--virtual-time-budget=8000',
      `--window-size=${w},${h}`, `--screenshot=${hostPath(png)}`, fileUrl(htmlPath),
    ], { stdio: 'ignore', timeout: 120000 });
    if (!fs.existsSync(png)) throw new Error(`Chrome の描画に失敗: ${name}`);
    return png;
  };
  return { shot, fileUrl, hostPath };
}

function fontFace(fileUrl) {
  return Object.entries(FONTS).map(([weight, file]) => {
    const p = path.join(FONT_DIR, file);
    if (!fs.existsSync(p)) {
      throw new Error(`フォントが無い: ${p}（github.com/google/fonts の ofl/shipporiminchob1 から置く）`);
    }
    return `@font-face{font-family:'Shippori';font-weight:${weight};src:url('${fileUrl(p)}')}`;
  }).join('\n');
}

// 先頭の【…】（【安価】など）は少し小さく出す。
export function titleHtml(title) {
  const m = title.match(/^(【[^】]*】)(.*)$/u);
  return m ? `<span class="tag">${esc(m[1])}</span>${esc(m[2])}` : esc(title);
}

export function panelHtml({ title, date, name, faces, palette = 'night' }) {
  const pal = PALETTES[palette];
  if (!pal) throw new Error(`不明なパネルの色: ${palette}`);
  const light = [
    pal.glow ? `radial-gradient(ellipse at 85% 0%,${pal.glow},transparent 70%)` : null,
    pal.dusk ? `linear-gradient(0deg,${pal.dusk},transparent 60%)` : null,
  ].filter(Boolean);
  return `<!doctype html><html><head><meta charset="utf-8"><style>${faces}
html,body{margin:0;width:${PANEL_W}px;height:1080px;overflow:hidden}
.body{position:absolute;inset:0;background-color:${pal.a};
  background-image:linear-gradient(45deg,${pal.b} 25%,transparent 25%,transparent 75%,${pal.b} 75%),
  linear-gradient(45deg,${pal.b} 25%,transparent 25%,transparent 75%,${pal.b} 75%);
  background-size:56px 56px;background-position:0 0,28px 28px}
.light{position:absolute;inset:0;background:${light.length ? light.join(',') : 'none'}}
.body::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,8,30,.35),rgba(10,8,30,0) 30%,rgba(10,8,30,0) 75%,rgba(10,8,30,.45))}
.head{position:absolute;left:0;top:0;width:100%;height:${HEADER_H}px;
  background:linear-gradient(180deg,#8a5fd0 0%,#6c44b4 60%,#5b3aa0 100%);box-shadow:0 2px 0 #c9b2f2 inset}
.title{position:absolute;left:26px;top:0;height:${HEADER_H}px;line-height:${HEADER_H}px;
  font-family:'Shippori';font-weight:800;font-size:62px;color:#fff;letter-spacing:.02em;white-space:nowrap;
  text-shadow:0 3px 0 rgba(40,15,80,.55)}
.title .tag{font-size:.66em;letter-spacing:0;vertical-align:.08em;margin-right:.08em}
.date{position:absolute;right:30px;top:26px;font:700 28px 'Noto Sans JP','Yu Gothic','Hiragino Sans',sans-serif;color:#fff;letter-spacing:.02em}
.name{position:absolute;right:30px;top:66px;font:500 20px 'Noto Sans JP','Yu Gothic','Hiragino Sans',sans-serif;color:#efe6ff}
.wave{position:absolute;left:0;top:${HEADER_H}px;width:100%;height:${WAVE_H}px;background-color:#4a2f8a;
  background-image:
   radial-gradient(circle at 50% 100%,#4a2f8a 0 9px,#9a78dc 9px 12px,#4a2f8a 12px 16px,#9a78dc 16px 19px,#5d3d9f 19px 24px,transparent 24px),
   radial-gradient(circle at 50% 100%,#4a2f8a 0 9px,#9a78dc 9px 12px,#4a2f8a 12px 16px,#9a78dc 16px 19px,#5d3d9f 19px 24px,transparent 24px);
  background-size:48px 24px;background-position:0 10px,24px -2px;
  border-bottom:3px solid #b79be8;box-sizing:border-box}
.wave::after{content:'';position:absolute;left:0;right:0;bottom:-12px;height:9px;
  background:radial-gradient(circle at 12px 0,#6a49b0 0 9px,transparent 9.5px);background-size:24px 9px}
.edge{position:absolute;left:0;top:0;width:6px;height:100%;background:linear-gradient(90deg,rgba(0,0,0,.35),transparent)}
</style></head><body>
<div class="body"></div><div class="light"></div><div class="head"><div class="title">${titleHtml(title)}</div>
<div class="date">${esc(date)}</div><div class="name">${esc(name)}</div></div><div class="wave"></div><div class="edge"></div>
<script>
// 題名が日付にかかるなら、収まるまで字を小さくする（上限 62px）。
const title = document.querySelector('.title');
const limit = document.querySelector('.date').getBoundingClientRect().left - 22;
document.fonts.ready.then(() => {
  let size = 62;
  while (size > 30 && title.getBoundingClientRect().right > limit) {
    size -= 1;
    title.style.fontSize = size + 'px';
  }
  document.body.dataset.ready = '1';
});
</script>
</body></html>`;
}

// 台本の帯の並び。breaks（元動画の秒）をまたぐ列の前に、パネルの幅ぶんの空きを入れて場面を分ける
// （空きがあるので、分けた前後の場面の列は同時に画面に出ない）。
// xs[i] = 列 i の帯の右端からの位置、steps = 空きを越える列の番号とその時刻。
const BREAK_GAP = PANEL_W;
export function stripLayout(columns, breaks = []) {
  const xs = [];
  const steps = new Map();
  let x = 0;
  columns.forEach(([t], i) => {
    if (i > 0) {
      const b = breaks.find((v) => columns[i - 1][0] < v && v <= t);
      x += PITCH;
      if (b !== undefined) {
        x += BREAK_GAP;
        steps.set(i, b);
      }
    }
    xs.push(x);
  });
  const last = xs.length ? xs[xs.length - 1] : -PITCH;
  return { xs, steps, last, width: MARGIN * 2 + last + PITCH };
}

export function stripWidth(n, columns, breaks) {
  if (columns) return stripLayout(columns, breaks).width;
  return MARGIN * 2 + n * PITCH;
}

// 台本の全列を横一列に並べた帯。右端が最初の列。
export function stripHtml({ columns, faces, breaks = [] }) {
  const { xs, last, width } = stripLayout(columns, breaks);
  const cols = columns.map(([, text, kind], i) => {
    const left = MARGIN + last - xs[i];
    return `<div class="col${kind === 'note' ? ' note' : ''}" style="left:${left}px">${esc(text)}</div>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${faces}
html,body{margin:0;width:${width}px;height:${TEXT_H}px;overflow:hidden;background:transparent}
${COL_CSS}
</style></head><body>${cols}</body></html>`;
}

// 帯の切り出し x（出力の t の式）。読み始めごとに 1 列ぶんを smoothstep で送り、送った列の中心を CX に置く。
// 場面の切れ目（breaks）を越える列は、切れ目の時刻に空きごと一気に送る（暗転の中で切り替える）。
// offset は出力の t=0 が元動画の何秒か。
export function scrollExpr(columns, offset, breaks = []) {
  const { xs, steps, last } = stripLayout(columns, breaks);
  const terms = columns.slice(1).map(([t], k) => {
    const i = k + 1;
    const d = xs[i] - xs[i - 1];
    if (steps.has(i)) return `${d}*gte(t,${(steps.get(i) - offset).toFixed(3)})`;
    const a = (t - offset - SCROLL_LEAD).toFixed(3);
    const s = `clip((t-${a})/${SCROLL_SEC},0,1)`;
    return `${d}*${s}*${s}*(3-2*${s})`;
  });
  const base = MARGIN + last + PITCH / 2 - CX;
  return terms.length ? `${base}-(${terms.join('+')})` : String(base);
}

export function scrollX(columns, offset, t, breaks = []) {
  const { xs, steps, last } = stripLayout(columns, breaks);
  let p = 0;
  columns.slice(1).forEach(([ct], k) => {
    const i = k + 1;
    const d = xs[i] - xs[i - 1];
    if (steps.has(i)) {
      if (t >= steps.get(i) - offset) p += d;
      return;
    }
    const s = Math.min(Math.max((t - (ct - offset - SCROLL_LEAD)) / SCROLL_SEC, 0), 1);
    p += d * s * s * (3 - 2 * s);
  });
  return MARGIN + last + PITCH / 2 - CX - p;
}

// 時刻 v のキーフレーム [[秒, 値], ...] の折れ線を ffmpeg の式にする。
export function kfExpr(list, v = 't') {
  if (!list.length) return '0';
  let expr = String(list[list.length - 1][1]);
  for (let i = list.length - 1; i >= 1; i -= 1) {
    const [t0, v0] = list[i - 1];
    const [t1, v1] = list[i];
    const seg = t1 > t0 ? `${v0}+(${v1 - v0})*(${v}-${t0.toFixed(3)})/${(t1 - t0).toFixed(3)}` : String(v1);
    expr = `if(lt(${v},${t1.toFixed(3)}),${seg},${expr})`;
  }
  return `if(lt(${v},${list[0][0].toFixed(3)}),${list[0][1]},${expr})`;
}

// 暗転中の砂嵐の濃さ（出力の秒）。キーフレームに、台詞の出だしとバーストの山を足す。
export function noiseExpr(fx, noiseKf, v = 't') {
  const B = fx.blackout;
  const spikes = [
    ...B.lines.map((l) => [l.at, (l.glitch ?? 0.5) * 0.55]),
    ...B.bursts.map(([t, s]) => [t, s * 0.6]),
  ].map(([t, s]) => `${s}*exp(-(${v}-${t.toFixed(3)})/0.25)*gte(${v},${t.toFixed(3)})`);
  return `(${kfExpr(noiseKf, v)}+${spikes.join('+')})`;
}

function avatarChain(avatar, avH) {
  return `crop=${avatar.w}:${avatar.h}:${avatar.x}:${avatar.y},scale=${LEFT_W}:${avH}:flags=lanczos,unsharp=5:5:0.4,pad=${LEFT_W}:1080:0:${1080 - avH}:white,setsar=1`;
}

function buildFilter({ avatar, scroll, dur, inputs, palettes, saturation, freeze, fx, noiseKf, sounds, voiceEnd }) {
  const avH = Math.round((avatar.h * LEFT_W) / avatar.w / 2) * 2;
  if (avH > 1080) throw new Error('avatar の切り出しが縦長すぎる（w:h は 1080:1080 より横長にする）');
  // 左端で次の列を薄くする alpha の傾斜（読んでいる列は 1、その左の列から薄くなる）
  const ramp = `geq=lum='255*clip(0.32+0.68*(X-${CX - PITCH * 1.5})/${PITCH},0.32,1)*clip(X/40,0,1)'`;
  const g = [];
  g.push(`[0:v]fps=${FPS},${avatarChain(avatar, avH)}[left0]`);
  if (freeze) {
    g.push(`[${inputs.freeze}:v]loop=-1:1,fps=${FPS},${avatarChain(avatar, avH)}[frz]`);
    g.push(`[left0][frz]overlay=enable='between(t,${freeze.from.toFixed(3)},${freeze.to.toFixed(3)})'[left]`);
  } else {
    g.push('[left0]null[left]');
  }
  // パネルの色: 静止画を 1 回だけ yuv にして繰り返し、切り替えの 2 秒だけ xfade で溶かす
  // （全部の色を毎コマ重ねると合成が倍ほど遅くなる）
  const pal = [];
  for (const [t, name] of palettes) {
    if (t <= 1 && pal.length && pal[pal.length - 1][0] <= 1) pal[pal.length - 1] = [t, name];
    else if (t < dur - 1) pal.push([t, name]);
  }
  pal.forEach(([t, name], k) => {
    const begin = k === 0 ? 0 : t - 1;
    const end = k + 1 < pal.length ? pal[k + 1][0] + 1 : dur + 1;
    g.push(`[${inputs.panels[name]}:v]format=yuv420p,loop=-1:1,fps=${FPS},trim=duration=${(end - begin).toFixed(3)},setpts=PTS-STARTPTS[pal${k}]`);
    if (k === 0) g.push('[pal0]null[pan0]');
    else g.push(`[pan${k - 1}][pal${k}]xfade=transition=fade:duration=2:offset=${(t - 1).toFixed(3)}[pan${k}]`);
  });
  const panLast = `pan${pal.length - 1}`;
  g.push(`[${inputs.strip}:v]loop=-1:1,fps=${FPS},format=rgba,crop=${PANEL_W}:${TEXT_H}:x='${scroll}':y=0[strip]`);
  // 傾斜は 1 コマだけ計算して繰り返す（毎コマ geq を回すと全体が数倍遅くなる）
  g.push(`color=black:s=${PANEL_W}x${TEXT_H}:r=${FPS}:d=0.1,format=gray,${ramp},trim=end_frame=1,loop=-1:1,fps=${FPS}[ramp]`);
  g.push('[strip]split[sc][sa]', '[sa]alphaextract[a0]', '[a0][ramp]blend=all_mode=multiply[a1]', '[sc][a1]alphamerge[txt]');
  g.push(`[${panLast}][txt]overlay=0:${TEXT_Y}:format=yuv420[right]`);
  const hue = saturation.length ? `,hue=s='${kfExpr(saturation)}'` : '';
  g.push(`[left]format=yuv420p[leftp]`, `[leftp][right]hstack=2${hue}[base]`);
  let cur = 'base';
  if (inputs.fx != null) {
    g.push(`[${inputs.fx}:v]fps=${FPS}[fx]`);
    g.push(`[${cur}][fx]overlay=format=yuv420:eof_action=pass[v1]`);
    cur = 'v1';
  }
  if (fx?.blackout && noiseKf?.length) {
    const from = Math.max(0, fx.blackout.from);
    const len = fx.blackout.to + 0.6 - from;
    if (len > 0) {
      const local = noiseExpr(fx, noiseKf, `(T+${from.toFixed(3)})`);
      g.push(`color=c=gray:s=480x270:r=${FX_FPS}:d=${len.toFixed(3)},noise=alls=100:allf=t+u,format=rgba,`
        + `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip(${local},0,1)',scale=1920:1080:flags=neighbor,format=yuva420p,fps=${FPS},setpts=PTS+${from.toFixed(3)}/TB[noise]`);
      g.push(`[${cur}][noise]overlay=format=yuv420:eof_action=pass[v2]`);
      cur = 'v2';
    }
  }
  g.push(`[${cur}]format=yuv420p,fade=t=in:st=0:d=${FADE_IN},fade=t=out:st=${Math.max(0, dur - FADE_OUT).toFixed(2)}:d=${FADE_OUT}[v]`);

  // 音: 声を揃えてから効果音を足し、最後にリミッター
  const vEnd = Math.min(voiceEnd, dur);
  g.push(`[0:a]aresample=48000,afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0, vEnd - FADE_OUT).toFixed(2)}:d=${FADE_OUT},loudnorm=I=${LOUDNESS}:TP=-1.5:LRA=11[voice]`);
  const labels = ['[voice]'];
  sounds.forEach((s, k) => {
    const chain = [`[${s.input}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`];
    chain.push(`atrim=start=${s.skip.toFixed(3)}${s.len != null ? `:duration=${s.len.toFixed(3)}` : ''},asetpts=PTS-STARTPTS`);
    if (s.delay > 0) chain.push(`adelay=${Math.round(s.delay * 1000)}:all=1`);
    chain.push(`volume='${s.volume}':eval=frame`);
    if (s.fadeIn) chain.push(`afade=t=in:st=${s.delay.toFixed(3)}:d=${s.fadeIn}`);
    if (s.fadeOut && s.len != null) {
      const d = Math.min(s.fadeOut, s.len);
      chain.push(`afade=t=out:st=${(s.delay + s.len - d).toFixed(3)}:d=${d.toFixed(3)}`);
    }
    g.push(`${chain.join(',')}[se${k}]`);
    labels.push(`[se${k}]`);
  });
  if (labels.length > 1) {
    g.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=first,alimiter=limit=0.89:level=false[a]`);
  } else {
    g.push('[voice]anull[a]');
  }
  return g.join(';\n');
}

const fmtDate = (d) => `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6, 8)}`;

// npm run upload が読む概要欄・meta.json・render.json（version 2、mp4 の SHA-256）。
export function descriptionText(project, start) {
  const { source, upload } = project;
  const url = `https://youtube.com/watch?v=${source.videoId}&t=${Math.floor(start)}s`;
  return [
    upload.intro,
    '※このチャンネルは非公式のファン制作です。',
    '',
    '◆出典',
    `${source.title}（${fmtDate(source.uploadDate)}）`,
    url,
    '',
    '◆梢桃音 公式チャンネル',
    'https://www.youtube.com/@KozueMone',
    '',
    '◆ボタンで遊べるサイト「もねボタン」',
    'https://furen-button.github.io/mone-button/',
    '',
    '#梢桃音 #にじさんじ #にじさんじ切り抜き',
    '',
  ].join('\n');
}

function writeSidecars(project, out, { start, dur, projectName }) {
  const { source, upload } = project;
  if (!upload?.title) throw new Error('プロジェクトに upload.title が無い');
  const base = out.replace(/\.mp4$/u, '');
  const bytes = fs.readFileSync(out);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const url = `https://www.youtube.com/watch?v=${source.videoId}`;
  fs.writeFileSync(`${base}.youtube.txt`, descriptionText(project, start));
  fs.writeFileSync(`${base}.meta.json`, `${JSON.stringify({
    tags: upload.tags || [],
    upload: { title: upload.title, categoryId: '24', containsSyntheticMedia: false },
    sources: [{ videoId: source.videoId, title: source.title, url, uploadDate: source.uploadDate, start, end: start + dur }],
  }, null, 2)}\n`);
  fs.writeFileSync(`${base}.render.json`, `${JSON.stringify({
    version: 2, generatedAt: new Date().toISOString(), tool: 'reading-video', project: projectName,
    video: path.basename(out), videoBytes: bytes.length, videoSha256: sha, totalSec: dur,
    source: { videoId: source.videoId, file: source.file, start, end: start + dur },
  }, null, 2)}\n`);
  console.log(`📝 概要欄・meta.json・render.json → ${path.relative(ROOT, base)}.*`);
}

// プロジェクトの sounds を、出力の時刻に合わせた効果音の入力にする。
function planSounds(project, { start, dur, fx, noiseKf, firstInput }) {
  const out = [];
  for (const s of project.scenes?.sounds || []) {
    const file = path.resolve(ROOT, s.file);
    if (!fs.existsSync(file)) {
      console.warn(`⚠️  効果音が無いので省く: ${s.file}`);
      continue;
    }
    const begin = Math.max(s.from, start);
    const end = Math.min(s.to ?? Infinity, start + dur);
    if (end <= begin) continue;
    const o = (v) => v - start;
    let volume;
    if (s.gain === 'noise') volume = `clip(${noiseExpr(fx, noiseKf, 't')}/0.3,0,3)`;
    else if (Array.isArray(s.gain)) volume = `pow(10,(${kfExpr(s.gain.map(([t, db]) => [o(t), db]))})/20)`;
    else volume = `pow(10,${s.gain ?? 0}/20)`;
    out.push({
      file, loop: Boolean(s.loop), input: firstInput + out.length,
      skip: begin - s.from, delay: o(begin), len: Number.isFinite(end) && s.to != null ? end - begin : null,
      volume, fadeIn: begin === s.from ? s.fadeIn : 0, fadeOut: s.to != null && end === s.to ? s.fadeOut : 0,
    });
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const projectPath = path.join(ROOT, 'scripts/reading-video/projects', `${opts.project}.json`);
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  const { source, avatar, columns } = project;
  const scenes = project.scenes || {};
  const src = path.resolve(ROOT, source.file);
  if (!fs.existsSync(src)) throw new Error(`元動画が無い: ${src}`);

  const from = opts.from ? Number(opts.from) : 0;
  const start = source.start + from;
  const end = source.end + (scenes.ending?.epilogue || 0);
  const dur = opts.limit ? Math.min(Number(opts.limit), end - start) : end - start;
  const out = path.resolve(ROOT, opts.out || project.output);
  const work = path.join(ROOT, 'cache/reading-video', opts.project);
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });

  if (opts.metaOnly) {
    writeSidecars(project, out, { start, dur, projectName: opts.project });
    return;
  }
  const chrome = resolveChrome();
  const { shot, fileUrl, hostPath } = makeShooter(chrome);
  const faces = fontFace(fileUrl);
  const title = opts.title || project.title;
  // 暗転の中で読む列（dark）と結びで読む列（off）は右の台本に出さない
  const stripCols = columns.filter(([, , kind]) => kind !== 'dark' && kind !== 'off');
  const breaks = scenes.scriptBreaks || [];
  const o = (v) => v - start;

  console.log('🖼  パネルと台本の帯を描画');
  const palettes = (scenes.palette || [[source.start, 'night']]).map(([t, name]) => [o(t), name]);
  const panelPngs = {};
  for (const name of new Set(palettes.map(([, n]) => n))) {
    panelPngs[name] = shot(work, `panel-${name}`, panelHtml({ title, date: project.date, name: project.name, faces, palette: name }), PANEL_W, 1080);
  }
  const stripPng = shot(work, 'strip', stripHtml({ columns: stripCols, faces, breaks }), stripWidth(0, stripCols, breaks), TEXT_H);

  const layout = { LEFT_W, PANEL_W, TEXT_Y, TEXT_H, PITCH, MARGIN, CX, sparkleX: LEFT_W + CX, sparkleY: TEXT_Y + 100 };
  const fx = fxConfig({ ...project, title }, { start, duration: dur, layout });
  let fxRender = null;
  if (project.scenes) {
    const eraseAt = fx.erase?.at;
    const paletteAt = (t) => palettes.filter(([pt]) => pt <= t).at(-1)?.[1] || palettes[0][1];
    const eraseHtml = fx.erase ? eraseColumnsHtml({
      columns: stripCols, at: eraseAt, scrollAt: (t) => scrollX(stripCols, start, t, breaks), layout,
      lefts: (() => { const L = stripLayout(stripCols, breaks); return L.xs.map((x) => MARGIN + L.last - x); })(),
    }) : '';
    const pagePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fx-page.js');
    const html = fxHtml({
      faces, config: fx, colCss: COL_CSS, eraseHtml, layout,
      panelUrl: fileUrl(panelPngs[paletteAt(eraseAt ?? 0)]), pageUrl: fileUrl(pagePath),
    });
    fxRender = await renderFx({ chrome, hostPath, fileUrl, work, html, pageSource: fs.readFileSync(pagePath, 'utf8') + fs.readFileSync(panelPngs[paletteAt(eraseAt ?? 0)]).length, duration: dur });
  }

  // 入力: 0 元動画 / 1 台本の帯 / パネル / 止め絵 / 演出のコマ / 効果音
  const args = ['-y', '-v', 'error', '-stats', '-ss', String(start), '-t', dur.toFixed(3), '-i', src, '-i', stripPng];
  const inputs = { strip: 1, panels: {} };
  let next = 2;
  for (const [name, png] of Object.entries(panelPngs)) {
    args.push('-i', png);
    inputs.panels[name] = next++;
  }
  let freeze = null;
  if (scenes.freeze && scenes.freeze.to > start && scenes.freeze.from < start + dur) {
    const png = path.join(work, 'freeze.png');
    execFileSync(process.env.FFMPEG_BIN || 'ffmpeg', ['-y', '-v', 'error', '-ss', String(scenes.freeze.from), '-i', src, '-frames:v', '1', png]);
    args.push('-i', png);
    inputs.freeze = next++;
    freeze = { from: o(scenes.freeze.from), to: o(scenes.freeze.to) };
  }
  if (fxRender) {
    args.push('-i', fxRender.video);
    inputs.fx = next++;
  }
  const noiseKf = (scenes.blackout?.noise || []).map(([t, v]) => [o(t), v]);
  const sounds = planSounds(project, { start, dur, fx, noiseKf, firstInput: next });
  for (const s of sounds) {
    if (s.loop) args.push('-stream_loop', '-1');
    args.push('-i', s.file);
  }

  const filterPath = path.join(work, 'filter.txt');
  fs.writeFileSync(filterPath, buildFilter({
    avatar, scroll: scrollExpr(stripCols, start, breaks), dur, inputs, palettes,
    saturation: (scenes.saturation || []).map(([t, v]) => [o(t), v]), freeze, fx: project.scenes ? fx : null,
    noiseKf, sounds, voiceEnd: source.end - start,
  }));
  console.log(`🎬 合成 ${dur.toFixed(1)} 秒 → ${path.relative(ROOT, out)}`);
  execFileSync(process.env.FFMPEG_BIN || 'ffmpeg', [
    ...args,
    '-filter_complex_script', filterPath,
    '-map', '[v]', '-map', '[a]', '-t', dur.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart',
    out,
  ], { stdio: 'inherit' });
  console.log(`✅ 完成: ${path.relative(ROOT, out)}`);
  writeSidecars(project, out, { start, dur, projectName: opts.project });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
