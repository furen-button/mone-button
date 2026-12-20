import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rangeKey, readTranscripts } from './transcribe.js';
import { selectedTimingValid } from './serif-timing.js';
import { readJson } from './project.js';
import { readSelection } from './selection.js';

const run = promisify(execFile);

// 候補と AI の選択を 1 枚の HTML にして、ブラウザ（file://）で見比べられるようにする。
// 各行は短いプレビュー動画（640x360）と、やられの直前の静止画をポスターに持つ。
// 画面で付け外しした印・直したセリフ・出る時刻・切り抜き範囲は「変更の文字」にまとめる。dev サーバで開いたページは「保存」で
// POST して選択へ直接書き（scripts/dev-server/handlers/yarare.js）、CLI で書き出した静的なページは「変更をコピー」で出して apply で当てる。

/** プレビュー動画は範囲の前後にこれだけ余分に切る（画面で範囲を広げられる幅）。 */
export const PREVIEW_PAD_SEC = 5;
/** 波形の細かさ（1 秒あたりの点の数）。 */
export const PEAKS_PER_SEC = 100;

/** 16bit モノラルの PCM から、点ごとの振幅の最大（0〜255）を作る。 */
export function pcmPeaks(pcm, sampleRate, perSec = PEAKS_PER_SEC) {
  const samples = Math.floor(pcm.length / 2);
  const step = sampleRate / perSec;
  const out = new Uint8Array(Math.ceil(samples / step));
  for (let i = 0; i < out.length; i++) {
    let max = 0;
    for (let j = Math.floor(i * step); j < Math.min(samples, Math.floor((i + 1) * step)); j++) {
      max = Math.max(max, Math.abs(pcm.readInt16LE(j * 2)));
    }
    out[i] = Math.min(255, Math.round(max / 32768 * 255));
  }
  return out;
}

/** プレビュー動画の音声から波形を作り、隣に .peaks（生のバイト列）で置く。 */
async function previewPeaks(ffmpeg, mp4) {
  const file = mp4.replace(/\.mp4$/u, '.peaks');
  if (!fs.existsSync(file)) {
    const rate = 8000;
    const { stdout } = await run(ffmpeg, ['-nostdin', '-v', 'error', '-i', mp4, '-vn', '-ac', '1', '-ar', String(rate),
      '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
    fs.writeFileSync(file, pcmPeaks(stdout, rate));
  }
  return fs.readFileSync(file).toString('base64');
}

/** プレビュー動画と静止画を作る（範囲が変わったら作り直す）。media.from はプレビューの先頭の配信内の秒。 */
export async function makePreviews({ ctx, items, ffmpeg, mediaDir }) {
  fs.mkdirSync(mediaDir, { recursive: true });
  let made = 0;
  for (const item of items) {
    const stream = ctx.project.streams.find((s) => s.videoId === item.videoId);
    const from = Math.max(0, item.start - PREVIEW_PAD_SEC);
    const to = item.end + PREVIEW_PAD_SEC;
    const name = `${item.id}-${item.start.toFixed(2)}-${item.end.toFixed(2)}-p${PREVIEW_PAD_SEC}`;
    const mp4 = path.join(mediaDir, `${name}.mp4`);
    const jpg = path.join(mediaDir, `${name}.jpg`);
    item.media = { mp4: path.basename(mp4), jpg: path.basename(jpg), from, to };
    if (fs.existsSync(mp4) && fs.existsSync(jpg)) {
      if (item.inAll || item.inBest) {
        item.media.peaks = await previewPeaks(ffmpeg, mp4);
      }
      continue;
    }
    const src = ctx.sourcePath(stream);
    const posterAt = item.posterAt ?? item.start + (item.end - item.start) / 2;
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', posterAt.toFixed(3), '-i', src, '-frames:v', '1',
      '-vf', 'scale=480:270', '-q:v', '4', jpg]);
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', from.toFixed(3), '-i', src,
      '-t', (to - from).toFixed(3), '-vf', 'scale=640:360', '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '28', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', `${mp4}.tmp.mp4`]);
    fs.renameSync(`${mp4}.tmp.mp4`, mp4);
    if (item.inAll || item.inBest) {
      item.media.peaks = await previewPeaks(ffmpeg, mp4);
    }
    made++;
    if (made % 25 === 0) {
      console.log(`  プレビュー ${made} 件`);
    }
  }
  return made;
}

/** 候補・転写・選択を、HTML に載せる行の形にまとめる。 */
export function buildReviewRows({ ctx, candidates, selection, screamLimit = 120, picked: onlyPicked = false }) {
  const transcripts = new Map(ctx.project.streams.map((s) => [s.videoId, readTranscripts(ctx.signalDir(s.videoId))]));
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const row = (id) => {
    const c = byId.get(id);
    const picked = selection.clips[id];
    const base = c ?? { id, videoId: picked.videoId, kind: picked.kind, range: { start: picked.start, end: picked.end } };
    const start = picked?.start ?? base.range.start;
    const end = picked?.end ?? base.range.end;
    const tr = c ? transcripts.get(c.videoId)?.[rangeKey(c)] : null;
    return {
      id,
      videoId: base.videoId,
      kind: base.kind,
      deathNo: picked?.deathNo ?? c?.deathNo ?? null,
      deathType: c?.death?.type ?? (!c && picked?.kind?.startsWith('death') ? 'manual' : null),
      start,
      end,
      posterAt: c?.death ? Math.max(start, c.death.start - 1.2) : (c?.scream?.peakAt ?? (start + end) / 2),
      score: c?.score ?? null,
      peakLufs: c?.scream?.peakLufs ?? null,
      chat: c?.chat ?? null,
      transcript: tr?.text ?? '',
      serif: picked?.serif ?? '',
      // 今の範囲・セリフに合う表示区間だけを初期値にする（range は外す。古いものは画面で均等割りから始める）。
      timing: picked && selectedTimingValid(picked) ? { cues: picked.serifTiming.cues } : null,
      note: picked?.note ?? '',
      rejected: selection.rejected[id] ?? null,
      inAll: selection.all.includes(id),
      inBest: selection.best.includes(id),
      promote: selection.promote.includes(id),
      // 範囲・セリフ・時刻を手で直したか「確認した」を付けたもの（apply が付ける）。
      checked: picked?.checked === true,
    };
  };
  // picked: 全部版・厳選版・サイトのどれかに入れたものだけにする（選び終えてセリフを見直すとき）。
  const chosen = new Set([...selection.all, ...selection.best, ...selection.promote]);
  const keep = (id) => !onlyPicked || chosen.has(id);
  const best = selection.best.map(row);
  // 全部版に手で足したクリップ（検出の候補に無いやられ・クリアの流れなど）も、やられの欄に時刻順で混ぜる。
  const bestSet = new Set(selection.best);
  const extra = selection.all.filter((id) => !byId.has(id) && !bestSet.has(id) && selection.clips[id]);
  // 時系列: プロジェクトの配信の順（streams）→ 配信の中の秒（配信の秒だけで並べると 2 本目が 1 本目に混ざる）。
  const streamOrder = new Map(ctx.project.streams.map((s, i) => [s.videoId, i]));
  const deaths = [...candidates.filter((c) => c.death && keep(c.id)).map((c) => row(c.id)), ...extra.map(row)]
    .sort((a, b) => (streamOrder.get(a.videoId) ?? 0) - (streamOrder.get(b.videoId) ?? 0) || a.start - b.start);
  const used = new Set([...selection.best, ...candidates.filter((c) => c.death).map((c) => c.id)]);
  const screams = candidates
    .filter((c) => !c.death && !used.has(c.id) && keep(c.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, screamLimit)
    .map((c) => row(c.id));
  return { best, deaths, screams };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function clock(sec) {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const KIND_LABEL = { 'death+scream': 'やられ＋叫び', death: '静かなやられ', scream: '叫びだけ', clear: 'クリアの流れ', scene: '場面' };
// 暗転の長さで拾ったゲームオーバーと、コマで確かめて手で足したやられ（extraDeaths）。
const DEATH_TYPE_LABEL = { gameOver: '（ゲームオーバー）', manual: '（手で足した）' };

function rowHtml(r, section, mediaBase) {
  const yt = `https://youtu.be/${r.videoId}?t=${Math.floor(r.start)}`;
  const chat = r.chat ? `${r.chat.reactUsers} 人（${r.chat.samples.map(esc).join(' / ')}）` : '';
  const state = r.rejected ? 'rejected' : (section === 'best' || r.inAll || r.inBest ? 'picked' : '');
  const target = r.inAll || r.inBest;
  return `<tr class="${state}" data-id="${esc(r.id)}"${target ? ` data-target="1" data-checked="${r.checked ? 1 : 0}"` : ''}>
  <td class="media"><div class="player"><video controls preload="metadata" poster="${esc(mediaBase + r.media.jpg)}" src="${esc(mediaBase + r.media.mp4)}"></video><div class="cap"></div></div></td>
  <td class="meta">
    <div class="id">${r.deathNo ? `<b>やられ ${r.deathNo} 回目</b> ` : ''}${esc(KIND_LABEL[r.kind] ?? r.kind)}${esc(DEATH_TYPE_LABEL[r.deathType] ?? '')}</div>
    <div><a href="${yt}" target="_blank">${esc(r.videoId)} ${clock(r.start)}</a>（${(r.end - r.start).toFixed(1)} 秒）</div>
    <div>点数 ${r.score ?? '-'} ／ 声の山 ${r.peakLufs ?? '-'} LUFS</div>
    <div class="chat">チャット ${chat}</div>
  </td>
  <td class="text">
    ${target ? '<div class="todo"></div>' : ''}
    <textarea class="serif" rows="2" data-initial="${esc(r.serif)}" placeholder="（セリフなし）">${esc(r.serif)}</textarea>
    ${r.inAll || r.inBest ? `<canvas class="tl" data-peaks="${r.media.peaks ?? ''}" data-pps="${PEAKS_PER_SEC}"></canvas>
    <div class="tlinfo"></div>
    <div class="range"></div>
    <div class="timing" data-start="${r.start}" data-end="${r.end}" data-from="${r.media.from.toFixed(3)}" data-to="${r.media.to.toFixed(3)}" data-timing="${esc(JSON.stringify(r.timing))}"></div>` : ''}
    ${r.serif && r.transcript && r.serif !== r.transcript ? `<div class="tr">文字起こし: ${esc(r.transcript)}</div>` : ''}
    ${r.note ? `<div class="note">AI: ${esc(r.note)}</div>` : ''}
    ${r.rejected ? `<div class="note">外した理由: ${esc(r.rejected)}</div>` : ''}
  </td>
  <td class="marks">
    <label><input type="checkbox" data-list="all" ${r.inAll ? 'checked' : ''}${r.deathNo ? '' : ' disabled'}> 全部版</label>
    <label><input type="checkbox" data-list="best" ${r.inBest ? 'checked' : ''}> 厳選版</label>
    <label><input type="checkbox" data-list="promote" ${r.promote ? 'checked' : ''}> サイト</label>
    ${target ? `<label class="oklabel"><input type="checkbox" class="okbox" ${r.checked ? 'checked disabled' : ''}> 確認した</label>` : ''}
  </td>
</tr>`;
}

export function renderReviewHtml({ title, rows, counts, mediaBase = 'media/', saveUrl = null }) {
  const section = (key, heading, list, lead) => `
<h2 id="${key}">${esc(heading)}（${list.length} 件）</h2>
<p class="lead">${esc(lead)}</p>
<table>${list.map((r) => rowHtml(r, key, mediaBase)).join('\n')}</table>`;
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>${esc(title)} 確認</title>
<style>
body { font-family: "Hiragino Sans", sans-serif; margin: 16px 24px; background: #faf8fc; color: #222; }
nav { position: sticky; top: 0; background: #faf8fc; padding: 8px 0; border-bottom: 1px solid #ddd; z-index: 1; }
nav a { margin-right: 16px; }
table { border-collapse: collapse; width: 100%; }
tr { border-bottom: 1px solid #e3dcea; }
tr.picked { background: #f1fff1; }
tr.rejected { opacity: 0.45; }
td { vertical-align: top; padding: 8px; }
td.media video { width: 400px; height: 225px; background: #000; }
td.meta { width: 260px; font-size: 13px; line-height: 1.6; }
td.text { font-size: 15px; }
.serif { font-size: 20px; font-weight: bold; color: #c2185b; margin-bottom: 6px; width: 100%; box-sizing: border-box; font-family: inherit; }
.serif.changed { background: #fff6d6; }
.tr, .note, .chat { font-size: 12px; color: #666; }
td.marks { width: 130px; white-space: nowrap; font-size: 13px; line-height: 2; }
.lead { color: #555; }
#out { width: 100%; height: 120px; }
.player { position: relative; width: 400px; }
.cap { position: absolute; left: 0; right: 0; bottom: 40px; text-align: center; pointer-events: none;
  font-size: 18px; font-weight: bold; color: #ff4fa0; white-space: pre-line;
  text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 4px #6b3fa0; }
.timing { font-size: 13px; margin: 4px 0 8px; }
.timing .head { color: #555; margin-bottom: 2px; }
.timing .head button { margin-left: 8px; font-size: 12px; }
.cue { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.cue .t { min-width: 9em; font-weight: bold; color: #6b3fa0; }
.cue input[type=number] { width: 5.5em; }
.cue button { font-size: 12px; }
.cue.bad input[type=number] { background: #ffd6d6; }
.timing.changed .head { color: #b26a00; font-weight: bold; }
.range { font-size: 13px; margin: 2px 0 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.range input[type=number] { width: 6.5em; }
.range button { font-size: 12px; }
.range .len { color: #555; margin-left: 6px; }
.range.changed { background: #fff6d6; }
.cap.out { color: #999; font-size: 13px; text-shadow: none; }
canvas.tl { width: 100%; height: 132px; display: block; border-radius: 4px; cursor: text; touch-action: none; margin: 6px 0 2px; }
.tlinfo { font-size: 12px; color: #555; font-variant-numeric: tabular-nums; }
tr.active { outline: 3px solid #ffb300; outline-offset: -3px; }
.todo { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; min-height: 22px; }
.chip { font-size: 12px; font-weight: bold; padding: 2px 8px; border-radius: 10px; }
.chip.bad { background: #e53935; color: #fff; }
.chip.warn { background: #ffb300; color: #3b2a00; }
.chip.done { background: #c8e6c9; color: #1b5e20; font-weight: normal; }
tr.todo-row > td.media { box-shadow: inset 6px 0 0 #e53935; }
body.only-todo tr[data-target]:not(.todo-row), body.only-todo tr:not([data-target]) { display: none; }
.oklabel { display: block; margin-top: 6px; color: #1b5e20; font-weight: bold; }
#todosum { font-weight: bold; margin-left: 8px; }
#todosum.zero { color: #1b5e20; }
#todosum.some { color: #e53935; }
.keys { font-size: 13px; color: #444; background: #fff; border: 1px solid #e3dcea; padding: 6px 10px; border-radius: 4px; }
.keys kbd { border: 1px solid #bbb; border-bottom-width: 2px; border-radius: 3px; padding: 0 4px; background: #f7f7f7; font-size: 12px; }
</style></head><body>
<h1>${esc(title)}</h1>
<p>やられ ${counts.deaths} 回（うち叫びあり ${counts.deathScream}、外す ${counts.rejected}）／叫びだけの候補 ${counts.screams} 件。
全部版 ${counts.all} 本・約 ${Math.round(counts.allMin)} 分、厳選版 ${counts.best} 本・約 ${counts.bestMin.toFixed(1)} 分。
全部版・厳選版の行には、まだ手を付けていない所を赤い印（未確認・セリフ未入力・出る時刻なし・時刻がおかしい）で、済んだ行を「✓ 対応済み」で出します。範囲・セリフ・時刻のどれかを直すか、直す所が無ければ右の「確認した」を付けると済みになります（印はコピーして apply した後も残ります）。
緑の行が AI の選んだもの。チェックを付け外ししたり、セリフ（半角空白でかたまりを分ける）や出る時刻を直したら${saveUrl ? '「保存」を押してください（選択のファイルに直接書き、ページを読み直します）' : '「変更をコピー」を押して、チャットに貼ってください'}。
プレビュー動画と波形は切り抜き範囲の前後 ${PREVIEW_PAD_SEC} 秒も入っていて、その中で範囲を削ったり広げたりできます。範囲の頭を動かしても、テロップは配信の中の同じ所に出たままです。</p>
<p class="keys">タイムライン: 黄色の取っ手をドラッグで範囲の前後（暗い所は使わない）、紫の帯は端のドラッグで出る時刻・中のドラッグで移動、ほかの所を押す・ドラッグで再生位置。再生位置の近くでは吸い付きます。
行を押すと黄色の枠が付き、キーが効きます: <kbd>Space</kbd> 再生・停止 <kbd>I</kbd> 範囲の開始＝再生位置 <kbd>O</kbd> 範囲の終わり＝再生位置 <kbd>←</kbd><kbd>→</kbd> 1 コマ（<kbd>Shift</kbd> で 1 秒）
<kbd>Q</kbd> / <kbd>W</kbd> 再生位置のテロップ（無ければ次のテロップ）の開始 / 終わり＝再生位置 <kbd>P</kbd> 範囲だけ再生
「前と一緒」はそのかたまりを前のかたまりと同じ時刻に 2 行で出します。時刻を一度も触っていない行は今の出し方（全文をずっと出す）のままです。</p>
<nav><a href="#best">厳選版</a><a href="#all">全部版</a><a href="#screams">叫びだけの候補</a>
${saveUrl ? '<button id="save">保存</button> <span id="savemsg"></span>' : '<button id="copy">変更をコピー</button>'}
<span id="todosum"></span>
<label><input type="checkbox" id="onlytodo"> 未対応だけ表示</label>
<button id="nexttodo">次の未対応へ ↓</button></nav>
${section('best', '厳選版', rows.best, 'この順で並べます。')}
${section('all', '全部版（やられを時系列で全部）', rows.deaths, '暗転（2 匹ともやられた）で見つけたもの。薄い行は外す予定のもの（理由つき）。')}
${section('screams', '叫びだけの候補（やられ以外）', rows.screams, '点数の高い順。厳選版に足したいものに印を付けてください。')}
<textarea id="out" placeholder="変更がここに出ます"></textarea>
<script>const SAVE_URL = ${JSON.stringify(saveUrl).replace(/</g, '\\u003c')};
${CLIENT_JS}</script>
</body></html>
`;
}

// 確認ページの動き。テンプレート文字列に埋めるので、${ と ` は使わない。
const CLIENT_JS = String.raw`
// createVideo の splitSerifChunks と同じ区切り（半角空白。強調記法 {…} の中の空白は区切らない）。
function splitChunks(serif) {
  const parts = String(serif || '').match(/\{[^{}]*\}|[^{}]+|[{}]/gu) || [];
  let text = '';
  const emphasis = [];
  for (const part of parts) {
    if (part.length > 2 && part.startsWith('{') && part.endsWith('}')) {
      text += '\u0000' + emphasis.length + '\u0000';
      emphasis.push(part);
    } else {
      text += part;
    }
  }
  return text.split(/[\r\n]* +[ \r\n]*/u)
    .map((t) => t.replace(/\u0000(\d+)\u0000/gu, (_, i) => emphasis[Number(i)]).trim())
    .filter(Boolean);
}
const plain = (t) => t.replace(/\{([^{}|]+)(?:\|[\da-fA-F]{6})?\}/gu, '$1');
const r2 = (n) => Math.round(n * 100) / 100;

// かたまりの長さに比例して、クリップ全体を割る（初期値）。
function evenCues(chunks, duration) {
  const total = chunks.reduce((sum, c) => sum + plain(c).length, 0) || 1;
  let at = 0;
  return chunks.map((text) => {
    const len = duration * plain(text).length / total;
    const cue = { text, start: r2(at), end: r2(at + len) };
    at += len;
    return cue;
  });
}

const editors = [];
const FPS = 30;
const clampN = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
let active = null;

function decodePeaks(b64) {
  const bin = atob(b64 || '');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

for (const box of document.querySelectorAll('.timing')) {
  const tr = box.closest('tr');
  const area = tr.querySelector('textarea.serif');
  const video = tr.querySelector('video');
  const cap = tr.querySelector('.cap');
  const rangeBox = tr.querySelector('.range');
  const canvas = tr.querySelector('canvas.tl');
  const info = tr.querySelector('.tlinfo');
  const saved = JSON.parse(box.dataset.timing);
  const ed = { id: tr.dataset.id, tr, video, box, area, touched: false,
    okbox: tr.querySelector('.okbox'), checked: tr.dataset.checked === '1', cues: saved ? saved.cues.map((c) => ({ ...c })) : null,
    initial: saved ? JSON.stringify(saved.cues) : null, join: [],
    start: Number(box.dataset.start), end: Number(box.dataset.end), from: Number(box.dataset.from), to: Number(box.dataset.to),
    peaks: decodePeaks(canvas.dataset.peaks), pps: Number(canvas.dataset.pps) };
  ed.peakMax = Math.max(1, ...ed.peaks);
  ed.initialRange = { start: ed.start, end: ed.end };
  editors.push(ed);
  // クリップの長さと、再生位置（配信の中の秒・クリップの先頭からの秒）。プレビューは範囲の前にも余分がある。
  const dur = () => r2(ed.end - ed.start);
  const playAbs = () => ed.from + video.currentTime;
  const rel = () => playAbs() - ed.start;
  ed.playAbs = playAbs;
  ed.rangeChanged = () => ed.start !== ed.initialRange.start || ed.end !== ed.initialRange.end;
  const seekAbs = (abs) => { video.currentTime = clampN(abs - ed.from, 0, ed.to - ed.from); refreshView(); };
  ed.seekBy = (sec) => seekAbs(playAbs() + sec);

  // 一緒に出すかたまり（join）をまとめた表示の単位。
  const groups = () => {
    const gs = [];
    (ed.cues || []).forEach((c, i) => {
      if (i > 0 && ed.join[i]) {
        gs[gs.length - 1].idx.push(i);
      } else {
        gs.push({ idx: [i] });
      }
    });
    return gs;
  };
  const snapshot = () => ({ start: ed.start, cues: (ed.cues || []).map((c) => ({ start: c.start, end: c.end })) });

  // 切り抜き範囲を変える。決めてあるテロップは、snap（変える前）から配信の中の同じ所に残るよう置き直す。
  ed.setRange = (start, end, snap = snapshot()) => {
    start = r2(clampN(start, ed.from, ed.to));
    end = r2(clampN(end, ed.from, ed.to));
    if (end - start < 0.5) {
      refresh();
      return;
    }
    ed.start = start;
    ed.end = end;
    if (ed.cues && (ed.touched || ed.initial)) {
      const d = dur();
      const delta = start - snap.start;
      ed.cues.forEach((c, i) => {
        c.start = r2(clampN(snap.cues[i].start - delta, 0, d));
        c.end = r2(clampN(snap.cues[i].end - delta, 0, d));
      });
      ed.touched = true;
    } else if (ed.cues) {
      ed.cues = evenCues(ed.cues.map((c) => c.text), dur());
      ed.join = ed.cues.map(() => false);
    }
    refresh();
  };

  // 表示の単位 g の開始・終わりを変える（前後の表示とクリップの端を越えない）。
  const setGroup = (g, start, end) => {
    const gs = groups();
    const k = gs.findIndex((x) => x.idx[0] === g.idx[0]);
    const lo = k > 0 ? ed.cues[gs[k - 1].idx[0]].end : 0;
    const hi = k < gs.length - 1 ? ed.cues[gs[k + 1].idx[0]].start : dur();
    start = r2(clampN(start, lo, hi - 0.1));
    end = r2(clampN(end, start + 0.1, hi));
    for (const i of g.idx) {
      ed.cues[i].start = start;
      ed.cues[i].end = end;
    }
    ed.touched = true;
    refresh();
  };
  ed.setCueEdgeAtPlayhead = (key) => {
    const gs = groups();
    const t = rel();
    const g = gs.find((x) => ed.cues[x.idx[0]].start <= t && t < ed.cues[x.idx[0]].end)
      || gs.find((x) => ed.cues[x.idx[0]].start > t);
    if (!g) {
      return;
    }
    const c = ed.cues[g.idx[0]];
    if (key === 'start') {
      setGroup(g, t, Math.max(c.end, t + 0.1));
    } else {
      setGroup(g, Math.min(c.start, t - 0.1), t);
    }
  };

  ed.sync = () => {
    const chunks = splitChunks(area.value);
    if (!ed.cues || ed.cues.length !== chunks.length) {
      // かたまりの数が変わったら、触っていなければ均等割り、触っていれば前から順に引き継いで足りない所だけ割る。
      const even = evenCues(chunks, dur());
      ed.cues = chunks.map((text, i) => (ed.touched && ed.cues && ed.cues[i] ? { ...ed.cues[i], text } : even[i]));
    } else {
      ed.cues.forEach((c, i) => { c.text = chunks[i]; });
    }
    ed.join = ed.cues.map((c, i) => i > 0 && ed.cues[i - 1].start === c.start && ed.cues[i - 1].end === c.end);
    refresh();
  };

  ed.valid = () => ed.cues.every((c, i) => {
    const prev = ed.cues[i - 1];
    return c.start >= 0 && c.start <= c.end && c.end <= dur() + 0.25
      && (!prev || (prev.start === c.start && prev.end === c.end) || prev.end <= c.start);
  });

  // テロップの数値の一覧（細かく合わせたいとき用）。
  ed.render = () => {
    box.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'head';
    head.textContent = 'テロップの出る時刻（クリップの先頭からの秒、0〜' + dur().toFixed(2) + '）' + (ed.touched ? '・直した' : (ed.initial ? '・保存済み' : '・未設定（全文をずっと出す）'));
    const reset = document.createElement('button');
    reset.textContent = '均等に割り直す';
    reset.onclick = () => {
      ed.cues = evenCues(ed.cues.map((c) => c.text), dur());
      ed.join = ed.cues.map(() => false);
      touch();
    };
    head.append(reset);
    box.append(head);
    ed.cues.forEach((cue, i) => {
      const row = document.createElement('div');
      row.className = 'cue';
      const prev = ed.cues[i - 1];
      const joined = !!ed.join[i];
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = plain(cue.text);
      row.append(t);
      const num = (key) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = '0.05';
        input.min = '0';
        input.value = cue[key].toFixed(2);
        input.disabled = joined;
        input.onchange = () => { cue[key] = r2(Number(input.value)); follow(i); touch(); };
        return input;
      };
      row.append(num('start'), document.createTextNode('〜'), num('end'));
      if (i > 0) {
        const label = document.createElement('label');
        const box2 = document.createElement('input');
        box2.type = 'checkbox';
        box2.checked = joined;
        box2.onchange = () => {
          ed.join[i] = box2.checked;
          if (box2.checked) {
            cue.start = prev.start;
            cue.end = prev.end;
          } else {
            cue.start = prev.end;
            cue.end = Math.max(cue.end, prev.end);
          }
          follow(i - 1);
          follow(i);
          touch();
        };
        label.append(box2, ' 前と一緒');
        row.append(label);
      }
      box.append(row);
    });
    box.classList.toggle('changed', ed.touched);
    for (const row of box.querySelectorAll('.cue')) {
      row.classList.toggle('bad', !ed.valid());
    }
  };

  // 範囲の数値（細かく合わせたいとき用）。
  ed.renderRange = () => {
    rangeBox.innerHTML = '';
    const num = (key) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.1';
      input.value = ed[key].toFixed(2);
      input.onchange = () => ed.setRange(key === 'start' ? Number(input.value) : ed.start, key === 'end' ? Number(input.value) : ed.end);
      return input;
    };
    const btn = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = fn;
      return b;
    };
    const len = document.createElement('span');
    len.className = 'len';
    len.textContent = '長さ ' + dur().toFixed(1) + ' 秒';
    rangeBox.append('切り抜き範囲（配信の中の秒）', num('start'), '〜', num('end'), len,
      btn('▶ 範囲だけ再生 (P)', () => ed.playRange()),
      btn('元に戻す', () => ed.setRange(ed.initialRange.start, ed.initialRange.end)));
    rangeBox.classList.toggle('changed', ed.rangeChanged());
  };
  ed.playRange = () => {
    ed.playingRange = true;
    video.currentTime = ed.start - ed.from;
    video.play();
  };

  // 前と一緒にしているかたまり（join[j]）は、前の時刻に付いていく。
  const follow = (i) => {
    for (let j = i + 1; j < ed.cues.length && ed.join[j]; j++) {
      ed.cues[j].start = ed.cues[i].start;
      ed.cues[j].end = ed.cues[i].end;
    }
  };
  const touch = () => { ed.touched = true; refresh(); };

  // ---- タイムライン（上から目盛り・波形・テロップの帯。横はプレビュー動画の全体） ----
  const H = 132;
  const WAVE_TOP = 18;
  const WAVE_H = 62;
  const CUE_TOP = 88;
  const CUE_H = 36;
  const width = () => canvas.clientWidth || 800;
  const xOf = (abs) => (abs - ed.from) / (ed.to - ed.from) * width();
  const absOf = (x) => ed.from + x / width() * (ed.to - ed.from);

  const drawTimeline = () => {
    const W = width();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#1e1b24';
    g.fillRect(0, 0, W, H);
    // 目盛り（範囲の頭を 0 とした秒）
    g.fillStyle = '#aaa';
    g.font = '10px sans-serif';
    for (let s = Math.ceil(ed.from - ed.start); ed.start + s <= ed.to; s++) {
      const x = xOf(ed.start + s);
      g.fillRect(x, 0, 1, s % 5 === 0 ? 10 : 5);
      if (s % 2 === 0) {
        g.fillText(String(s), x + 2, 12);
      }
    }
    // 波形
    const mid = WAVE_TOP + WAVE_H / 2;
    for (let x = 0; x < W; x++) {
      const a = Math.floor((absOf(x) - ed.from) * ed.pps);
      const b = Math.max(a + 1, Math.floor((absOf(x + 1) - ed.from) * ed.pps));
      let v = 0;
      for (let i = a; i < b && i < ed.peaks.length; i++) {
        v = Math.max(v, ed.peaks[i]);
      }
      const h = Math.max(0.5, v / ed.peakMax * WAVE_H / 2);
      const abs = absOf(x);
      g.fillStyle = abs >= ed.start && abs <= ed.end ? '#4fc3f7' : '#4a6070';
      g.fillRect(x, mid - h, 1, h * 2);
    }
    // テロップの帯
    g.font = 'bold 12px sans-serif';
    groups().forEach((grp) => {
      const c = ed.cues[grp.idx[0]];
      const x0 = xOf(ed.start + c.start);
      const x1 = xOf(ed.start + c.end);
      g.fillStyle = ed.touched || ed.initial ? '#8e5bd0' : '#5d4a78';
      g.fillRect(x0, CUE_TOP, Math.max(2, x1 - x0), CUE_H);
      g.fillStyle = '#e8dcff';
      g.fillRect(x0, CUE_TOP, 2, CUE_H);
      g.fillRect(x1 - 2, CUE_TOP, 2, CUE_H);
      g.save();
      g.beginPath();
      g.rect(x0 + 4, CUE_TOP, Math.max(0, x1 - x0 - 8), CUE_H);
      g.clip();
      g.fillStyle = '#fff';
      grp.idx.forEach((i, n) => g.fillText(plain(ed.cues[i].text), x0 + 5, CUE_TOP + 14 + n * 14));
      g.restore();
    });
    // 使わない所を暗くして、範囲の取っ手を描く
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(0, 0, xOf(ed.start), H);
    g.fillRect(xOf(ed.end), 0, W - xOf(ed.end), H);
    g.fillStyle = '#ffd54f';
    for (const [abs, dir] of [[ed.start, 1], [ed.end, -1]]) {
      const x = xOf(abs);
      g.fillRect(x - 1, 0, 3, H);
      g.fillRect(dir > 0 ? x : x - 9, WAVE_TOP + WAVE_H / 2 - 12, 9, 24);
    }
    // 再生位置
    const px = xOf(playAbs());
    g.fillStyle = '#ff5252';
    g.fillRect(px - 1, 0, 2, H);
    info.textContent = '再生位置 ' + (rel() >= 0 ? '+' : '') + rel().toFixed(2) + ' 秒（範囲の頭から）／ 範囲 ' + dur().toFixed(2) + ' 秒';
  };

  // 押した所が何か（範囲の取っ手・テロップの帯の端や中・それ以外）。
  const hitTest = (x, y) => {
    if (y < CUE_TOP) {
      const ds = Math.abs(x - xOf(ed.start));
      const de = Math.abs(x - xOf(ed.end));
      if (Math.min(ds, de) <= 8) {
        return { kind: ds <= de ? 'rangeStart' : 'rangeEnd' };
      }
      return { kind: 'seek' };
    }
    for (const grp of groups()) {
      const c = ed.cues[grp.idx[0]];
      const x0 = xOf(ed.start + c.start);
      const x1 = xOf(ed.start + c.end);
      if (Math.abs(x - x0) <= 6) {
        return { kind: 'cueStart', grp };
      }
      if (Math.abs(x - x1) <= 6) {
        return { kind: 'cueEnd', grp };
      }
      if (x > x0 && x < x1) {
        return { kind: 'cueMove', grp };
      }
    }
    return { kind: 'seek' };
  };
  const CURSOR = { rangeStart: 'ew-resize', rangeEnd: 'ew-resize', cueStart: 'ew-resize', cueEnd: 'ew-resize', cueMove: 'grab', seek: 'text' };
  // 再生位置の近く（6px）なら吸い付く。
  const snap = (abs) => (Math.abs(xOf(abs) - xOf(playAbs())) <= 6 ? playAbs() : abs);

  let drag = null;
  const pos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  canvas.addEventListener('pointerdown', (e) => {
    setActive(ed);
    const { x, y } = pos(e);
    const hit = hitTest(x, y);
    if (canvas.setPointerCapture) {
      canvas.setPointerCapture(e.pointerId);
    }
    if (hit.kind === 'seek') {
      video.pause();
    }
    drag = { ...hit, x0: x, snap: snapshot(),
      c0: hit.grp ? { ...ed.cues[hit.grp.idx[0]] } : null };
    move(e);
  });
  const move = (e) => {
    const { x, y } = pos(e);
    if (!drag) {
      canvas.style.cursor = CURSOR[hitTest(x, y).kind];
      return;
    }
    const abs = absOf(clampN(x, 0, width()));
    if (drag.kind === 'seek') {
      seekAbs(abs);
    } else if (drag.kind === 'rangeStart') {
      ed.setRange(snap(abs), ed.end, drag.snap);
    } else if (drag.kind === 'rangeEnd') {
      ed.setRange(ed.start, snap(abs), drag.snap);
    } else if (drag.kind === 'cueStart') {
      setGroup(drag.grp, snap(abs) - ed.start, ed.cues[drag.grp.idx[0]].end);
    } else if (drag.kind === 'cueEnd') {
      setGroup(drag.grp, ed.cues[drag.grp.idx[0]].start, snap(abs) - ed.start);
    } else if (drag.kind === 'cueMove') {
      const len = drag.c0.end - drag.c0.start;
      const shift = absOf(x) - absOf(drag.x0);
      const gs = groups();
      const k = gs.findIndex((g2) => g2.idx[0] === drag.grp.idx[0]);
      const lo = k > 0 ? ed.cues[gs[k - 1].idx[0]].end : 0;
      const hi = k < gs.length - 1 ? ed.cues[gs[k + 1].idx[0]].start : dur();
      const start = clampN(drag.c0.start + shift, lo, hi - len);
      setGroup(drag.grp, start, start + len);
    }
  };
  canvas.addEventListener('pointermove', move);
  const up = () => { drag = null; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  tr.addEventListener('pointerdown', () => setActive(ed));

  // 動画の上に、その時刻に出る文字を重ねる（createVideo と同じく、最初の表示が 0.1 秒未満なら頭から出す）。
  const draw = () => {
    const t = rel();
    const out = t < 0 || t > dur();
    cap.classList.toggle('out', out);
    if (out) {
      cap.textContent = '（切り抜き範囲の外）';
      return;
    }
    if (!ed.cues) {
      cap.textContent = '';
      return;
    }
    const lines = [];
    ed.cues.forEach((c, i) => {
      const start = i === 0 && c.start < 0.1 ? 0 : c.start;
      if (t >= start && t < c.end) {
        lines.push(plain(c.text));
      }
    });
    cap.textContent = lines.join('\n');
  };
  const refreshView = () => { drawTimeline(); draw(); };
  const refresh = () => { ed.renderRange(); ed.render(); refreshView(); updateTodo(ed); };
  if (ed.okbox) {
    ed.okbox.addEventListener('change', () => updateTodo(ed));
  }
  const loop = () => {
    if (ed.playingRange && rel() >= dur()) {
      ed.playingRange = false;
      video.pause();
    }
    refreshView();
    if (!video.paused) {
      requestAnimationFrame(loop);
    }
  };
  video.addEventListener('play', () => { setActive(ed); loop(); });
  video.addEventListener('pause', () => { ed.playingRange = false; refreshView(); });
  video.addEventListener('seeked', refreshView);
  video.addEventListener('timeupdate', refreshView);
  video.addEventListener('loadedmetadata', refreshView);
  ed.refreshView = refreshView;

  area.addEventListener('input', () => ed.sync());
  ed.sync();
}

// まだ手を付けていない所（赤）と、済んだ行（緑）。
function todoIssues(ed) {
  const serif = ed.area.value.trim();
  const chunks = splitChunks(serif);
  const edited = ed.rangeChanged() || serif !== ed.area.dataset.initial || ed.touched;
  const seen = ed.checked || (ed.okbox && ed.okbox.checked) || edited;
  const issues = [];
  if (!seen) {
    issues.push(['bad', '未確認']);
    if (!serif) {
      issues.push(['bad', 'セリフ未入力']);
    }
  }
  if (chunks.length && !ed.touched && !ed.initial) {
    issues.push(['warn', '出る時刻なし（全文をずっと出す）']);
  }
  if (chunks.length && ed.touched && !ed.valid()) {
    issues.push(['bad', '時刻がおかしい']);
  }
  return issues;
}

function updateTodo(ed) {
  const issues = todoIssues(ed);
  const box = ed.tr.querySelector('.todo');
  if (box) {
    box.innerHTML = '';
    const list = issues.length ? issues : [['done', ed.checked ? '✓ 対応済み' : '✓ 対応済み（未コピー）']];
    for (const [cls, label] of list) {
      const chip = document.createElement('span');
      chip.className = 'chip ' + cls;
      chip.textContent = label;
      box.appendChild(chip);
    }
  }
  ed.tr.classList.toggle('todo-row', issues.length > 0);
  const n = editors.filter((x) => todoIssues(x).length > 0).length;
  const sum = document.getElementById('todosum');
  sum.textContent = n ? '未対応 ' + n + ' 本 / ' + editors.length + ' 本' : '未対応なし ✓（' + editors.length + ' 本）';
  sum.className = n ? 'some' : 'zero';
}

document.getElementById('onlytodo').addEventListener('change', (e) => {
  document.body.classList.toggle('only-todo', e.target.checked);
});
document.getElementById('nexttodo').addEventListener('click', () => {
  const navH = document.querySelector('nav').offsetHeight;
  const rows = [...document.querySelectorAll('tr.todo-row')];
  const next = rows.find((tr) => tr.getBoundingClientRect().top > navH + 8) || rows[0];
  if (next) {
    window.scrollTo({ top: window.scrollY + next.getBoundingClientRect().top - navH - 4, behavior: 'smooth' });
    const ed = editors.find((x) => x.tr === next);
    if (ed) {
      setActive(ed);
    }
  }
});

function setActive(ed) {
  if (active === ed) {
    return;
  }
  if (active) {
    active.tr.classList.remove('active');
  }
  active = ed;
  ed.tr.classList.add('active');
}

window.addEventListener('resize', () => editors.forEach((ed) => ed.refreshView()));

// 映像編集ソフトふうのキー（入力欄に文字を入れているときは効かせない）。
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (!active || tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  const v = active.video;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === ' ') {
    if (v.paused) { v.play(); } else { v.pause(); }
  } else if (key === 'i') {
    active.setRange(active.playAbs(), active.end);
  } else if (key === 'o') {
    active.setRange(active.start, active.playAbs());
  } else if (key === 'q') {
    active.setCueEdgeAtPlayhead('start');
  } else if (key === 'w') {
    active.setCueEdgeAtPlayhead('end');
  } else if (key === 'p') {
    active.playRange();
  } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    v.pause();
    active.seekBy((key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / FPS));
  } else {
    return;
  }
  e.preventDefault();
});

for (const area of document.querySelectorAll('textarea.serif')) {
  area.addEventListener('input', () => area.classList.toggle('changed', area.value.trim() !== area.dataset.initial));
}
const initial = new Map();
for (const box of document.querySelectorAll('input[data-list]')) {
  initial.set(box, box.checked);
}
function collectChanges() {
  const lines = [];
  const bad = [];
  for (const [box, was] of initial) {
    if (box.checked !== was) {
      lines.push((box.checked ? '+' : '-') + box.dataset.list + ' ' + box.closest('tr').dataset.id);
    }
  }
  for (const area of document.querySelectorAll('textarea.serif')) {
    const value = area.value.trim();
    if (value !== area.dataset.initial) {
      lines.push('serif ' + area.closest('tr').dataset.id + ' ' + JSON.stringify(value));
    }
  }
  for (const ed of editors) {
    if (ed.okbox && ed.okbox.checked && !ed.checked) {
      lines.push('ok ' + ed.id);
    }
    if (ed.rangeChanged()) {
      lines.push('range ' + ed.id + ' ' + JSON.stringify({ start: ed.start, end: ed.end }));
    }
    if (!ed.touched || !ed.cues.length) {
      continue;
    }
    if (!ed.valid()) {
      bad.push(ed.id);
      continue;
    }
    lines.push('timing ' + ed.id + ' ' + JSON.stringify({ cues: ed.cues.map(({ text, start, end }) => ({ text, start, end })) }));
  }
  return { lines: [...new Set(lines)], bad };
}

const out = document.getElementById('out');
if (SAVE_URL) {
  const msg = document.getElementById('savemsg');
  const saveBtn = document.getElementById('save');
  let saving = false;
  const save = async () => {
    const { lines, bad } = collectChanges();
    if (bad.length) {
      msg.textContent = '時刻が前後している・長すぎる行があります: ' + bad.join(', ');
      msg.style.color = '#e53935';
      return;
    }
    if (!lines.length) {
      msg.textContent = '変更なし';
      msg.style.color = '#555';
      return;
    }
    saving = true;
    saveBtn.disabled = true;
    msg.textContent = '保存中…';
    msg.style.color = '#555';
    try {
      const res = await fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lines.join('\n') }) });
      const data = await res.json();
      if (!res.ok) {
        out.value = (data.errors || [data.error || '保存できませんでした']).join('\n');
        msg.textContent = '保存できませんでした（何も書いていません。下の欄に理由）';
        msg.style.color = '#e53935';
        return;
      }
      sessionStorage.setItem('yarare-review-scroll', String(window.scrollY));
      sessionStorage.setItem('yarare-review-saved', data.applied.length + ' 件を保存しました');
      dirty = false;
      location.reload();
    } catch (e) {
      msg.textContent = '保存できませんでした: ' + e.message;
      msg.style.color = '#e53935';
    } finally {
      saving = false;
      saveBtn.disabled = false;
    }
  };
  saveBtn.addEventListener('click', save);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!saving) {
        save();
      }
    }
  });
  // 保存して読み直した後は、元の位置へ戻して結果を出す。
  const savedMsg = sessionStorage.getItem('yarare-review-saved');
  if (savedMsg) {
    msg.textContent = '✓ ' + savedMsg;
    msg.style.color = '#1b5e20';
    sessionStorage.removeItem('yarare-review-saved');
    const y = Number(sessionStorage.getItem('yarare-review-scroll') || 0);
    sessionStorage.removeItem('yarare-review-scroll');
    window.scrollTo(0, y);
  }
  // 保存していない変更があるまま閉じる・読み直すときは確かめる。
  let dirty = true;
  window.addEventListener('beforeunload', (e) => {
    if (dirty && collectChanges().lines.length) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
} else {
  document.getElementById('copy').addEventListener('click', async () => {
    const { lines, bad } = collectChanges();
    let text = lines.length ? lines.join('\n') : '変更なし';
    if (bad.length) {
      text += '\n# 時刻が前後している・長すぎるので入れていない: ' + bad.join(', ');
    }
    out.value = text;
    try { await navigator.clipboard.writeText(text); } catch {}
  });
}
`;

/**
 * 確認ページを組み立てる（CLI の review と dev サーバで共有）。プレビューの無い行・範囲が変わった行は作る。
 * mediaBase はプレビューの URL の頭、saveUrl があれば「変更をコピー」の代わりに「保存」で POST する。
 */
export async function buildReviewPage({ ctx, ffmpeg, picked = false, mediaBase = 'media/', saveUrl = null }) {
  const { candidates: list } = readJson(path.join(ctx.outDir, 'candidates.json'));
  const selection = readSelection(ctx.name);
  const rows = buildReviewRows({ ctx, candidates: list, selection, picked });
  const dir = path.join(ctx.outDir, 'review');
  const items = [...rows.best, ...rows.deaths, ...rows.screams];
  const made = await makePreviews({ ctx, items, ffmpeg, mediaDir: path.join(dir, 'media') });
  const minutes = (ids) => ids.reduce((sum, id) => sum + selection.clips[id].end - selection.clips[id].start, 0) / 60;
  const counts = {
    deaths: list.filter((c) => c.death).length,
    deathScream: list.filter((c) => c.kind === 'death+scream').length,
    screams: list.filter((c) => c.kind === 'scream').length,
    rejected: list.filter((c) => c.death && selection.rejected[c.id]).length,
    all: selection.all.length,
    allMin: minutes(selection.all),
    best: selection.best.length,
    bestMin: minutes(selection.best),
  };
  const html = renderReviewHtml({ title: ctx.project.title, rows, counts, mediaBase, saveUrl });
  return { html, made, dir };
}
