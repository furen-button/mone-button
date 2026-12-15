# パーツ作成サイト（parts/）

動画に重ねるパーツ（グラフ・カードなど）を作る、単体の HTML サイトを置く場所。
サイトはブラウザで直接開いて見た目を決める道具で、`vite build` には入らない。

## Canvas パーツ（Chrome でそのまま描く）

Canvas の描画を SVG に移さず、headless Chrome でそのまま描いて重ねる。光・粒・グリッチの文字など、
SVG や ASS では描きにくい演出向け。最初は朗読動画（reading-video）の演出から分けた。

```
parts/<名前>/
  draw.js      … globalThis.Parts['<名前>'] = { title, defaults, preview, draw(ctx, t, opts, frame) } を置く
  index.html   … 見本サイト（時刻のスライダー・再生・背景・設定の欄。設定を JSON で写せる）
parts/_canvas/
  util.js      … 共通の小道具（globalThis.PartsUtil: clamp / smooth / env / envIn / keyframes / rnd / rgba / star）
  preview.js, preview.css … 見本サイトの共通部分
```

- `draw.js` は ES モジュールにしない（`<script src>` と `file://` で読めるように）。即時関数で `globalThis` に置くので、
  Node からも `import` で読める（テストは `scripts/lib/canvas-parts.test.js`）。
- 座標は 1920×1080 基準、`t` は秒。乱数は `rnd(コマ番号, …)` で決めるので、同じ設定なら何度描いても同じ絵になる
  （並列で描いても継ぎ目が出ない）。`frame` はちらつきなどコマごとに変わる乱数に使う。
- 見本サイトはブラウザで `index.html` を直接開く（`file://` でよい。`?t=<秒>` で最初の時刻、Space で再生）。文字のパーツは
  `assets/create-video/fonts/` の Shippori Mincho B1（gitignore 済み）を `Shippori` として読む。
- 動画にするときは、パーツの `draw.js` を読み込むページを `scripts/lib/chrome-render.js` の `renderFrameSheets` で
  4×4 コマずつ並列に撮り、ffv1 の透過の中間動画にしてから ffmpeg で重ねる（reading-video の `fx.js` が見本）。
  描く内容のハッシュに `draw.js` の中身も入れて、パーツを直したら描き直されるようにする。

## 一覧

| パーツ | 使う所 | 設定 |
|---|---|---|
| `lens-flare` 赤いレンズフレア | 朗読動画の「今日は天気もいいから」。光源のにじみ・放射の筋・中心を挟んだ光の輪 | reading-video の `scenes.flares` |
| `sparkle` きらめき | 朗読動画の「うま！」「天才」。中心の閃きと 12 個の星が散る | `scenes.sparkles` |
| `falling-leaves` 枯れ葉 | 朗読動画の失われた森の話 | `scenes.leaves` |
| `bokeh` 玉ボケ | 朗読動画の別れの場面 | `scenes.bokeh` |
| `typewriter-title` 1 字ずつ打つ題 | 朗読動画の序（黒地に日付を打って開く） | `scenes.intro` |
| `glitch-text` 暗転とグリッチの文字 | 朗読動画の告白。色ずれ・切れ目のずれ・走査線、`crumble` で文字が欠けていく | `scenes.blackout` |
