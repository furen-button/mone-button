---
name: reading-video
description: 梢桃音さんが配信で台本・物語・安価ボイスなどを読み上げた所を、外郎売まとめ（FqXl6EicxFA）と同じレイアウト（左に立ち絵、右に紫の見出しと縦書きの台本が読む所に合わせて流れる）の横動画にし、場面ごとの演出（光・暗転・砂嵐・記憶が消えるような結びなど）と効果音を付ける。「この配信の○○の読み上げを動画にして」「外郎売みたいなレイアウトで」「朗読の動画」「台本を縦書きで流す動画」「reading-video」などと言われたら使う。もねボタンのクリップを並べるまとめ動画（createVideo・category-video）、1 ネタの縦 Shorts（gag-short）、やられ集（yarare）には使わない。
---

# 朗読・台本読み上げの動画（reading-video）

実装は `scripts/reading-video/`（index = レイアウト・合成、fx = 演出の設定と Chrome での描画、fx-page = ブラウザ側の canvas）、設定は `scripts/reading-video/projects/<name>.json`。
最初のプロジェクト `anka-rojo-yakiniku.json`（安価ボイス「路上焼肉」、Xi228lNS0gU）が見本。判断の理由・数値の根拠は `docs/tasks/12-15-reading-video.md`。

アップロード（`npm run upload`）とコミットは、ユーザーがはっきり頼んだときだけ行う。

## 0. 最初に確認すること

- 元動画（手元の mp4 か URL）と、読み上げのだいたいの開始時刻
- 読み上げているのはどの文か（配信画面の台本か、チャットか、手元の原稿か）。anka は「左の台本」（ユーザー指定）
- 題名（anka は「【安価】名無したぬきと蘭阜の梢」をユーザーが指定）。台本の固有名詞は字を読み違えやすい（「蘭阜」を「蘭皐」と読んでいた）ので、題名に入る語はユーザーに確かめる
- ルビは付けない（ユーザー指定）

## 1. 元動画と台本の文字

- 1080p の mp4 を `cache/<名前>.mp4` に置く。フォント `assets/create-video/fonts/ShipporiMinchoB1-{ExtraBold,Bold}.ttf`（gitignore 済み）が無ければ github.com/google/fonts の `ofl/shipporiminchob1` から取る
- 台本が配信画面に出ているなら、コマを抜いて読み取る。オーバーレイで切れた所は切り出して拡大して確かめる。表記は台本のまま（誤字も直さない）
- 本人のアドリブ（口で鳴らした SE など）は文字にせず、対応するト書き（`"note"`）をその時刻に出す
- 1 列は本文 16 字・ト書き 22 字まで（テストで落ちる）。数字は全角で書く（縦書きで横に寝るため）

## 2. 列の時刻を決める

- 読み上げ部分を切り出して `whisper --model turbo --language ja --word_timestamps True --output_format json`（台本の一部を `--initial_prompt` に入れると精度が上がる）。語の時刻から各列の読み始めの秒を決める
- 長い音声だと途中が丸ごと抜けることがある。抜けた所だけ切り出して取り直す
- `source.start` / `end` は読み上げの前後。終わりは次の雑談（「いい話だー！」など）の手前で切る
- `avatar` は元動画の画素での立ち絵の矩形（横 1080 に拡大して左に置く）

## 3. 演出（scenes）を考えて提案する

台本の流れ（明るい → 不穏 → 切ない → 暗転 → 結び など）に合わせて温度を変える案を、場面ごとの表にしてユーザーに出し、要る素材（効果音）を伝える。効果音はユーザーが `assets/create-video/se/` に置く（gitignore 済み）。使える項目は見本の JSON と docs の表のとおり:

- `palette`（パネルの色: warm / dust / sepia / dusk / night）、`saturation`（画面全体の彩度の折れ線）、`freeze`（立ち絵の止め絵）
- `intro`（黒地に 1 字ずつ打つ題）、`washes`（leak / vignette / solid / dusk）、`sparkles`（`char` で列の何字目か）、`flares`（赤いレンズフレア、`x`/`y` で光源）、`captions`（ト書きを下の帯に大きく）、`leaves`、`heartbeat`、`bokeh`
- `blackout`（全画面暗転。`"dark"` の列を中央に 1 行ずつ、`glitch`・`bursts`・`crumble` = 欠ける、`noise` = 砂嵐の折れ線）
- `erase`（台本が光の粒になって消える）、`ending`（白地の結びと題名、`epilogue` 秒の余韻）
- `scriptBreaks`（元動画の秒）: 台本を場面で分け、その画面で読む所だけを出す（ユーザー指定）。切れ目は暗転の中に置く。結びで別に出す列は `"off"`
- `sounds`: `gain` は dB・`[[秒, dB]]` の折れ線・`"noise"`（砂嵐と同じ濃さ）。`loop`・`fadeIn`/`fadeOut`

これまでのユーザーの判断: 環境音はごく小さく（-9 dB）、記憶を消す所は「過去を思い出す」の SE、たぬき（登場する相手）の絵は出さない、レンズフレアは短く（1.6 秒）・左上・横の筋なし、欠け終わったら暗転を明けて通常の画面に戻す。重い演出（映像を歪ませる陽炎など）は省いてよい。

## 4. 描いて確かめる

```sh
npm run readingVideo -- --project <name> --from <動画内の秒> --limit <秒> --out cache/reading-video/t1.mp4   # 一部だけ
npm run readingVideo -- --project <name>                                                                    # 全編
```

- 演出を直すたびに、その場面だけ数秒を書き出し、コマを `xstack` で並べて見る。試しの mp4 は確かめたら消す
- 全編は演出のコマ（Chrome で 4x4 ずつ、約 490 枚）を描き直すと 15〜20 分、キャッシュが効けば約 10 分。バックグラウンドで走らせ、完了の通知を待つ（`pgrep -f reading-video` で待つと待つループ自身に当たって終わらない）
- 時刻を決めるときは Whisper の語の時刻で「その語を言った瞬間」を測る（きらめき・フレアなど）
- 音は全体 -16 LUFS 前後。Claude は音を聞けないので、効果音の釣り合いはユーザーに聞いてもらう
- `npm test`（`scripts/reading-video/reading-video.test.js`）

## 5. アップロード（頼まれたときだけ）

```sh
npm run upload -- --video output/reading/<name>.mp4 --dry-run
npm run upload -- --video output/reading/<name>.mp4
```

- 付随ファイルは readingVideo が書く（`--meta-only` でこれだけ書き直す）。タイトル・導入文・タグはプロジェクトの `upload`
- アップロードが成功したら、続けて `publish-checklist` スキルで公開前チェックリスト（文字・顔の大きさ、効果音のバランスなど）を作ってユーザーに見せる
- 「対応する QC が無い」の警告は想定どおり。送るのは非公開
- 作り直した版は `output` のファイル名を変えて（`-v2` など）新しい動画として送る。古い版を消すかはユーザーが Studio で決める
- 元配信がメン限や配信中のときは、出典の時刻と公開範囲を公開前に確かめるよう伝える
