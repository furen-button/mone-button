import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rangeKey, readTranscripts } from './transcribe.js';

const run = promisify(execFile);

// 候補と AI の選択を 1 枚の HTML にして、ブラウザ（file://）で見比べられるようにする。
// 各行は短いプレビュー動画（640x360）と、やられの直前の静止画をポスターに持つ。
// 画面で付け外しした印は「変更をコピー」で文字にして、チャットに貼ってもらう。

/** プレビュー動画と静止画を作る（範囲が変わったら作り直す）。 */
export async function makePreviews({ ctx, items, ffmpeg, mediaDir }) {
  fs.mkdirSync(mediaDir, { recursive: true });
  let made = 0;
  for (const item of items) {
    const stream = ctx.project.streams.find((s) => s.videoId === item.videoId);
    const name = `${item.id}-${item.start.toFixed(2)}-${item.end.toFixed(2)}`;
    const mp4 = path.join(mediaDir, `${name}.mp4`);
    const jpg = path.join(mediaDir, `${name}.jpg`);
    item.media = { mp4: path.basename(mp4), jpg: path.basename(jpg) };
    if (fs.existsSync(mp4) && fs.existsSync(jpg)) {
      continue;
    }
    const src = ctx.sourcePath(stream);
    const posterAt = item.posterAt ?? item.start + (item.end - item.start) / 2;
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', posterAt.toFixed(3), '-i', src, '-frames:v', '1',
      '-vf', 'scale=480:270', '-q:v', '4', jpg]);
    await run(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', item.start.toFixed(3), '-i', src,
      '-t', (item.end - item.start).toFixed(3), '-vf', 'scale=640:360', '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '28', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', `${mp4}.tmp.mp4`]);
    fs.renameSync(`${mp4}.tmp.mp4`, mp4);
    made++;
    if (made % 25 === 0) {
      console.log(`  プレビュー ${made} 件`);
    }
  }
  return made;
}

/** 候補・転写・選択を、HTML に載せる行の形にまとめる。 */
export function buildReviewRows({ ctx, candidates, selection, screamLimit = 120 }) {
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
      deathType: c?.death?.type ?? null,
      start,
      end,
      posterAt: c?.death ? Math.max(start, c.death.start - 1.2) : (c?.scream?.peakAt ?? (start + end) / 2),
      score: c?.score ?? null,
      peakLufs: c?.scream?.peakLufs ?? null,
      chat: c?.chat ?? null,
      transcript: tr?.text ?? '',
      serif: picked?.serif ?? '',
      note: picked?.note ?? '',
      rejected: selection.rejected[id] ?? null,
      inAll: selection.all.includes(id),
      inBest: selection.best.includes(id),
      promote: selection.promote.includes(id),
    };
  };
  const best = selection.best.map(row);
  const deaths = candidates.filter((c) => c.death).map((c) => row(c.id));
  const used = new Set([...selection.best, ...deaths.map((d) => d.id)]);
  const screams = candidates
    .filter((c) => !c.death && !used.has(c.id))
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

const KIND_LABEL = { 'death+scream': 'やられ＋叫び', death: '静かなやられ', scream: '叫びだけ' };
// 暗転の長さで拾ったゲームオーバーと、コマで確かめて手で足したやられ（extraDeaths）。
const DEATH_TYPE_LABEL = { gameOver: '（ゲームオーバー）', manual: '（手で足した）' };

function rowHtml(r, section) {
  const yt = `https://youtu.be/${r.videoId}?t=${Math.floor(r.start)}`;
  const chat = r.chat ? `${r.chat.reactUsers} 人（${r.chat.samples.map(esc).join(' / ')}）` : '';
  const state = r.rejected ? 'rejected' : (section === 'best' || r.inAll || r.inBest ? 'picked' : '');
  return `<tr class="${state}" data-id="${esc(r.id)}">
  <td class="media"><video controls preload="none" poster="media/${esc(r.media.jpg)}" src="media/${esc(r.media.mp4)}"></video></td>
  <td class="meta">
    <div class="id">${r.deathNo ? `<b>やられ ${r.deathNo} 回目</b> ` : ''}${esc(KIND_LABEL[r.kind] ?? r.kind)}${esc(DEATH_TYPE_LABEL[r.deathType] ?? '')}</div>
    <div><a href="${yt}" target="_blank">${esc(r.videoId)} ${clock(r.start)}</a>（${(r.end - r.start).toFixed(1)} 秒）</div>
    <div>点数 ${r.score ?? '-'} ／ 声の山 ${r.peakLufs ?? '-'} LUFS</div>
    <div class="chat">チャット ${chat}</div>
  </td>
  <td class="text">
    <div class="serif">${esc(r.serif || r.transcript)}</div>
    ${r.serif && r.transcript && r.serif !== r.transcript ? `<div class="tr">文字起こし: ${esc(r.transcript)}</div>` : ''}
    ${r.note ? `<div class="note">AI: ${esc(r.note)}</div>` : ''}
    ${r.rejected ? `<div class="note">外した理由: ${esc(r.rejected)}</div>` : ''}
  </td>
  <td class="marks">
    <label><input type="checkbox" data-list="all" ${r.inAll ? 'checked' : ''}${r.deathNo ? '' : ' disabled'}> 全部版</label>
    <label><input type="checkbox" data-list="best" ${r.inBest ? 'checked' : ''}> 厳選版</label>
    <label><input type="checkbox" data-list="promote" ${r.promote ? 'checked' : ''}> サイト</label>
  </td>
</tr>`;
}

export function renderReviewHtml({ title, rows, counts }) {
  const section = (key, heading, list, lead) => `
<h2 id="${key}">${esc(heading)}（${list.length} 件）</h2>
<p class="lead">${esc(lead)}</p>
<table>${list.map((r) => rowHtml(r, key)).join('\n')}</table>`;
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
.serif { font-size: 20px; font-weight: bold; color: #c2185b; margin-bottom: 6px; }
.tr, .note, .chat { font-size: 12px; color: #666; }
td.marks { width: 130px; white-space: nowrap; font-size: 13px; line-height: 2; }
.lead { color: #555; }
#out { width: 100%; height: 120px; }
</style></head><body>
<h1>${esc(title)}</h1>
<p>やられ ${counts.deaths} 回（うち叫びあり ${counts.deathScream}、外す ${counts.rejected}）／叫びだけの候補 ${counts.screams} 件。
全部版 ${counts.all} 本・約 ${Math.round(counts.allMin)} 分、厳選版 ${counts.best} 本・約 ${counts.bestMin.toFixed(1)} 分。
緑の行が AI の選んだもの。チェックを付け外ししたら「変更をコピー」を押して、チャットに貼ってください。</p>
<nav><a href="#best">厳選版</a><a href="#all">全部版</a><a href="#screams">叫びだけの候補</a>
<button id="copy">変更をコピー</button></nav>
${section('best', '厳選版', rows.best, 'この順で並べます。')}
${section('all', '全部版（やられを時系列で全部）', rows.deaths, '暗転（2 匹ともやられた）で見つけたもの。薄い行は外す予定のもの（理由つき）。')}
${section('screams', '叫びだけの候補（やられ以外）', rows.screams, '点数の高い順。厳選版に足したいものに印を付けてください。')}
<textarea id="out" placeholder="変更がここに出ます"></textarea>
<script>
const initial = new Map();
for (const box of document.querySelectorAll('input[type=checkbox]')) {
  initial.set(box, box.checked);
}
document.getElementById('copy').addEventListener('click', async () => {
  const lines = [];
  for (const [box, was] of initial) {
    if (box.checked !== was) {
      const id = box.closest('tr').dataset.id;
      lines.push((box.checked ? '+' : '-') + box.dataset.list + ' ' + id);
    }
  }
  const text = lines.length ? [...new Set(lines)].join('\\n') : '変更なし';
  document.getElementById('out').value = text;
  try { await navigator.clipboard.writeText(text); } catch {}
});
</script>
</body></html>
`;
}
