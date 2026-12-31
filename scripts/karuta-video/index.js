#!/usr/bin/env node
// もねちかるた: 梢桃音さんの迷言・名言で作った「あいうえおかるた」の横動画を作る。
//
//   npm run karutaVideo -- --project mone-karuta-2025 [--only お,ほ] [--out <mp4>] [--meta-only]
//
// 札ごとの動画と確認用のコマを output/karuta/<project>/<NN>-<仮名>.mp4 / .png に出し、入力が変わらなければ作り直さない。
// --only は指定した札だけを作って確認用に出し、全体はつながない（開発中に繰り返す用）。--only op はオープニングだけ、--only ed はエンドカードだけ。
// 顔に寄せる札（card.zoom）と朗読の表示の立ち絵（card.reading）の拡大には Anime4K を使う（1 枚 30 秒〜1 分）。急ぐ確認では --draft で通常の拡大にする。
// 流れ: オープニング → 札ごとに「和柄に赤丸の仮名の札カード（配信日・配信タイトル）」→「クリップ」。
// クリップでは、句を言った時刻（at）に縦書きの読み札が右から入り、字幕は札の左へ寄る。札は五十音順。
// 場面は public/data のクリップ（clip: <base>）か、配信の区間（source: { videoId, start, end, title, uploadDate }）で書く。
// どちらも高画質キャッシュ（createVideo と同じ cache/createVideo/<videoId>/<base>.mp4。無ければ取る）を使う。
// source の base は karuta-<videoId>-<start>-<end>（public/data には置かない＝サイトのボタンにしない）。絵は headless Chrome で PNG に撮り、ffmpeg で札ごとのセグメントにしてからつなぐ。
// mp4 の隣に npm run upload 用の .youtube.txt / .meta.json / .render.json も書く。設定は scripts/karuta-video/projects/<name>.json。
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeShooter, renderFrameSheets, resolveChrome } from '../lib/chrome-render.js';
import { readAllClips } from '../create-video/select.js';
import { escapeFilterPath } from '../create-video/ass.js';
import { exportEnhance, planCamera, cameraFilters } from '../create-video/camera-render.js';
import { resolveClipSource } from '../create-video/clip.js';
import { restoreFilter, upscaleFilter } from '../create-video/enhance.js';
import { cacheRoot, downloadHighQuality } from '../create-video/assets.js';
import { readPlaylistRecord } from '../youtube-upload/playlist.js';
import { FACE_H, FACE_W, faceSubtitleHtml,
  CARD_H, CARD_W, H, SUB_H, SUB_W, SUB_X_FULL, SUB_Y, W, cardScale, cardX as cardXFor, cardY as cardYFor, speakerColor, subXBeside,
  fontFaces, gojuonIndex, kanaCardHtml, kanaOf, orderCards, readCardHtml, splitSubtitles, subtitleHtml, subtitleText,
} from './cards.js';
import { READING_LAYOUT, fontFace as readingFontFace, panelHtml, scrollExpr, stripHtml, stripWidth } from '../reading-video/index.js';
import { findImage, keyedImage } from '../tachie-short/index.js';
import { OPENING_SEC, OPENING_TILE, openingPageHtml, openingSounds, openingTimes } from './opening.js';
import { ENDING_SEC, endingAss, endingGraph } from './ending.js';
import { formatJst, videoInfos } from './videos.js';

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
    if (key === 'draft') {
      opts.draft = true;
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
// 見た目の版（描き方を変えたら上げる）と、全部の札に効く設定（フォント・背景・話者の色）も含める。
const STYLE_VERSION = 5;
// 話者の色は、その札で使う話者のぶんだけを見る（話者を足しても、ほかの札は作り直さない）
export const cardSpecHash = (spec, project = {}) => {
  const used = [...new Set((spec.subtitles || []).map((row) => row[3]?.speaker).filter(Boolean))].sort();
  const faced = new Set((spec.subtitles || []).filter((row) => row[3]?.icon).map((row) => row[3].speaker));
  const colors = used.map((name) => [name, project.speakers?.[name] ?? null, ...(faced.has(name) ? [project.speakerIcons?.[name] ?? null] : [])]);
  return hashOf(JSON.stringify([STYLE_VERSION, spec, project.assets?.fonts || {}, project.assets?.background || null, colors]));
};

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

// 配信の区間の高画質キャッシュ。ファイル名は秒の切り捨てなので、実際の範囲を隣の .range.json に残し、
// 小数だけ変えたときも取り直せるようにする。戻り値の range は、今あるファイルの範囲（無ければ null）。
export function sourceCache(scene, root = cacheRoot) {
  const file = path.join(root, scene.videoId, `${scene.base}.mp4`);
  const rangeFile = file.replace(/\.mp4$/u, '.range.json');
  const range = fs.existsSync(file) && fs.existsSync(rangeFile) ? JSON.parse(fs.readFileSync(rangeFile, 'utf8')) : null;
  return { file, rangeFile, range, fresh: range?.start === scene.startTime && range?.end === scene.endTime };
}

// 高画質キャッシュのパス（無ければ取る）
function sceneSource(scene, tools) {
  if (scene.kind === 'clip') return resolveClipSource(scene.clip, { source: 'cache' }, { tools });
  const { file, rangeFile, fresh } = sourceCache(scene);
  if (!fresh) {
    console.log(`⏬ 高画質ダウンロード中: ${scene.base}`);
    const part = file.replace(/\.mp4$/u, '.new.mp4');
    downloadHighQuality({ videoId: scene.videoId, startTime: scene.startTime, endTime: scene.endTime, base: scene.base }, part, { normalize: true, tools });
    fs.rmSync(rangeFile, { force: true });
    fs.renameSync(part, file);
    fs.writeFileSync(rangeFile, `${JSON.stringify({ start: scene.startTime, end: scene.endTime })}\n`);
  }
  return file;
}

// 札に重ねる別の場面の画像（card.picture = { videoId, at, crop: { x, y, w, h }, x, y, w, from?, to? }）。
// 配信の at 秒のコマを crop で切り、幅 w で (x, y) に枠付きで出す。crop・x・y・w は 1920x1080 の px、from・to はクリップの秒。
function pictureFrame({ videoId, at }, work, tools) {
  const png = path.join(work, `picture-${videoId}-${at}.png`);
  if (!fs.existsSync(png)) {
    const part = path.join(work, `picture-${videoId}-${at}.mp4`);
    downloadHighQuality({ videoId, startTime: at, endTime: at + 2, base: `picture-${videoId}-${at}` }, part, { tools });
    execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', part, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=lanczos`, png]);
    fs.rmSync(part, { force: true });
  }
  return png;
}
const PICTURE_BORDER = 8;
export function pictureFilters({ crop, x, y, w, from = 0, to = null }, { input, base, out, dur }) {
  const end = to ?? dur;
  const h = Math.round((w * crop.h) / crop.w / 2) * 2;
  const fades = [`fade=t=in:st=${from}:d=${FADE_SEC}:alpha=1`, ...(to === null ? [] : [`fade=t=out:st=${Math.max(from, to - FADE_SEC)}:d=${FADE_SEC}:alpha=1`])];
  return [
    `[${input}:v]crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${w}:${h}:flags=lanczos,`
      + `pad=iw+${PICTURE_BORDER * 2}:ih+${PICTURE_BORDER * 2}:${PICTURE_BORDER}:${PICTURE_BORDER}:white,format=rgba,${fades.join(',')}[pic]`,
    `[${base}][pic]overlay=${x - PICTURE_BORDER}:${y - PICTURE_BORDER}:enable='between(t,${from},${end})':format=yuv420[${out}]`,
  ];
}

function probeDuration(file) {
  return Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
}

function seInput(name) {
  return seFile(SE[name]);
}

function seFile(se) {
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
const COMMENT_LIFT = 60;
export function layoutFor(card) {
  const scale = card.card?.scale ?? cardScale(card.side);
  const cw = Math.round((CARD_W * scale) / 2) * 2;
  const ch = Math.round((CARD_H * scale) / 2) * 2;
  const cx = card.card?.x ?? cardXFor(card.side, cw);
  const cy = card.card?.y ?? cardYFor(card.side, ch);
  const sy = card.sub?.y ?? SUB_Y;
  const sx = card.sub?.x ?? subXBeside(card.side);
  // コメントは、同時に出る字幕と重ならないように帯を少し上げる（中央の札のときは札に掛かるので上げない）
  const commentY = card.side === 'center' ? sy : sy - COMMENT_LIFT;
  return { card: { x: cx, y: cy, w: cw, h: ch, scale }, sub: { x: sx, y: sy, before: SUB_X_FULL, commentY } };
}

// 字幕 1 行の置き場所。行に x / y があればそこに固定する。顔アイコン付きで位置が無ければ、帯の中央に下揃えで置く。
export function subtitlePlace(sub, L) {
  const free = sub.x !== undefined || sub.y !== undefined || sub.icon;
  if (!free) return { x: null, y: sub.comment ? L.sub.commentY : L.sub.y };
  const base = sub.icon ? { x: L.sub.x + (SUB_W - FACE_W) / 2, y: L.sub.y + SUB_H - FACE_H } : { x: L.sub.x, y: sub.comment ? L.sub.commentY : L.sub.y };
  return { x: Math.round(sub.x ?? base.x), y: Math.round(sub.y ?? base.y) };
}

// 話者の顔アイコンの画像（プロジェクトの speakerIcons = 名前 → リポジトリからのパス）
export function speakerIconFile(speaker, project, root = ROOT) {
  const rel = Object.hasOwn(project.speakerIcons || {}, speaker || '') ? project.speakerIcons[speaker] : null;
  const file = rel && path.resolve(root, rel);
  if (!file || !fs.existsSync(file)) throw new Error(`話者の顔アイコンが無い: ${speaker || '（話者なし）'}`);
  return file;
}

// 字幕が札の横へ寄る x の式（at から FADE_SEC かけて smoothstep）
export function subXExpr(at, from, to) {
  const p = `clip((t-${at.toFixed(3)})/${FADE_SEC},0,1)`;
  return from === to ? String(to) : `${from}+${to - from}*${p}*${p}*(3-2*${p})`;
}

// 朗読の表示（card.reading = { from, title?, avatar: { x, y, w, h } }）の台本の列。from 以降の字幕を、
// 半角空白の区切りで 1 列 READING_COL 字までに分け、読み始めを字数で割り振る（朗読動画と同じ [秒, 本文]）。
const READING_COL = 16;
const READING_FADE = 0.5;
export function readingColumns(subs, from) {
  return subs.filter((s) => s.start >= from && !s.comment).flatMap((s) => {
    const cols = [];
    for (const word of s.text.split(' ').filter(Boolean)) {
      const last = cols.at(-1);
      if (last && [...last].length + 1 + [...word].length <= READING_COL) cols[cols.length - 1] = `${last}\u3000${word}`;
      else cols.push(word);
    }
    const total = cols.reduce((n, c) => n + [...c].length, 0);
    let read = 0;
    return cols.map((text) => {
      const at = s.start + ((s.end - s.start) * read) / total;
      read += [...text].length;
      return [Math.round(at * 100) / 100, text];
    });
  });
}

// 次に読む列（パネルの左端）を薄く見せるための影
const readingShadeHtml = () => `<!doctype html><style>html,body{margin:0;background:transparent}
div{width:${READING_LAYOUT.PANEL_W}px;height:${READING_LAYOUT.TEXT_H}px;background:linear-gradient(90deg,rgba(29,27,71,.88),rgba(29,27,71,.6) 170px,transparent 215px)}</style><div></div>`;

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

const measureLufs = (file) => {
  const { stderr } = spawnSync(FFMPEG, ['-nostdin', '-hide_banner', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/u.exec(stderr)?.[1] ?? NaN);
};

// 最後の札の後に付けるエンドカード（ending.js）
async function renderEnding({ ending, sec, src, work }) {
  const need = (rel, what) => {
    const file = path.resolve(ROOT, rel || '');
    if (!rel || !fs.existsSync(file)) throw new Error(`エンドカードの${what}が無い: ${rel}`);
    return file;
  };
  const frame = need(ending.frame, '枠');
  const jingle = ending.jingle ? need(ending.jingle, '曲') : null;
  const ass = endingAss(ending.text, sec);
  const out = path.join(work, `seg-ending-${hashOf(ass, sec, fileStamp(src), ending.scene.at, fileStamp(frame), jingle && fileStamp(jingle), endingGraph.toString())}.mp4`);
  if (fs.existsSync(out)) return out;
  const assPath = path.join(work, 'ending.ass');
  fs.writeFileSync(assPath, ass);
  const lufs = jingle ? measureLufs(jingle) : null;
  if (jingle && !Number.isFinite(lufs)) throw new Error(`エンドカードの曲の音量を測れない: ${ending.jingle}`);
  runFfmpeg(['-ss', String(ending.scene.at), '-i', src, '-i', frame, ...(jingle ? ['-i', jingle] : [])], endingGraph({
    sec, fps: FPS, ar: AR, assPath: escapeFilterPath(assPath), fontsDir: escapeFilterPath(FONT_DIR), gainDb: jingle ? -20 - lufs : null,
  }), out, work, 'ending');
  return out;
}

// 立ち絵のコマ（グリーンバック）を、背景を抜く前に Anime4K で線を直して 2 倍にし、表示する大きさ（scale 倍）へ縮める
// （2 倍のままだと、コマをまとめて描く Chrome が間に合わない）。使えなければ元のまま。
// 色は bt709 に揃えて往復させる（指定しないと RGB との変換で色がずれる）。
async function enhancedImage(file, work, scale) {
  const enhance = await anime4k({ card: { kana: 'オープニング' }, src: file });
  if (!enhance) return file;
  const out = path.join(work, `${path.basename(file, path.extname(file))}-a4k-${hashOf(fileStamp(file), enhance.restore, enhance.upscale, scale)}.png`);
  if (fs.existsSync(out)) return out;
  const { width, height } = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', file])).streams[0];
  const tag = 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv';
  execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', file, '-frames:v', '1', '-vf', [
    'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv444p', tag, restoreFilter(enhance),
    upscaleFilter(enhance, { width: width * 2, height: height * 2 }), `scale=${Math.round(width * scale)}:${Math.round(height * scale)}:in_color_matrix=bt709:in_range=tv:flags=lanczos`, 'format=rgb24',
  ].join(','), out]);
  return out;
}

async function renderOpening({ opening, sec, faces, bgUrl, chrome, fileUrl, work }) {
  const { heading = 'もねち', sub = 'かるた', lead = '', tachie } = opening;
  const images = [];
  for (const pattern of tachie?.images ?? []) {
    images.push({ src: fileUrl(keyedImage(FFMPEG, FFPROBE, await enhancedImage(findImage(pattern), work, tachie.scale ?? 1.12), work)) });
  }
  const times = openingTimes(heading, { tachie: images.length > 0, wink: images.length > 1 });
  const sounds = openingSounds(times).map(seFile).filter(Boolean);
  const html = openingPageHtml({ faces, heading, sub, lead, bgUrl, images, faceX: tachie?.faceX, scale: tachie?.scale, times, fps: FPS });
  const out = path.join(work, `seg-opening-${hashOf(html, sec, sounds)}.mp4`);
  if (fs.existsSync(out)) return out;
  const { video } = await renderFrameSheets({
    chrome, dir: path.join(work, `opening-${hashOf(html)}`), html, frames: Math.round(sec * FPS), fps: FPS, tile: OPENING_TILE,
    width: W, height: H, ffmpeg: FFMPEG, opaque: true, concurrency: 2, label: 'オープニングのコマ',
  });
  const args = ['-i', video, ...sounds.flatMap((se) => ['-i', se.file])];
  const len = sec.toFixed(3);
  const g = [
    `[0:v]trim=0:${len},setpts=PTS-STARTPTS,format=yuv420p,setsar=1,fade=t=in:st=0:d=0.25,fade=t=out:st=${(sec - 0.25).toFixed(3)}:d=0.25[v]`,
    `anullsrc=r=${AR}:cl=stereo,atrim=0:${len}[quiet]`,
    ...sounds.map((se, i) => seChain(i + 1, se, se.at, `se${i}`)),
    `[quiet]${sounds.map((_, i) => `[se${i}]`).join('')}amix=inputs=${sounds.length + 1}:duration=first:normalize=0,`
      + `alimiter=limit=0.85:level=0,afade=t=out:st=${(sec - 0.4).toFixed(3)}:d=0.4[a]`,
  ];
  runFfmpeg(args, g.join(';\n'), out, work, 'opening');
  return out;
}

// 区間ごとの声の上げ下げ（card.boost = [[開始, 終わり, dB], …]）。端は BOOST_RAMP 秒かけて変える
const BOOST_RAMP = 0.15;
export function boostFilter(boost) {
  return (boost || []).map(([from, to, db]) => {
    const p = `clip(min((t-${from.toFixed(3)})/${BOOST_RAMP}+1,(${to.toFixed(3)}-t)/${BOOST_RAMP}+1),0,1)`;
    return `volume='pow(10,${db}*${p}/20)':eval=frame,`;
  }).join('');
}

// 縦長の映像（縦型配信）は、左右の空きを同じ映像をぼかして敷いて埋める
const isPortrait = (src) => {
  const [w, h] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src], { encoding: 'utf8' }).trim().split(',').map(Number);
  return h > w;
};
const fitFilter = (portrait) => (portrait
  ? `split=2[pb][pf];[pb]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=36,eq=brightness=-0.12[pbg];`
    + `[pf]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos[pfg];[pbg][pfg]overlay=(W-w)/2:(H-h)/2`
  : `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`);

// 途中から寄る（card.zoom = { from, x, y, scale }。x, y は 1920x1080 の画面で中央に置く点）
const ZOOM_SEC = 0.45;
export const zoomKeyframes = ({ from, x, y, scale }) => [
  { t: from, x: x / W, y: y / H, zoom: 1 },
  { t: from + ZOOM_SEC, x: x / W, y: y / H, zoom: scale },
];

// 拡大に使う Anime4K（線の復元 + 2 倍の CNN）。使えなければ警告して null（通常の拡大）
async function anime4k({ card, src }) {
  const enhance = await exportEnhance({ tools: { ffmpeg: FFMPEG, ffprobe: FFPROBE }, sourceMp4: src });
  if (enhance?.applied) return enhance;
  console.warn(`⚠️  ${card.kana}: Anime4K が使えないので通常の拡大にする: ${enhance?.reason ?? '不明'}`);
  return null;
}
const scalerName = (enhance) => (enhance ? `Anime4K ${enhance.restore} + ${enhance.upscale}` : '通常の拡大');

// 朗読の表示の左に出す本人の切り出し（枠を w:h いっぱいに広げ、はみ出しは中央で切る）
export function avatarFilter({ x, y, w, h }, { width, height, enhance = null }) {
  const cut = `crop=${w}:${h}:${x}:${y}`;
  if (!enhance) return `${cut},scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`;
  const fit = Math.min(w / width, h / height);
  const [cw, ch] = [width * fit, height * fit];
  return [cut,
    ...(enhance.restorePreset ? [restoreFilter(enhance)] : []),
    [`libplacebo=w=${width}:h=${height}`, `crop_x=${(w - cw) / 2}`, `crop_y=${(h - ch) / 2}`, `crop_w=${cw}`, `crop_h=${ch}`,
      ...(enhance.upscalePreset ? [`custom_shader_path='${escapeFilterPath(enhance.upscalePreset)}'`] : []),
      'upscaler=ewa_lanczossharp', 'format=yuv420p', 'dithering=none'].join(':'), 'setsar=1'].join(',');
}

// 寄りのフィルタ。enhance があれば Anime4K の CNN で拡大する
async function zoomFilter({ card, src, work, enhance }) {
  const tools = { ffmpeg: FFMPEG, ffprobe: FFPROBE };
  const size = { width: W, height: H, fps: FPS };
  const plan = await planCamera({
    tools, sourceMp4: src, size, workDir: work, config: {}, probe: { width: W, height: H },
    clip: { data: { effects: { camera: { '16:9': zoomKeyframes(card.zoom) } } } },
  });
  if (!plan) throw new Error(`${card.kana}: zoom の設定が不正`);
  return { filter: cameraFilters(plan, size, { enhance }) };
}

// 札 1 枚ぶん: 札カード（KANA_SEC 秒）→ クリップ（読み札と字幕を重ねる）
function renderCard({ card, src, dur, pngs, out, work, name, zoom = null, enhance = null }) {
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
  const R = pngs.reading;
  const readingInput = R ? next : null;
  if (R) {
    for (const png of [R.panel, R.strip, R.shade]) args.push('-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', png);
    next += 3;
  }
  const pictureInput = pngs.picture ? next++ : null;
  if (pngs.picture) args.push('-loop', '1', '-framerate', String(FPS), '-t', dur.toFixed(3), '-i', pngs.picture);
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
  g.push(`[1:v]${fitFilter(card.portrait)},setsar=1,fps=${FPS},trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS${zoom ? `,${zoom.filter}` : ''},format=yuv420p${R ? ',split=2[c0][rsrc]' : '[c0]'}`);
  // 読み札はその場でフェードイン（ユーザー指定。最初はスライドで入れていた）
  const scale = L.card.scale === 1 ? '' : `,scale=${L.card.w}:${L.card.h}:flags=lanczos`;
  g.push(`[2:v]format=rgba${scale},fade=t=in:st=${card.at.toFixed(3)}:d=${FADE_SEC}:alpha=1[rc]`);
  if (pngs.picture) g.push(...pictureFilters(card.picture, { input: pictureInput, base: 'c0', out: 'cp', dur }));
  g.push(`[${pngs.picture ? 'cp' : 'c0'}][rc]overlay=x=${L.card.x}:y=${L.card.y}:enable='gte(t,${card.at.toFixed(3)})':format=yuv420[c1]`);
  let cur = 'c1';
  subInputs.forEach((s, k) => {
    const place = subtitlePlace(s, L);
    g.push(`[${s.input}:v]format=rgba[s${k}]`);
    g.push(`[${cur}][s${k}]overlay=x='${place.x ?? subX}':y=${place.y}:enable='between(t,${s.start.toFixed(3)},${s.end.toFixed(3)})':format=yuv420[c${k + 2}]`);
    cur = `c${k + 2}`;
  });
  if (R) {
    // 朗読の表示: 左に本人の切り出し、右にパネルと流れる台本。from で札と字幕の上にフェードで重ねる
    const { LEFT_W, PANEL_W, TEXT_Y, TEXT_H } = READING_LAYOUT;
    const from = R.from.toFixed(3);
    g.push(`[rsrc]${avatarFilter(R.avatar, { width: LEFT_W, height: H, enhance })},pad=${W}:${H}:0:0[r0]`);
    g.push(`[r0][${readingInput}:v]overlay=${LEFT_W}:0[r1]`);
    g.push(`[${readingInput + 1}:v]format=rgba,crop=${PANEL_W}:${TEXT_H}:x='${scrollExpr(R.columns, 0)}':y=0[rs]`);
    g.push(`[r1][rs]overlay=${LEFT_W}:${TEXT_Y}[r2]`);
    g.push(`[r2][${readingInput + 2}:v]overlay=${LEFT_W}:${TEXT_Y},format=yuva420p,fade=t=in:st=${from}:d=${READING_FADE}:alpha=1[r3]`);
    g.push(`[${cur}][r3]overlay=0:0:enable='gte(t,${from})':format=yuv420[cr]`);
    cur = 'cr';
  }
  g.push(`[${cur}]format=yuv420p[cv]`);

  // 音: 札カードは太鼓、クリップは声を上げて拍子木を足す
  if (kanaSe) g.push(seChain(kanaSeIdx, kanaSe, kanaSe.at, 'kse'), `[kse]apad,atrim=0:${KANA_SEC.toFixed(3)}[ka]`);
  else g.push(`anullsrc=r=${AR}:cl=stereo,atrim=0:${KANA_SEC.toFixed(3)}[ka]`);
  g.push(`[1:a]aresample=${AR}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${VOICE_GAIN_DB}dB,${boostFilter(card.boost)}apad,atrim=0:${dur.toFixed(3)}[voice]`);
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

// YouTube のチャプター（0:00 から・3 つ以上・各 10 秒以上）。10 秒に足りない札は次の札と 1 つにまとめる
// （最後が足りなければ前にまとめる）。それでも 3 つに届かなければ null。時刻は整数の秒にする。
// つないだ動画は計算より最大 0.4 秒ほど遅れるので、0.5 秒足して切り上げる（冒頭 2 秒の札カードの中に入る）。
const CHAPTER_LAG = 0.5;
export function chaptersFor(blocks, total) {
  const list = [];
  const merge = (a, b) => ({ ...a, label: `${a.label} ／ ${b.label}` });
  blocks.forEach((b, i) => {
    const start = i === 0 ? 0 : Math.ceil(b.start + CHAPTER_LAG);
    const last = list.at(-1);
    if (last && start - last.start < 10) list[list.length - 1] = merge(last, b);
    else list.push({ ...b, start });
  });
  if (list.length > 1 && Math.floor(total) - list.at(-1).start < 10) {
    const tail = list.pop();
    list.push(merge(list.pop(), tail));
  }
  return list.length < 3 ? null : list;
}

// YouTube の概要欄の上限（UTF-8 のバイト数）
const DESCRIPTION_MAX_BYTES = 5000;

// 出典は「句・配信タイトル・URL」の 3 行。上限を超えるときは「仮名 / 句 短い URL」の 1 行にする。
// 目次もあるときは、句は目次に載るので出典の行から省く。
// 出典の再生リスト（npm run upload -- --source-playlist）があれば、そのリンクを出典の先頭に載せる。
export function descriptionText(project, { cards, chapters, playlistUrl = null }) {
  const { upload } = project;
  const build = (compact) => {
    const lines = [upload.intro, '※このチャンネルは非公式のファン制作です。', '', ...(upload.references ? [upload.references, ''] : [])];
    if (chapters) {
      lines.push('◆目次', ...chapters.map((c) => `${fmtTime(c.start)} ${c.label}`), '');
    }
    lines.push('◆出典');
    if (playlistUrl) lines.push('使った配信の再生リスト', playlistUrl, '');
    for (const c of cards) {
      const label = `${c.kana} / ${c.phrase.replace(/\s+/gu, '')}`;
      const sec = Math.floor(c.clip.startTime);
      if (compact) {
        lines.push(`${chapters ? c.kana : label} https://youtu.be/${c.clip.videoId}?t=${sec}`);
      } else {
        lines.push(label, `${c.clip.title || ''}（${fmtDate(c.clip.uploadDate)}）`, `https://youtube.com/watch?v=${c.clip.videoId}&t=${sec}s`);
      }
    }
    lines.push('', '◆梢桃音 公式チャンネル', 'https://www.youtube.com/@KozueMone', '',
      '◆ボタンで遊べるサイト「もねボタン」', 'https://furen-button.github.io/mone-button/', ...(upload.siteNote ? [upload.siteNote] : []), '',
      ...(project.ending?.credits?.length ? ['◆主な使用素材', ...project.ending.credits, ''] : []),
      '#梢桃音 #にじさんじ #にじさんじ切り抜き', '');
    return lines.join('\n');
  };
  const full = build(false);
  return Buffer.byteLength(full) <= DESCRIPTION_MAX_BYTES ? full : build(true);
}

function writeSidecars(project, out, { cards, blocks, total, projectName }) {
  const { upload } = project;
  if (!upload?.title) throw new Error('プロジェクトに upload.title が無い');
  const base = out.replace(/\.mp4$/u, '');
  const chapters = chaptersFor(blocks, total);
  if (!chapters) console.warn('⚠️  チャプターが YouTube の要件（3 つ以上・各 10 秒以上）を満たさないので概要欄から省く');
  fs.writeFileSync(`${base}.youtube.txt`, descriptionText(project, { cards, chapters, playlistUrl: readPlaylistRecord(out)?.url }));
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
  const ending = project.ending || null;
  const endingCard = ending && cards.find((c) => c.kana === ending.scene?.kana);
  if (ending && !endingCard) throw new Error(`エンドカードの場面の札が無い: ${ending.scene?.kana}`);
  if (opts.only) {
    const only = ['op', 'ed'].includes(opts.only) ? [] : opts.only.split(',');
    cards = cards.filter((c) => only.includes(c.kana));
  }
  if (!cards.length && !['op', 'ed'].includes(opts.only)) throw new Error('札が 1 枚も無い');
  const out = path.resolve(ROOT, opts.out || project.output);
  const work = path.join(ROOT, 'cache/karuta-video', opts.project);
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tools = { ffmpeg: FFMPEG, ffprobe: FFPROBE };

  const endingSec = ending ? ending.sec ?? ENDING_SEC : 0;
  const makeEnding = () => renderEnding({ ending, sec: endingSec, src: sceneSource(endingCard.clip, tools), work });
  if (opts.only === 'ed') {
    if (!ending) throw new Error('この動画にはエンドカードが無い（ending）');
    const file = path.join(path.dirname(out), opts.project, '99-ed.mp4');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(await makeEnding(), file);
    console.log(`📂 ${path.relative(ROOT, file)}`);
    return;
  }

  // 高画質キャッシュ（無ければ取る）と尺
  for (const c of cards) {
    c.src = sceneSource(c.clip, tools);
    if (!c.src) throw new Error(`高画質キャッシュが用意できない: ${c.clip.base}`);
    c.dur = probeDuration(c.src);
    c.portrait = isPortrait(c.src);
  }

  const infos = await videoInfos(cards.map((c) => c.clip.videoId));
  const openingSec = project.opening?.sec ?? OPENING_SEC;
  const blocks = [];
  let t = 0;
  if (project.opening !== false) t += openingSec;
  for (const c of cards) {
    blocks.push({ start: t, kana: c.kana, base: c.clip.base, label: `${c.kana} ${c.phrase.replace(/\s+/gu, '')}`, sec: KANA_SEC + c.dur });
    t += KANA_SEC + c.dur;
  }
  const total = t + endingSec;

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
  const onlyOpening = opts.only === 'op';
  if (project.opening !== false && (!opts.only || onlyOpening)) {
    console.log('🖼  オープニング');
    segments.push(await renderOpening({ opening: project.opening ?? {}, sec: openingSec, faces, bgUrl, chrome, fileUrl, work }));
  }
  if (onlyOpening) {
    if (!segments.length) throw new Error('この動画にはオープニングが無い（opening: false）');
    const file = path.join(cardDir, '00-op.mp4');
    fs.copyFileSync(segments[0], file);
    console.log(`📂 ${path.relative(ROOT, file)}`);
    return;
  }
  const made = [];
  for (const c of cards) {
    const { name } = c;
    const info = infos.get(c.clip.videoId);
    const pngs = {
      kana: shotOnce(`kana-${name}`, kanaCardHtml({
        faces, kana: c.kana, bgUrl,
        date: info.startedAt ? formatJst(info.startedAt) : fmtDate(c.clip.uploadDate),
        title: c.clip.title || info.title || '',
        thumbUrl: info.thumb ? fileUrl(info.thumb) : null,
      }), W, H),
      read: shotOnce(`read-${name}`, readCardHtml({ faces, kana: c.kana, phrase: c.phrase, textSize: c.textSize }), CARD_W, CARD_H),
      subs: (Array.isArray(c.subtitles) ? c.subtitles.map(([start, end, text, opts = {}]) => ({
        start, end: end ?? c.dur, text, comment: opts.kind === 'comment', color: speakerColor(opts.speaker, project.speakers),
        ...(opts.icon ? { icon: path.relative(ROOT, speakerIconFile(opts.speaker, project)) } : {}),
        ...(opts.x === undefined ? {} : { x: opts.x }), ...(opts.y === undefined ? {} : { y: opts.y }),
      }))
        : splitSubtitles(c.subtitle, c.dur)).map((s, k) => ({
        ...s, png: s.icon ? shotOnce(`sub-${name}-${k}`, faceSubtitleHtml({ faces, text: s.text, color: s.color, iconUrl: fileUrl(path.join(ROOT, s.icon)) }), FACE_W, FACE_H) : shotOnce(`sub-${name}-${k}`, subtitleHtml({ faces, text: s.text, color: s.color, comment: s.comment }), SUB_W, SUB_H),
      })),
    };
    if (c.reading) {
      const columns = readingColumns(pngs.subs, c.reading.from);
      if (!columns.length) throw new Error(`${c.kana}: 朗読の表示に出す字幕が ${c.reading.from} 秒より後に無い`);
      const rf = readingFontFace(fileUrl);
      pngs.reading = {
        ...c.reading, columns,
        panel: shotOnce(`reading-panel-${name}`, panelHtml({
          title: c.reading.title || c.phrase, name: '梢桃音', faces: rf,
          date: info.startedAt ? formatJst(info.startedAt).slice(0, 10) : fmtDate(c.clip.uploadDate),
        }), READING_LAYOUT.PANEL_W, H),
        strip: shotOnce(`reading-strip-${name}`, stripHtml({ columns, faces: rf }), stripWidth(0, columns), READING_LAYOUT.TEXT_H),
        shade: shotOnce('reading-shade', readingShadeHtml(), READING_LAYOUT.PANEL_W, READING_LAYOUT.TEXT_H),
      };
      pngs.subs = pngs.subs.filter((s) => s.start < c.reading.from);
    }
    if (c.picture) pngs.picture = pictureFrame(c.picture, work, tools);
    const hq = Boolean(c.zoom || c.reading) && !opts.draft;
    const keyFor = (best) => hashOf(fileStamp(c.src), pngs.kana, pngs.read, pngs.subs, pngs.reading || null, c.at, layoutFor(c), ...(c.boost ? [c.boost] : []), ...(c.portrait ? ['portrait'] : []), ...(c.zoom ? [c.zoom, ZOOM_SEC, best ? 'hq2' : 'draft'] : []), ...(c.reading && best ? ['avatar-hq'] : []), ...(c.picture ? [c.picture] : []), SE, VOICE_GAIN_DB, KANA_SEC, FADE_SEC);
    const seg = path.join(cardDir, `${name}.mp4`);
    const keyPath = path.join(cardDir, `${name}.json`);
    const prev = fs.existsSync(keyPath) ? JSON.parse(fs.readFileSync(keyPath, 'utf8')) : null;
    // 下書きのときは、本番の拡大で作ったものがあればそのまま使う
    const key = !hq && prev?.key === keyFor(true) ? keyFor(true) : keyFor(hq);
    const fresh = prev?.key === key && fs.existsSync(seg);
    if (fresh) {
      console.log(`♻️  ${name} ${c.phrase}（変更なし）`);
    } else {
      console.log(`🎬 ${name} ${c.phrase}: ${(KANA_SEC + c.dur).toFixed(1)} 秒`);
      const enhance = hq ? await anime4k({ card: c, src: c.src }) : null;
      const zoom = c.zoom ? await zoomFilter({ card: c, src: c.src, work, enhance }) : null;
      if (zoom) console.log(`   🔍 顔に寄せる（${c.zoom.scale} 倍・${scalerName(enhance)}）`);
      if (c.reading) console.log(`   🔍 朗読の立ち絵を拡大（${scalerName(enhance)}）`);
      renderCard({ card: c, src: c.src, dur: c.dur, pngs, out: seg, work, name: `card-${name}`, zoom, enhance });
      // 確認用のコマ: 読み札が出きった所（札カードの後ろの at + フェード + 0.3 秒）
      const t = Math.min(KANA_SEC + c.at + FADE_SEC + 0.3, KANA_SEC + c.dur - 0.05);
      execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', t.toFixed(3), '-i', seg, '-frames:v', '1', '-vf', 'scale=960:540', path.join(cardDir, `${name}.png`)]);
      made.push(name);
    }
    // 句の設定のハッシュ（spec）は毎回書き直す（作り直しの要らない変更でも「要再生成」を消すため）
    fs.writeFileSync(keyPath, `${JSON.stringify({
      key, spec: cardSpecHash(c.spec, project), kana: c.kana, phrase: c.phrase, base: c.clip.base, dur: c.dur, at: c.at, layout: layoutFor(c),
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

  if (ending) {
    console.log('🖼  エンドカード');
    segments.push(await makeEnding());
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
