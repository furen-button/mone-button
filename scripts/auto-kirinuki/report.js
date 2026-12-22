// 確認ページ（output/auto-kirinuki/<id>/index.html）と、AI・人が読む候補一覧（candidates.md）・全文（transcript.txt）。
// ページは file:// で開く使い捨ての出力で、正本は plan.json。
import { REACTIONS } from './highlights.js';

export function hms(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function ytLink(url, sec, label) {
  return url ? `<a href="${esc(url)}&t=${Math.floor(sec)}s" target="_blank" rel="noopener">${esc(label ?? hms(sec))}</a>` : esc(label ?? hms(sec));
}

/** 全文（1 行 1 発話、配信の時刻付き）。grep で前後の話を探す用。 */
export function transcriptText(segments) {
  return segments.map((s) => `[${hms(s.start)} ${s.start.toFixed(1)}] ${s.text}`).join('\n') + '\n';
}

/** 候補一覧（Markdown）。候補ごとに信号・チャット・山の 70 秒前〜30 秒後の発話を載せる。 */
export function candidatesMarkdown({ info, candidates, segments, hasChat }) {
  const lines = [
    `# 盛り上がりの候補: ${info.title}`,
    '',
    `- 配信: ${info.url ?? '（手元のファイル）'}${info.uploadDate ? `（${info.uploadDate}）` : ''}`,
    `- チャット: ${hasChat ? 'あり（反応の人数・勢いで点数）' : 'なし（声の大きさだけで点数）'}`,
    '- 時刻は配信の秒。山（peak）はチャットの遅れを戻した盛り上がりの瞬間。range は自動で決めた範囲',
    '',
  ];
  for (const c of candidates) {
    lines.push(`## #${c.rank} ${hms(c.peak)}（peak ${c.peak} / 点数 ${c.score}）`);
    lines.push('');
    lines.push(`- range: ${c.range.start}〜${c.range.end}（${hms(c.range.start)}〜${hms(c.range.end)}、${Math.round(c.range.end - c.range.start)} 秒）`);
    lines.push(`- 理由: ${c.reason}`);
    if (c.signals.chatSamples.length) {
      lines.push(`- チャット: ${c.signals.chatSamples.join(' / ')}`);
    }
    lines.push('');
    lines.push('```');
    for (const s of segments.filter((x) => x.end >= c.peak - 70 && x.start <= c.peak + 30)) {
      lines.push(`${s.start.toFixed(1).padStart(7)} ${s.start <= c.peak && s.end >= c.peak - 1 ? '▶' : ' '} ${s.text}`);
    }
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n');
}

/** 時系列を step 秒ごとの最大に間引く（ページのグラフ用）。 */
export function downsample(values, step) {
  const out = [];
  for (let i = 0; i < values.length; i += step) {
    let m = -Infinity;
    for (let k = i; k < Math.min(values.length, i + step); k++) {
      m = Math.max(m, values[k]);
    }
    out.push(Math.round(m * 100) / 100);
  }
  return out;
}

function timelineSvg({ origin, duration, score, chatRate, clips, candidates }) {
  const W = 1000;
  const H = 130;
  const step = Math.max(1, Math.round(duration / W));
  const s = downsample(score, step);
  const c = downsample(chatRate, step);
  const sMax = Math.max(...s, 1);
  const cMax = Math.max(...c, 0.1);
  const x = (t) => (((t - origin) / duration) * W).toFixed(1);
  const pts = (arr, max, h) => arr.map((v, i) => `${((i * step) / duration * W).toFixed(1)},${(H - 18 - (v / max) * h).toFixed(1)}`).join(' ');
  const ticks = [];
  for (let t = 0; t <= duration; t += duration > 4000 ? 1800 : 600) {
    ticks.push(`<line x1="${x(origin + t)}" y1="${H - 18}" x2="${x(origin + t)}" y2="${H - 14}" stroke="#9a8aa8"/><text x="${x(origin + t)}" y="${H - 3}" text-anchor="middle">${hms(origin + t)}</text>`);
  }
  const picked = new Set(clips.map((k) => k.rank));
  const others = candidates.filter((cand) => !picked.has(cand.rank)).map((cand) =>
    `<g class="other"><title>候補 #${cand.rank} ${hms(cand.peak)}（点数 ${cand.score}）</title><line x1="${x(cand.peak)}" y1="10" x2="${x(cand.peak)}" y2="${H - 18}"/></g>`).join('');
  const marks = clips.map((k) =>
    `<a href="#clip-${k.id}"><g class="mark"><title>${esc(k.id)} ${esc(k.title)}</title><rect x="${x(k.start)}" y="6" width="${Math.max(3, ((k.end - k.start) / duration) * W).toFixed(1)}" height="${H - 24}"/><text x="${x(k.start)}" y="18">${esc(k.id)}</text></g></a>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="timeline" role="img" aria-label="盛り上がりの時系列">
<polyline points="${pts(c, cMax, H - 40)}" class="chat"/>
<polyline points="${pts(s, sMax, H - 40)}" class="score"/>
${others}${marks}${ticks.join('')}</svg>`;
}

/** 確認ページの HTML。rendered は id → 描画した 1 本（materializeClip の形）。 */
/**
 * 文字起こしの全文（1 行 1 発話）。時刻は YouTube のその秒へのリンクで、切り抜きの範囲に入る行は色を付けて番号を出す。
 * 切り抜きのカードの「全文のこの辺り」から、その範囲の頭の行へ飛べる（id="t-<切り抜きの id>"）。
 */
export function transcriptHtml({ segments, clips, url }) {
  const anchored = new Set();
  return segments.map((seg) => {
    const clip = clips.find((k) => seg.end > k.start && seg.start < k.end);
    let id = '';
    if (clip && !anchored.has(clip.id)) {
      anchored.add(clip.id);
      id = ` id="t-${esc(clip.id)}"`;
    }
    const badge = `<span class="tnum">${clip ? esc(clip.id) : ''}</span>`;
    return `<div class="tline${clip ? ' in' : ''}"${id}>${ytLink(url, seg.start, hms(seg.start))}${badge}<span>${esc(seg.text)}</span></div>`;
  }).join('\n');
}

const TRANSCRIPT_LABEL = { whisper: 'Whisper', youtube: 'YouTube の自動字幕' };

export function reportHtml({ plan, info, candidates, rendered, timeline, score, origin, duration, hasChat, focus, segments = [], transcriptSource = null }) {
  const clipCards = plan.clips.map((k) => {
    const r = rendered[k.id];
    const policy = (k.policy ?? []).map((p) => `<li>${esc(p)}</li>`).join('');
    const telops = (r?.telops ?? []).map((t) => `<tr class="${t.style}"><td>${t.from.toFixed(1)}</td><td>${ytLink(info.url, t.srcFrom, hms(t.srcFrom))}</td><td>${t.style === 'shout' ? '📢 ' : ''}${esc(t.text)}</td></tr>`).join('');
    const chat = (k.chatSamples ?? []).map((m) => `<span class="chip">${esc(m)}</span>`).join('');
    const auto = r ? Object.entries(r.auto).filter(([, v]) => v).map(([name]) => name).join('・') : '';
    const video = r && !k.skip
      ? `<video controls preload="none" src="clips/${esc(k.id)}.mp4" poster="clips/${esc(k.id)}.jpg"></video>`
      : '<div class="novideo">（描画していません）</div>';
    return `<section class="clip" id="clip-${esc(k.id)}">
  <div class="media">${video}</div>
  <div class="body">
    <h2><span class="num">${esc(k.id)}</span>${esc(k.title)}</h2>
    <p class="range">${ytLink(info.url, k.start)}〜${hms(k.end)}（元 ${Math.round(k.end - k.start)} 秒${r ? ` → ${Math.round(r.duration)} 秒・${r.cuts.length - 1} カット・テロップ ${r.telops.length}` : ''}）${k.rank ? `<span class="rank">候補 #${k.rank}・点数 ${k.score}</span>` : ''}</p>
    ${k.reason ? `<p class="reason">${esc(k.reason)}</p>` : ''}
    <h3>編集方針</h3><ul class="policy">${policy || '<li>（なし）</li>'}</ul>
    ${chat ? `<h3>チャット</h3><div class="chips">${chat}</div>` : ''}
    <p class="jump"><a href="#t-${esc(k.id)}">全文のこの辺りへ ↓</a></p>
    <details><summary>テロップ ${r?.telops.length ?? 0} 件${auto ? `（自動: ${esc(auto)}）` : ''}</summary><table class="telops"><tr><th>出力</th><th>配信</th><th>文言</th></tr>${telops}</table></details>
  </div>
</section>`;
  }).join('\n');
  const picked = new Set(plan.clips.map((k) => k.rank).filter(Boolean));
  const otherRows = candidates.filter((c) => !picked.has(c.rank)).map((c) =>
    `<tr><td>#${c.rank}</td><td>${ytLink(info.url, c.range.start, hms(c.peak))}</td><td>${c.score}</td><td>${esc(c.reason)}</td><td>${esc(c.signals.chatSamples.slice(0, 4).join(' / '))}</td></tr>`).join('');
  const legend = Object.values(REACTIONS).map((r) => r.label).join('・');
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>自動切り抜き: ${esc(info.title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root { --pink: #e0407e; --ink: #2a2030; --muted: #7a6c86; --line: #eadff0; --bg: #fbf8fc; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", sans-serif; color: var(--ink); background: var(--bg); line-height: 1.6; }
header { padding: 20px 28px 8px; }
h1 { font-size: 20px; margin: 0 0 4px; }
.meta { color: var(--muted); font-size: 13px; margin: 0; }
.howto { font-size: 13px; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 8px 14px; margin: 10px 0 0; }
.howto code { background: #f3ecf6; padding: 1px 5px; border-radius: 4px; }
.timeline { width: 100%; height: auto; background: #fff; border: 1px solid var(--line); border-radius: 8px; margin: 12px 0 4px; font-size: 10px; fill: var(--muted); }
.timeline .score { fill: none; stroke: var(--pink); stroke-width: 1.4; }
.timeline .chat { fill: none; stroke: #b9a6e8; stroke-width: 1; }
.timeline .mark rect { fill: rgba(224, 64, 126, .18); stroke: var(--pink); }
.timeline .mark text { fill: var(--pink); font-weight: 700; font-size: 11px; }
.timeline .other line { stroke: #c9bcd4; stroke-dasharray: 2 3; }
.legend { font-size: 12px; color: var(--muted); }
.legend b.s { color: var(--pink); } .legend b.c { color: #8d74d9; }
main { padding: 0 28px 40px; }
.clip { display: grid; grid-template-columns: minmax(320px, 640px) 1fr; gap: 18px; background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 14px; margin: 14px 0; }
@media (max-width: 1000px) { .clip { grid-template-columns: 1fr; } }
.clip video { width: 100%; border-radius: 6px; background: #000; aspect-ratio: 16 / 9; }
.novideo { aspect-ratio: 16 / 9; display: grid; place-items: center; color: var(--muted); background: #f3eef5; border-radius: 6px; }
.clip h2 { font-size: 18px; margin: 0 0 4px; }
.num { display: inline-block; background: var(--pink); color: #fff; border-radius: 6px; padding: 0 8px; margin-right: 8px; font-size: 15px; }
.range { margin: 0; font-size: 14px; }
.rank { color: var(--muted); font-size: 12px; margin-left: 8px; }
.reason { margin: 4px 0 0; font-size: 13px; color: var(--muted); }
h3 { font-size: 13px; margin: 12px 0 2px; color: var(--pink); }
.policy { margin: 0; padding-left: 20px; font-size: 14px; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { background: #f3ecf6; border-radius: 12px; padding: 0 9px; font-size: 12px; }
details { margin-top: 10px; font-size: 13px; }
.telops { border-collapse: collapse; width: 100%; margin-top: 4px; }
.telops td, .telops th { border-bottom: 1px solid var(--line); padding: 2px 6px; text-align: left; vertical-align: top; }
.telops td:first-child { color: var(--muted); width: 3.5em; }
.telops tr.shout td:last-child { font-weight: 700; color: #c4183f; }
table.others { border-collapse: collapse; width: 100%; background: #fff; font-size: 13px; }
table.others td, table.others th { border-bottom: 1px solid var(--line); padding: 4px 8px; text-align: left; }
a { color: #8a3fd1; }
.jump { margin: 8px 0 0; font-size: 13px; }
.transcript { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; max-height: 80vh; overflow-y: auto; font-size: 14px; }
.tline { display: grid; grid-template-columns: 5.2em 2.4em 1fr; gap: 6px; padding: 1px 4px; border-radius: 4px; }
.tline a { color: var(--muted); font-variant-numeric: tabular-nums; text-decoration: none; }
.tline a:hover { text-decoration: underline; }
.tline.in { background: rgba(224, 64, 126, .08); }
.tline:target { outline: 2px solid var(--pink); }
.tnum { color: var(--pink); font-weight: 700; font-size: 12px; }
</style></head><body>
<header>
<h1>自動切り抜き: ${esc(info.title)}</h1>
<p class="meta">${info.url ? `<a href="${esc(info.url)}" target="_blank" rel="noopener">${esc(info.url)}</a> ・ ` : ''}${esc(info.uploadDate ?? '')} ・ 手元 ${hms(duration)}${info.duration && info.duration > duration + 5 ? `（配信 ${hms(info.duration)} のうち ${hms(origin)}〜）` : ''} ・ チャット ${hasChat ? `${timeline.messageCount} 件` : 'なし'} ・ 顔の位置 ${focus ? `${focus.x}, ${focus.y}` : '不明（寄りなし）'} ・ plan: ${esc(plan.generatedBy)}（${esc(plan.generatedAt ?? '')}）</p>
<p class="howto">直すときは <code>output/auto-kirinuki/${esc(plan.id)}/plan.json</code>（範囲・見出し・方針・drop・replace・telops・notes・zooms）を書き換えて <code>npm run autoKirinuki -- render --id ${esc(plan.id)}</code>。候補の詳しい発話は <code>candidates.md</code>。文字起こしの全文は<a href="#transcript">ページの下</a>（<code>transcript.txt</code> にも）。</p>
${timelineSvg({ origin, duration, score, chatRate: timeline.chatRate, clips: plan.clips, candidates })}
<div class="legend"><b class="s">━</b> 盛り上がりの点数 &emsp; <b class="c">━</b> チャットの勢い &emsp; 四角 = 切り抜き &emsp; 点線 = ほかの候補（反応語: ${esc(legend)}）</div>
</header>
<main>
${clipCards}
<h2 style="font-size:16px;margin-top:28px">ほかの候補</h2>
<table class="others"><tr><th>#</th><th>山</th><th>点数</th><th>理由</th><th>チャット</th></tr>${otherRows || '<tr><td colspan="5">（なし）</td></tr>'}</table>
<h2 style="font-size:16px;margin-top:28px" id="transcript">文字起こしの全文（${esc(TRANSCRIPT_LABEL[transcriptSource] ?? transcriptSource ?? '不明')}・${segments.length} 行）</h2>
<p class="legend">時刻を押すと YouTube のその位置が開きます。色の付いた行は切り抜きの範囲（左の番号）。ページ内検索（Ctrl+F）で話題を探せます。</p>
<div class="transcript">
${transcriptHtml({ segments, clips: plan.clips, url: info.url })}
</div>
</main></body></html>
`;
}
