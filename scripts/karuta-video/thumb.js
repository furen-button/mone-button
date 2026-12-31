#!/usr/bin/env node
// かるた動画の横サムネイル（1280x720）。作った札の読み札を敷き詰め、題字の札・見せたい句の札・本人の顔を重ねる。
//   node scripts/karuta-video/thumb.js --project mone-karuta-2025 [--title 迷言かるた] [--out <jpg>]
// --title は題字の最後の行（lines の末尾）だけを差し替える。別案を作るときに --out と一緒に使う。
// 文字・句・顔はプロジェクトの thumbnail で決める。読み札の PNG は karutaVideo が作ったものを使う。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { CARD_H, CARD_W, FONT_FILES, fontFaces, readCardHtml } from './cards.js';
import { makeShooter, resolveChrome } from '../lib/chrome-render.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const W = 1280;
const H = 720;
const FONTS = path.join(ROOT, 'assets/create-video/fonts');
const esc = (s) => String(s).replace(/[&<>"]/gu, (c) => `&#${c.charCodeAt(0)};`);

// 縁を重ねた縦書きの字（SVG。角を丸くするため）。太い縁 → 白い縁 → 塗りの順に全部の字を重ねる。
const vertical = ({ text, x, y, size, fill }, n) => {
  const chars = (attrs) => [...text].map((c, i) => `<text x="${x + size / 2}" y="${y + size * (i * 0.98 + 0.88)}" font-size="${size}" text-anchor="middle" ${attrs}>${esc(c)}</text>`).join('');
  return `<defs><linearGradient id="g${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${fill[0]}"/><stop offset="1" stop-color="${fill[1]}"/></linearGradient></defs>
${chars('stroke="#3b1230" stroke-width="32"')}${chars('stroke="#fff" stroke-width="18"')}${chars(`fill="url(#g${n})"`)}`;
};

export function thumbHtml({ url, cards, hero, face, mark, lines, badge, faceBox, brush }) {
  const cw = 196;
  const ch = Math.round(cw * hero.ratio);
  const tiles = Array.from({ length: 45 }, (_, i) => {
    const col = i % 9;
    const row = Math.floor(i / 9);
    return `<img src="${url(cards[(i * 7) % cards.length])}" style="left:${col * (cw + 10) - 190}px;top:${row * (ch + 10) - 260 - (col % 2) * 90}px;width:${cw}px">`;
  }).join('');
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:t;src:url('${url(path.join(FONTS, 'DelaGothicOne-Regular.ttf'))}')}
@font-face{font-family:b;src:url('${url(path.join(FONTS, brush))}')}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#fff}
.bg{position:absolute;inset:-60px;transform:rotate(-7deg)}.bg img{position:absolute;box-shadow:0 5px 12px #0005}
.veil{position:absolute;inset:0;background:radial-gradient(circle at 76% 45%,#ffe3f1f2 0,#ffb9dcd0 32%,#f58cc3a0 62%,#c65aa890 100%)}
.face{position:absolute;filter:drop-shadow(5px 0 0 #fff) drop-shadow(-5px 0 0 #fff) drop-shadow(0 5px 0 #fff) drop-shadow(0 -5px 0 #fff) drop-shadow(0 8px 12px #5a1a4a88)}
.hero{position:absolute;left:396px;top:88px;width:424px;transform:rotate(6deg);filter:drop-shadow(0 10px 14px #0008)}
.main{position:absolute;left:26px;top:20px;width:470px;height:680px;transform:rotate(-3deg);border-radius:12px;background:linear-gradient(160deg,#3f8a34,#2b6526);box-shadow:0 12px 26px #0009}
.paper{position:absolute;inset:22px;background:radial-gradient(ellipse at 30% 20%,#fffdf4,#f5edd8 75%,#eadfc4)}
.mark{position:absolute;right:12px;top:12px;width:112px;height:112px;border-radius:50%;background:#e2382b;color:#fff;font:84px/104px b;text-align:center;-webkit-text-stroke:3px #fff}
.title{position:absolute;inset:0;overflow:visible;font-family:t;stroke-linejoin:round}
.badge{position:absolute;left:700px;top:548px;width:148px;height:148px;border-radius:50%;background:#ffe03a;border:8px solid #fff;box-shadow:0 0 0 6px #3b1230,0 8px 14px #0008;transform:rotate(-8deg);font-family:t;color:#d3172c;text-align:center;line-height:1}
.badge b{display:block;font-size:64px;margin-top:22px}.badge span{font-size:36px;color:#3b1230}
</style><div class="bg">${tiles}</div><div class="veil"></div>
<img class="face" src="${url(face)}" style="left:${faceBox.x}px;top:${faceBox.y}px;width:${faceBox.w}px">
<img class="hero" src="${url(hero.file)}">
<div class="main"><div class="paper"><svg class="title" width="426" height="636">${lines.map(vertical).join('')}</svg><div class="mark">${esc(mark)}</div></div></div>
${badge ? `<div class="badge"><b>${esc(badge[0])}</b><span>${esc(badge[1])}</span></div>` : ''}`;
}

function readRecord(dir, kana) {
  const file = fs.readdirSync(dir).find((f) => f.endsWith(`-${kana}.json`));
  if (!file) throw new Error(`札がまだ無い: ${kana}`);
  return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
}

function main() {
  const { values } = parseArgs({ options: { project: { type: 'string' }, title: { type: 'string' }, out: { type: 'string' } } });
  if (!values.project || !/^[\w-]+$/u.test(values.project)) throw new Error('--project <名前> が必要です');
  const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/karuta-video/projects', `${values.project}.json`), 'utf8'));
  const t = project.thumbnail;
  if (!t) throw new Error('プロジェクトに thumbnail がありません');
  const dir = path.join(ROOT, 'output/karuta', values.project);
  const read = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => [f.slice(3, -5), path.join(ROOT, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).pngs.read)]);
  const heroInfo = readRecord(dir, t.hero);
  const { shot, fileUrl } = makeShooter(resolveChrome());
  const { ffmpeg } = resolveFfmpeg();
  const out = path.resolve(ROOT, values.out || (project.output || `output/karuta/${values.project}.mp4`).replace(/\.mp4$/u, '.thumbnail.jpg'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'karuta-thumb-'));
  try {
    // 見せたい句の札は、左側が題字の札の下に入るので、字を右へ寄せて描き直す
    const faces = fontFaces(FONTS, fileUrl, project.assets?.fonts || {});
    const heroHtml = readCardHtml({ faces, kana: heroInfo.kana, phrase: heroInfo.phrase })
      .replace('</style>', `.col{transform:translateX(${t.heroShift ?? 66}px)}</style>`);
    const lines = t.lines.map((l, i) => (values.title && i === t.lines.length - 1 ? { ...l, text: values.title } : l));
    const html = thumbHtml({ ...t, lines, url: fileUrl, cards: read.map(([, f]) => f),
      hero: { file: shot(work, 'hero', heroHtml, CARD_W, CARD_H), ratio: CARD_H / CARD_W },
      face: path.join(ROOT, t.face), brush: project.assets?.fonts?.brush || FONT_FILES.brush });
    const image = shot(work, 'thumb', html, W, H);
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', image, '-q:v', '2', '-pix_fmt', 'yuvj444p', out]);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  console.log(`🖼️  ${path.relative(ROOT, out)}（${Math.round(fs.statSync(out).size / 1024)} KB）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
