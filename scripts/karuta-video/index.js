#!/usr/bin/env node
// もねちかるた: 梢桃音さんの迷言・名言で作った「あいうえおかるた」の横動画を作る。
//
//   npm run karutaVideo -- --project mone-karuta-2025 [--only お,ほ] [--out <mp4>] [--meta-only]
//
// 札ごとの動画と確認用のコマを output/karuta/<project>/<NN>-<仮名>.mp4 / .png に出し、入力が変わらなければ作り直さない。
// --only は指定した札だけを作って確認用に出し、全体はつながない（開発中に繰り返す用）。
// 流れ: オープニング → 札ごとに「和柄に赤丸の仮名の札カード（配信日・配信タイトル）」→「クリップ」。
// クリップでは、句を言った時刻（at）に縦書きの読み札が右から入り、字幕は札の左へ寄る。札は五十音順。
// 場面は public/data のクリップ（clip: <base>）か、配信の区間（source: { videoId, start, end, title, uploadDate }）で書く。
// どちらも高画質キャッシュ（createVideo と同じ cache/createVideo/<videoId>/<base>.mp4。無ければ取る）を使う。
// source の base は karuta-<videoId>-<start>-<end>（public/data には置かない＝サイトのボタンにしない）。絵は headless Chrome で PNG に撮り、ffmpeg で札ごとのセグメントにしてからつなぐ。
// mp4 の隣に npm run upload 用の .youtube.txt / .meta.json / .render.json も書く。設定は scripts/karuta-video/projects/<name>.json。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeShooter, resolveChrome } from '../lib/chrome-render.js';
import { readAllClips } from '../create-video/select.js';
import { resolveClipSource } from '../create-video/clip.js';
import { cacheRoot, downloadHighQuality } from '../create-video/assets.js';
import {
  CARD_H, CARD_W, H, SUB_H, SUB_W, SUB_X_FULL, SUB_Y, W, cardX as cardXFor, subXBeside,
  fontFaces, gojuonIndex, kanaCardHtml, kanaOf, openingHtml, orderCards, readCardHtml, splitSubtitles, subtitleHtml, subtitleText,
} from './cards.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FONT_DIR = path.join(ROOT, 'assets/create-video/fonts');
const SE_DIR = path.join(ROOT, 'assets/create-video/se');
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_BIN || 'ffprobe';
const FPS = 30;
const AR = 48000;
export const KANA_SEC = 2.0; // 札カードの長さ
export const FADE_SEC = 0.4; // 読み札がフェードインする時間（字幕も同じ時間で寄る）
const VOICE_GAIN_DB = 7; // キャッシュは -23 LUFS。YouTube 向けに -16 付近へ上げる
const SE = {
  opening: { file: '和太鼓でドドン.mp3', at: 0.1, volume: 0.5 },
  kana: { file: '和太鼓でドン.mp3', at: 0.05, volume: 0.5 },
  read: { file: '拍子木1.mp3', at: 0, volume: 0.35 },
};

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (key === 'meta-only') {
      opts.metaOnly = true;
      continue;
    }
    if (!['project', 'only', 'out'].includes(key)) throw new Error(`不明な引数: ${argv[i]}`);
    opts[key] = argv[i + 1];
    i += 1;
  }
  if (!opts.project) throw new Error('--project <name> を指定する（scripts/karuta-video/projects/<name>.json）');
  return opts;
}

const fmtDate = (d) => (d ? `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6, 8)}` : '');
const fmtTime = (sec) => {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const pad6 = (n) => String(Math.floor(n)).padStart(6, '0');

// 札の場面を、public/data のクリップと配信の区間で同じ形にする。
export function sceneOf(card, byBase) {
  if (card.clip) {
    const clip = byBase.get(card.clip);
    if (!clip) throw new Error(`クリップが public/data に無い: ${card.clip}（${card.phrase}）`);
    return {
      kind: 'clip', base: clip.base, videoId: clip.videoId, startTime: clip.startTime, endTime: clip.endTime,
      uploadDate: clip.uploadDate, title: clip.meta?.title || '', serif: clip.data?.serif ?? '', clip,
    };
  }
  const s = card.source;
  if (!s?.videoId || !(s.end > s.start)) throw new Error(`札に clip も source（videoId, start, end）も無い: ${card.phrase}`);
  return {
    kind: 'source', base: `karuta-${s.videoId}-${pad6(s.start)}-${pad6(s.end)}`, videoId: s.videoId,
    startTime: s.start, endTime: s.end, uploadDate: s.uploadDate || '', title: s.title || '', serif: '',
  };
}

// 札の名前（出力のファイル名）: 五十音の番号と仮名（05-お）。並べ替えや追加で変わらない。
export const cardName = (kana) => `${String(gojuonIndex(kana) + 1).padStart(2, '0')}-${kana}`;

// 句の設定の中身（作り直しが要るかの目安。ページの「要再生成」に使う）
export const cardSpecHash = (spec) => hashOf(JSON.stringify(spec));

export function planCards(project, clips) {
  const byBase = new Map(clips.map((c) => [c.base, c]));
  const cards = project.cards.map((c) => {
    const scene = sceneOf(c, byBase);
    const kana = c.kana || kanaOf(c.yomi || c.phrase);
    return {
      ...c,
      spec: c,
      kana,
      name: cardName(kana),
      clip: scene,
      at: c.at ?? 0.3,
      side: c.side || project.side || 'left',
      subtitle: c.subtitle ?? subtitleText(scene.serif),
    };
  });
  return orderCards(cards);
}

// 高画質キャッシュのパス（無ければ取る）
function sceneSource(scene, tools) {
  if (scene.kind === 'clip') return resolveClipSource(scene.clip, { source: 'cache' }, { tools });
  const file = path.join(cacheRoot, scene.videoId, `${scene.base}.mp4`);
  if (!fs.existsSync(file)) {
    console.log(`⏬ 高画質ダウンロード中: ${scene.base}`);
    downloadHighQuality({ videoId: scene.videoId, startTime: scene.startTime, endTime: scene.endTime, base: scene.base }, file, { normalize: true, tools });
  }
  return file;
}

function probeDuration(file) {
  return Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
}

function seInput(name) {
  const se = SE[name];
  const file = path.join(SE_DIR, se.file);
  if (!fs.existsSync(file)) {
    console.warn(`⚠️  効果音が無いので省く: ${path.relative(ROOT, file)}`);
    return null;
  }
  return { ...se, file };
}

function hashOf(...parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' ? p : JSON.stringify(p));
  return h.digest('hex').slice(0, 12);
}

const fileStamp = (f) => {
  const s = fs.statSync(f);
  return `${f}:${s.size}:${s.mtimeMs}`;
};

// 札と字幕の置き場所。card = { x, y, scale }（札の左上と倍率）、sub = { x, y }（字幕の帯 ${SUB_W}x${SUB_H} の左上。
// 札が出ている間の位置）を句ごとに手で上書きできる。札が出る前の字幕は横の中央・同じ高さ。
export function layoutFor(card) {
  const scale = card.card?.scale ?? 1;
  const cw = Math.round((CARD_W * scale) / 2) * 2;
  const ch = Math.round((CARD_H * scale) / 2) * 2;
  const cx = card.card?.x ?? cardXFor(card.side);
  const cy = card.card?.y ?? Math.round((H - ch) / 2);
  const sy = card.sub?.y ?? SUB_Y;
  const sx = card.sub?.x ?? subXBeside(card.side);
  return { card: { x: cx, y: cy, w: cw, h: ch, scale }, sub: { x: sx, y: sy, before: SUB_X_FULL } };
}

// 字幕が札の横へ寄る x の式（at から FADE_SEC かけて smoothstep）
export function subXExpr(at, from, to) {
  const p = `clip((t-${at.toFixed(3)})/${FADE_SEC},0,1)`;
  return from === to ? String(to) : `${from}+${to - from}*${p}*${p}*(3-2*${p})`;
}

const ENCODE = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS),
  '-c:a', 'aac', '-b:a', '192k', '-ar', String(AR), '-ac', '2'];

function runFfmpeg(args, filter, out, work, name) {
  const filterPath = path.join(work, `${name}.filter.txt`);
  fs.writeFileSync(filterPath, filter);
  const tmp = `${out}.tmp.mp4`;
  execFileSync(FFMPEG, ['-y', '-v', 'error', ...args, '-filter_complex_script', filterPath,
    '-map', '[v]', '-map', '[a]', ...ENCODE, tmp], { stdio: 'inherit' });
  fs.renameSync(tmp, out);
}

// 効果音を delay 秒後に鳴らす音のチェーン（入力 idx）
const seChain = (idx, se, delay, label) => `[${idx}:a]aresample=${AR},aformat=sample_fmts=fltp:channel_layouts=stereo,`
  + `volume=${se.volume},adelay=${Math.round(delay * 1000)}:all=1[${label}]`;

function renderOpening({ png, sec, out, work }) {
  const se = seInput('opening');
  const args = ['-loop', '1', '-framerate', String(FPS), '-t', sec.toFixed(3), '-i', png];
  const g = [`[0:v]format=yuv420p,setsar=1,fade=t=in:st=0:d=0.4,fade=t=out:st=${(sec - 0.25).toFixed(3)}:d=0.25[v]`];
  if (se) {
    args.push('-i', se.file);
    g.push(seChain(1, se, se.at, 'se'), `[se]apad,atrim=0:${sec.toFixed(3)},afade=t=out:st=${(sec - 0.4).toFixed(3)}:d=0.4[a]`);
  } else {
    g.push(`anullsrc=r=${AR}:cl=stereo,atrim=0:${sec.toFixed(3)}[a]`);
  }
  runFfmpeg(args, g.join(';\n'), out, work, 'opening');
}

// 札 1 枚ぶん: 札カード（KANA_SEC 秒）→ クリップ（読み札と字幕を重ねる）
function renderCard({ card, src, dur, pngs, out, work, name }) {
  const args = [
    '-loop', '1', '-framerate', String(FPS), '-t', KANA_SEC.toFixed(3), '-i', pngs.kana,
    '-i', src,
    '-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', pngs.read,
  ];
  let next = 3;
  const subInputs = pngs.subs.map((s) => {
    args.push('-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', s.png);
    return { ...s, input: next++ };
  });
  const kanaSe = seInput('kana');
  const readSe = seInput('read');
  const kanaSeIdx = kanaSe ? next++ : null;
  if (kanaSe) args.push('-i', kanaSe.file);
  const readSeIdx = readSe ? next++ : null;
  if (readSe) args.push('-i', readSe.file);

  const L = layoutFor(card);
  const subX = subXExpr(card.at, L.sub.before, L.sub.x);
  const g = [];
  g.push(`[0:v]format=yuv420p,setsar=1[kv]`);
  g.push(`[1:v]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS},trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p[c0]`);
  // 読み札はその場でフェードイン（ユーザー指定。最初はスライドで入れていた）
  const scale = L.card.scale === 1 ? '' : `,scale=${L.card.w}:${L.card.h}:flags=lanczos`;
  g.push(`[2:v]format=rgba${scale},fade=t=in:st=${card.at.toFixed(3)}:d=${FADE_SEC}:alpha=1[rc]`);
  g.push(`[c0][rc]overlay=x=${L.card.x}:y=${L.card.y}:enable='gte(t,${card.at.toFixed(3)})':format=yuv420[c1]`);
  let cur = 'c1';
  subInputs.forEach((s, k) => {
    g.push(`[${s.input}:v]format=rgba[s${k}]`);
    g.push(`[${cur}][s${k}]overlay=x='${subX}':y=${L.sub.y}:enable='between(t,${s.start.toFixed(3)},${s.end.toFixed(3)})':format=yuv420[c${k + 2}]`);
    cur = `c${k + 2}`;
  });
  g.push(`[${cur}]format=yuv420p[cv]`);

  // 音: 札カードは太鼓、クリップは声を上げて拍子木を足す
  if (kanaSe) g.push(seChain(kanaSeIdx, kanaSe, kanaSe.at, 'kse'), `[kse]apad,atrim=0:${KANA_SEC.toFixed(3)}[ka]`);
  else g.push(`anullsrc=r=${AR}:cl=stereo,atrim=0:${KANA_SEC.toFixed(3)}[ka]`);
  g.push(`[1:a]aresample=${AR}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${VOICE_GAIN_DB}dB,apad,atrim=0:${dur.toFixed(3)}[voice]`);
  if (readSe) {
    g.push(seChain(readSeIdx, readSe, card.at + readSe.at, 'rse'));
    g.push('[voice][rse]amix=inputs=2:normalize=0:duration=first[ca0]');
  } else {
    g.push('[voice]anull[ca0]');
  }
  g.push('[ca0]afade=t=in:st=0:d=0.03[ca]');
  g.push('[kv][ka][cv][ca]concat=n=2:v=1:a=1[v0][a0]');
  g.push('[v0]null[v]', '[a0]alimiter=limit=0.84:level=false[a]');
  runFfmpeg(args, g.join(';\n'), out, work, name);
}

// YouTube のチャプター（0:00 から・3 つ以上・各 10 秒以上）。満たせなければ null。
export function chaptersFor(blocks, total) {
  if (blocks.length < 3) return null;
  const list = blocks.map((b, i) => ({ ...b, start: i === 0 ? 0 : b.start }));
  for (let i = 0; i < list.length; i += 1) {
    const end = i + 1 < list.length ? list[i + 1].start : total;
    if (end - list[i].start < 10) return null;
  }
  return list;
}

export function descriptionText(project, { cards, chapters }) {
  const { upload } = project;
  const lines = [upload.intro, '※このチャンネルは非公式のファン制作です。', ''];
  if (chapters) {
    lines.push('◆目次', ...chapters.map((c) => `${fmtTime(c.start)} ${c.label}`), '');
  }
  lines.push('◆出典');
  for (const c of cards) {
    lines.push(`${c.kana} / ${c.phrase.replace(/\s+/gu, '')}`);
    lines.push(`${c.clip.title || ''}（${fmtDate(c.clip.uploadDate)}）`);
    lines.push(`https://youtube.com/watch?v=${c.clip.videoId}&t=${Math.floor(c.clip.startTime)}s`);
  }
  lines.push('', '◆梢桃音 公式チャンネル', 'https://www.youtube.com/@KozueMone', '',
    '◆ボタンで遊べるサイト「もねボタン」', 'https://furen-button.github.io/mone-button/', '',
    '#梢桃音 #にじさんじ #にじさんじ切り抜き', '');
  return lines.join('\n');
}

function writeSidecars(project, out, { cards, blocks, total, projectName }) {
  const { upload } = project;
  if (!upload?.title) throw new Error('プロジェクトに upload.title が無い');
  const base = out.replace(/\.mp4$/u, '');
  const chapters = chaptersFor(blocks, total);
  if (!chapters) console.warn('⚠️  チャプターが YouTube の要件（3 つ以上・各 10 秒以上）を満たさないので概要欄から省く');
  fs.writeFileSync(`${base}.youtube.txt`, descriptionText(project, { cards, chapters }));
  const meta = {
    tags: upload.tags || [],
    upload: { title: upload.title, categoryId: '24', containsSyntheticMedia: false },
    chapters: chapters ? chapters.map((c) => ({ time: c.start, label: c.label })) : [],
    sources: cards.map((c) => ({
      kana: c.kana, phrase: c.phrase, base: c.clip.base, videoId: c.clip.videoId, title: c.clip.title,
      uploadDate: c.clip.uploadDate, url: `https://www.youtube.com/watch?v=${c.clip.videoId}`,
      start: c.clip.startTime, end: c.clip.endTime,
    })),
  };
  fs.writeFileSync(`${base}.meta.json`, `${JSON.stringify(meta, null, 2)}\n`);
  if (fs.existsSync(out)) {
    const bytes = fs.readFileSync(out);
    fs.writeFileSync(`${base}.render.json`, `${JSON.stringify({
      version: 2, generatedAt: new Date().toISOString(), tool: 'karuta-video', project: projectName,
      video: path.basename(out), videoBytes: bytes.length, videoSha256: createHash('sha256').update(bytes).digest('hex'),
      totalSec: total, blocks,
    }, null, 2)}\n`);
  }
  console.log(`📝 概要欄・meta.json・render.json → ${path.relative(ROOT, base)}.*`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const projectPath = path.join(ROOT, 'scripts/karuta-video/projects', `${opts.project}.json`);
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  let cards = planCards(project, readAllClips());
  if (opts.only) {
    const only = opts.only.split(',');
    cards = cards.filter((c) => only.includes(c.kana));
  }
  if (!cards.length) throw new Error('札が 1 枚も無い');
  const out = path.resolve(ROOT, opts.out || project.output);
  const work = path.join(ROOT, 'cache/karuta-video', opts.project);
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tools = { ffmpeg: FFMPEG, ffprobe: FFPROBE };

  // 高画質キャッシュ（無ければ取る）と尺
  for (const c of cards) {
    c.src = sceneSource(c.clip, tools);
    if (!c.src) throw new Error(`高画質キャッシュが用意できない: ${c.clip.base}`);
    c.dur = probeDuration(c.src);
  }

  const openingSec = project.opening?.sec ?? 3;
  const blocks = [];
  let t = 0;
  if (project.opening !== false) t += openingSec;
  for (const c of cards) {
    blocks.push({ start: t, kana: c.kana, base: c.clip.base, label: `${c.kana} / ${c.phrase.replace(/\s+/gu, '')}`, sec: KANA_SEC + c.dur });
    t += KANA_SEC + c.dur;
  }
  const total = t;

  if (opts.metaOnly) {
    writeSidecars(project, out, { cards, blocks, total, projectName: opts.project });
    return;
  }

  const chrome = resolveChrome();
  const { shot, fileUrl } = makeShooter(chrome);
  const assets = project.assets || {};
  const faces = fontFaces(FONT_DIR, fileUrl, assets.fonts || {});
  let bgUrl = null;
  if (assets.background) {
    const bg = path.resolve(ROOT, assets.background);
    if (fs.existsSync(bg)) bgUrl = fileUrl(bg);
    else console.warn(`⚠️  背景画像が無いので和柄で描く: ${assets.background}`);
  }
  const shotOnce = (name, html, w, h) => {
    const key = hashOf(html, w, h);
    const png = path.join(work, `${name}-${key}.png`);
    if (fs.existsSync(png)) return png;
    const made = shot(work, `${name}-${key}`, html, w, h);
    return made;
  };

  // 札ごとの動画は output/karuta/<project>/ に置き、確認用のコマと一緒に見られるようにする
  const cardDir = path.join(path.dirname(out), opts.project);
  fs.mkdirSync(cardDir, { recursive: true });
  const segments = [];
  if (project.opening !== false) {
    console.log('🖼  オープニング');
    const png = shotOnce('opening', openingHtml({ faces, bgUrl, ...project.opening }), W, H);
    const seg = path.join(work, `seg-opening-${hashOf(fileStamp(png), openingSec, SE.opening)}.mp4`);
    if (!fs.existsSync(seg)) renderOpening({ png, sec: openingSec, out: seg, work });
    segments.push(seg);
  }
  const made = [];
  for (const c of cards) {
    const { name } = c;
    const pngs = {
      kana: shotOnce(`kana-${name}`, kanaCardHtml({ faces, kana: c.kana, date: fmtDate(c.clip.uploadDate), title: c.clip.title || '', bgUrl }), W, H),
      read: shotOnce(`read-${name}`, readCardHtml({ faces, kana: c.kana, phrase: c.phrase }), CARD_W, CARD_H),
      subs: (Array.isArray(c.subtitles) ? c.subtitles.map(([start, end, text]) => ({ start, end: end ?? c.dur, text }))
        : splitSubtitles(c.subtitle, c.dur)).map((s, k) => ({
        ...s, png: shotOnce(`sub-${name}-${k}`, subtitleHtml({ faces, text: s.text }), SUB_W, SUB_H),
      })),
    };
    const key = hashOf(fileStamp(c.src), pngs.kana, pngs.read, pngs.subs, c.at, layoutFor(c), SE, VOICE_GAIN_DB, KANA_SEC, FADE_SEC);
    const seg = path.join(cardDir, `${name}.mp4`);
    const keyPath = path.join(cardDir, `${name}.json`);
    const prev = fs.existsSync(keyPath) ? JSON.parse(fs.readFileSync(keyPath, 'utf8')) : null;
    const fresh = prev?.key === key && fs.existsSync(seg);
    if (fresh) {
      console.log(`♻️  ${name} ${c.phrase}（変更なし）`);
    } else {
      console.log(`🎬 ${name} ${c.phrase}: ${(KANA_SEC + c.dur).toFixed(1)} 秒`);
      renderCard({ card: c, src: c.src, dur: c.dur, pngs, out: seg, work, name: `card-${name}` });
      // 確認用のコマ: 読み札が出きった所（札カードの後ろの at + フェード + 0.3 秒）
      const t = Math.min(KANA_SEC + c.at + FADE_SEC + 0.3, KANA_SEC + c.dur - 0.05);
      execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', t.toFixed(3), '-i', seg, '-frames:v', '1', '-vf', 'scale=960:540', path.join(cardDir, `${name}.png`)]);
      made.push(name);
    }
    // 句の設定のハッシュ（spec）は毎回書き直す（作り直しの要らない変更でも「要再生成」を消すため）
    fs.writeFileSync(keyPath, `${JSON.stringify({
      key, spec: cardSpecHash(c.spec), kana: c.kana, phrase: c.phrase, base: c.clip.base, dur: c.dur, at: c.at, layout: layoutFor(c),
      pngs: { read: path.relative(ROOT, pngs.read), subs: pngs.subs.map((x) => ({ ...x, png: path.relative(ROOT, x.png) })) },
      src: path.relative(ROOT, c.src), renderedAt: fresh ? prev.renderedAt : new Date().toISOString(),
    }, null, 2)}\n`);
    segments.push(seg);
  }
  console.log(`📂 札ごとの動画と確認用のコマ: ${path.relative(ROOT, cardDir)}/${made.length ? `（作り直し: ${made.join(', ')}）` : ''}`);
  if (opts.only) {
    console.log('ℹ️  --only のときは全体をつながない');
    return;
  }

  console.log(`🎞  ${segments.length} 本をつなぐ → ${path.relative(ROOT, out)}`);
  const args = segments.flatMap((s) => ['-i', s]);
  const filter = `${segments.map((_, k) => `[${k}:v][${k}:a]`).join('')}concat=n=${segments.length}:v=1:a=1[v][a]`;
  runFfmpeg([...args], filter, out, work, 'concat');
  console.log(`✅ 完成: ${path.relative(ROOT, out)}（${fmtTime(total)}）`);
  writeSidecars(project, out, { cards, blocks, total, projectName: opts.project });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
