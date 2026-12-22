#!/usr/bin/env node
// 長い歌のテロップ（telops.song.clips）の歌詞・時刻を直す確認ページ。
//   node scripts/create-video/song-telop-review.js review --config <preset>          ページを作る
//   node scripts/create-video/song-telop-review.js apply  --config <preset> <file|->  コピーした変更をプリセットへ書く
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { clipSourcePathFor } from './clip.js';
import { DEFAULTS, deepMerge, projectRoot } from './config.js';
import { resolveFfmpeg } from './ffmpeg.js';
import { collectClips } from './select.js';
import { songClipErrors } from './song-telop.js';

/** 変更（{ base: clip }）を元のプリセットへ重ねる。誤りや知らないクリップがあれば何も変えずに投げる。 */
export function applySongChanges(preset, changes) {
  const clips = preset.telops?.song?.clips ?? {};
  const errors = [];
  for (const [base, clip] of Object.entries(changes)) {
    if (!Object.hasOwn(clips, base)) {
      errors.push(`${base}: プリセットに無いクリップです。`);
      continue;
    }
    errors.push(...songClipErrors(clip).map((message) => `${base}: ${message}`));
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
  const next = structuredClone(preset);
  Object.assign(next.telops.song.clips, structuredClone(changes));
  return next;
}

function pageClient(rows) {
  const $ = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const original = new Map(rows.map((row) => [row.base, JSON.stringify(row.clip)]));
  const out = document.getElementById('out');
  const status = document.getElementById('status');
  const refresh = () => {
    const changed = rows.filter((row) => JSON.stringify(row.clip) !== original.get(row.base));
    out.value = changed.length ? JSON.stringify(Object.fromEntries(changed.map((row) => [row.base, row.clip]))) : '';
    status.textContent = `変更 ${changed.length} 曲`;
  };
  const round = (value) => Math.round(value * 100) / 100;
  for (const row of rows) {
    const { clip } = row;
    const video = $('video', { src: `media/${row.base}.mp4`, controls: true, preload: 'metadata' });
    const overlay = $('div', { className: 'overlay' });
    const list = $('div', { className: 'list' });
    const play = (at) => { video.currentTime = Math.max(0, at); video.play(); };
    const time = (get, set, label) => {
      const input = $('input', { type: 'number', step: 0.01, min: 0, value: get(), ariaLabel: label });
      const change = (value) => { set(round(value)); input.value = get(); refresh(); };
      input.onchange = () => change(Number(input.value));
      return $('span', { className: 'time' }, `${label} `, input, $('button', { textContent: '今', title: '再生位置の時刻を入れる', onclick: () => change(video.currentTime) }));
    };
    const draw = () => {
      list.replaceChildren();
      if (clip.mode === 'count') {
        clip.times.forEach((_, i) => list.append($('div', { className: 'line' }, `×${i + 1} `, time(() => clip.times[i], (v) => { clip.times[i] = v; }, '歌い出し'),
          $('button', { textContent: '▶', onclick: () => play(clip.times[i] - 0.5) }),
          $('button', { textContent: '消す', onclick: () => { clip.times.splice(i, 1); draw(); refresh(); } }))));
        list.append($('button', { textContent: '＋ 今の位置に 1 回足す', onclick: () => { clip.times.push(round(video.currentTime)); clip.times.sort((a, b) => a - b); draw(); refresh(); } }));
        return;
      }
      clip.lines.forEach((line, i) => {
        const box = $('div', { className: 'line' });
        line.parts.forEach((part) => {
          const text = $('input', { value: part.text, className: 'text', ariaLabel: '歌詞' });
          text.onchange = () => { part.text = text.value; refresh(); };
          box.append($('div', {}, text, time(() => part.at, (v) => { part.at = v; }, '歌い出し')));
        });
        box.append(time(() => line.end, (v) => { line.end = v; }, '消える'), $('button', { textContent: '▶', onclick: () => play(line.parts[0].at - 0.5) }),
          $('button', { textContent: 'この行を消す', onclick: () => { clip.lines.splice(i, 1); draw(); refresh(); } }));
        list.append(box);
      });
      list.append($('button', { textContent: '＋ 今の位置に 1 行足す', onclick: () => {
        const at = round(video.currentTime);
        clip.lines.push({ parts: [{ text: '歌詞', at }], end: round(at + 1.5) });
        clip.lines.sort((a, b) => a.parts[0].at - b.parts[0].at);
        draw(); refresh();
      } }));
    };
    const tick = () => {
      const t = video.currentTime;
      overlay.replaceChildren();
      if (clip.mode === 'count') {
        const n = clip.times.filter((at) => at <= t).length;
        if (n) overlay.append($('b', { textContent: `${clip.word} ×${n}` }));
      } else {
        const line = clip.lines.find((item) => item.parts[0].at <= t && t < item.end);
        line?.parts.forEach((part, i) => {
          const end = line.parts[i + 1]?.at ?? Math.max(part.at + 0.1, line.end - 0.25);
          const p = Math.max(0, Math.min(1, (t - part.at) / (end - part.at))) * 100;
          const span = $('b', { textContent: part.text });
          span.style.background = `linear-gradient(90deg,#ff4fa0 ${p}%,#c8b8e0 ${p}%)`;
          span.style.backgroundClip = 'text'; span.style.color = 'transparent';
          overlay.append(span);
        });
      }
      requestAnimationFrame(tick);
    };
    draw();
    requestAnimationFrame(tick);
    document.querySelector('main').append($('section', {}, $('h2', { textContent: `${row.title}（${clip.mode === 'count' ? '数える' : '歌詞'}）` }),
      $('div', { className: 'row' }, $('div', { className: 'player' }, video, overlay), list)));
  }
  document.getElementById('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(out.value); } catch { out.select(); document.execCommand('copy'); }
    status.textContent = 'コピーしました';
  };
  refresh();
}

export function songReviewPage(rows) {
  const data = JSON.stringify(rows).replace(/</gu, '\\u003c');
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>長い歌のテロップの調整</title><style>
body{margin:0;background:#17141f;color:#f2eff8;font:15px/1.6 system-ui,sans-serif}header,main{max-width:1300px;margin:auto;padding:12px 20px}
header{position:sticky;top:0;z-index:2;background:#241f33;max-width:none}h1{font-size:18px;margin:0}h2{font-size:18px;margin:0 0 8px}
section{background:#211c2d;border-radius:10px;padding:16px;margin:16px 0}.row{display:grid;grid-template-columns:minmax(300px,560px) 1fr;gap:20px}
.player{position:sticky;top:110px;align-self:start}video{width:100%;display:block}.overlay{height:60px;text-align:center;font-size:34px;white-space:pre;color:#ff4fa0;background:#fff;border-radius:0 0 8px 8px}
.line{border-bottom:1px solid #3d3550;padding:6px 0}input{background:#100e16;color:#fff;border:1px solid #6d5f88;border-radius:4px;padding:4px;font:inherit;width:76px}.text{width:150px;margin-right:10px}
button{background:#4a3a66;color:#fff;border:0;border-radius:5px;padding:5px 10px;margin:2px 4px;cursor:pointer;font:inherit}#out{width:100%;height:34px;background:#100e16;color:#cbb;box-sizing:border-box}
@media(max-width:800px){.row{grid-template-columns:1fr}.player{position:static}}</style>
<header><h1>長い歌のテロップの調整</h1>再生しながら時刻と歌詞を直し、「変更をコピー」した文字を Claude に貼り付けてください。 <button id="copy">変更をコピー</button><span id="status"></span><textarea id="out" readonly aria-label="変更"></textarea></header>
<main></main><script>(${pageClient.toString()})(${data})</script></html>`;
}

function main(argv) {
  const [command, ...rest] = argv;
  const at = rest.indexOf('--config');
  const file = at >= 0 ? path.resolve(rest[at + 1] ?? '') : null;
  if (!['review', 'apply'].includes(command) || !file) {
    throw new Error('使い方: song-telop-review.js <review|apply> --config <preset> [変更のファイル | -]');
  }
  const preset = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (command === 'apply') {
    const source = rest.filter((_, i) => i !== at && i !== at + 1)[0];
    const changes = JSON.parse(fs.readFileSync(source === '-' ? 0 : path.resolve(source ?? ''), 'utf8'));
    fs.writeFileSync(file, `${JSON.stringify(applySongChanges(preset, changes), null, 2)}\n`);
    console.log(`📝 ${Object.keys(changes).length} 曲を ${path.relative(projectRoot, file)} に書きました`);
    return;
  }
  const config = deepMerge(DEFAULTS, preset);
  const { ffmpeg } = resolveFfmpeg();
  const outDir = path.join(projectRoot, 'output/song-telop', path.basename(file, '.json').replace(/^config-/u, ''));
  fs.mkdirSync(path.join(outDir, 'media'), { recursive: true });
  const rows = collectClips(config)
    .filter((clip) => ['lyrics', 'count'].includes(config.telops.song.clips[clip.base]?.mode))
    .map((clip) => ({ base: clip.base, title: String(clip.data.serif).replace(/\r?\n/gu, ''), clip: config.telops.song.clips[clip.base], source: clipSourcePathFor(clip, config) }));
  for (const row of rows) {
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', row.source, '-vf', 'scale=640:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '15',
      '-c:a', 'aac', '-movflags', '+faststart', path.join(outDir, 'media', `${row.base}.mp4`)]);
  }
  fs.writeFileSync(path.join(outDir, 'review.html'), songReviewPage(rows.map(({ base, title, clip }) => ({ base, title, clip }))));
  console.log(`📝 ${path.relative(projectRoot, path.join(outDir, 'review.html'))}（${rows.length} 曲）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  }
}
