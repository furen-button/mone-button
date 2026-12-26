# パーツ作成サイト（parts/）

動画に重ねるパーツ（グラフ・カードなど）を作る、単体の HTML サイトを置く場所。
サイトはブラウザで直接開いて見た目を決める道具で、`vite build` には入らない。

## 置き方

1 パーツ 1 フォルダ。

```
parts/<名前>/
  index.html   … パーツ作成サイト（受け取ったものを手を加えずに置く。新しい版が来たら差し替えて差分を見る）
  render.js    … index.html の描画を SVG の文字列に移したもの。DOM・fs を使わず、ブラウザと Node の両方で動く
```

createVideo は `render.js` を import してフレームごとの SVG を作り、ffmpeg（librsvg の SVG デコーダ）で描いて動画に重ねる。
Canvas の描画（`index.html`）をそのまま Node で動かす道具（canvas・ヘッドレスのブラウザ）はリポジトリに入れていないので、
描画は SVG に移す。移すときは、1920×1080 基準の座標・色・アニメーションの進み方（progress / 経過秒）をサイトと同じ数値にする。

- 光（Canvas の `shadowBlur`）を SVG のフィルタで描くと librsvg が 1 フレーム約 1 秒かかる。`layer: 'main' | 'glow'` で
  本体と光る物の形を別々に書き、光の形は ffmpeg の `gblur` でぼかして本体の下に敷く（1 フレーム約 0.15 秒）。
- フォントは fontconfig にあるものが使われる。サイトの Montserrat は入っていないので Noto Sans JP で描かれる。
- テストは `scripts/create-video/*.test.js` から import して書く（`npm test` に入る）。

## Canvas パーツ（Chrome でそのまま描く）

もう 1 つの置き方。Canvas の描画を SVG に移さず、headless Chrome でそのまま描いて重ねる。光・粒・グリッチの文字など、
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
| `survival-chart` クリア実績グラフ | 生存時間のエンドカード（ED 前）のグラフ。棒が左から伸びる・移動平均の線・クリアの棒の王冠と CLEAR!・紙吹雪 | `endcaps.survival.chart`（docs/tasks/12-14-survival-deluxe.md） |
| `lens-flare` 赤いレンズフレア | 朗読動画の「今日は天気もいいから」。光源のにじみ・放射の筋・中心を挟んだ光の輪 | reading-video の `scenes.flares` |
| `sparkle` きらめき | 朗読動画の「うま！」「天才」。中心の閃きと 12 個の星が散る | `scenes.sparkles` |
| `falling-leaves` 枯れ葉 | 朗読動画の失われた森の話 | `scenes.leaves` |
| `bokeh` 玉ボケ | 朗読動画の別れの場面 | `scenes.bokeh` |
| `typewriter-title` 1 字ずつ打つ題 | 朗読動画の序（黒地に日付を打って開く） | `scenes.intro` |
| `ghost-race` ゴースト対決 | もねち算の検証動画（試作）。他のライバーのクリア時間を名前の無いゴーストにして走らせ、もねちと競走させる。中央値・もねち算の予想・最後のゴースト・もねちのゴールで見出し、最後に順位・係数・ハンコ | データは `output/monechi-zan/data.json`（入力ページ ghost-race.html）→ `convert.js` → `rounds.js`。`roundKey`（`rounds.js` の 6 ラウンド）。`ghosts`（[秒, 1=確認 / 0=推定]）・`mone`・`timeline`（無ければ自動）で上書き。`duration(opts)` で長さ。左上はダイジェストの枠（`digestHole` で透明） |
| `glitch-text` 暗転とグリッチの文字 | 朗読動画の告白。色ずれ・切れ目のずれ・走査線、`crumble` で文字が欠けていく | `scenes.blackout` |
| `focus-lines` 集中線 | ダジャレのオチ。テロップの裏に重ねる | `effects.punchFx` |
| `chat-comments` 流れるコメント | 動画に重ねるコメントの Canvas 部品（createVideo では未使用） | `parts/chat-comments/index.html` で調整 |
| `category-opening` カテゴリまとめのオープニング | カテゴリ名とクリップのコマを差し替えて使う 3.9 秒の開始画面 | `style`（buttons / flash / zapping）。`npm run opening` で mp4 にする |
