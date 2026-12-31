// オープニング: 赤丸の仮名が 1 つずつ弾んで出る → 「かるた」が落ちてくる → 立ち絵が右から入る → 副題 → 最後に表情が変わる。
// 立ち絵は緑幕のコマ（assets/face-focus/mone-outfit/frames）を縦 Shorts（tachie-short）と同じ道具で抜く。
//   project.opening = { heading, sub, lead, sec, tachie?: { images: ["…/0042_*", "…/0038_*"], faceX, scale } }
// images の 2 枚目があれば wink の時刻に切り替わる（姿勢の近いコマを選ぶ）。tachie が無ければ題字を中央に置く。
import { H, OUTLINE, W, WAGARA_CSS, background, esc, page } from './cards.js';

export const OPENING_SEC = 4.6;
export const OPENING_TILE = 4;
const FIRST = 0.3; // 1 つ目の仮名
const STEP = 0.32; // 仮名の間

// 動きの時刻（秒）。効果音も同じ時刻から決める。
export function openingTimes(heading, { tachie = false, wink = false } = {}) {
  const kana = [...heading].map((_, i) => Math.round((FIRST + i * STEP) * 100) / 100);
  const sub = Math.round((kana.at(-1) + 0.45) * 100) / 100;
  const enter = tachie ? Math.round((sub + 0.45) * 100) / 100 : null;
  const lead = Math.round(((enter ?? sub) + 0.5) * 100) / 100;
  return { kana, sub, enter, lead, wink: wink ? Math.round((lead + 0.6) * 100) / 100 : null };
}

export function openingSounds(times) {
  return [
    ...times.kana.map((at) => ({ file: '小鼓（こつづみ）.mp3', at, volume: 0.45 })),
    { file: '和太鼓でドドン.mp3', at: times.sub, volume: 0.6 },
    ...(times.enter === null ? [] : [{ file: 'シーン切り替え1.mp3', at: times.enter, volume: 0.4 }]),
    ...(times.wink === null ? [] : [{ file: '鈴を鳴らす.mp3', at: times.wink, volume: 0.6 }]),
  ];
}

// 1 枚に tile x tile コマを並べて描くページ（scripts/lib/chrome-render.js の renderFrameSheets 用。?first=N から）。
// images = [{ src }]（元のコマ 1920x1080 と同じ比率の透過画像）、faceX = 元のコマでの顔の中心（px）。
export function openingPageHtml({ faces, heading, sub, lead, bgUrl = null, images = [], faceX = 1040, scale = 1.12, times, fps, tile = OPENING_TILE }) {
  const chars = [...heading];
  const center = images.length ? 560 : W / 2;
  const size = images.length ? 280 : 300;
  const gap = 32;
  const left = center - (chars.length * size + (chars.length - 1) * gap) / 2;
  const bodyX = 1460; // 立ち絵の顔を置く位置
  const css = `${WAGARA_CSS}
.cell{position:absolute;width:${W}px;height:${H}px;overflow:hidden;background:#ffd9e7}
.cell>div,.cell>img,.shake>*{position:absolute}
.shake{inset:0}
.sun{left:${bodyX - 470}px;top:90px;width:940px;height:940px;border-radius:50%;background:#e2574a;box-shadow:0 0 0 18px #fffafc,0 0 0 26px #e2574a}
.t{left:${bodyX - faceX * scale}px;top:${H - 1080 * scale + 60}px;width:${1920 * scale}px;height:${1080 * scale}px;transform-origin:${faceX * scale}px 100%;
  filter:drop-shadow(0 0 5px #fff) drop-shadow(0 0 4px #fff) drop-shadow(0 12px 14px rgba(70,30,20,.4))}
.c{top:170px;width:${size}px;height:${size}px;border-radius:50%;background:#e2574a;color:#fff;border:10px solid #fff;
  display:flex;align-items:center;justify-content:center;font-family:'brush';font-size:200px;line-height:1;padding-bottom:14px;box-sizing:border-box;
  -webkit-text-stroke:6px #fff;box-shadow:0 10px 0 rgba(120,40,30,.25)}
.sub{left:${center - 600}px;width:1200px;top:480px;text-align:center;font-family:'brush';font-size:230px;line-height:1.1;color:#2b2420;${OUTLINE(20)}}
.lead{left:${center - 520}px;width:1040px;top:776px;text-align:center;font-family:'pop';font-size:56px;line-height:1.32;color:#fff;
  word-break:auto-phrase;text-wrap:balance;${OUTLINE(14, '#3a2a22')}}
.star{width:0;height:0}
.star::before{content:'';position:absolute;left:-60px;top:-60px;width:120px;height:120px;background:#ffe27a;
  clip-path:polygon(50% 0,57% 43%,100% 50%,57% 57%,50% 100%,43% 57%,0 50%,43% 43%)}`;
  const layer = `${background(bgUrl)}<div class="shake">
${images.length ? '<div class="sun"></div>' : ''}${images.map((im) => `<img class="t" src="${im.src}">`).join('')}
${chars.map((c, i) => `<div class="c" style="left:${left + i * (size + gap)}px">${esc(c)}</div>`).join('')}
<div class="sub">${esc(sub)}</div><div class="lead">${esc(lead)}</div>
${times.wink === null ? '' : [[1130, 190, 1], [1800, 150, 0.8], [1790, 560, 0.6]].map(([x, y, s]) => `<div class="star" data-s="${s}" style="left:${x}px;top:${y}px"></div>`).join('')}
</div>`;
  const body = `<template id="layer">${layer}</template><script>
const T = ${JSON.stringify(times)}, FPS = ${fps}, TILE = ${tile}, W = ${W}, H = ${H};
const first = Number(new URLSearchParams(location.search).get('first') || 0);
const clamp = (v) => Math.min(1, Math.max(0, v));
const back = (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
const out = (p) => 1 - (1 - p) ** 3;
function draw(cell, t) {
  const $ = (s) => [...cell.querySelectorAll(s)];
  const set = (el, on, transform) => { el.style.opacity = on; el.style.transform = transform; };
  $('.c').forEach((el, i) => { const p = clamp((t - T.kana[i]) / 0.28); set(el, clamp(p * 4), 'scale(' + back(p) + ')'); });
  const s = clamp((t - T.sub) / 0.16);
  set($('.sub')[0], s, 'scale(' + (1 + 0.9 * (1 - s) ** 2) + ')');
  // 「かるた」が落ちた直後だけ画面を揺らす
  const q = t - T.sub - 0.12;
  const amp = q > 0 && q < 0.35 ? 14 * (1 - q / 0.35) : 0;
  $('.shake')[0].style.transform = 'translate(' + (amp * Math.sin(q * 75)) + 'px,' + (amp * Math.cos(q * 90)) + 'px)';
  if (T.enter !== null) {
    const e = clamp((t - T.enter) / 0.45);
    $('.sun')[0].style.transform = 'scale(' + back(clamp((t - T.enter + 0.1) / 0.4)) + ')';
    const w = T.wink === null ? 0 : clamp((t - T.wink) / 0.3);
    const hop = -22 * Math.sin(Math.PI * w);
    const breathe = 1 + 0.004 * Math.sin(t * 3);
    const imgs = $('.t');
    const shown = imgs.length > 1 && T.wink !== null && t >= T.wink ? 1 : 0;
    imgs.forEach((el, i) => set(el, i === shown && e > 0 ? 1 : 0,
      'translate(' + (1000 * (1 - back(e))) + 'px,' + hop + 'px) scaleY(' + breathe + ')'));
  }
  const l = out(clamp((t - T.lead) / 0.3));
  set($('.lead')[0], l, 'translateY(' + 40 * (1 - l) + 'px)');
  $('.star').forEach((el, i) => {
    const p = clamp((t - T.wink - i * 0.09) / 0.7);
    set(el, p > 0 && p < 1 ? 1 : 0, 'scale(' + Number(el.dataset.s) * Math.sin(Math.PI * p) * 1.3 + ') rotate(' + p * 60 + 'deg)');
  });
}
// 字と絵がそろってから置く（そろう前に撮れたコマは透明が残るので、撮り直しになる）
Promise.all([document.fonts.load("20px brush", 'も'), document.fonts.load("20px pop", 'あ'),
  ...${JSON.stringify(images.map((im) => im.src))}.map((src) => { const im = new Image(); im.src = src; return im.decode(); })]).then(() => {
  for (let i = 0; i < TILE * TILE; i += 1) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.style.left = (i % TILE) * W + 'px';
    cell.style.top = Math.floor(i / TILE) * H + 'px';
    cell.append(document.querySelector('#layer').content.cloneNode(true));
    document.body.append(cell);
    draw(cell, (first + i) / FPS);
  }
});
</script>`;
  return page(faces, W * tile, H * tile, css, body);
}
