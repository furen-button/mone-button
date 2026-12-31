// もねちかるたの絵（札カード・読み札・字幕・オープニング）の HTML と、並び・字幕の分け方。
// 絵は headless Chrome で 1 枚ずつ PNG に撮る（scripts/lib/chrome-render.js の makeShooter）。
import fs from 'node:fs';
import path from 'node:path';
import { SPEECH_COLOR, popScript } from './pop-text.js';

export const W = 1920;
export const H = 1080;
// 読み札（緑の枠の縦書きの札）。右に寄せて出す。
export const CARD_W = 620;
export const CARD_H = 960;
export const CARD_MARGIN = 56;
// 札の側ごとの既定の倍率。中央は字幕の帯の上に収まるように小さくする。
export const CENTER_SCALE = 0.8;
const CENTER_Y = 16;
export const cardScale = (side = 'left') => (side === 'center' ? CENTER_SCALE : 1);
// 札を置く x（w = 倍率を掛けた幅）。もねちの立ち絵は右下が多いので既定は左。
export function cardX(side = 'left', w = CARD_W) {
  if (side === 'center') return Math.round((W - w) / 2);
  return side === 'right' ? W - CARD_W - CARD_MARGIN : CARD_MARGIN;
}
export const cardY = (side, h) => (side === 'center' ? CENTER_Y : Math.round((H - h) / 2));
export const CARD_Y = Math.round((H - CARD_H) / 2);
// 字幕の帯（透過）。札が出ている間は札の左の領域の中央に置く。
export const SUB_W = 1240;
export const SUB_H = 260;
export const SUB_Y = H - SUB_H - 24;
// 顔アイコン付きの字幕（話者の顔の下にセリフ）の大きさ。中央の札の左右に収まる幅
export const FACE_W = 700;
export const FACE_H = 390;
export const SUB_X_FULL = Math.round((W - SUB_W) / 2);
// 札が出ている間の字幕の x: 札の反対側の領域の中央（画面からはみ出さない）
export function subXBeside(side = 'left') {
  if (side === 'center') return SUB_X_FULL;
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

// 和柄の背景（桜色の地に、赤・白の丸、青海波、市松、点の丸）。札カードとオープニングで共有する。
export const WAGARA_CSS = `
.bg{position:absolute;inset:0;background:#ffd9e7;overflow:hidden}
.bg::before{content:'';position:absolute;inset:0;opacity:.35;
  background-image:radial-gradient(circle,#f3afc8 1.2px,transparent 1.6px);background-size:14px 14px}
.dot{position:absolute;border-radius:50%}
.red{background:#e2574a}
.white{background:#fffafc}
.ring{border:10px solid #e2574a;box-sizing:border-box}
.dots{background-image:radial-gradient(circle,#ec86ab 3px,transparent 3.6px);background-size:16px 16px;background-color:#ffc4d9}
.wave{position:absolute;overflow:hidden;border-radius:50%;background-color:#fff0f6;
  background-image:
   radial-gradient(circle at 50% 100%,transparent 0 8px,#f7b3cc 8px 10px,transparent 10px 15px,#f7b3cc 15px 17px,transparent 17px 22px,#f7b3cc 22px 24px,#fff0f6 24px),
   radial-gradient(circle at 50% 100%,transparent 0 8px,#f7b3cc 8px 10px,transparent 10px 15px,#f7b3cc 15px 17px,transparent 17px 22px,#f7b3cc 22px 24px,#fff0f6 24px);
  background-size:48px 24px;background-position:0 0,24px 12px}
.check{position:absolute;opacity:.75;
  background-image:linear-gradient(45deg,#f5aac6 25%,transparent 25%,transparent 75%,#f5aac6 75%),
  linear-gradient(45deg,#f5aac6 25%,transparent 25%,transparent 75%,#f5aac6 75%);
  background-size:28px 28px;background-position:0 0,14px 14px}
.tri{position:absolute;width:0;height:0;border-left:16px solid transparent;border-right:16px solid transparent;border-bottom:26px solid #f29bbc}
`;

// 左上の丸などは、札カードの仮名の丸（x 70〜630・y 190〜750）に掛からない所に置く（ユーザー指定）
const WAGARA_HTML = `<div class="bg">
<div class="dot red" style="left:-130px;top:-130px;width:300px;height:300px"></div>
<div class="dot dots" style="left:440px;top:30px;width:130px;height:130px"></div>
<div class="wave" style="left:1520px;top:620px;width:520px;height:520px"></div>
<div class="dot red" style="left:1650px;top:330px;width:330px;height:330px"></div>
<div class="dot white" style="left:1390px;top:-60px;width:210px;height:210px"></div>
<div class="dot ring" style="left:1180px;top:60px;width:110px;height:110px"></div>
<div class="dot white" style="left:140px;top:760px;width:160px;height:160px"></div>
<div class="wave" style="left:-120px;top:830px;width:380px;height:380px"></div>
<div class="check" style="left:1210px;top:20px;width:168px;height:84px"></div>
<div class="check" style="left:360px;top:940px;width:112px;height:56px"></div>
<div class="tri" style="left:1500px;top:250px"></div><div class="tri" style="left:1545px;top:222px"></div>
<div class="tri" style="left:300px;top:96px"></div><div class="tri" style="left:250px;top:56px;transform:rotate(180deg)"></div>
</div>`;

// 背景: bgUrl（画像）があればそれを全面に敷き、無ければ CSS の和柄。
export const background = (bgUrl) => (bgUrl
  ? `<div class="bg" style="background:url('${bgUrl}') center/cover no-repeat"></div>`
  : WAGARA_HTML);

export const page = (faces, w, h, css, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>${faces}
html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:transparent}
${css}</style></head><body>${body}</body></html>`;

// 筆文字を太らせる: 字と同じ色の縁を足す（太いほうがかるたらしい。ユーザー指定）
const BOLD = (px, color) => `-webkit-text-stroke:${px}px ${color}`;

// 字の縁取り（白）と影。paint-order で縁を字の下に描く。
export const OUTLINE = (px, color = '#fff') => `-webkit-text-stroke:${px}px ${color};paint-order:stroke fill`;

// 札カード（切り替えの画面）: 左に赤丸の仮名、右に元の配信のサムネイル、その下に配信日時とタイトル。
// thumbUrl が無ければ赤丸を中央に置き、文字だけを下に出す。
export function kanaCardHtml({ faces, kana, date, title, thumbUrl = null, bgUrl = null }) {
  const circle = thumbUrl ? { x: 70, y: 190, d: 560, f: 390 } : { x: W / 2 - 310, y: 90, d: 620, f: 430 };
  const css = `${WAGARA_CSS}
.big{position:absolute;left:${circle.x}px;top:${circle.y}px;width:${circle.d}px;height:${circle.d}px;border-radius:50%;background:#e2574a;
  box-shadow:0 10px 0 rgba(120,40,30,.18)}
.kana{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  font-family:'brush';font-size:${circle.f}px;line-height:1;color:#fff;padding-bottom:24px;${BOLD(8, '#fff')}}
.thumb{position:absolute;left:690px;top:96px;width:1136px;height:639px;box-sizing:border-box;border:12px solid #fff;border-radius:18px;
  background:#222 center/cover no-repeat;box-shadow:0 14px 30px rgba(70,40,20,.35)}
.info{position:absolute;left:${thumbUrl ? 690 : 60}px;right:${thumbUrl ? 94 : 60}px;top:764px;font-family:'pop';color:#fff;${OUTLINE(12, '#3a2a22')}}
.date{font-size:54px;line-height:1.25;color:#ffe27a}
.title{font-size:54px;line-height:1.28;margin-top:4px;overflow-wrap:anywhere;word-break:auto-phrase}`;
  const body = `${background(bgUrl)}<div class="big"><div class="kana">${esc(kana)}</div></div>
${thumbUrl ? `<div class="thumb" style="background-image:url('${thumbUrl}')"></div>` : ''}
<div class="info"><div class="date">${esc(date)} 配信</div><div class="title">${esc(title)}</div></div>
<script>
const t = document.querySelector('.title');
document.fonts.ready.then(() => {
  let s = 54;
  while (s > 24 && t.getBoundingClientRect().bottom > ${H - 28}) { s -= 1; t.style.fontSize = s + 'px'; }
});
</script>`;
  return page(faces, W, H, css, body);
}

// 読み札の字の置き方。紙（PAPER_W x PAPER_H）の中で、字がいちばん大きくなる置き方を選ぶ。
// - beside: 全部の列を赤丸の左に置く / under: 赤丸の下から始めて、紙の幅を全部使う（赤丸に掛かる列は丸の下から）
// - step: 列ごとに下げる量（字の大きさに対する割合）。大きさがほぼ同じなら、かるたらしく段を付けるほうを選ぶ
const PAPER_W = CARD_W - 44;
const PAPER_H = CARD_H - 44;
const MARK = 138;
const TEXT_MAX = 220;
const TEXT_MIN = 30;
const COL_GAP = 0.18;
const PAD = 26;
const MARK_BOTTOM = 14 + MARK + 16;
const MARK_LEFT = 14 + MARK + 10;

// 上下の字の間（字の大きさに対する割合）。玉ねぎ楷書「激」は漢字と英数字が枠から 3〜6% ずつはみ出すので、
// 詰めて並べると当たる。はみ出す字どうしは広く、かなどうしは狭くする。
const DENSE = /[\p{Script=Han}0-9０-９A-Za-zＡ-Ｚａ-ｚ]/u;
const TALL = /[\p{Script=Katakana}ー！？!?]/u;
export function letterGap(a, b) {
  const dense = Number(DENSE.test(a)) + Number(DENSE.test(b));
  // 片仮名と「！？」は枠いっぱいに書かれていて、かなどうしの字間ではまだくっついて見える
  if (dense === 0 && TALL.test(a) && TALL.test(b)) return 0.13;
  return [0.06, 0.12, 0.18][dense];
}

function placeColumns(cols, { mode, step, size }) {
  const total = size * (cols.length + COL_GAP * (cols.length - 1));
  const from = mode === 'beside' ? MARK_LEFT : PAD;
  const slack = PAPER_W - PAD - from - total;
  if (slack < 0) return null;
  let lowered = 0; // 赤丸の下から始まる列の数
  const columns = cols.map((c, i) => {
    // 余った幅の半分だけ内側へ寄せて、字のかたまりを紙の中央に近づける
    const right = Math.round(from + slack / 2 + i * size * (1 + COL_GAP));
    const below = right < MARK_LEFT;
    if (below) lowered += 1;
    const top = Math.round(below ? MARK_BOTTOM + i * size * step : PAD + (i - lowered) * size * step);
    return { text: c.text, gaps: c.gaps, right, top, height: Math.ceil(c.len * size) };
  });
  return columns.every((c) => c.top + c.height <= PAPER_H - PAD) ? columns : null;
}

// fixedSize（px）を渡すと、大きさはそれ以下に抑えて置き方を選ぶ（ページの「字の大きさ」）。
export function readTextLayout(phrase, fixedSize = null) {
  const cols = phraseColumns(phrase).map((text) => {
    const chars = [...text];
    const gaps = chars.map((ch, i) => (i + 1 < chars.length ? letterGap(ch, chars[i + 1]) : 0));
    return { text, gaps, len: chars.length + gaps.reduce((x, y) => x + y, 0) };
  });
  let best = null;
  for (const mode of ['beside', 'under']) {
    for (const step of [0.8, 0.5, 0.25, 0]) {
      let size = Math.min(TEXT_MAX, fixedSize ?? TEXT_MAX);
      let columns = placeColumns(cols, { mode, step, size });
      while (!columns && size > TEXT_MIN) {
        size -= 1;
        columns = placeColumns(cols, { mode, step, size });
      }
      if (!columns) continue;
      const score = size * (1 + step * 0.12) * (mode === 'beside' ? 1.06 : 1);
      if (!best || score > best.score) best = { score, mode, step, size, columns };
    }
  }
  if (!best) throw new Error(`札に収まらない句: ${phrase}`);
  const { mode, step, size, columns } = best;
  // 上に寄りすぎないよう、縦の余りの 4 割だけ下げる
  const bottom = Math.max(...columns.map((c) => c.top + c.height));
  const drop = Math.round((PAPER_H - PAD - bottom) * 0.4);
  return { mode, step, size, columns: columns.map((c) => ({ ...c, top: c.top + drop })) };
}

// 読み札: 緑の枠に生成りの紙、右上に赤丸の仮名、縦書きの句。
export function readCardHtml({ faces, kana, phrase, textSize = null }) {
  const L = readTextLayout(phrase, textSize);
  const letters = (c) => [...c.text].map((ch, i) => `<span style="letter-spacing:${c.gaps[i]}em">${esc(ch)}</span>`).join('');
  const cols = L.columns.map((c) => `<div class="col" style="right:${c.right}px;top:${c.top}px">${letters(c)}</div>`).join('');
  const css = `
.card{position:absolute;inset:0;border-radius:14px;background:linear-gradient(160deg,#3f8a34,#2b6526);
  box-shadow:0 10px 26px rgba(0,0,0,.35)}
.paper{position:absolute;left:22px;top:22px;right:22px;bottom:22px;border-radius:4px;
  background:radial-gradient(ellipse at 30% 20%,#fbf7ea,#f1e9d4 70%,#e8dcc0);box-shadow:inset 0 0 0 3px rgba(60,40,20,.15)}
.paper::before{content:'';position:absolute;inset:0;opacity:.25;
  background-image:radial-gradient(circle,#cdb991 .8px,transparent 1.2px);background-size:9px 11px}
.mark{position:absolute;right:14px;top:14px;width:${MARK}px;height:${MARK}px;border-radius:50%;background:#e2574a;color:#fff;
  display:flex;align-items:center;justify-content:center;font-family:'brush';font-size:104px;line-height:1;padding-bottom:6px;box-sizing:border-box;${BOLD(4, '#fff')}}
.col{position:absolute;writing-mode:vertical-rl;text-orientation:upright;white-space:nowrap;font-family:'brush';
  font-size:${L.size}px;line-height:1;width:1em;color:#1e1a17;-webkit-text-stroke:.03em #1e1a17}`;
  const body = `<div class="card"><div class="paper">${cols}<div class="mark">${esc(kana)}</div></div></div>`;
  return page(faces, CARD_W, CARD_H, css, body);
}

export { SPEECH_COLOR };
const HEX = /^#[0-9a-f]{6}$/iu;
// 話者の色: プロジェクトの speakers（名前 → 色）の名前か、#RRGGBB。無ければ本人のイメージカラー。
export function speakerColor(speaker, speakers = {}) {
  if (!speaker) return SPEECH_COLOR;
  if (HEX.test(speaker)) return speaker;
  const color = Object.hasOwn(speakers, speaker) ? speakers[speaker] : null;
  if (!HEX.test(color || '')) throw new Error(`話者の色が speakers に無い: ${speaker}`);
  return color;
}

// 顔アイコン付きの字幕（透過）: 話者の色の輪の丸い顔、その下に話者の色のセリフ。
export function faceSubtitleHtml({ faces, text, color, iconUrl }) {
  const words = text.split(' ').filter(Boolean).map((w) => `<span>${esc(w)}</span>`).join('');
  const css = `
body{position:relative}
.box{position:absolute;left:0;right:0;top:8px;display:flex;flex-direction:column;align-items:center;gap:10px}
.icon{width:190px;height:190px;box-sizing:border-box;border-radius:50%;border:9px solid ${color};outline:7px solid #fff;margin:7px;
  background:#fff url('${iconUrl}') center/cover;box-shadow:0 8px 16px rgba(30,20,30,.45)}
.say{font-family:'pop';font-size:72px;line-height:1.26;text-align:center}
.say span{display:block;width:max-content;margin:0 auto;white-space:nowrap}`;
  const body = `<div class="box"><div class="icon"></div><div class="say">${words}</div></div>
<script>${popScript(color)}
const s = document.querySelector('.say');
document.fonts.ready.then(() => {
  const over = () => [...s.children].some((c) => c.getBoundingClientRect().width > ${FACE_W - 48}) || s.getBoundingClientRect().bottom > ${FACE_H - 16};
  let f = 72;
  while (f > 30 && over()) { f -= 2; s.style.fontSize = f + 'px'; }
  drawPop(s, ${FACE_W}, ${FACE_H});
});
</script>`;
  return page(faces, FACE_W, FACE_H, css, body);
}

// 字幕（透過）: 話者の色のつやのある字に丸い縁（pop-text.js）、下揃えで中央。
// comment なら、コメント欄風の吹き出し（白い箱と無地の人の形）を帯の上端に出す。
export function subtitleHtml({ faces, text, color = SPEECH_COLOR, comment = false }) {
  const words = text.split(' ').filter(Boolean).map((w) => `<span>${esc(w)}</span>`).join(' ');
  const css = `
body{position:relative}
.sub{position:absolute;left:0;right:0;${comment ? 'top:4px' : 'bottom:16px'};text-align:center;font-family:'pop';font-size:76px;line-height:${comment ? 1.2 : 1.26};padding:0 ${comment ? 20 : 26}px}
.say span{white-space:nowrap}
.cm{display:inline-flex;align-items:center;gap:.3em;padding:.16em .55em .16em .22em;background:#fff;border:5px solid #2b2b33;border-radius:.7em;
  color:#2b2b33;font-size:.8em;line-height:1.2;white-space:nowrap;box-shadow:0 5px 0 rgba(30,30,40,.35)}
.cm i{position:relative;flex:none;width:1.15em;height:1.15em;border-radius:50%;background:#8a94a6;overflow:hidden}
.cm i::before{content:'';position:absolute;left:33%;top:18%;width:34%;height:34%;border-radius:50%;background:#fff}
.cm i b{position:absolute;left:18%;top:58%;width:64%;height:60%;border-radius:50%;background:#fff}`;
  const body = `<div class="sub">${comment ? `<div class="cm"><i><b></b></i><span>${esc(text)}</span></div>` : `<div class="say">${words}</div>`}</div>
<script>${comment ? '' : popScript(color)}
const s = document.querySelector('.sub');
document.fonts.ready.then(() => {
  const wide = () => [...s.querySelectorAll('${comment ? '.cm' : '.say span'}')].some((c) => c.getBoundingClientRect().width > ${SUB_W - (comment ? 30 : 52)});
  let f = 76;
  while (f > 36 && (s.getBoundingClientRect().height > ${SUB_H - (comment ? 10 : 28)} || wide())) { f -= 2; s.style.fontSize = f + 'px'; }
${comment ? '' : `  drawPop(s, ${SUB_W}, ${SUB_H});\n`}});
</script>`;
  return page(faces, SUB_W, SUB_H, css, body);
}
