// もねちかるたの絵（札カード・読み札・字幕・オープニング）の HTML と、並び・字幕の分け方。
// 絵は headless Chrome で 1 枚ずつ PNG に撮る（scripts/lib/chrome-render.js の makeShooter）。
import fs from 'node:fs';
import path from 'node:path';

export const W = 1920;
export const H = 1080;
// 読み札（緑の枠の縦書きの札）。右に寄せて出す。
export const CARD_W = 620;
export const CARD_H = 960;
export const CARD_MARGIN = 56;
// 札を置く x（side: left = 左から入る / right = 右から入る）。もねちの立ち絵は右下が多いので既定は左。
export const cardX = (side = 'left') => (side === 'right' ? W - CARD_W - CARD_MARGIN : CARD_MARGIN);
export const CARD_Y = Math.round((H - CARD_H) / 2);
// 字幕の帯（透過）。札が出ている間は札の左の領域の中央に置く。
export const SUB_W = 1240;
export const SUB_H = 260;
export const SUB_Y = H - SUB_H - 24;
export const SUB_X_FULL = Math.round((W - SUB_W) / 2);
// 札が出ている間の字幕の x: 札の反対側の領域の中央（画面からはみ出さない）
export function subXBeside(side = 'left') {
  const free = W - CARD_W - CARD_MARGIN;
  const x = side === 'right' ? (free - SUB_W) / 2 : CARD_MARGIN + CARD_W + (free - SUB_W) / 2;
  return Math.round(Math.min(Math.max(x, 0), W - SUB_W));
}
// 字幕 1 つに入れる字数の目安（2 行まで）
export const SUB_MAX_CHARS = 26;

export const FONT_FILES = {
  brush: 'YujiBoku-Regular.ttf',
  pop: 'RocknRollOne-Regular.ttf',
};
const FONT_SOURCES = {
  brush: 'github.com/google/fonts の ofl/yujiboku',
  pop: 'github.com/google/fonts の ofl/rocknrollone',
};

const GOJUON = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ', ゔ: 'う' };

export const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// 札の仮名: 読みの 1 字目をひらがなの清音にする（ぽ → ほ、ジ → し）。
export function kanaOf(yomi) {
  const first = [...String(yomi).normalize('NFKC')][0] || '';
  let c = first.replace(/[ァ-ヶ]/u, (k) => String.fromCharCode(k.charCodeAt(0) - 0x60));
  c = c.normalize('NFD').replace(/[゙゚]/gu, '').normalize('NFC');
  return SMALL[c] || c;
}

export function gojuonIndex(kana) {
  const i = GOJUON.indexOf(kana);
  return i < 0 ? GOJUON.length : i;
}

// 札を五十音順に並べる。同じ仮名が 2 枚あればエラー（かるたは 1 字 1 枚）。
export function orderCards(cards) {
  const seen = new Map();
  for (const c of cards) {
    if (seen.has(c.kana)) throw new Error(`札の仮名が重なっている: ${c.kana}（${seen.get(c.kana)} / ${c.phrase}）`);
    seen.set(c.kana, c.phrase);
  }
  return [...cards].sort((a, b) => gojuonIndex(a.kana) - gojuonIndex(b.kana));
}

// クリップの serif を字幕にする。末尾の（話者）は落とし、強調の {} も落とす。
export function subtitleText(serif) {
  return String(serif || '')
    .replace(/\{([^{}|]+)(?:\|[0-9A-Fa-f]{6})?\}/gu, '$1')
    .replace(/\s*[（(][^（）()]*[）)]\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

// 字幕を半角空白の区切りで SUB_MAX_CHARS 字までのかたまりにまとめ、字数に比例してクリップの尺に割り振る。
// 戻り値は [{ start, end, text }]（クリップ先頭からの秒）。
export function splitSubtitles(text, duration, { maxChars = SUB_MAX_CHARS, lead = 0.1, tail = 0.1 } = {}) {
  const tokens = text.split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const chunks = [];
  let cur = [];
  const len = (arr) => arr.reduce((n, t) => n + [...t].length, 0);
  for (const t of tokens) {
    if (cur.length && len(cur) + [...t].length > maxChars) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(t);
  }
  if (cur.length) chunks.push(cur);
  const total = chunks.reduce((n, c) => n + len(c), 0);
  const span = Math.max(0.1, duration - lead - tail);
  let t = lead;
  return chunks.map((c, i) => {
    const start = i === 0 ? 0 : t;
    t += (span * len(c)) / total;
    const end = i === chunks.length - 1 ? duration : t;
    return { start, end, text: c.join(' ') };
  });
}

// 読み札の列: 半角空白・改行で列を分ける（無ければ 1 列）。
export const phraseColumns = (phrase) => String(phrase).split(/[ \n]+/u).filter(Boolean);

// overrides で family ごとのファイル名を差し替えられる（例: brush に玉ねぎ楷書）。
export function fontFaces(fontDir, fileUrl, overrides = {}) {
  return Object.entries({ ...FONT_FILES, ...overrides }).map(([family, file]) => {
    const p = path.join(fontDir, file);
    if (!fs.existsSync(p)) throw new Error(`フォントが無い: ${p}（${FONT_SOURCES[family]} から置く）`);
    return `@font-face{font-family:'${family}';src:url('${fileUrl(p)}')}`;
  }).join('\n');
}

// 和柄の背景（生成り地に、赤・白の丸、青海波、市松、点の丸）。札カードとオープニングで共有する。
const WAGARA_CSS = `
.bg{position:absolute;inset:0;background:#efe5d2;overflow:hidden}
.bg::before{content:'';position:absolute;inset:0;opacity:.35;
  background-image:radial-gradient(circle,#d8c9ad 1.2px,transparent 1.6px);background-size:14px 14px}
.dot{position:absolute;border-radius:50%}
.red{background:#e2574a}
.white{background:#fbf7ef}
.ring{border:10px solid #e2574a;box-sizing:border-box}
.dots{background-image:radial-gradient(circle,#d2a27a 3px,transparent 3.6px);background-size:16px 16px;background-color:#ead9bf}
.wave{position:absolute;overflow:hidden;border-radius:50%;background-color:#f6efe2;
  background-image:
   radial-gradient(circle at 50% 100%,transparent 0 8px,#e9c9b8 8px 10px,transparent 10px 15px,#e9c9b8 15px 17px,transparent 17px 22px,#e9c9b8 22px 24px,#f6efe2 24px),
   radial-gradient(circle at 50% 100%,transparent 0 8px,#e9c9b8 8px 10px,transparent 10px 15px,#e9c9b8 15px 17px,transparent 17px 22px,#e9c9b8 22px 24px,#f6efe2 24px);
  background-size:48px 24px;background-position:0 0,24px 12px}
.check{position:absolute;opacity:.75;
  background-image:linear-gradient(45deg,#d9c7a6 25%,transparent 25%,transparent 75%,#d9c7a6 75%),
  linear-gradient(45deg,#d9c7a6 25%,transparent 25%,transparent 75%,#d9c7a6 75%);
  background-size:28px 28px;background-position:0 0,14px 14px}
.tri{position:absolute;width:0;height:0;border-left:16px solid transparent;border-right:16px solid transparent;border-bottom:26px solid #d6c3a2}
`;

const WAGARA_HTML = `<div class="bg">
<div class="dot red" style="left:-140px;top:-150px;width:520px;height:520px"></div>
<div class="dot dots" style="left:250px;top:170px;width:150px;height:150px"></div>
<div class="wave" style="left:1520px;top:620px;width:520px;height:520px"></div>
<div class="dot red" style="left:1650px;top:330px;width:330px;height:330px"></div>
<div class="dot white" style="left:1390px;top:-60px;width:210px;height:210px"></div>
<div class="dot ring" style="left:1180px;top:60px;width:110px;height:110px"></div>
<div class="dot white" style="left:140px;top:760px;width:160px;height:160px"></div>
<div class="wave" style="left:-120px;top:830px;width:380px;height:380px"></div>
<div class="check" style="left:1210px;top:20px;width:168px;height:84px"></div>
<div class="check" style="left:60px;top:470px;width:112px;height:56px"></div>
<div class="tri" style="left:1500px;top:250px"></div><div class="tri" style="left:1545px;top:222px"></div>
<div class="tri" style="left:520px;top:80px"></div><div class="tri" style="left:470px;top:40px;transform:rotate(180deg)"></div>
</div>`;

// 背景: bgUrl（画像）があればそれを全面に敷き、無ければ CSS の和柄。
const background = (bgUrl) => (bgUrl
  ? `<div class="bg" style="background:url('${bgUrl}') center/cover no-repeat"></div>`
  : WAGARA_HTML);

const page = (faces, w, h, css, body) => `<!doctype html><html><head><meta charset="utf-8"><style>${faces}
html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:transparent}
${css}</style></head><body>${body}</body></html>`;

// 筆文字を太らせる: 字と同じ色の縁を足す（太いほうがかるたらしい。ユーザー指定）
const BOLD = (px, color) => `-webkit-text-stroke:${px}px ${color}`;

// 字の縁取り（白）と影。paint-order で縁を字の下に描く。
const OUTLINE = (px, color = '#fff') => `-webkit-text-stroke:${px}px ${color};paint-order:stroke fill`;

// 札カード: 和柄の上に大きな赤丸と白の仮名、左下に配信日と配信タイトル。
export function kanaCardHtml({ faces, kana, date, title, bgUrl = null }) {
  const css = `${WAGARA_CSS}
.big{position:absolute;left:${W / 2 - 310}px;top:${H / 2 - 350}px;width:620px;height:620px;border-radius:50%;background:#e2574a;
  box-shadow:0 10px 0 rgba(120,40,30,.18)}
.kana{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  font-family:'brush';font-size:430px;line-height:1;color:#fff;padding-bottom:30px;${BOLD(10, '#fff')}}
.info{position:absolute;left:44px;bottom:30px;font-family:'pop';color:#fff;${OUTLINE(10, '#3a2a22')};letter-spacing:.02em}
.date{font-size:44px}
.title{font-size:38px;white-space:nowrap}`;
  const body = `${background(bgUrl)}<div class="big"><div class="kana">${esc(kana)}</div></div>
<div class="info"><div class="date">${esc(date)} 配信</div><div class="title">${esc(title)}</div></div>
<script>
const t = document.querySelector('.title');
document.fonts.ready.then(() => {
  let s = 38;
  while (s > 18 && t.getBoundingClientRect().right > ${W - 40}) { s -= 1; t.style.fontSize = s + 'px'; }
});
</script>`;
  return page(faces, W, H, css, body);
}

// オープニング: 赤丸に「も」「ね」「ち」、その下に「かるた」と副題。
export function openingHtml({ faces, heading = 'もねち', sub = 'かるた', lead = '', bgUrl = null }) {
  const chars = [...heading];
  const size = 300;
  const gap = 40;
  const left = (W - chars.length * size - (chars.length - 1) * gap) / 2;
  const circles = chars.map((c, i) => `<div class="c" style="left:${left + i * (size + gap)}px">${esc(c)}</div>`).join('');
  const css = `${WAGARA_CSS}
.c{position:absolute;top:210px;width:${size}px;height:${size}px;border-radius:50%;background:#e2574a;color:#fff;
  display:flex;align-items:center;justify-content:center;font-family:'brush';font-size:220px;line-height:1;padding-bottom:16px;box-sizing:border-box;${BOLD(6, '#fff')};
  box-shadow:0 8px 0 rgba(120,40,30,.18)}
.sub{position:absolute;left:0;right:0;top:540px;text-align:center;font-family:'brush';font-size:200px;line-height:1.1;color:#2b2420;${OUTLINE(16)}}
.lead{position:absolute;left:0;right:0;top:820px;text-align:center;font-family:'pop';font-size:56px;color:#fff;${OUTLINE(12, '#3a2a22')}}`;
  const body = `${background(bgUrl)}${circles}<div class="sub">${esc(sub)}</div><div class="lead">${esc(lead)}</div>`;
  return page(faces, W, H, css, body);
}

// 読み札: 緑の枠に生成りの紙、右上に赤丸の仮名、縦書きの句（列ごとに 1 字ずつ下げる）。
// 字の大きさは全部の列が紙に収まる最大にする（上限 150px）。
export function readCardHtml({ faces, kana, phrase }) {
  const cols = phraseColumns(phrase).map((c, i) => `<div class="col" style="padding-top:${i}em">${esc(c)}</div>`).join('');
  const css = `
.card{position:absolute;inset:0;border-radius:14px;background:linear-gradient(160deg,#3f8a34,#2b6526);
  box-shadow:0 10px 26px rgba(0,0,0,.35)}
.paper{position:absolute;left:30px;top:30px;right:30px;bottom:30px;border-radius:4px;
  background:radial-gradient(ellipse at 30% 20%,#fbf7ea,#f1e9d4 70%,#e8dcc0);box-shadow:inset 0 0 0 3px rgba(60,40,20,.15)}
.paper::before{content:'';position:absolute;inset:0;opacity:.25;
  background-image:radial-gradient(circle,#cdb991 .8px,transparent 1.2px);background-size:9px 11px}
.mark{position:absolute;right:18px;top:18px;width:150px;height:150px;border-radius:50%;background:#e2574a;color:#fff;
  display:flex;align-items:center;justify-content:center;font-family:'brush';font-size:112px;line-height:1;padding-bottom:8px;box-sizing:border-box;${BOLD(4, '#fff')}}
.text{position:absolute;right:170px;top:60px;bottom:40px;left:30px;display:flex;flex-direction:row-reverse;justify-content:flex-start;align-items:flex-start;column-gap:.12em;
  font-family:'brush';font-size:150px;line-height:1.05;color:#1e1a17;-webkit-text-stroke:.035em #1e1a17}
.col{writing-mode:vertical-rl;text-orientation:upright;white-space:nowrap}`;
  const body = `<div class="card"><div class="paper"><div class="text">${cols}</div><div class="mark">${esc(kana)}</div></div></div>
<script>
const box = document.querySelector('.text');
const cols = [...document.querySelectorAll('.col')];
document.fonts.ready.then(() => {
  // 列の幅の和と一番長い列の高さが、文字の領域に収まる最大の大きさにする
  const fits = () => {
    const b = box.getBoundingClientRect();
    const rs = cols.map((c) => c.getBoundingClientRect());
    const width = rs.reduce((n, r) => n + r.width, 0) + parseFloat(getComputedStyle(box).columnGap || 0) * (rs.length - 1);
    return width <= b.width + 0.5 && Math.max(...rs.map((r) => r.height)) <= b.height + 0.5;
  };
  let s = 150;
  box.style.fontSize = s + 'px';
  while (s > 40 && !fits()) { s -= 2; box.style.fontSize = s + 'px'; }
});
</script>`;
  return page(faces, CARD_W, CARD_H, css, body);
}

// 字幕（透過）: 赤字に白の太い縁、下揃えで中央。
export function subtitleHtml({ faces, text }) {
  const words = text.split(' ').map((w) => `<span>${esc(w)}</span>`).join(' ');
  const css = `
.sub{position:absolute;left:0;right:0;bottom:6px;text-align:center;font-family:'pop';font-size:76px;line-height:1.2;
  color:#e8413a;${OUTLINE(16)};filter:drop-shadow(0 4px 0 rgba(60,20,20,.35));padding:0 20px}
.sub span{white-space:nowrap}`;
  const body = `<div class="sub">${words}</div>
<script>
const s = document.querySelector('.sub');
document.fonts.ready.then(() => {
  let f = 76;
  while (f > 36 && s.getBoundingClientRect().height > ${SUB_H - 10}) { f -= 2; s.style.fontSize = f + 'px'; }
});
</script>`;
  return page(faces, SUB_W, SUB_H, css, body);
}
