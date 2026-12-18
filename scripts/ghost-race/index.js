#!/usr/bin/env node
// もねち算の検証動画のゴースト対決を、ラウンドごとの mp4 にする。
//   npm run ghostRace -- [--round tofu,goblin] [--no-digest] [--concat]
// 画面（parts/ghost-race/draw.js）は headless Chrome で透過の中間動画にし、左上のダイジェストの枠には
// もねちの配信の区間（draw.js の plan）を yt-dlp で取って敷く。データは output/monechi-zan/data.json（入力ページで編集）。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { downloadHighQuality } from '../create-video/assets.js';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { chromePaths, renderFrameSheets, resolveChrome, sheetKey } from '../lib/chrome-render.js';
import { OUT_DIR, ROOT, loadParts, readData, writeRoundsJs } from './data.js';

const FPS = 30;
const DG = { x: 40, y: 140, w: 1216, h: 684 }; // draw.js のダイジェストの枠と同じ
const CLIP_DIR = path.join(ROOT, 'cache/ghost-race/clips');
const DIGEST_GAIN_DB = 5; // 高画質キャッシュの -23 LUFS から少し上げる

function parseArgs(argv) {
  const opts = { rounds: null, digest: true, concat: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--round') opts.rounds = argv[++i].split(',').filter(Boolean);
    else if (a === '--no-digest') opts.digest = false;
    else if (a === '--concat') opts.concat = true;
    else throw new Error(`知らない引数: ${a}`);
  }
  return opts;
}

function pageHtml(chrome, round, { tile }) {
  const { fileUrl } = chromePaths(chrome);
  const u = (p) => fileUrl(path.join(ROOT, p));
  let canvases = '';
  for (let k = 0; k < tile * tile; k += 1) {
    canvases += `<canvas width="1920" height="1080" style="left:${(k % tile) * 1920}px;top:${Math.floor(k / tile) * 1080}px"></canvas>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Dela';src:url('${u('assets/create-video/fonts/DelaGothicOne-Regular.ttf')}')}
@font-face{font-family:'RocknRoll';src:url('${u('assets/create-video/fonts/RocknRollOne-Regular.ttf')}')}
html,body{margin:0;background:transparent;overflow:hidden}canvas{position:absolute}</style>
<script src="${u('parts/_canvas/util.js')}"></script><script src="${u('parts/ghost-race/draw.js')}"></script></head>
<body>${canvases}<script>
const face=new Image();face.src='${u('assets/face-focus/mone/crop/0002_f00279546_r5_crop.png')}';
globalThis.PartsAssets={moneFace:face};
const opts=${JSON.stringify(round)};
Promise.all([document.fonts.load("40px 'Dela'",'あ'),document.fonts.load("40px 'RocknRoll'",'あ'),new Promise(r=>{face.onload=r;face.onerror=r})]).then(()=>{
const first=Number(new URLSearchParams(location.search).get('first')||0);
const P=Parts['ghost-race'];
document.querySelectorAll('canvas').forEach((c,k)=>{const f=first+k;P.draw(c.getContext('2d'),f/${FPS},opts,f);});
});</script></body></html>`;
}

// ダイジェストの区間を高画質で取る（cache/ghost-race/clips/<videoId>/<from>-<to>.mp4）。失敗したら null
function fetchClip(seg) {
  const from = Math.max(0, Math.floor(seg.from * 10) / 10);
  const to = Math.ceil((seg.from + (seg.t1 - seg.t0) + 0.5) * 10) / 10;
  const file = path.join(CLIP_DIR, seg.videoId, `${from.toFixed(1)}-${to.toFixed(1)}.mp4`);
  if (fs.existsSync(file)) return { file, offset: seg.from - from };
  try {
    console.log(`📥 ${seg.videoId} ${from}〜${to} 秒`);
    downloadHighQuality({ videoId: seg.videoId, startTime: from, endTime: to }, file, { normalize: true });
    return { file, offset: seg.from - from };
  } catch (error) {
    console.warn(`⚠️ 取れなかった: ${seg.videoId} ${from}〜${to}（${error.message.split('\n')[0]}）`);
    for (const f of [file, `${file}.raw.mp4`]) fs.rmSync(f, { force: true });
    return null;
  }
}

// 黒の下地 → ダイジェストの区間 → 透過の画面 の順に重ね、区間の音を時刻どおりに混ぜる
function compose({ ffmpeg, overlay, clips, end, out }) {
  const args = ['-y', '-v', 'error', '-i', overlay];
  const fv = [`color=c=black:s=1920x1080:r=${FPS}:d=${end.toFixed(3)}[base0]`];
  const fa = [];
  let base = 'base0';
  clips.forEach((c, i) => {
    const n = i + 1;
    const len = c.t1 - c.t0;
    args.push('-ss', c.offset.toFixed(3), '-t', (len + 0.05).toFixed(3), '-i', c.file);
    fv.push(`[${n}:v]fps=${FPS},scale=${DG.w}:${DG.h}:force_original_aspect_ratio=increase,crop=${DG.w}:${DG.h},setsar=1,setpts=PTS-STARTPTS+${c.t0.toFixed(3)}/TB[c${n}]`);
    fv.push(`[${base}][c${n}]overlay=${DG.x}:${DG.y}:eof_action=pass[base${n}]`);
    base = `base${n}`;
    const fadeOut = Math.max(0, len - 0.08);
    fa.push(`[${n}:a]aresample=48000,asetpts=PTS-STARTPTS,atrim=0:${len.toFixed(3)},afade=t=in:d=0.04,afade=t=out:st=${fadeOut.toFixed(3)}:d=0.08,volume=${DIGEST_GAIN_DB}dB,adelay=${Math.round(c.t0 * 1000)}:all=1[a${n}]`);
  });
  fv.push(`[${base}][0:v]overlay=0:0:shortest=0,format=yuv420p,trim=0:${end.toFixed(3)}[v]`);
  if (fa.length) fa.push(`${clips.map((_, i) => `[a${i + 1}]`).join('')}amix=inputs=${clips.length}:normalize=0:duration=longest,apad,atrim=0:${end.toFixed(3)}[a]`);
  else fa.push(`anullsrc=r=48000:cl=stereo,atrim=0:${end.toFixed(3)}[a]`);
  args.push('-filter_complex', [...fv, ...fa].join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-crf', '20', '-preset', 'fast', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', out);
  execFileSync(ffmpeg, args, { stdio: 'inherit' });
}

async function renderRound({ chrome, ffmpeg, round, index, digest }) {
  const P = globalThis.Parts['ghost-race'];
  const opts = { ...round, digestHole: digest };
  const plan = P.plan(opts);
  const frames = Math.ceil(plan.end * FPS);
  const tile = 4;
  const html = pageHtml(chrome, opts, { tile });
  const src = fs.readFileSync(path.join(ROOT, 'parts/ghost-race/draw.js'), 'utf8');
  console.log(`🎬 [${index}] ${round.round} ${round.title}（${plan.end.toFixed(1)} 秒）`);
  const { video: overlay } = await renderFrameSheets({
    chrome, dir: path.join(ROOT, 'cache/ghost-race/frames', `${round.key}-${sheetKey(html, src)}`), html, frames, fps: FPS, tile, concurrency: 6, label: round.title,
  });
  const clips = [];
  if (digest) {
    for (const seg of plan.segments) {
      const got = fetchClip(seg);
      if (got) clips.push({ ...seg, ...got });
    }
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const out = path.join(OUT_DIR, `${String(index).padStart(2, '0')}-${round.key}.mp4`);
  compose({ ffmpeg, overlay, clips, end: plan.end, out });
  console.log(`✅ 完成: ${path.relative(ROOT, out)}（ダイジェスト ${clips.length}/${digest ? plan.segments.length : 0} 区間）`);
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  await loadParts();
  const data = readData();
  const rounds = writeRoundsJs(data);
  const chrome = resolveChrome();
  const { ffmpeg } = resolveFfmpeg();
  const outs = [];
  for (const [i, round] of rounds.entries()) {
    if (opts.rounds && !opts.rounds.includes(round.key)) continue;
    outs.push(await renderRound({ chrome, ffmpeg, round, index: i + 1, digest: opts.digest }));
  }
  if (opts.rounds && !outs.length) throw new Error(`そのラウンドがありません（入力の誤りがあると除かれます）: ${opts.rounds.join(',')}`);
  if (opts.concat) {
    const all = rounds.map((r, i) => path.join(OUT_DIR, `${String(i + 1).padStart(2, '0')}-${r.key}.mp4`)).filter((f) => fs.existsSync(f));
    const list = path.join(OUT_DIR, 'list.txt');
    fs.writeFileSync(list, all.map((f) => `file '${f}'`).join('\n'));
    const out = path.join(OUT_DIR, 'all-rounds.mp4');
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], { stdio: 'inherit' });
    console.log(`✅ 完成: ${path.relative(ROOT, out)}`);
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
