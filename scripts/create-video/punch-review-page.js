import { punchEvents } from './punch-fx.js';
import { effectivePunch } from './punch-review.js';
import { startPunchReview } from './punch-review-client.js';

const escapeHtml = (value) => String(value).replace(/[&<>"']/gu, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const number = (value) => String(value).padStart(2, '0');

export function buildPunchReviewPage(model) {
  const rows = model.parts.flatMap((part) => part.rows);
  const base = `/__cv/punch/${encodeURIComponent(model.preset)}`;
  const sections = model.parts.map((part) => `<section class="part" id="part-${part.number}">
<h2>${number(part.number)} 本目 <small>${part.duration.toFixed(1)} 秒</small>
${part.rebuild ? '<span class="badge">要作り直し</span>' : '<span class="badge done">作成済み</span>'}</h2>
<p class="meta">${escapeHtml(part.output)} ／ ${part.generatedAt
  ? `最後に作った時刻: <time datetime="${part.generatedAt}">${escapeHtml(new Date(part.generatedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }))}</time>`
  : 'まだ作っていません'}</p>
${part.rows.map((row) => `<article class="row" data-base="${escapeHtml(row.base)}" tabindex="0" aria-label="${escapeHtml(row.serif || row.base)}">
<div><div class="player"><video controls playsinline preload="metadata" src="${base}/media/${encodeURIComponent(row.base)}.mp4"></video><canvas class="focus" aria-hidden="true"></canvas></div>
<p class="meta">${escapeHtml(row.base)} ／ ${row.duration.toFixed(2)} 秒</p>
${row.hasSource ? '' : '<p class="error">ソース動画がありません</p>'}</div>
<div class="editor"><p class="serif">${escapeHtml(row.serif)}</p>
<p class="estimate"></p><p class="override"></p>
<div class="numbers"><label>オチ punch <input type="number" class="punch" min="0" step="0.01" aria-label="オチの秒"></label>
<label>言い終わり punchEnd <input type="number" class="punch-end" min="0" step="0.01" aria-label="言い終わりの秒"></label><span>秒</span></div>
<canvas class="timeline" aria-label="波形とオチの時刻。黄色がオチ、紫が言い終わり"></canvas>
<p class="timeline-note meta">波形を読み込んでいます…</p>
<div class="buttons"><button data-action="now">オチ＝今</button><button data-action="minus">−0.1</button><button data-action="plus">+0.1</button>
<button data-action="play">オチの 1 秒前から再生</button><button data-action="reset">推定に戻す</button></div>
</div></article>`).join('\n')}</section>`).join('\n');
  const data = JSON.stringify(model).replace(/</gu, '\\u003c').replace(/\u2028/gu, '\\u2028').replace(/\u2029/gu, '\\u2029');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>オチの調整: ${escapeHtml(model.preset)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#13131b;color:#f1eff7;font:15px/1.65 system-ui,sans-serif}
header,main{max-width:1440px;margin:auto;padding:24px 32px}h1{font-size:25px;margin:0 0 8px;overflow-wrap:anywhere}h2{margin:0;font-size:23px}
small,.meta{color:#b6b2c7;font-weight:400;font-size:12px}.meta{overflow-wrap:anywhere;margin:6px 0 14px}.intro{margin:8px 0}.keys{font-size:13px;color:#ccc6dd}
nav{position:sticky;top:0;z-index:5;border-block:1px solid #514466;background:#242032f5;padding:12px 32px;backdrop-filter:blur(10px)}
.nav-inner{max-width:1376px;margin:auto;display:flex;flex-wrap:wrap;align-items:center;gap:10px 20px}.commands{width:100%;display:flex;align-items:center;gap:12px}
textarea{flex:1;min-width:0;background:#13131b;border:1px solid #66557b;border-radius:5px;color:#d7c9ee;padding:7px;resize:vertical;font:12px/1.5 monospace}
button{background:#393044;color:#fff;border:1px solid #7e6d97;border-radius:5px;padding:7px 12px;cursor:pointer;font:inherit;font-size:13px}
button:hover{background:#51405f}button:disabled{opacity:.5;cursor:default}#save{background:#7550ad;font-weight:700;font-size:15px}#status{white-space:pre-wrap}.error{color:#ffb5b5}
.part{margin-bottom:40px;scroll-margin-top:180px}.badge{display:inline-block;vertical-align:middle;margin-left:10px;border-radius:20px;padding:2px 10px;font-size:12px;background:#584324;color:#ffdb99}.badge.done{background:#284435;color:#b3e0bc}
.row{display:grid;grid-template-columns:minmax(260px,420px) minmax(0,1fr);gap:24px;border:2px solid #363143;background:#1d1b27;padding:18px;margin:14px 0;border-radius:10px;scroll-margin-top:190px;outline:none}
.row.selected{border-color:#ffd66b}.row.dirty{box-shadow:inset 5px 0 #ad7bec}.row.invalid{border-color:#ff8f8f}.player{position:relative;background:#08080c}
video{display:block;width:100%;height:auto}.focus{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.serif{font-size:21px;font-weight:650;margin:0 0 10px;white-space:pre-wrap}
.estimate,.override{font-size:13px;margin:4px 0}.numbers{display:flex;align-items:end;flex-wrap:wrap;gap:10px;margin-top:12px}.numbers label{display:grid;font-size:12px;gap:4px}
input{width:155px;background:#111018;color:#fff;border:1px solid #70627f;border-radius:4px;padding:7px;font:16px monospace}input:focus{outline:2px solid #ba96f0}
.timeline{display:block;width:100%;height:150px;background:#14121c;border:1px solid #50455e;border-radius:5px;margin-top:14px;touch-action:none;cursor:crosshair}.buttons{display:flex;flex-wrap:wrap;gap:8px}
@media(max-width:800px){header,main{padding:18px 12px}nav{padding:10px 12px}.row{grid-template-columns:1fr;padding:12px;gap:6px}.player{max-width:480px}.commands{flex-wrap:wrap}}
</style></head><body>
<header><h1>オチの調整: ${escapeHtml(model.preset)}</h1><p>${rows.length} クリップ ／ 上書き済み ${new Set(rows.filter((row) => row.override).map((row) => row.base)).size} 件</p>
<p class="intro">行を選び、波形の取っ手や数値でオチを調整してください。黄色はオチ、紫は言い終わり。ほかの所を押すとシークし、取っ手は再生位置の近くで吸い付きます。</p>
<p class="intro">集中線と拍子木は見た目・タイミングの目安です。「保存」でプリセットに反映し、該当パートを作り直してください。「推定に戻す」は上書きを削除します。未推定の行はこのページでは推定しません。</p>
<p class="keys">Space 再生・停止 ／ P オチの 1 秒前から再生 ／ O オチ＝今 ／ E 言い終わり＝今 ／ ← → 1 コマ（Shift で 0.1 秒） ／ [ ] 前後の行 ／ Ctrl+S・⌘S 保存</p></header>
<nav><div class="nav-inner"><button id="save">保存</button><span id="dirty">未保存 0 件</span><span id="rebuild"></span><span id="status" role="status"></span>
<div class="commands"><label for="commands">再生成コマンド</label><textarea id="commands" readonly rows="2" aria-label="再生成コマンド"></textarea><button id="copy">コマンドをコピー</button></div></div></nav>
<main>${sections}</main><script src="/__cv/punch/parts/_canvas/util.js"></script><script src="/__cv/punch/parts/focus-lines/draw.js"></script>
<script>const punchEvents = ${punchEvents.toString()};const effectivePunch = ${effectivePunch.toString()};(${startPunchReview.toString()})(${data}, effectivePunch);</script></body></html>`;
}
