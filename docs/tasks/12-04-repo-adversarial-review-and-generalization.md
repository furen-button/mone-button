# リポジトリ全体の敵対レビューと汎用化の提案

## 目的と範囲

リポジトリ全体を壊す側の視点で読んだ結果と、ほかの演者でも使える形にする（汎用化）ための提案をまとめる。このレビューではコードを変えていない。対象は 2026-12-04 時点の `e14eb4f`（ブランチ `feat/serif-timing`。未コミットの変更は対象外）。

- 「汎用化」は「梢桃音以外の演者のボタンサイト・まとめ動画にも同じ仕組みを使えるようにする」と解釈した。2026-11-10 に furen-button の載せ替えを見積もった経緯があるため。別の意味（例: VTuber 以外の題材、ツールの公開配布）であれば、後半の提案は読み替えが要る。
- クリップ編集モーダル（トリム・切り出し・取り直し）は [11-06-clip-edit-adversarial-review.md](11-06-clip-edit-adversarial-review.md) でレビュー済みなので、修正状況だけを見た。

進め方: Codex（読み取り専用）に独立にレビューさせ、返ってきた 10 件を Claude がコードで読み直した。そこへ Claude が見つけた 7 件（A〜G）を足した。Codex は 10 件を「純粋関数、またはファイル操作・API をメモリ上の代替に差し替えて再現した」と報告している。この文書での確認はコードの読みと、下に書いた計測だけで、Codex の再現は実行し直していない。重大度は付け直している。

現状の計測（2026-12-04）:

| 項目 | 値 |
|---|---|
| `npm test` | 511 件すべて成功 |
| `npm run lint` / `npx tsc -b` | どちらも成功 |
| git 管理の JSON / mp4 | 各 1,478 件、名前の欠落なし |
| `.git` の pack | 405 MiB |
| `dist` | 387MB（`face-focus` 199MB、`videos` 181MB、`data` 5.8MB、JS 2.0MB） |

## 重大度の基準

11-06 のレビューと同じ。

- **High**: 普段の操作や公開サイトの利用で起き、データ・公開物が黙って壊れる、または意図しないものが公開される。
- **Medium**: 起きる条件は狭いが、起きると手で直す必要がある。
- **Low**: 影響が小さいか、起きる条件がごく狭い。

## 指摘一覧

| # | 重大度 | 内容 | 主な場所 | 出所 |
|---|---|---|---|---|
| 1 | High | dev 用の顔素材 197MB が公開サイトに載っている（**サイトは対応済み**） | `public/face-focus/` | Claude |
| 2 | High | 再生成で分割数が減ると、古い固定コメントをアップロードする | `summary.js:407-419` / `youtube-upload/plan.js:118-140` | Codex |
| 3 | Medium | 壊れたクリップ JSON が取り込み・CI・デプロイを素通りし、サイト全体が表示されなくなる | `extract.js:44-105` / `voiceData.ts:91-97` / `deploy-pages.yml` | Codex + Claude |
| 4 | Medium | 同名で再生成すると、古い QC 結果を新しい動画のものとして信用する | `qc/report.js:24-36` / `youtube-upload/plan.js:113-116,143` | Codex |
| 5 | Medium | PNG で保存し直しても古い JPEG のサムネイルをアップロードする | `handlers/thumb.js:97-100` / `plan.js:117` | Codex |
| 6 | Medium | 再ビルドを最後の連結・BGM の途中で止めると、前の完成動画が壊れる | `ffmpeg.js:93,199` / `index.js:120-124` | Codex |
| 7 | Medium | クリップの作業メモ（文字起こしなど）が公開サイトに入っている（**サイトは対応済み**） | `voiceData.ts:83-86` / `public/data/*.json` の `memo` | Claude |
| 8 | Medium | CI が lint・型検査・データを見ていない | `.github/workflows/test.yml` | Claude |
| 9 | Medium | 11-06 の 12 件がすべて未修正 | `plugins/vite-plugin-data-editor.ts` | Codex + Claude |
| 10 | Low | 取り込み JSON の `videoId` で保存先が `public/data` の外へ出る | `extract.js:47,63-64` | Codex |
| 11 | Low | タイトルが `--` で始まると別のオプションとして解釈される | `build-options.js:87-92` / `config.js:353-375` | Codex |
| 12 | Low | 409 で断った切り出し要求が、先に始めたジョブのキーフレームを書き換える | `handlers/crop.js:256-260` | Codex |
| 13 | Low | 同じ動画を 2 つのプロセスから同時に上げると二重送信になる | `youtube-upload/index.js:150` / `api.js:72-86` | Codex |
| 14 | Low | シート生成中に別の要求が draft を書き換えると、設定が混ざる | `lib/scratch.js:15` / `preview.js:612,973` | Codex |
| 15 | Low | Anime4K とアニメ顔 cascade は取得したファイルを照合していない | `enhance.js:13` / `effects.js:10` | Codex + Claude |
| 16 | Low | mp4 を git で持っていて、リポジトリと公開物が育ち続ける | `public/videos/` | Claude |
| 17 | Low | README の先頭が Vite のひな形のまま | `README.md:1-71` | Claude |

未確認: Firebase の Security Rules がリポジトリに無い。`src/lib/playCount.ts:102-105` はクライアントから `stats/totalPlays` と `stats/perClip/<base>` を直接 increment するので、ルールが「+1 だけ許す」形になっていなければ、誰でも任意の値を書ける。ルールの実物を見ていないので指摘には数えていない。

## 詳細

### 1. [High] dev 用の顔素材 197MB が公開サイトに載っている

- 起きること: `public/face-focus/`（透過の顔の切り抜きと緑幕の元フレーム、153 枚・197MB、`index.json` 付き）は `public/` にあるので、`vite build` が `dist/face-focus/` へ丸ごとコピーし、GitHub Pages で `/mone-button/face-focus/...` として誰でも取れる。
- 根拠: 参照しているのは `scripts/dev-server/handlers/thumb.js:203` と `scripts/dev-server/lib/thumbnail-paths.js:81` だけで、どちらも dev サーバがファイルパスで読む。`src/` から URL で読んでいる箇所は無い（`src/thumb/render.ts:161` はコメント）。サムネイル（thumb.html）は本番ビルドに入れていない。
- 影響: 配信から切り出した演者の画像素材を、意図せず再配布している。公開物の半分（199MB / 387MB）がこれで、Pages の上限 1GB に近づく。
- 直し方: `public/` の外（例 `assets/thumbnail-faces/`）へ移し、ハンドラの 2 か所のパスを変える。意図して公開しているなら、この指摘は取り下げてよい（その場合もタスク文書に理由を残す）。
- **対応（2026-12-04、ユーザーの判断で公開から外す）**: `assets/face-focus/` へ移した。置き場所は `thumbnail-paths.js` の `thumbnailDirs().faces` の 1 か所にまとめ、`handlers/thumb.js` と `thumbnailAsset` はそれを使う。サムネイルの保存データとテンプレートは `face:<kind>/<file>` の参照名で持っているので、移しても壊れない。サムネイル画面の素材一覧が 94 枚とも読めることを確かめた。
- **残っていること**: GitHub のリポジトリ（`furen-button/mone-button`）が公開されているので、画像はリポジトリと過去のコミットからは見えたままになる。Pages の公開物から消えるのは、main へマージしてデプロイしたとき。

### 2. [High] 再生成で分割数が減ると、古い固定コメントをアップロードする

- 起きること: クリップ一覧が 5,000 文字を超えて `.comment-1.txt` `.comment-2.txt` に分かれた動画を、クリップを減らして同じ名前で作り直す。新しい一覧は 1 個に収まり `.comment.txt` に書かれるが、古い `.comment-N.txt` は残る。アップロードは `comment-1.txt` があればそちらを使うので、古いセリフ・古い時刻・古い出典が固定コメントとして投稿される。3 分割が 2 分割に減った場合も、古い 3 個目が末尾に付く。
- 根拠: `writeSummary` は書くだけで、もう一方の形式や余った番号を消さない（`summary.js:407-419`）。`loadPlan` は `comment-1.txt` を先に探し、同じ接頭辞の番号をすべて読む（`plan.js:118-140`）。
- 起きやすさ: 名場面集のような長い動画で、クリップを差し替えて作り直すときに起きる。エラーも警告も出ない。
- 直し方: `writeSummary` の先頭で、その動画の `.comment.txt` と `.comment-*.txt` を消してから書く。あわせて `meta.json` に使ったコメントのファイル名を書き、アップロードはそれだけを読む。

### 3. [Medium] 壊れたクリップ JSON が素通りし、サイト全体が表示されなくなる

- 起きること: `raw/` に必須項目の欠けた JSON（極端には `{}`）があると、`npm run extract` は「生成 1 件」と出して `public/data/-unknown-id-000000-000000.json` を作る。構文エラーの JSON はログを出すだけで、終了コードは 0 のまま。サイトは全 JSON を起動時に読み、`serif` が無いと `normalizeSerifForDisplay` の `.replace` で例外になる（`voiceData.ts:91-97,107-120`）。モジュールの読み込みで落ちるので、1 件のせいで全ページが白くなる。
- すり抜ける理由: `tsc` は `import.meta.glob` で読む JSON の中身を検査しない。`npm test` に `public/data` 全件の形を確かめるテストは無い（ASS golden は createVideo が読める範囲だけを見る）。`deploy-pages.yml` は `npm run build` だけで、テストを回さない。
- 起きやすさ: youtube-clip-tool の出力形式が変わったとき、手で `public/data` を直して項目を消したとき。
- 直し方: クリップ JSON の検証関数を 1 つ作り（必須項目・型・有限の数・`startTime < endTime`・ファイル名との一致）、`extract.js`、dev サーバの保存、`npm test`（`public/data` 全件）で共有する。`extract.js` は失敗が 1 件でもあれば終了コード 1 にする。汎用化の土台にもなる（後述の段階 0）。

### 4. [Medium] 同名で再生成すると、古い QC 結果を信用する

- 起きること: `--qc` 付きで作って QC が通った動画を、`--qc` なしで同じ名前に作り直す。`render.json` は毎回書き直されるが、`qc.json` は古いまま残る。アップロードの事前検査は「manifest の SHA-256 が mp4 と一致するか」だけを見て、隣の `qc.json` を信用する。
- 根拠: `qc.json` には検査した mp4 のハッシュが無い（`qc/report.js:27-34`）。`plan.js:113-116,143` は `manifest.videoSha256 === sha256` で `qcTrusted` を立てる。
- 直し方: `qc.json` に検査した mp4 の SHA-256 を入れ、アップロードで照合する。createVideo は `--qc` なしのとき古い `qc.json` / `qc.md` を消す。

### 5. [Medium] PNG で保存し直しても古い JPEG をアップロードする

- 起きること: サムネイルを JPEG で保存 → 編集して PNG で保存 → アップロード。保存は成功するが、アップロードは `thumbnail.jpg` を先に探すので古い JPEG を使う。
- 根拠: 保存は指定した形式のファイルだけを書く（`thumb.js:97-100`）。`plan.js:117` は `['thumbnail.jpg', 'thumbnail.png']` の順に探す。
- 補足: 付随ファイルは「mp4 の隣 → output → output/0_reviewed」の順に探す（`thumbnail-paths.js:59-66`）。`0_reviewed` へ移した動画の付随ファイルが足りないと、`output/` に残った同名の古いファイルを拾う。指摘 2・4 と同じ「古い付随ファイルが残る」問題の別の入口になる。
- 直し方: 保存に成功したらもう一方の形式を消す。付随ファイルは mp4 の隣だけを見る形に寄せるか、`meta.json` に一覧とハッシュを持つ。

### 6. [Medium] 再ビルドを止めると、前の完成動画が壊れる

- 起きること: 連結と BGM のミックスは完成先のパスへ `ffmpeg -y` で直接書く。同じ出力名で作り直している最中に、最後の段でキャンセルや失敗が起きると、前の完成動画は上書きされて途中までのファイルが残る。`render.json` は古いままなので、次の QC は `manifest_stale` で気づけるが、動画は戻らない。
- 根拠: `ffmpeg.js:93,199`、`index.js:120-124`。失敗時は作業ディレクトリを消すだけ（`index.js:178-183`）。
- 確認の範囲: コードの読みだけ。実際のエンコードを中断しての確認はしていない。
- 直し方: 同じディレクトリの一時ファイルへ書き、成功してから rename する。

### 7. [Medium] クリップの作業メモが公開サイトに入っている

- 起きること: `public/data/*.json` は `import.meta.glob` で JS に丸ごと入り、さらに `dist/data/` にも置かれる。`memo` は画面に出していないが、公開されている。
- 計測: 1,478 件のうち 1,315 件に `memo` があり、合計 約 17.6 万文字。中身は Whisper の文字起こしや AI の修正メモ（「文字起こし:」が JS に 624 回）。`review`・`serifTiming`（108 件）・`effects` も同じく公開されている。
- 影響: 秘密ではないが、作業用の下書きを公開している。JS は 2.0MB の 1 ファイルで、初回の読み込みも重くなっている。今後 `autoEdit` の差分や運用メモを書くほど増える。
- 直し方: サイト用には必要な項目だけを抜いた 1 本の JSON をビルド時に作る（`serif` / `ruby` / `categories` / `clipUrl` / `trimming` の範囲 / 配信の題名・日付・URL）。編集用の元 JSON は `public/` の外へ出す。配信ごとの重複（題名・サムネイル URL・投稿者）もここでまとめられる。
- **対応（2026-12-04、ユーザーの判断で公開から外す）**: 上の作り直しは大きいので、まずは build のときだけ項目を落とす形にした。`plugins/vite-plugin-public-data.ts`（`apply: 'build'`）が、バンドルに入る JSON を `load` で差し替え、`dist/data` に写ったファイルを `closeBundle` で書き換える。落とすのは `memo` と `autoEdit`（`scripts/public-data.js` の `PRIVATE_CLIP_FIELDS`）。`autoEdit` は依頼には無かったが、AI のメモ・文字起こしを持つ memo と同じ種類の項目なので含めた（今は 0 件）。`liveChat`（チャットの本文と時刻だけで投稿者は無い）・`review`・`serifTiming`・`effects` は残した。dev サーバと `public/data` の元ファイルは変えない。
- **確かめたこと**: 本番ビルドで、JS の `memo:` と「文字起こし」は 0 件、`dist/data` の 1,478 件にも `memo` は無い。`serif` と `liveChat` は残る。JS は 2.09MB → 1.68MB、公開物は 387MB → 224MB（顔素材の移動を含む）。ビルドしたサイトを `vite preview` で開き、一覧が表示されてコンソールのエラーが 0 件であることを見た。テストは `scripts/public-data.test.js`（プラグインのフックも Node の型除去で直接呼んで確かめる）。
- **残っていること**: 指摘 1 と同じく、リポジトリが公開されているので `public/data` の memo は GitHub からは見える。

### 8. [Medium] CI が lint・型検査・データを見ていない

- `test.yml` は `check:i18n` と `npm test` だけを回す。コメントには「lint は `ToastLayer.tsx` の既存エラーで赤になるため回さない」とあるが、いまは `npm run lint` が通る。コメントが古い。
- `tsc -b` は `npm run build` の中でしか走らず、build は main への push（デプロイ）でしか走らない。型エラーはマージ後のデプロイ失敗で初めて分かる。
- デプロイはテストを待たない。指摘 3 のような壊れたデータがそのまま公開される。
- 直し方: `test.yml` に `npm run lint` と `npm run build` を足す。`deploy-pages.yml` の build の前に `npm test` を入れる。

### 9. [Medium] 11-06 の 12 件がすべて未修正

- 11-06 以降に `plugins/vite-plugin-data-editor.ts` と `scripts/dev-server/lib/trim.js` へ入った変更は、AI 修正の印（`311298b`）と serifTiming の時刻ずらし（`137a2da`）だけ。JSON の書き込みは今も `fs.writeFileSync` の上書きで（304・371・469・537 行）、クリップ単位のロックは無く、排他は `pendingExtends` だけ。
- 11-06 の #1（波形トリム中に保存すると入力が消える）は High のまま残っている。`clip-auto-trim` スキルで API 経由の書き換えが増えた分、並行して触る場面は当時より多い。

### 10〜17（Low）

- **10**: `extract.js` はファイル名に `videoId` をそのまま使う。`"../../../escaped"` なら `public/` の下に JSON を作る。入力は自分のツールの出力なので、起きるのは壊れた JSON を取り込んだときだけ。指摘 3 の検証で `videoId` を `^[\w-]{11}$` に絞れば直る。
- **11**: `buildArgv` は `--title <文字列>` の 2 引数で渡す。`parseArgs` は次の引数が `--` で始まると値とみなさないので、`titleText: "--out=public/videos/x.mp4"` が出力先の指定になり、`out` の検査（`output/` 直下の basename）を通らずに書ける。ローカルの API を直接叩いた場合に限る。画面からでも、`--` で始まるタイトルは黙って無視される。`--title=<文字列>` の 1 引数で渡せば直る。
- **12**: `startExport` はキーフレームの JSON を書いてから `manager.start` を呼ぶ。名前は秒単位の時刻なので、同じ秒に 2 回要求すると、409 で断られた側が先行ジョブのファイルを上書きする。ジョブを確保してから書く。
- **13**: アップロードの記録は読んでから送るまでの間に排他が無い。2 つの端末から同じ動画を同時に流すと 2 本上がる。動画ごとのロックファイルを `wx` で作る。
- **14**: draft はプリセット名ごとに 1 ファイル。シートの各セルは設定を読み直すので、途中で別の要求が draft を書き換えると前半と後半で設定が変わる。内容のハッシュを名前に入れる。
- **15**: Real-ESRGAN は SHA-256 を照合しているが、Anime4K の zip（`enhance.js:13`、リリースのタグ固定）と cascade の xml（`effects.js:10`、`master` ブランチ）は照合していない。cascade は内容が変わりうる URL なので、コミットのハッシュで固定してハッシュを照合する。
- **16**: mp4 1,478 本（178MB）を git で持つ。トリム・音量の作り直しのたびに新しい blob が増え、pack は 405 MiB。Pages の公開物は 1GB、リポジトリは 1GB が目安なので、指摘 1 を直しても、クリップが今の 2 倍になる頃に詰まる。mp4 を別の置き場（リリースのアセット、オブジェクトストレージ、Git LFS）へ出す案を、汎用化の段階 5 で扱う。
- **17**: `README.md` の 1〜71 行は Vite のひな形の英文で、プロジェクトの説明が無い。取り込み・dev 専用の画面・アップロードは CLAUDE.md にしか書かれていない。

### 見たが問題なしと判断した点

- dev API の DNS リバインディング。プラグイン側は Host を許可リストで見ていないが、Vite 8 は `configureServer` より前に Host の検査を入れる（`node_modules/vite/dist/node/chunks/node.js:25058` が 25064 より前）。`server.allowedHosts` を `true` にしない限り届かない。
- loopback・Origin・`Sec-Fetch-Site` の検査、プリセット名・クリップ名の許可パターン、プロトタイプ汚染のキー検査（`guards.js`）。
- 以下は Codex の確認による: ファイル配信のシンボリックリンク検査、アップロードの上限、OAuth の state・PKCE・チャンネル照合、`privacyStatus: private` の固定、GA の同意前の非送信。
- dev 専用の画面（editor / crop / thumb / battle）は build の入力に無く、`dist` に入っていない。

## 汎用化の提案

### いまの固有部分の棚卸し

演者に固有の記述は、コード本体では少ない。多いのは重複したプリセットとテストの固定データ。

| 種類 | 場所 | 量 |
|---|---|---|
| サイト名・チャンネル | `public/i18n/{ja,en}.json`（各 4 行）、`src/components/AppGuide.tsx:9,17`（チャンネル URL を直書き）、`index.html` / `battle.html` の `<title>` | 少 |
| 公開パス `/mone-button/` | `vite.config.ts:15`、`package.json` の 3 スクリプト、`scripts/ui/shots.mjs:22-24,210` | 8 か所 |
| localStorage のキー | `voiceData.ts:163`、`useLocaleController.ts:4`、`analytics.ts:3`、`BattleApp.tsx:8,23,49` | 6 か所 |
| 概要欄の固定の見出し | `scripts/create-video/summary.js:239,242`（「もねボタン」「梢桃音さん 公式チャンネル」） | 2 行 |
| カテゴリ名の決め打ち | `useCategoryFilter.ts:6`（初期の非選択）、`src/battle/game.js:26` | 2 か所 |
| サムネイル画面の文言 | `src/thumb/` の 4 ファイル（「もね」「もねのサムネイル」など） | 5 行 |
| プリセット | `scripts/create-video/config*.json` 21 本。それぞれ `summary.intro` と `tags` に演者名・所属を持つ | 21 本 × 3 行 |
| データの場所 | `public/data` / `public/videos` の直書きが `scripts/`・`plugins/`・`.claude/` の 24 ファイル・49 か所 | 多 |
| 取り込み元 | `scripts/sync.js:13`（隣の `youtube-clip-tool`。「単独 VTuber 運用」が前提で、ファイル名が衝突したら先勝ち） | 1 か所 |
| 素材 | `public/face-focus/mone*`、`assets/create-video/`（git 管理外） | — |
| フォントと実行環境 | Hiragino Sans（macOS）。全角 1 字の幅 0.66 は Hiragino の実測値で、`ass.js:9` と `card.js:294` の定数。ffmpeg-full の Homebrew パス、Real-ESRGAN は macOS 版だけ自動取得 | — |
| 見た目の前提 | Shorts の `reframe.pick: right` と `x: 0.92`（演者が右にいる配信画面）。プリセットの値なので、演者ごとに変えられる | — |
| テストの固定データ | `ass-golden.json` / `wrap-golden.json`（実データのハッシュと本文）、`summary.test.js` など | 多 |

もう 1 つの問題は、プリセットが丸ごとのコピーであること。`config-kirinuki.json` から作った 5 本（samurai / igiari / gahaha / hentai / shikarubeki）は 181〜198 行のうち 16〜33 行しか違わない。設定に `extends` は無い。見た目を 1 か所直すと 21 本を直すことになり、演者が増えると本数がそのまま倍になる。

### 3 つの進め方

| 案 | 内容 | 良い点 | 悪い点 |
|---|---|---|---|
| A. フォークして置換 | リポジトリを複製し、名前とデータを差し替える | すぐできる。今のリポジトリを触らない | 修正を 2 か所へ入れ続ける。動画生成（約 100 ファイル）が別々に育つ |
| B. プロファイル化（推奨） | 1 リポジトリのまま、演者に固有の値を 1 つの設定ファイルへ集め、プリセットを継承にする | 今の運用を変えずに進められる。フォークしても差分が設定とデータだけになる | 2 人目のデータは別リポジトリに置くことになる（下の理由） |
| C. ツールとデータの分離 | 動画生成・dev サーバ・QC・アップロードを共通のパッケージにし、演者ごとのリポジトリはデータ・プロファイル・プリセットだけを持つ | 修正が 1 か所で済む。ツールだけを公開できる | 工数が大きい。2 人目が決まる前にやると、分け目を誤りやすい |

**B を先に進め、2 人目（furen-button の載せ替えなど）が決まった時点で C に進む** ことを勧める。B の作業は C の前半とそのまま重なるので、無駄にならない。

1 つのリポジトリに複数の演者を入れる形（`talents/<名前>/`）は勧めない。公開 URL、Firebase のプロジェクト、YouTube の認証情報とチャンネル、mp4 の容量（指摘 16）がどれも演者単位で、同居させる利点が小さい。

### B の段階

各段階は単独でマージでき、今の動作を変えない。工数は Claude の見積もりで、実測ではない（1 人日 = 実作業 6 時間程度、実装は Claude / Codex 主体。11-10 の見積もりでは汎用化を +3〜5 人日としていた）。

| 段階 | 内容 | 確かめ方 | 工数 |
|---|---|---|---|
| 0 | **クリップ JSON の検証を 1 か所にする**（指摘 3）。スキーマ（JSON Schema）と検証関数を作り、extract・dev の保存・`npm test` で共有する。CI に lint と build を足す（指摘 8） | 今の 1,478 件が全部通る。`{}` を置くと extract が終了コード 1 | 0.5〜1 |
| 1 | **プロファイルを作る**。ルートに `project.config.json` を置き、サイト名（ja / en）、演者名、所属、チャンネル URL、公開パス、localStorage の接頭辞、初期に外すカテゴリ、概要欄の見出しを入れる。`vite.config.ts`（`base` と `define`）、i18n（`{siteName}` の差し込み）、`AppGuide`、`summary.js`、サムネイル画面、`shots.mjs` がそこから読む | 画面は `npm run shots` で前後を比べる。概要欄は `summary.test.js`。localStorage の接頭辞は `mone-button` のままにして、既存の利用者の設定（音量・言語・同意）を消さない | 1 |
| 2 | **プリセットに継承を入れる**。`"extends": "config-kirinuki.json"` を `loadConfig` の deepMerge の前段に足し、演者に固有の `summary.intro` / `tags` はプロファイルから既定値として入れる。21 本を親と差分に書き直す | `npm run golden:ass` の出力が 1 バイトも変わらないこと。設定エディタは「明示 / 継承」の区別をすでに持つので、継承元にプリセットを足す。保存の `raw ∪ dirty` は変えない | 1.5〜2 |
| 3 | **データの場所を 1 か所で決める**。`scripts/lib/project-paths.js` に `dataDir` / `videosDir` / `cacheDir` / `outputDir` / `trashDir` を集め、24 ファイルの直書きを置き換える。環境変数かプロファイルで上書きできるようにする | 既存のテスト。テストが一時ディレクトリを使いやすくなり、実データを読んでいるテストを減らせる | 1 |
| 4 | **公開物と編集用を分ける**（指摘 1・7）。`face-focus` を `public/` の外へ出す（12-04 に対応済み）。サイト用のデータはビルド時に必要な項目だけを抜いて作る（12-04 は memo・autoEdit を落とすところまで） | `dist` の大きさ（387MB → 224MB を確認済み）。サイトの表示は `shots` | 0.5 |
| 5 | **mp4 の置き場を決める**（指摘 16）。git のまま / Git LFS / 外部ストレージのどれにするかは運用の判断で、コードは「mp4 の基底 URL」をプロファイルから読むだけにしておく | — | 判断しだい |

合計は段階 0〜4 で 5〜6 人日。

### C に進むとき

- 分け目: `scripts/create-video/`・`scripts/dev-server/`・`scripts/youtube-upload/`・`plugins/`・`src/`（サイトと dev の画面）を共通側に、`public/data`・mp4・`project.config.json`・プリセット・`thumbnail-templates`・`.claude/skills` の演者固有の部分を演者側にする。
- 先に決めること:
  - テストの固定データ。`ass-golden.json` は実データ 1,478 件のハッシュなので、共通側には持てない。共通側は小さな固定のクリップ集で golden を作り、演者側は自分のデータで回す。`wrap-golden.json`（再生成禁止）は入力が実データ由来なので、そのまま共通側の固定データにできるかを確かめる。
  - フォント。幅の比 0.66 を定数ではなくフォントごとの表にする（Hiragino 以外・macOS 以外で動かす場合）。
  - 取り込み。`sync.js` は投稿者（`uploader`）を見ていない。複数の演者を扱うなら、プロファイルのチャンネルと照合して他人のクリップを混ぜない。
- 汎用化しないもの: カテゴリ名（データ）、カテゴリごとのプリセット（内容）、音MAD（`scripts/otomad/`）、あいさつバトル（カテゴリ「あいさつ」が前提。プロファイルで有効・無効を切り替えるだけにする）。

## 進める順番の案

1. 指摘 1（顔素材の公開）と指摘 2（古い固定コメント）。どちらも小さく直せて、公開物に影響している。
2. 段階 0（検証と CI）。指摘 3・8・10 がまとめて直る。
3. 指摘 4・5・6（古い付随ファイルと上書き）。「同じ名前で作り直す」ときの問題として 1 つにまとめられる。
4. 11-06 の #1〜#4（指摘 9）。
5. 汎用化の段階 1 以降。

## 決めてほしいこと

- 「汎用化」の解釈はこれで合っているか（ほかの演者でも使えるようにする）。2 人目の予定があるか。
- ~~`public/face-focus` を公開しているのは意図か。~~ ~~`memo` を公開サイトから外してよいか。~~ 2026-12-04 にどちらも外してよいと決まり、サイトからは外した（指摘 1・7）。
- 公開している GitHub のリポジトリからも外すか。外す場合、顔素材は git 管理から外してローカルにだけ置き、memo は `public/data` とは別の git 管理外の置き場所へ分ける。過去のコミットからも消すには履歴の書き換えが要る。
- mp4 を git で持ち続けるか。
- Firebase の Security Rules をリポジトリに置くか（置けばレビューできる）。
