// 字幕の字: つやのある塗り（上が明るく、ゆるい曲線で下の濃い色に切り替わる）に、丸い縁を重ね、下へ少し厚みを付ける。
// CSS の縁は角がとがるので、HTML で組んだ字（隠しておく）の位置に SVG で描き直す。

export const SPEECH_COLOR = '#ffc6e2'; // 梢桃音のイメージカラー（メイン）

const mix = (hex, to, rate) => `#${[1, 3, 5].map((i) => {
  const [a, b] = [hex, to].map((c) => Number.parseInt(c.slice(i, i + 2), 16));
  return Math.round(a + (b - a) * rate).toString(16).padStart(2, '0');
}).join('')}`;

// { hi, lo: 上と下の塗り（それぞれ [上端, 下端]）, layers: [[縁の太さ, 色, 下へ伸ばす量], …]（外側から。単位は字の大きさ） }
export function popStyle(color) {
  if (color.toLowerCase() === SPEECH_COLOR) {
    // 淡い色なので、字のすぐ外は濃い紫にする
    return { hi: ['#fff0f8', '#ffdcee'], lo: [SPEECH_COLOR, '#ffb2d8'], layers: [[0.165, '#ffffff', 0.04], [0.115, '#4a1f4f', 0.04]] };
  }
  return {
    hi: [mix(color, '#ffffff', 0.45), mix(color, '#ffffff', 0.25)], lo: [color, mix(color, '#000000', 0.12)],
    layers: [[0.19, '#ffffff', 0.045], [0.145, '#17181c', 0.045], [0.06, '#ffffff', 0]],
  };
}

// el の中の span（折り返さない語）を、いまの位置と大きさのまま描き直す関数 drawPop(el, w, h) を定義するスクリプト。
export const popScript = (color) => `
const POP = ${JSON.stringify(popStyle(color))};
function drawPop(el, w, h) {
  const px = parseFloat(getComputedStyle(el).fontSize);
  const words = [...el.querySelectorAll('span')].map((span) => {
    const box = span.getBoundingClientRect();
    const mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    span.append(mark);
    const y = mark.getBoundingClientRect().bottom;
    mark.remove();
    return { text: span.textContent, x: box.left, right: box.right, y };
  });
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = (t, dy, attrs) => '<text x="' + t.x + '" y="' + (t.y + dy) + '" ' + attrs + '>' + esc(t.text) + '</text>';
  const steps = [0, 0.25, 0.5, 0.75, 1];
  const edges = POP.layers.map(([size, color, depth]) => (depth ? steps : [0]).map((s) => words.map((t) => text(t, s * depth * px,
    'fill="' + color + '" stroke="' + color + '" stroke-width="' + 2 * size * px + '" stroke-linejoin="round"')).join('')).join('')).join('');
  const lines = [...new Set(words.map((t) => Math.round(t.y)))].map((y, i) => {
    const row = words.filter((t) => Math.round(t.y) === y);
    const left = Math.min(...row.map((t) => t.x));
    const right = Math.max(...row.map((t) => t.right));
    const grad = (id, c, y1, y2) => '<linearGradient id="' + id + i + '" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="' + y1 + '" y2="' + y2
      + '"><stop stop-color="' + c[0] + '"/><stop offset="1" stop-color="' + c[1] + '"/></linearGradient>';
    return '<defs>' + grad('hi', POP.hi, y - 0.88 * px, y - 0.35 * px) + grad('lo', POP.lo, y - 0.45 * px, y + 0.1 * px)
      + '<clipPath id="top' + i + '"><path d="M' + left + ' ' + (y - 1.2 * px) + 'H' + right + 'V' + (y - 0.52 * px)
      + 'Q' + (left + (right - left) * 0.55) + ' ' + (y - 0.2 * px) + ' ' + left + ' ' + (y - 0.3 * px) + 'Z"/></clipPath></defs>'
      + row.map((t) => text(t, 0, 'fill="url(#lo' + i + ')"')).join('')
      + '<g clip-path="url(#top' + i + ')">' + row.map((t) => text(t, 0, 'fill="url(#hi' + i + ')"')).join('') + '</g>';
  }).join('');
  el.style.visibility = 'hidden';
  document.body.insertAdjacentHTML('beforeend', '<svg width="' + w + '" height="' + h + '" style="position:absolute;left:0;top:0" font-family="pop" font-size="' + px + '">'
    + edges + lines + '</svg>');
}`;
