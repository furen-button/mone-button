# 生存時間のエンドカードの飾った見た目（endcaps.survival.layout: deluxe）

## 目的

クリア報告の画面（ED 前の生存時間のグラフ）が、見出しが小さく、文字色が平坦で数字（39・2:07:10）が埋もれ、グラフも地味だった。
ユーザーが用意したブラッシュアップ案（Before → After）に合わせ、設定 1 つで次の動画でも同じ見た目にできるようにする。
開演の題名（docs/tasks/12-14-theater-title.md）と同じ部品を使う。

## 案の要点と対応

| 案 | 対応（`scripts/create-video/survival-deluxe.js`） |
|---|---|
| 「39回目でクリア！」を最大化、王冠とゴールドで達成感 | 見出しを開演の題名と同じ金の立体の文字（`theater-title.js` の gold）にし、赤いリボン・王冠・星・紙吹雪を添える |
| かかった時間をプレート化 + 時計のアイコン | 金の縁の濃い紫のプレートに、時計・小さいラベル・金の数字を横に並べる（副題を最後の半角空白で「ラベル」と「数字」に分ける） |
| グラフをゲーム UI 風に発光、39 回目のゴールを強調 | 金の枠のパネルに入れ、棒は水色 → 紫の縦グラデーション + ぼかした光、移動平均の線も光らせる。クリアの棒は金で光らせ、王冠と「CLEAR!」 |
| （ユーザー指定）左のラベルを生存時間に | 縦軸の左に「生存時間」を縦書きで置く（`yAxisLabel`） |

## 設定

`endcaps.survival` に足した項目（既定は従来どおり）:

| 項目 | 既定 | 内容 |
|---|---|---|
| `layout` | `default` | `deluxe` で上の見た目 |
| `yAxisLabel` | null | deluxe の縦軸の見出し。null なら「生存時間」、空文字で出さない |
| `sparkles` | 6 | deluxe の見出しのまわりの星の数 |

見出しの大きさは `titleSize`（mario-morton は 0.14）、時間の数字は `subtitleSize`（0.065）。目盛りの文字は `axisFont`（普通のゴシック）。

```json
"endcaps": { "survival": { "layout": "deluxe", "font": "Dela Gothic One", "axisFont": "Hiragino Sans W6",
  "title": "{total} 回目でクリア！", "subtitle": "かかった時間 {elapsed}", "titleSize": 0.14, "subtitleSize": 0.065 } }
```

## 描き方のメモ

- 棒のグラデーションは、グラフ全体の高さを 14 本の横の帯に分け、帯ごとに「その帯にかかる棒の部分」だけの矩形をまとめて 1 色で描く（色はグラフの高さで決まるので、低い棒は紫だけになる）。
- 紙吹雪は決まった擬似乱数（`sin` のハッシュ）で置くので、still と本番で同じ位置になる。見出しの真ん中は避ける。
- 数字の幅の見積もりも全角 1 字 = 文字サイズ × 0.74 で取る（0.62 にしたら Dela Gothic One の数字が実際より広く、ラベルと重なった）。
- 見出しと時間の数字は開演と同じく `decoration: true` の写しを重ねるので、QC の生成前の検査は本体の 1 枚だけを見る。

## 確認

- `npm run -s still -- --config scripts/create-video/config-yarare-mario-morton-all.json --still survival --at 5` で目視（2026-12-14）。
- テストは `scripts/create-video/survival.test.js` の「生存時間のエンドカードの飾った見た目」。

## グラフをパーツ作成サイトの描画にする（endcaps.survival.chart）

ユーザーが用意した「クリア実績グラフ ジェネレーター」（Canvas の単体 HTML）を `parts/survival-chart/index.html` に置き、
その `renderFrame` のグラフ部分を `parts/survival-chart/render.js`（SVG を返す）に移した。今後もパーツ作成サイトを足す予定なので、
置き方は `parts/README.md` にまとめた。

- `endcaps.survival.chart.enabled: true` で、ASS はリボンの見出しと時間のプレートだけを描き、グラフ（パネル・目盛り・「生存時間」・
  「挑戦回数」・棒・移動平均・王冠と CLEAR!・降る紙吹雪）は render.js の SVG を 1 フレームずつ重ねる。
- 棒は `delaySec`（0.3）秒後から `animSec`（2.5）秒かけて左から伸び、紙吹雪と王冠の光は 10 秒間動き続ける（サイトと同じ式）。
- 配色は `theme`（cyber / gold / emerald）、位置は `panel`（1920×1080 基準。null なら deluxe は見出しの下 `{110, 430, 1700, 620}`）。
- 光は SVG のフィルタだと librsvg で 1 フレーム約 1 秒（10 秒で 5 分）かかったので、光る物の形だけの SVG を `gblur`（σ7）で
  ぼかして不透明度を 2 倍にし、本体の下に敷く。still は時刻の 1 枚だけ書く。
- ffmpeg に librsvg が無いとき（`-decoders` に無い）は警告して ASS のグラフに戻す。macOS の ffmpeg-full で使えるかは未確認。
