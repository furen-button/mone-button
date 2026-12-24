// 調整ページの入れ物。見た目と操作は client.js（ブラウザ）が受け持つ。
export function buildReviewPage(model) {
  const data = JSON.stringify(model).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>立ち絵 Shorts の調整: ${model.name}</title>
<style>${['Telop', 'Mincho'].map((name) => `@font-face{font-family:${name};src:url("/__cv/tachie/font/${name}")}`).join('')}</style></head><body>
<script>window.MODEL = ${data};</script><script type="module" src="/__cv/tachie/client.js"></script></body></html>`;
}
