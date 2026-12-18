# 朗読・台本読み上げの動画（reading-video）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

配信で台本や物語を読み上げた所を、外郎売まとめ（FqXl6EicxFA）と同じレイアウトの横動画にする。左に立ち絵の切り出し、右に紫の見出しと紺の市松の上の縦書きの台本（ルビ無し）で、読んでいる所に合わせて列が右へ流れる。最初のプロジェクトは安価ボイスの「路上焼肉」（Xi228lNS0gU、`scripts/reading-video/projects/anka-rojo-yakiniku.json`）。手順は `.claude/skills/reading-video`。

```
npm run readingVideo -- --project anka-rojo-yakiniku [--from <秒>] [--limit <秒>] [--out <mp4>] [--title <text>] [--meta-only]
npm run upload -- --video output/reading/<name>.mp4
```

- 設定は `scripts/reading-video/projects/<name>.json`（元動画と範囲、立ち絵の切り出し `avatar`、題名・日付、`columns` = `[読み始めの秒, 本文, "note"=ト書き]`）。時刻は元動画の秒。本文は 1 列 16 字、ト書きは 22 字まで（テストで確かめる）。数字は全角で書く（縦書きで横に寝るため）。
- 縦書きは headless Chrome で描く。台本の全列を並べた透過 PNG とパネルの背景を 1 回だけ描き、ffmpeg の `crop` の x を時刻の式で動かして流す。Chrome は `CHROME_BIN`、無ければ Linux / macOS / WSL から見た Windows の `chrome.exe`（パスは `wslpath -w` で渡す）。
- フォントは `assets/create-video/fonts/ShipporiMinchoB1-{ExtraBold,Bold}.ttf`（gitignore 済み。github.com/google/fonts の `ofl/shipporiminchob1` から各自で取る）。
- mp4 の隣に `npm run upload` が読む `.youtube.txt`・`.meta.json`・`.render.json`（version 2、mp4 の SHA-256）も書く。タイトル・導入文・タグはプロジェクトの `upload`、出典は `source`。`--meta-only` は動画を作らずにこれだけ書き直す。QC は対象外なので upload は警告だけ出す。
- 場面ごとの演出はプロジェクトの `scenes`（元動画の秒。パネルの色 `palette`・彩度 `saturation`・止め絵 `freeze`・重ねる光や枯れ葉・ト書きの帯・暗転して中央に文字と砂嵐 `blackout`・台本が光の粒になって消える `erase`・白地の結び `ending`・効果音 `sounds`）。`"dark"` の列は右の台本に出さず、暗転の中だけで出す（`"off"` の列は台本にも暗転にも出さない。結びで別に出す列用）。`scenes.scriptBreaks`（元動画の秒）で台本を場面ごとに分け、切れ目の前後の列が同時に見えないようパネルの幅ぶん空けて、その時刻に一気に送る（暗転の中に置く）。重ねる演出は canvas を Chrome で 4x4 コマずつ描き（全編約 490 枚・6 並列）、ffv1 の透過動画にまとめてから重ねる（PNG のまま重ねると極端に遅い）。他の動画でも使える演出（`lens-flare`・`sparkle`・`falling-leaves`・`bokeh`・`typewriter-title`・`glitch-text`）は `parts/<名前>/draw.js` の Canvas パーツ（見本サイト `index.html` 付き。置き方は `parts/README.md`）にあり、朗読動画だけの演出は `fx-page.js` に残す。Chrome での描画と中間動画は `scripts/lib/chrome-render.js`（`renderFrameSheets`）、折れ線の式は `scripts/lib/ffmpeg-expr.js`（`kfExpr`）で、他のツールからも使える。描いたコマは `cache/reading-video/<project>/fx-<hash>/` で使い回す。効果音は `assets/create-video/se/`（gitignore 済み）。
- 列の秒は Whisper の `--word_timestamps True` で決める。長い音声だと途中が丸ごと抜けることがあるので、抜けた所は切り出して取り直す。
- テストは `scripts/reading-video/reading-video.test.js`（`npm test` に含まれる）。

詳細・判断は docs/tasks/12-15-reading-video.md を参照。
