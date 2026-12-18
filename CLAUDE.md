# CLAUDE.md

## プロジェクト概要
「もねボタン」は、にじさんじ所属の VTuber「梢桃音」のボイスをボタンクリックで再生できる Web アプリケーション。

## テクニカルスタック
- **フレームワーク**: Vite + React + TypeScript
- **動画再生**: HTML5 Video API
- **データ管理**: JSON API 層
- **ファイル管理**: local file system

## プロジェクト構造
```
mone-button/
├── public/              # 静的リソース
│   ├── i18n/            # ロケールファイル
│   ├── videos/          # 動画ファイル
│   └── data/            # JSON 加工データ
├── src/
│   ├── App.tsx         # 状態管理と画面全体の組み立て
│   ├── i18n.ts         # ロケール管理と翻訳ヘルパー
│   ├── voiceData.ts    # ボイスデータ型とデータ読み込み
│   ├── components/     # UI コンポーネント群
│   │   ├── CategoryToolbar.tsx
│   │   ├── InfoModal.tsx
│   │   ├── PlaybackControls.tsx
│   │   ├── SortToolbar.tsx
│   │   ├── VideoStage.tsx
│   │   ├── VoiceList.tsx
│   │   └── VolumeDock.tsx
│   └── App.css         # 画面全体のスタイル
├── docs/               # ドキュメント
└── raw/                # 元データ
```

## コーディングルール

### TypeScript
- strict モード
- interface VoiceData を明示定義

### React Hook
- useMemo でデータ計算
- useCallback でイベント
- UI は責務ごとにコンポーネントへ分割する
- データ定義と読み込みは `src/voiceData.ts` にまとめる

### i18n
- UI 文言は `src/i18n.ts` の `t()` 経由で参照する
- 文字列の正本は `public/i18n/ja.json` と `public/i18n/en.json` に置く
- ハードコードされた UI ラベル、見出し、空状態文言は直接書かず翻訳キーに置き換える
- `URL`、`console.log`、変数名、HTML 属性値、データ値は翻訳対象にしない
- 新しい文言を追加したら、`ja.json` と `en.json` のキー構造を揃える

### ファイル命名
- コンポーネント：PascalCase
- 関数：camelCase

## データ取り込み（youtube-clip-tool 連携）

クリップは隣接プロジェクト `youtube-clip-tool` で作成し、`npm run import` で取り込む。

```
npm run import   # sync → extract → download を一括実行
```

- `npm run sync` … `youtube-clip-tool/output/json` を再帰探索し、未取込の JSON を `raw/` へコピー（既存はスキップ）。同期元は環境変数 `CLIP_TOOL_OUTPUT` で上書き可。
- `npm run extract` … `raw/*.json` を整形し `public/data/<YYYY-MM-DD>-<videoId>-<start>-<end>.json` を生成。**既存ファイルはスキップ**（`public/data` で手入力した serif/ruby/categories を保護）。
- `npm run download` … `public/data/*.json` を元に yt-dlp で区間DL＋200p/crf28圧縮し `public/videos/*.mp4` を生成（既存mp4はスキップ。要 yt-dlp / ffmpeg-normalize）。 yt-dlp が使う ffmpeg には再接続と 20 秒の読み取りタイムアウトを渡す（googlevideo が無応答だと素の ffmpeg は永久に固まり、途中で切断されると映像だけ短いファイルを成功扱いで残すため。5 秒だと遅いサーバの初回応答に間に合わない）。DL 直後に ffprobe で映像尺をトリム尺と比べ、250ms 超短い・読めない・yt-dlp の異常終了・15 分超（SIGINT で中断。yt-dlp が ffmpeg に q を送って止める）のときは `_temp.mp4` と `.part` を消して 1 回だけ再 DL する。それでも失敗したクリップはスキップして末尾に一覧を出し、終了コード 1 にする。テストは `scripts/download.test.js`。

注意:
- serif / ruby / categories の入力は **youtube-clip-tool 側で行う**（取込後に上書きされない）。既存クリップの内容を直したい場合は `public/data` を直接編集するか、当該ファイルを削除して再取込する。
- dev サイトのクリップ編集モーダルの「🎤 文字起こし」は、ローカルの `whisper-cli` と Whisper モデルで現在の mp4 全体を文字起こしする。`WHISPER_CLI` / `WHISPER_MODEL_PATH` / `WHISPER_LANGUAGE` は `.env`・`.env.local` またはプロセス環境変数で設定できる（プロセス環境変数を優先）。`WHISPER_MODEL_PATH`（モデルの絶対パス）は必須で既定値は無く、マシン固有の値なので git 管理外の `.env.local` に書く。ruby は kuromoji で生成し（半角カナは NFKC で全角に揃えてからひらがなにする）、手修正後は「serif から読みを作る」で再生成できる。結果は入力欄に入り、**「保存」を押すまで JSON に書き込まない**。設定エディタ `editor.html` は対象外。
- dev サイトのクリップ編集モーダルの「⏱ セリフのタイミング」で `serifTiming` を手で直せる（`src/components/dev/SerifTimingEditor.tsx`。計算はブラウザと Node で共有する `scripts/create-video/serif-timing-edit.js`）。動画にかたまりの文字を重ねて再生し、波形の上の表示の帯の端をドラッグ、表示ごとの開始・終わりを秒で入力（Enter か欄を離れたときに確定、Esc で戻す）、「↑ 前と一緒に出す」「分ける（n｜n+1）」で一緒に出すかを切り替える。発話区間（推定と同じ `speechRegions`）を押してかたまりとの対応を選び、「対応から作り直す」で推定と同じ表示規則で作り直す（対応を変えていない所は今の時刻を保つ）。「保存」で `source: manual` になり、`npm run serifTiming` で上書きされない。serif だけを変えて保存すると古いタイミングが残り、createVideo は全文表示に戻る。保存の検査はサーバ側のプラグインなので、取り込んだ後は dev サーバを再起動する。詳細は docs/tasks/12-04-serif-timing.md の 2 段階目。
- dev サイトのクリップ編集モーダルは、画面幅 1400px 以上ではほぼ全画面に広げて 2 列（左に動画とセリフのタイミング、右に要対応・波形トリム・serif・ruby と memo・カテゴリ。列ごとにスクロール）で全部を並べ、それより狭いと「✂ トリム」「💬 セリフ・タイミング」「🏷 読み・メモ・カテゴリ」のタブで切り替える（要対応のあるタブに ● を付ける。未カットならトリムのタブから開く）。タブで隠した欄もマウントしたままなので、波形・未保存の入力・再生位置は消えず、隠れたときに再生は止まる（幅が 0 になったのを ResizeObserver で見る）。既存カテゴリの候補は、入力欄に文字を入れたとき（部分一致で絞り込み）か「既存から選ぶ」を押したときだけ出す。
- dev サイトのクリップ編集モーダルの serif 区切りプレビューは、半角の `!` `?` を赤く囲って示し、「！？ 全角にする」で serif の半角 `!` `?` を全角 `！` `？` に置き換える（保存まで JSON には書かない）。モーダルは外側を押しても閉じず、「保存」は成功すると閉じる（失敗したら開いたまま）。「🗑 削除」（上部の見出しの保存の隣。見出しはスクロールしても上端に残る）は 2 回押し（1 回目で「もう一度押すと削除」に変わり 4 秒で戻る）で、情報モーダルの削除と同じく json と mp4 を `trash/` へ退避してモーダルを閉じる。高画質キャッシュは退避しない。
- dev サイトのクリップ編集モーダルでは、波形を見ながら先頭・末尾を **短縮のみ** でトリムできる。ファイル名は変えず、旧 `public/videos` は `trash/videos`、高画質キャッシュは `trash/cache` へ退避して次回 createVideo で再 DL させる。
- 波形トリムと「この範囲を別クリップに切り出す」は、切る区間の音量を ebur128 で測って `volume` で -23 LUFS に揃える（取り込みの ffmpeg-normalize と同じ基準。上げるときは true peak -2 dBTP で止め、無音などで測れなければ触らない。`scripts/dev-server/lib/loudness.js`）。元の mp4 は取り込み時の範囲全体で揃えてあるので、そのまま切ると短い叫びほど大きく外れる（揃える前に作った 718 件のうち 131 件が ±2 LU 外、最大 +10 / -18 LU）。区間は `atrim` で -af の先頭で切って測る（出力側の `-ss/-to` は -af の後ろで効くので区間が測れない）。
- `npm run fixClipLoudness [-- --dry-run] [--only <base,...>] [--tolerance <LU>]` … `public/videos` の mp4 を測り、-23 LUFS から許容（既定 ±2 LU、QC と同じ）を超えて外れたものを、映像 copy のまま音声だけ作り直して揃える。元の mp4 は `trash/loudness/` に複製する（聞き比べ・差し戻し用）。高画質キャッシュは触らない。全 1012 件の計測は約 16 秒。詳細は docs/tasks/11-03-clip-loudness.md。
- 範囲を広げるときは波形トリムの「前 +20 秒」「後ろ +20 秒」を押す。JSON の範囲を広げて YouTube から取り直し（`POST /__data/extend`。`download.js` の 1 区間モード `--video-id --start --end --out` を子プロセスで走らせ、`cache/clip-extend/` に取ってから差し替える）、旧 mp4 と高画質キャッシュはトリムと同じく trash へ退避する。配信の先頭とメタデータの尺で切り詰め、取り直しに失敗したら何も変えない。`trimming.original` は既存値を維持し、`effects.camera` は広げた分だけずらす（`effects.zoom.at` は補正しない）。広げすぎた分は通常のトリムで詰める。1 回 30 秒〜3 分ほど（YouTube の応答次第）。詳細は docs/tasks/11-03-clip-extend.md。
- 波形の「この範囲を別クリップに切り出す」は、元の JSON・mp4・高画質キャッシュを残して新しい JSON と mp4 を作る。serif / ruby / categories / memo 等は元 JSON からコピーする（`effects.zoom.at` もクリップ先頭からの秒を補正せずコピーし、既存トリムと同じ扱い）。ファイル名は `<YYYY-MM-DD>-<videoId>-<pad6(floor(startTime))>-<pad6(floor(endTime))>`（日付は元ファイル名優先、なければ uploadDate）で、同名の JSON または mp4 があれば 409 で止める。切り出しても ASS golden が変わるため、意図どおりなら `npm run golden:ass` で更新する。
- トリムすると `public/data` 全体を見ている ASS golden が変わる。意図したトリム後は `npm run golden:ass` で `scripts/create-video/__fixtures__/ass-golden.json` を更新する。
- dev サイトでは各カードに要対応バッジ（📥 未DL / ✂️ 未カット / 🔤 ルビ / ␣ 区切り）を出し、並び替えの下の DEV ツールバーで件数の確認と種類ごとの絞り込み（絞り込み中はカテゴリの選択を無視）ができる。判定は `scripts/dev-server/lib/clip-review.js` に 1 か所で持つ。未DL は `public/videos` に mp4 が無い（`GET /__data/status` の一覧。タブに戻ると取り直す）、未カットは `trimming.original` が無く長さが 30 秒（youtube-clip-tool の ±15 秒窓）のまま、ルビは toRuby の字種（ひらがな・長音・数字・英字）以外を含むか空、区切りは半角スペース無しで 15 字超。編集モーダルの要対応パネルの「このままで良い」で JSON に `review`（`trim: true` / `ruby` / `serif` は確認したときの値）を記録でき、値が変わる・波形で切ると確認は自動で外れる。🆕 自動生成は `autoGenerated`（`{ by, at, source?, note? }`）があるクリップで、ツールが public/data に自動で作ったものに付ける。**自動で作ったクリップは必ず人が確かめて調整する**（ユーザー方針）ので、public/data にクリップを書き出す道具は必ずこの印を付ける（今は yarare の `--promote`）。編集モーダルで動画・範囲・serif・ruby・カテゴリを直し、「確認した」→「保存」で `autoGenerated` を削除する。🤖 AI 修正は `autoEdit` がある未レビューのクリップで、DEV ツールバーで件数の確認・絞り込みができる。編集モーダルで変更前後・AI のメモ・文字起こしを確認し、「確認した」→「保存」で `autoEdit` を削除して承認する（保存までは取り消し可能）。未カットのクリップを AI が文字起こしと波形で切って serif を直し、`autoEdit` を付ける手順は `.claude/skills/clip-auto-trim`（道具は同所の `scripts/auto.mjs`。書き換えはすべて dev サーバの API 経由）。詳細は docs/tasks/10-30-clip-review-status.md と docs/tasks/11-28-auto-edit-review.md。
- データは build 時に glob 取込されるため、取り込み後の表示反映には `npm run dev` または `npm run build` が必要。
- サイトの build では、クリップ JSON の `memo`・`autoEdit`・`autoGenerated`（作業メモ・AI のメモ・文字起こし・自動生成の印）を公開物から落とす（`plugins/vite-plugin-public-data.ts`。バンドルに入る JSON と、public/ から写る `dist/data` の両方）。dev サーバと `public/data` の元ファイルはそのまま。落とす項目は `scripts/public-data.js` の `PRIVATE_CLIP_FIELDS` で決める。サイトで使う項目をここに入れると本番だけ消えるので注意。

詳細は docs/tasks/06-19-clip-import.md を参照。

## まとめ動画生成（createVideo）

`public/data/*.json` のクリップを選択し、YouTube まとめ動画形式（OP/ED、区切りカード、タイトルバー、セリフボックス、進行表示）で 1 本の mp4 にする。既定プリセットは `scripts/create-video/config.json`。

| プリセット | 用途 |
|---|---|
| `config.json` | 既定。緑のタイトルバー + 白地のセリフボックス。`source existing`（144p）でエフェクト無し |
| `config-mone.json` | 紫 + ピンクの公開用の見た目。`source cache`・zoom 全編アップ。OP 無し |
| `config-matome-01.json` | 名場面集 #1。`select.mode files` に 99 件を固定し、概要欄の文言も入る |
| `config-hq.json` | **公開用 高画質のひな形**。`source cache` 1080p + zoom punch + 顔回避 + Anime4K 補正 + カード/OP/ED。`--videoId` で配信を指定する |
| `config-category.json` | **カテゴリ横断まとめのひな形**。`select.mode category`（既定は「やられ」）。OP タイトルはカテゴリ名から自動生成される |
| `config-kirinuki.json` | **切り抜き風のひな形**。紫の 1 行帯（配信タイトル、左に日付・右に元動画時刻。進行表示は無し）+ ボックス無しの二重縁取りセリフ + 配信が変わる所だけホイップパン + ED はピンクの肉球背景の 10 秒エンドカード動画（`endcaps.ending.video` = `assets/create-video/endcard-pink-04-pop-bg035.mp4`。gitignore 済みの素材で、無ければ 20 秒のエンドスクリーンを生成する）。OP・区切りカード・zoom 無し、`source cache` + Anime4K。`select.mode category`（既定は「やられ」） |
| `config-shorts.json` | **Shorts 用**。1080×1920 / 30fps、元映像の顔中心を縦に切り出し + Anime4K CNN 拡大。紫帯とピンク二重縁取り、配信が変わる所だけホイップパン。配信単位で短尺をまとめて分割（既定「やられ」）、OP・カード・ED 無し。`output/shorts/` に出力 |

```
npm run createVideo -- --videoId gr9WJDYS_u0
```

- 実装は `scripts/create-video/`（index/config/select/ass/clip/card/ffmpeg/assets）。
- `--mode videoId` / `--mode category` / `--mode files` に対応。既定は `videoId`。
- 進行表示（`telops.progress`）の番号は並びの何本目か。クリップ JSON の `progress` で上書きでき、`false` はそのクリップに出さない、`{ "index": 12, "total": 433 }` はその番号（`total` を省けば並びの本数）。`clip.js` の `clipProgress`。
- プリセットの `fontsDir` はリポジトリからの相対パスでも書ける（読み込み時に絶対パスにする）。WSL には Hiragino が無く Noto Sans JP で描かれるので、`config-yarare-mario-morton-all.json` は `assets/create-video/fonts/`（gitignore 済み）に Google Fonts の Dela Gothic One（回数・予告・OP・エンドカード）と RocknRoll One（セリフ）を置いて使う（OFL。各自 github.com/google/fonts の `ofl/delagothicone` / `ofl/rocknrollone` から取る）。
- 生存時間は `telops.survival.enabled`（既定 false）で、クリップ JSON の `survival` から文字と累積棒グラフを描く。`graph` は左上基準の出力比率、横軸は `total`、縦軸は `maxSec` で固定する。`endcaps.survival.enabled`（既定 false）は最後のクリップの後・ED の前に全挑戦グラフを挿入する（`duration: 6`、`movingAverage: 10`、背景は lastClip / cards）。データ無しなら省略する。
- クリップは既定で `public/data` から読む。プリセットの `select.dataDir`（リポジトリ内の相対パス）で別のフォルダを読める。サイトのボタンにしないクリップ（`npm run yarare` の書き出し）に使う。設定エディタの still のキャッシュキーは public/data を見るので、このフォルダの JSON を直したときはプレビューが古いことがある。
- 既定出力は `output/<YYYY-MM-DD>-<videoId>-combined.mp4`。`--out` または config の `output.name` で上書き可。
- 併せて YouTube 公開用のメタデータを 3 系統書き出す（実装は `summary.js`、設定は `summary.*`）。時刻は各クリップのブロック先頭（区切りカードがあればその開始）を実尺の積み上げから算出する。
  - `output/<name>.youtube.txt` … 概要欄本文。導入文 + 非公式表記 → もねボタンのサイト → 公式チャンネル → チャプター → 出典 → 末尾（ハッシュタグ）の順。サイト（`summary.siteUrl`）・公式チャンネル（`summary.officialChannelUrl`）・末尾（`summary.footer` = `#梢桃音 #にじさんじ #にじさんじ切り抜き`）は全プリセットの既定に入っていて、null・空にした節は見出しごと省く
  - `output/<name>.comment.txt` … 固定コメント用のクリップ単位一覧。1 クリップ = `[動画内での時間] [serif]` / `[元動画タイトル]` / `[clipUrl]` の 2〜3 行で、タイトルは直前と同じなら省略する。`summary.maxChars`（既定 5000）を超えると `.comment-1.txt` … へ分割し、各塊の先頭では必ずタイトルを出す
  - `output/<name>.meta.json` … タイトル案 / タグ / チャプター配列 / 出典。将来の Data API 自動化用
- チャプターは既定（`summary.chapters.by: clip`）でセリフ（クリップ）ごとに切る。YouTube の要件（先頭 0:00 必須 / 3 つ以上 / 各 10 秒以上）に合わせ、先頭は 0:00 から測り、`summary.chapters.minSec`（10 以上。YouTube の要件より短くはできない）に届くまで後続のクリップを前から順にまとめ、末尾だけ短く残ったら直前へ寄せる。見出しはまとめたセリフを「 / 」でつなぐ（セリフが無ければ配信タイトル）。出典はチャプターとは別に、元動画（videoId）ごとに 1 つにまとめて初登場の順に並べる。離れた位置で再登場したクリップも同じまとまりに入れ、見出し（時刻なし。行頭の時刻は YouTube がチャプターと読み取るため）はその動画のセリフを「 / 」でつなぎ、URL は初登場のクリップのタイムスタンプ付き URL を 1 本だけ出す。チャプターが 3 個未満で省かれても出典は残す。`summary.chapters.labels` はチャプター先頭のクリップ名（base）でチャプターの見出しだけを上書きする（出典の見出しには効かない）。meta.json のチャプターには `bases` と `urls` が入り、QC の `probe_chapter_time` は先頭クリップのブロック先頭と突き合わせる。
- `summary.chapters.by: progress` は進行番号を `progressStep`（既定 50）ごとに区切り、`progressLabel`（既定 `{from}〜{to}`）に各区間の番号の最小・最大を入れる（番号なしは直前へ、短い区間は既存と同じ規則でまとめる）。`summary.commentClips: serif` は固定コメントをセリフのあるクリップだけに絞る（既定 `all` は全件）。
- `summary.chapters.by: stream` は従来の配信単位。直前のクリップと videoId が変わった位置で切り、`minSec` 未満の区間は隣へ吸収し、3 個未満になったら警告して概要欄から省く。ラベルは配信タイトルの `【】` `『』` を整形して使い、`summary.chapters.labels` で `videoId` または `videoId#2`（同じ配信の 2 回目の登場）を指定して上書きできる。出典は配信一覧。
- `by: clip` のチャプターはクリップ数に、出典は元動画の本数に比例して長くなる（やられ 25 クリップ・7 本で概要欄 約 1400 文字、侍 73 クリップ・55 本で約 4300 文字。名場面集 #1 の 99 クリップ・14 本は出典だけで約 2900 文字）。そのため概要欄は次の順に作ってみて、`summary.maxBytes` と `summary.maxChars`（どちらも既定 5000。YouTube の上限は 5,000 バイト）に収まる最初のものを使う: ① 設定どおりのチャプター + 見出し付きの出典 → ② 同じチャプター + 出典は固定コメントへの案内文（`summary.sourcesCommentNote`）だけ → ③ 配信日の 3 か月ごとのチャプター + 見出し付きの出典 → ④ 3 か月ごと + 固定コメントへの案内。出典を先に外すのはチャプターを細かいまま残すため（ユーザー判断）。どれも入らなければ ④ を書いて警告し、①以外を選んだときも理由を警告に 1 行出す。採った形は meta.json の `description`（chapters / sources / bytes / chars）に残る。`summary.chapters.fallback: none` で ③④ を、`summary.sourcesOverflow: keep` で ②④ を試さない。3 か月ごと（`by: quarter` で最初から指定もできる）は、配信日（`uploadDate`、無ければファイル名の日付）が同じ四半期で並びが続くクリップをまとめ、10 秒未満は後ろへ・短い末尾は直前へ寄せる。見出しは `2024年7〜9月` / `2025年10月〜2026年3月`。2026-12-05 時点の選択: やられ ①、侍・異議あり・へんたい・あいさつ ②、ガハハ・然るべき機関・名場面集 #1 ④、Shorts は ①。
- `npm run createVideo -- --config <preset> --summary-only` は、動画を作らずに既存の `render.json` の時刻と総尺から youtube.txt・comment*.txt・meta.json だけを書き直す（ffmpeg 不要。分割は各パートの render.json、`--part N` も効く）。選んだクリップの名前・順序が render.json と違えば何も書かずに止まる。
- クリップ、カード、OP/ED はすべて h264/yuv420p/30fps + aac/44100/stereo に正規化してから concat する。署名が揃えば映像は `concat` デムクサで copy、音声は AAC プライミングの累積音ズレを避けるため各セグメントから直接 concat フィルタで再エンコードする（`concat-vcopy`）。署名不一致なら全再エンコードの concat filter に fallback。
- 音声は常に `AUDIO_RESAMPLE`（`aresample=44100:async=1:min_hard_comp=0.001:first_pts=0`、`ffmpeg.js`）で通す。yt-dlp の区間切り出しで作った **96kHz 音声のソースには数十 ms の pts の穴**（タイムスタンプだけ飛んでサンプルが無い）が混ざり、`async` 無しだと穴が AAC パケット 1 個の長い duration として残る。プレイヤーは pts を尊重するので穴以降の音声が遅れ、連結でクリップごとに積み上がる（2026-09 の 109 クリップ動画で 599ms）。`min_hard_comp` を 1ms に下げるのは、`async=1` だけだと既定 0.1 秒未満の穴が埋まらず、穴を捨てて音声が早まるため。44.1kHz のソースには穴は無い。
- `execClip` の音声に `apad` + `-shortest` を足してはいけない。`encodeArgs` の `-r`（CFR）と組み合わさると `-shortest` が効かず、無限長になった音声に映像フレームが追従してセグメントが際限なく伸びる（映像 11 秒に対し音声 79 秒、完成動画 147 秒→876 秒を実測）。
- `npm run fixCacheAudio [-- --dry-run] [--tolerance <ms>] [--dir <path>]` … `cache/createVideo/**` の高画質クリップで pts の穴がある（1ms 超）・音声長と映像長がずれている（既定 24ms = AAC 1 フレーム超）ものを、映像 copy のまま音声だけ再エンコードして揃える（`assets.js` の `alignAudioToVideo`。連結側と同じ `atrim`/`apad` で映像ストリーム尺ちょうどに揃える。`-shortest` は AAC フレーム粒度で ±23ms 残るので使わない）。再ダウンロード不要。`downloadHighQuality` は取得直後に同じ整列を掛け、yt-dlp の音声選択は `asr<=48000` の m4a を優先する。
- タイトル文言は `--title` > `telops.title.overrides[videoId]` > `telops.title.text` > `clip.data.title` > メタタイトル（絵文字除去）の順で解決する。手動改行は `telops.title.overrides` の文字列へ直接入れるか、CLI では `--title '上段\n下段'` のように 2 文字の `\n` で渡せる。
- セリフテロップは `public/data/*.json` の `serif` に生の改行を書ける。動画生成では手動改行を強制改行の起点として扱い、各セグメント内で自動折り返しと禁則処理を行う（ただし autoShrink は、改行した所以外では折らない大きさを優先する。下記）。空白のあった所で改行するときは「空白＋改行」と書くと、サイトでは空白として残る。Web サイト表示用の `serif` は `src/voiceData.ts` で改行を無かったものとして正規化する（元から空白で区切られていた箇所は空白を残し、語中で折っただけの箇所は詰める）ため、JSON 側の改行は保持される。dev のクリップ編集モーダルは正規化前の値（`VoiceClip.rawSerif`）を編集するので、保存しても改行と強調記法は消えない。
- `wrapText` は行頭禁則（句読点、終わり括弧、小書き仮名など）と行末禁則（始め括弧）を分割位置の後退で避ける。ぶら下げは使わない。`maxUnits < 4` では禁則と泣き別れ回避を無効化し、行数が増える場合も禁則より行数維持を優先する。折り返し後は各行の行頭・行末の空白を落とす（`\an5` の中央寄せでは行端の空白がその行だけ中心をずらすため）。`serif` の半角空白は折り返し位置の指定として扱い、空白で折った最終行が短いときの泣き別れ回避は、1 文字ずつではなく空白区切りの語ごと前の行から送る（語の途中では割らない。送ると前の行のほうが短くなる場合や、収まらない場合は送らない）。
- `autoShrink` は実際に折り返した行数から `boxHeightFor(lines, fs, pad, border)` を測り、二分探索で高さ上限に収まる最大の整数フォントサイズを選ぶ。`minSize` が `size` より大きい場合でも拡大しない。ボックスが無いときは `pad`・`border` を 0 として行数×行送りだけで測る。`serif` に手動改行があるときは、先に「改行した所以外では折れない（各行が 1 行に収まる）」最大の大きさを探し、`minSize` でも行の中で折れるときだけ従来どおり大きさ優先で折る（大きさ優先だけだと、2 行で小さく出すより行の中の空白で折った 3 行のほうが大きく出せて選ばれる。へんたいまとめで確認）。タイトルなど他のテロップの手動改行は従来どおり。
- `telops.*.outlines`（`[{ width, color }, ...]` 内側→外側）で二重縁取りにできる。外側ほど太い `\bord` の同じ本文を外側から同じ Layer に重ね（同 Layer は記述順に描かれる）、影は最外層だけに付ける。未指定なら従来どおり 1 行。
- `telops.serif.timing`（既定 `{ enabled: false, minShowSec: 0.7 }`）で、クリップ JSON の `serifTiming` に保存した表示区間で半角空白区切りのセリフを言っている間だけ出す。`--serif-timing` / `--no-serif-timing` で上書き可。欠落・古いデータは全文表示に戻り QC が warn、`space-lines` は対象外。かたまりが 1 つのセリフは推定しないが、手で表示区間を付けたときはそれで出す（無ければ全文をずっと出す）。`npm run serifTiming -- --category <name> [--only <base,...>] [--dry-run] [--force]` で推定する（manual は上書きしない）。表示区間のあるセリフは全部のかたまりを、一番小さくなるかたまりの大きさにそろえる。クリップ JSON の `serifFit: "each"` は、そろえずにかたまりごとに大きさを決める（長いかたまりが 1 つあって全体が小さくなるクリップ用。yarare では選択の `clips[id].serifFit`）。かたまりの中で折る位置は、serif に半角空白の無い改行を書いて決める。推定の本体は `serif-timing.js` の `estimateTimingFromWav`（yarare の timing と共有）。
- `telops.serif.alignOverrides`（`{ "<base>": "center" }`）で、セリフが画面の要素（コラボ相手の立ち絵など）と被るクリップだけ align を変えられる。プリセットに書くので、同じクリップでも Shorts など見た目の違うプリセットには効かない（public/data と ASS golden も変わらない）。描画・矩形（manifest・QC）・still は同じ要素を共有する。
- `serif` の強調記法: `{語}` は `telops.serif.emphasis.color`（既定 `FFD800`）、`{語|RRGGBB}` はその色で描く。閉じていない括弧・空の括弧は従来どおり文字（全角 ｛｝）。折り返し・autoShrink・QC の矩形は記号を除いた本文で測り、`wrapText` 自体は変えない（`wrap-golden.json` を守るため、記号除去 → 折り返し → 色の再適用の順）。強調は `serif` という名前のテロップ（クリップのセリフ・区切りカードの nextSerif）だけで解く。概要欄・固定コメント・ED の一覧・Web サイト（`src/voiceData.ts`）では記号だけを落とす。
- `telops.title.format` に `{date}`（YYYY/MM/DD）と `{title}` を書くと日付と配信タイトルを 1 本の文言にする（`telops.date.enabled: false` と併用）。`singleLine: true` で `marginH` の内側に 1 行で収まるまで `size` から `minSize` へ縮め、それでも入らなければタイトル末尾を「…」で省く。`--title` / `overrides` はタイトル部分だけを置き換える。帯の最低高さは `box.minHeight`（既定 0.07）で下げられる。

注意:
- 2 行タイトルは横幅も約 1711px（1080p）まで伸びるため、`telops.date`（top-right）と `telops.progress`（top-left）に重なることがある。公開用プリセットでは `telops.title.marginH: 0.16` 程度へ広げて回避する。

### オプション

| オプション | 既定 | 説明 |
|---|---|---|
| `--config <path>` | `scripts/create-video/config.json` | 設定 JSON |
| `--mode <videoId\|category\|files>` | `videoId` | クリップ選択モード |
| `--videoId <id>` | なし | 対象 videoId |
| `--category <name>` | なし | カテゴリー横断選択。カンマ区切り/複数指定可 |
| `--exclude <name>` | なし | 選択後に除外するクリップ。ファイル名（base）または videoId をカンマ区切りで指定し、videoId ならその配信の全クリップを落とす。全モードに適用 |
| `--order <date\|date-desc\|stream\|shuffle\|as-listed>` | `date` | 並び順 |
| `--limit <n>` | なし | クリップ上限 |
| `--source <existing\|cache>` | `existing` | `existing`=既存 `public/videos/*.mp4` / `cache`=高画質DL＋音量正規化して `cache/createVideo/<videoId>/` に保存 |
| `--normalize` / `--no-normalize` | 正規化する | `--source cache` の DL 時に `ffmpeg-normalize`（EBU R128 / -23 LUFS）で各クリップの音量を揃える |
| `--no-cards` | cards有効 | 区切りカードと OP/ED を無効化 |
| `--bgm` / `--no-bgm` | 無効 | BGM ミックスの有無 |
| `--zoom` / `--no-zoom` | 無効 | 音声ピークに合わせたパンチイン・ズームの有無 |
| `--enhance-backend <backend>` | anime4k | 拡大エンジンの上書き。Real-ESRGAN は reframe 前景専用。クリップ JSON の backend より優先 |
| `--enhance` / `--no-enhance` | 無効 | Anime4K（ffmpeg libplacebo）でアニメの線を補正する。1080p の `--source cache` 向けで、144p の既存 mp4 には掛からない |
| `--title <text>` / `--no-title` | メタタイトル（絵文字除去） | タイトル文言 / 非表示。2 文字の `\n` は手動改行として扱う |
| `--date` / `--no-date` | 表示 | 日付の有無 |
| `--serif` / `--no-serif` | 表示 | セリフの有無 |
| `--time` / `--no-time` | 表示 | 時間（元動画タイムスタンプ）の有無 |
| `--progress` / `--no-progress` | 表示 | 進行表示の有無 |
| `--out <path>` | `output/...` | 出力先 |
| `--resolution <WxH>` | `1280x720` | 出力解像度 |
| `--font <name>` | `Hiragino Sans` | テロップフォント（fontconfig 名） |

設定ファイルでは `telops.*.align` に `top-left, top-center, top-right, middle-left, center, middle-right, bottom-left, bottom-center, bottom-right` を指定できる。色は RGB hex で書き、ASS の BGR 色へ変換する。

`--zoom` または `effects.zoom.enabled: true` で、ffmpeg astats の RMS ピーク直前から静的 crop+scale のパンチインを入れる。`effects.zoom.mode` は `punch`（既定。ピーク直前でカット）と `full`（最初から最後まで全編アップ）を指定できる。テロップは crop 後に焼くため画面上の位置は固定され、出力時間・fps・音声パスは変えないので `concat -c copy` を維持できる。焦点は `scripts/create-video/detect_anime_face.py` が scale+pad 済みフレームからアニメ顔を検出し、失敗時は `effects.zoom.focus.x/y`、さらに中央へフォールバックする。顔検出には `pip install "opencv-python-headless<5"` と `cache/createVideo/models/lbpcascade_animeface.xml`（無ければ自動取得）が必要。

クリップ JSON では `effects.zoom` で個別上書きできる。`false` は抑止、`true` は短尺/平坦スキップを無視して自動検出、`{"at": 2.5, "scale": 1.4, "x": 0.8, "y": 0.75}` は開始秒・倍率・焦点を手動指定、`{"mode": "full"}` はそのクリップだけ全編アップにする（`mode` はグローバル設定より優先。`at` 指定時は punch 扱い）。`--no-zoom` はグローバル kill switch として個別指定より優先する。

`telops.serif.avoidFace`（既定 有効）で、セリフボックスが演者の顔と重なるクリップだけ、顔の無い側へ寄せて幅を狭める。ボックスは画面下端に張り付いていて下へ逃がせないため、顔の左右どちらか広い側に収める（既定プリセットでは右に立つ演者を避けて左寄せになり、幅 1612px → 約 1180px）。顔は zoom と同じ `detect_anime_face.py` でクリップ全体から `frames`（既定 3）枚を抜いて検出し、検出した矩形はすべてまとめて避ける。zoom が効くクリップでは切り出し後の座標へ変換してから判定する。`gap`（既定 0.0125 = 24px）は顔との間隔、`minWidth`（既定 0.45）は狭めた幅の下限で、満たせないときは全幅のままにして QC が `serif_face_fallback` を warn で知らせる。顔が検出できない・重ならないときは従来どおり。折り返し幅もボックスに合わせて狭くなるため行数が増えることがある。`--avoid-face` / `--no-avoid-face` でグローバルに切り替え、クリップ JSON の `effects.avoidFace` で `false`（抑止）/ `true` / `{"side": "left"|"right"}`（寄せる側を指定）を個別指定できる。判断は render.json の `avoidFace` に残る。

`transitions`（既定 `mode: none`）は、クリップ同士の繋ぎ目に横モーションブラーのホイップパン（`type: whip`）を入れる。`stream` は直前のクリップと videoId が変わる繋ぎ目だけ、`all` はすべての繋ぎ目。区切りカードがあるとクリップが隣り合わないので、`cards.enabled: false` のときだけ効く。出る側は自分のセグメントの末尾 `duration/2` 秒（既定 0.25 秒、片側はクリップ尺の 1/3 まで）で加速しながら左へ流れ、入る側は先頭 `duration/2` 秒で右から減速して止まる。画面を横に回り込ませる 2 枚の `overlay`（`eval=frame` の `t` 式）と、速さに比例した横だけの `gblur`（`sigmaV=0`）を 1 フレームずつ `enable` で掛ける。ブラーが最大の瞬間に切り替わるので、2 本を素のカットで繋いでも継ぎ目は見えない。テロップを焼いた後に掛けるので帯もセリフも画面ごと流れる。各セグメントの中で完結するため、concat-vcopy・manifest の実尺・summary の時刻・still の共有経路は変わらない（still でトランジション中の時刻を指定すれば本番と同じ絵になる）。入る側の先頭に `transitions.se`（既定 `assets/create-video/シーン切り替え1.mp3`、gitignore 済みの素材なので各自で置く）を、`AUDIO_RESAMPLE` 後のクリップ音声へ `amix duration=first` で重ねる。この SE 単体は -18 LUFS と台詞（-23 LUFS）より大きいので、`config-kirinuki` は `volume: 0.5` にしている（1.0 だと QC の `loudness_segment_range` が 3 LU を超えた）。render.json のセグメントに `transition`（`in` / `out` の区間と SE）が残り、QC の pHash とテロップ焼き込みは入りの区間を避けて測る。

`endcaps.opening.layout: theater`（既定 `default`）で OP を「開演」にする（`theater.js`）。閉じた赤い幕（ひだ・上の金縁の飾り幕・題名に当てるぼかしたスポットライト）に題名と副題が浮かび、`theater.openAt` 秒から `openSec` 秒かけて幕が左右へ開き（ASS 図形の `\move`）、幕の向こうの最初のクリップの 1 枚目（静止）が現れる。題名は開く 0.05 秒前に消え、飾り幕は最後の `valanceFadeOut` 秒で消えるので、本編の 1 枚目へ素のカットで繋がる。ソースが無ければ通常のカード背景。音は `theater.se`（`[{ file, at, volume }]`。設定エディタでは `$defs/seList` の専用欄）を無音の上に時刻をずらして重ね、最後の `audioFadeOut` 秒で絞る。ASS の図形（`drawings`）は `move` / `fade` / `blur` / `layer` を受ける（無ければ従来の出力と同じ）。`theater.lineSizes` / `lineColors`（既定 null）で題名を行ごとの大きさ・色にし、スポットライトの中心に縦に積む（縁取りは行の大きさに比例）。`theater.lineStyles`（行ごとに `gold` = 金のグラデーション・立体の影・光の主役 / `silver` = 白系の副題 / `plate` = 金縁のプレートの名前 / `plain`）と `theater.sparkles`（主役のまわりの星の数）で題名を飾る（`theater-title.js`。グラデーションは横の帯に `\clip` で切って重ね、境目は 2px 重ねる）。mario-morton は「名前 / 作品名 / 主役」の 3 行に plate / silver / gold・0.085 / 0.12 / 0.27・星 6。詳細は docs/tasks/12-14-theater-title.md。
`transitions.audioFade`（既定 0 秒）は、ホイップの繋ぎ目でクリップの音を qsin のフェードで出入りさせる（片側はクリップ尺の 1/3 まで、SE には掛けない）。`audioFadeIn`（既定 null = audioFade と同じ）で入りだけ短くできる（mario-morton は出 0.3 秒・入り 0.05 秒。フェードで最後の声が欠けないよう、yarare の `clipTailSec: 0.1` で書き出しの終わりを延ばしている）。素のカットで音が切れるのを和らげる。QC の `sync_audio_drift` は入りのトランジションとその SE が鳴り終わった後の 2 秒で測る（SE は台詞より大きく、頭から測ると相互相関が SE に合って数百 ms ずれて見えた）。
テロップの演出（既定はどれも無効。実装は `clip.js` の `progressPop` / `serifBigChunk` / `buildAnnounceElement`、揺れは `shake.js`）:
- `telops.progress.pop`（やられスタンプ）… クリップ JSON の `deathAt`（先頭からの秒）で進行表示を `scale` 倍に弾ませて戻す（`color` は弾む間の文字色）。出入りのホイップを避けて 0.3 秒〜終わりの 0.55 秒前に収める。弾ませる要素は文字の矩形の中心に `\an5` で置き直す（右上揃えのままだと角から膨らむ）。`box.fit: true` は文字の幅に合わせた箱（幅は全角 1 字 = 文字サイズ × `box.glyphRatio`、既定 0.66、Dela Gothic One は 0.74 で合う）で、弾むときは箱も色を変えずに中心から一緒に膨らむ。
- `telops.serif.shake`（叫びの揺れ）… クリップ JSON の `serifBig`（`true` か半角空白区切りのかたまりの番号の配列）のセリフを、gag-short と同じ残像付きの揺れ（`SHAKE_STYLES`、既定 `echo`）で出す。ASS の要素は `shake` で 1/30 秒ごとの Dialogue に展開し、`tags`（追加の上書きタグ）と `posOffset` を受ける。
- `telops.serif.popIn`（既定 `{enabled:false, from:0.4, peak:1.18, ms:260}`）… 表示の頭で小さく出て弾み、等倍へ戻る。serifTiming は各 cue、space-lines は各行の中心から弾ませ、wrap も矩形の中心に `\an5` で置く（manifest・QC の矩形は維持）。揺れる表示区間では shake を優先する。
- `telops.serif.lineHeight`（既定 null = 1.25）… space-lines の行送り（文字の大きさに対する倍率、0.8〜2）。`config-shorts-gahaha-20s.json` は 1.0。
- `telops.announce`（中央の予告）… クリップ JSON の `announce` の文言を、クリップの頭に画面中央へ `popIn` 倍から縮めて `sec` 秒出す。QC の pHash は予告が消えた後で比べる。

`endcaps.survival.titleSize` / `subtitleSize`（既定 null = size と size の 0.52 倍）で見出しと副題の大きさを変えられ、見出しにも `{total}` などを書ける。目盛りの文字は size の 0.52 倍のまま。`endcaps.survival.se`（`$defs/seList`、開演と同じ `seMixAudioGraph`）でカードに SE を鳴らす（既定は無音、最後の `audioFadeOut` 秒で絞る）。
`endcaps.survival.layout: deluxe`（既定 `default`）はクリア報告の画面を飾る（`survival-deluxe.js`。金の立体の見出し + 赤いリボン・王冠・星・紙吹雪、時計付きのかかった時間のプレート、金の枠のパネルに水色 → 紫の光る棒、クリアの棒は金で王冠と CLEAR!、縦軸に `yAxisLabel`（既定「生存時間」）を縦書き）。詳細は docs/tasks/12-14-survival-deluxe.md。
`endcaps.survival.chart.enabled`（既定 false）で、グラフをパーツ作成サイト `parts/survival-chart`（`index.html` はユーザーの Canvas のサイトそのまま、`render.js` はその描画を SVG に移したもの）の見た目で重ねる。フレームごとに本体と光の形の SVG を書き、ffmpeg の librsvg で描いて光は `gblur` でぼかす（SVG のフィルタは librsvg で 1 フレーム約 1 秒と遅い）。librsvg の無い ffmpeg では ASS のグラフに戻す。パーツ作成サイトの置き方は `parts/README.md`。
`endcaps.survival.stats`（既定 null）は生存時間のグラフの副題の下にもう 1 行出す。副題と同じく `{deaths}` `{total}` `{clearTime}` `{elapsed}`（最初の挑戦の始まりからクリアまで）`{playTime}`（挑戦の合計）`{average}` を使える（1 時間以上は h:mm:ss）。

`endcaps.ending.layout: endscreen` で ED を YouTube の終了画面用の枠にする。背景は最後のクリップの最終フレームをぼかして暗くした静止画（`endscreen.background.type: lastClip`、`-sseof -0.5` で末尾だけ読み、`reverse` で最後の 1 枚を採って `tpad` で複製）。画面ほぼいっぱいの枠を 1 つ描き、上辺左寄りに「おすすめアーカイブはこちら」、下辺右寄りに「登録がまだの方はこちら」を置いて、ラベルの所だけ枠線を途切れさせる。途切れの幅は `elementTextRect` の推定（全角 1 字 = 文字サイズ、QC 向けに広め）ではなく、libass で Hiragino を描いた実測（全角 1 字 ≈ 文字サイズ × 0.66、`frame.glyphRatio`）から求める。音声は無音（カード SE も鳴らさない）。ソースが無ければ `cards.background` に戻し、still は `card_background_fallback` を出す。要素（動画・登録ボタン）は YouTube Studio 側で置く。

`effects.enhance`（既定 無効）は、Anime4K の GLSL シェーダを ffmpeg の `libplacebo` フィルタで掛けるアニメ向け線補正。YouTube 1080p の圧縮でにじんだ線を整える用途で、`--source cache` の 1080p ソースを想定する。scale+pad+fps の後に等倍の復元（`restore`、既定 `Restore_CNN_M`）を入れ、zoom の切り出し後の拡大を lanczos から CNN（`upscale`、既定 `Upscale_CNN_x2_M`）に置き換える（Anime4K 公式の Mode A = Restore → Upscale の順。1080p に復元を 2 回掛けると過剰シャープになるので 1 回だけ）。シェーダ名は `Anime4K_` 接頭辞と `.glsl` を除いた形で、`Restore_CNN_{S,M,L,VL,UL}` / `Restore_CNN_Soft_*`（軽いボケ向き）/ `Upscale_CNN_x2_*` から選ぶ。サイズは 1 段上がるごとに処理時間が約 2 倍。`Anime4K_Clamp_Highlights` を先頭に付けて元より明るくならないよう抑える（`clampHighlights`）。`minSourceHeight`（既定 720）未満のソースには掛けないので `public/videos`（256×144）は自動で対象外。Anime4K はソースを差し替えずフィルタ列に入るので、キャッシュ・中間ファイル・追加バイナリは無く、顔検出やテロップ座標も変わらない。`--enhance` / `--no-enhance` でグローバルに切り替え、クリップ JSON の `effects.enhance` で `false` / `true`（`minSourceHeight` を無視）/ `{"restore": "Restore_CNN_Soft_M", "upscale": null}` を個別指定できる。判断は render.json の `enhance` に残り、libplacebo が使えない・シェーダが無いときは警告して補正なしで続行し、QC が `enhance_fallback` を warn で知らせる（`required: true` なら error で停止）。

`effects.enhance.backend` は `anime4k`（既定）/ `realesrgan`。後者は reframe の前景を `crop → setsar → fps → Real-ESRGAN → lanczos で前景サイズへ縮小` の順で処理し、Anime4K の restore は掛けない。背景・ASS・音声・whip・concat は共有する。`effects.enhance.realesrgan` は `{"model":"realesr-animevideov3","scale":"auto","tile":0}` が既定（scale は auto / 2 / 3 / 4。数字の文字列も受ける。tile は 0=自動または32以上）。`auto` は前景に必要な拡大率（前景の出力サイズ ÷ 切り出しサイズ）を満たす最小の倍率を選ぶ（2 倍以下は x2、3 倍以下は x3、それ以上は x4 で、4 倍を超える分は lanczos）。大きい切り出しまで x4 にすると出力画素が x2 の 4 倍になり、ESR が 1 fps を切っていた（ガハハ 33 本で 2 倍以下 46 クリップに 100 分）。1.08 倍のクリップで ESR 333 → 132 秒、2.81 倍で 106 → 62 秒、x4 との差は PSNR 43 / 42 dB・SSIM 0.99 で目視でも見分けられない（2026-11-22）。ログには `x3（前景 2.81 倍・auto）` のように出る。クリップ JSON の `effects.enhance: {"backend":"realesrgan"}` で個別指定でき、`--enhance-backend` があればそれを優先する。backend の選択だけでは enabled は変更しない。camera・横動画の zoom・reframe 無効時はログを出して Anime4K を使う。ESR の取得・実行に失敗したら設定済みの Anime4K restore/upscale へ戻し、`fallback/reason` と QC の `enhance_fallback` warn を残す。`required:true` は停止する。成功時は render.json に backend/model/scale/frames/esrMs を残す。

注意:
- npm の仕様上、引数は `--` の後に渡す（`--videoId=...` 形式の `npm_config_*` フォールバックにも対応）。
- テロップ焼き込みには `subtitles`(libass) 対応の ffmpeg が必要。通常の Homebrew `ffmpeg` は非対応のため `brew install ffmpeg-full` を導入する（keg-only。既存 ffmpeg は壊さない）。スクリプトが `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` を自動検出し、`FFMPEG_BIN` 環境変数で上書きも可。
- 区切りカードの背景/SE/BGM は `assets/create-video/` の素材を参照する。欠落時は該当機能をスキップして続行する。
- Real-ESRGAN は macOS の初回だけ xinntao/Real-ESRGAN v0.2.5.0 の macOS release zip を取得し、SHA-256 `e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a` を照合して展開・chmodする。既定は `cache/createVideo/tools/realesrgan/`。`REALESRGAN_BIN` と `REALESRGAN_MODELS`（省略時はバイナリ横の models）で上書きする。macOS 以外は自動取得しない。モデルは `realesr-animevideov3-x2/x3/x4` の param/bin を用意する。マシン固有のパスは設定に保存しない。Vulkan/Metal が利用できる実行環境が必要。
- `--enhance` は `libplacebo` フィルタ入りの ffmpeg（`ffmpeg-full`）と Vulkan ドライバが必要。macOS では `brew install molten-vk`（無いと `VK_ERROR_INCOMPATIBLE_DRIVER` で補正だけスキップされる）。シェーダは初回に bloc97/Anime4K の release zip（GLSL テキスト）を `cache/createVideo/tools/anime4k/glsl/` へ自動取得し、連結したプリセットを同所の `.presets/` に置く。
- 高画質DLは音量正規化・音声尺合わせの前に映像ストリーム尺をトリム期待尺と比較する（ffprobe がある場合）。250ms を超えて短い、映像・音声の尺が読めない（映像が 0 フレームのまま yt-dlp が成功扱いにすると、ffmpeg-normalize が空の映像を落として音声だけのキャッシュになる）、yt-dlp が異常終了した（googlevideo が一時的に HTTP 403 を返す）ときは、途中ファイルを削除して一度だけ再 DL し、再び失敗したらキャッシュを削除して生成を停止する（どれも 2026-11 のガハハで発生）。yt-dlp の ffmpeg には取り込み（`download.js`）と同じ再接続と 20 秒の読み取りタイムアウト（`FFMPEG_INPUT_ARGS`、定義は `assets.js`）を渡し、1 回 15 分（`DOWNLOAD_TIMEOUT_MS`）で SIGINT で中断して取り直す（無いと googlevideo の無応答で ffmpeg が永久に固まる。ガハハで 6 時間止まった）。既存キャッシュの再利用時はこの DL 検査を行わない。
- 高画質DLには yt-dlp が必要。`--source cache` の音量正規化には `ffmpeg-normalize` が必要（不在時は警告して生DLを使用）。映像は copy で高画質のまま、音声のみ正規化する。サムネイルは `cache/createVideo/thumbnails/` にキャッシュする。

### 縦切り出しと分割（Shorts）

```
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-shorts.json --part 1 --qc
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-shorts.json --category 侍 --qc
```

- `effects.reframe` は既定 `enabled: false`。元映像の座標系でクリップ全体から等間隔に `frames`（既定3）枚を抽出し、フレームごとに選んだ顔の中心を各軸の中央値でまとめる。顔の高さの中央値（元高さ比）も `faceHeight` に残す。`detectFaceRects` / `detect_anime_face.py` を共有し、`allFaces: true` のときだけフレームごとの全候補を返す（既存のzoom・顔回避の呼び出しは最大顔のまま）。
- `pick`（既定 `largest`）は `right` なら最大顔（面積）の高さの50%以上の候補から中心xが最も右の顔を選ぶ。Shortsプリセットは全クリップで演者が右側にいるため `right`。全体設定の `x/y`（既定null、0〜1）は顔未検出時の予備位置で、両方無ければ中央。Shortsは `x: 0.92 / y: 0.72`。Detroitの右端で顔が切れるクリップをstillで確認して採用した。`python` は既定 `python3`、`cascade` は既定null。cv2入りのPythonをPATHで選び、マシン固有のパスは設定に保存しない。
- `target`（既定 `{x:0.5,y:0.45}`）は出力上の顔中心の目標位置（xは0〜1、yは0〜0.5）。倍率は **max(zoom下限, targetに顔を置いて枠が元映像内に収まる最小倍率, minFaceHeightに届く倍率)** を1〜`maxZoom`に制限する。`zoom`は既定1、`maxZoom`は既定3（ともに1〜3）、`minFaceHeight`は既定0（顔サイズによる追加ズーム無し）。顔未検出・手動位置では顔サイズ条件を使わない。Shortsは **target=(0.5,0.46)、maxZoom=1.8、minFaceHeight=0.26**。指定10クリップのstillで、前回より少し下・中央より上に顔が来ることを確認した。拡大上限1.8は維持する。
- 上限で枠が収まらなければ横だけ元映像内にクランプし、縦は顔の目標高さを守る。`fill`（既定 `blur`、`blur | black`）で縦の不足を埋める。blurは元映像全体をcoverで敷き、1/4出力サイズでboxblurして少し暗くし、拡大した背景に前景をoverlayする。blackはpad。前景は枠と元映像の重なりだけをcropし、fps → restore → CNN upscale → ASS → whipの順。`reframeFilters` が本番・still（先頭trim付きの-vf）・QCで共有され、QCと補正無効時の前景拡大はLanczos。背景と前景のfpsも揃える。旧横動画のフィルタ順は変えない。
- 公開用の前景拡大は `--enhance-backend realesrgan` で選ぶ。下書き・プレビュー向けのプリセット既定は Anime4K のまま。ESR は遅く、M3 Pro の事前実験で約2.4〜4.2fps。PNG は最大48枚の可変チャンクで処理し、前景サイズの可逆 H.264 中間動画にして直ちに削除する。2 GiB の一時ディスク予算から PNG と蓄積動画を見積もり、収まらなければフォールバックする。最終合成後は ESR 一時ディレクトリを消す（KEEP_WORKDIR 時も同じ）。PNG（RGB）から中間動画へ戻すときは `out_color_matrix=bt709:out_range=tv` で変換し、ESR の PNG に無い primaries / transfer は `setparams` でフレームに付ける（省くと BT.601 で変換されて紫・ピンクが明るくなり、タグの無いクリップと Anime4K のクリップの継ぎ目で QC のスキャンがフィルタを作り直して ebur128 が途中から測り直す）。龍のクリップ（14 秒・2.81 倍）で Anime4K 12 秒に対して 129 秒、still は 4.7 秒（2026-11-22 実測）。
- 縦長のプリセット（`config-shorts*.json` と `config-sake.json`）の補正は `Restore_CNN_Soft_M` + `Upscale_Denoise_CNN_x2_M`（Anime4K 公式の Mode B の復元 + 拡大時のノイズ除去）。横の既定の `Restore_CNN_M` は、2〜3 倍に拡大する縦の前景では YouTube 圧縮のブロックや線まわりのノイズまで強調して輪郭がギザギザになるため。O3kaWzTJW_s のショート（83 秒）で作成時間は 111 → 105 秒と変わらず、同じ crf でファイルが 7% 小さくなった（2026-11-22）。
- クリップJSONの `effects.reframe: false` で個別OFF、`{"x":0.8,"y":0.7,"zoom":1.2}` で手動焦点と倍率の下限を指定（全体OFFでも有効）。zoomのみなら検出を継承。reframe中は `effects.zoom` と `effects.avoidFace` / `telops.serif.avoidFace` を警告してスキップする。個別OFFのクリップは従来のscale+padへ戻る。
- `output.split` は既定null。`{"by":"stream","minSec":10}` で、選択・除外・並び替え・limit 後のクリップ列を**連続する**同じ videoId の塊へ分け、合計尺が minSec 未満なら次の塊を足し、短い末尾だけ直前へ寄せる。尺は各 `endTime - startTime` の和で、OP/カード/ED は含まない。離れた位置で再登場する配信は別の塊。全体が短ければ1本になる。`targetSec` を足すと、塊を割らずに各パートの尺が targetSec に近くなる切り方（(尺 - targetSec)² の和が最小）を選び、minSec 未満のパートは作らない（前から詰める方式は余りが末尾の 1 本に溜まり、ガハハの 11 以降を 50 秒で分けると最後が 113 秒になった）。`config-shorts-gahaha-50s.json` はアップロード済みの 01〜10 のクリップを `select.exclude` で除き、残りを targetSec 50 で 25 本（44〜55 秒、末尾だけ 60 秒の塊を含むので 78 秒）にする。`by: "clip"` はクリップ 1 本ずつを塊にして配信の途中でも切る（1 配信の長尺から多数のクリップを取った `config-shorts-yarare-kong2.json` 用。by stream だと配信の数より多くは分かれない）。
- `output.split.maxSec`（既定 null、1 秒以上）は `by: "stream"` のとき、その秒数を超える配信の塊だけをクリップ単位へ分解してから分割する。ほかの塊は保ち、`by: "clip"` では無視する（パート尺の上限ではない）。例: 60.1 秒の塊（25 / 4.9 / 7.5 / 11.2 / 11.5 秒）は `maxSec:30, targetSec:20` で 25 / 12.4 / 22.7 秒になる。
- `<name>-01.mp4`, `-02.mp4` …（1本だけでも `-01`）とし、render.json / youtube.txt / comment.txt / meta.json / QC も同じ連番名で各パートへ出す。自動名の基準日は選択全体の先頭で固定。`--out` のファイル名にも連番を挿入する。`--part N` は分割後の1始まり番号を選び、他パートを描画しない（split 無効・範囲外はエラー）。ffmpeg の解決は全パートを通じて1回。
- `telops.title.layout` は既定 `default`（従来のformat/singleLine）、Shortsは `date-title`。末尾の【…】/『…』をchapterLabelForの最初の置換と同じ規則で取り、タイトル最大2行＋最下行に日付YYYY/MM/DDの1行にする（帯を最下部に置くので、日付が動画の最下部に来る。ユーザー指定）。【の直前・】の直後で改行し、それぞれを幅20（`charWidth`。全角1・半角0.5）ごとに折る。英数字の語の途中や行頭禁則の文字（】など）の前に当たったら行内の最後の空白で折り、空白が無ければ当たらない位置まで戻す（「【Detroit: Become Hum / an】」のような割れ方を避ける）。2行を超えたら2行目を幅19以内＋…にする。このモードはsize/minSize/autoShrink/format/singleLineを使わず、20全角文字が内幅へ収まる最大サイズを算出する（1080幅・左右3.5%=38pxずつで48px）。`box.anchor` は既定 `top`、Shortsは **bottom**。`box.offsetY:0` はユーザー指定のまま保ち、`minHeight:0.11 / pad:8` で帯の下端を出力下端に付ける（高さ211px、上端1709px）。offsetYは指定した端からの距離で、anchor未指定の上端配置は変えない。日付を帯の1行目に置くので独立したdateは非表示。元動画時刻・進行表示も非表示。
- `telops.serif.layout` は既定 `wrap`（既存のwrapText/autoShrink）、Shortsは `space-lines`。半角スペースと手動改行のみで分け（連続区切りの空行は捨てる）、全角空白を区切りへ変換しない。同じ画面のセリフは全行を同じ大きさにする（ユーザー指定）。最も長い行が内幅に収まる大きさ（上限size）に揃え、合計行送りがmaxHeightを超えたら全行を同じだけ縮める。行の幅はlibassで描くHiraginoの実測（全角1字≈fs×0.66、`GLYPH_RATIO`）で見積もる（「1字=fs」の推定だと実際は約2/3の幅にしかならない）。minSize・自動折り返し・禁則での送り・karaokeは使わない。行ごとのDialogueでも強調記法・outlines・fadeを維持し、行サイズと位置は描画・矩形・QCで共有する。意図した行数や禁則はL0で警告せず、画面外・衝突は検査する。
- Shortsのセリフは **marginH=50/1080（各50px、内幅980px）/ size:0.5（上限960px）**、配色は config-kirinuki と同じピンク文字 FF4FA0＋白縁 9px＋紫 6B3FA0 の外縁 4px＋影 3（白＋濃紫の太縁も試したが、ユーザーの判断でこの配色に戻した）。トランジションの SE は鳴らさない（`transitions.se.enabled:false`、ホイップパンの映像は残す）。`telops.serif.faceRange`（既定enabled:false）で上端〜前髪付近に収める。Shortsは `enabled:true / top:0.02 / minHeight:0.12 / maxHeight:0.30 / fallbackBottom:0.24`。顔の枠の上端をreframeの元座標から実出力へ写し、topからそこまでの高さを12〜30%に制限する。reframeなし・顔未検出・手動焦点で顔サイズ不明のときは固定2〜24%。範囲内で上下中央に置き、合計行送りが範囲を超えると全行を同率縮小する（fitSpaceLinesの0.97の余裕は維持）。狭い範囲を最低12%に広げた場合は前髪への軽い重なりを許す。rangeを`serifOverrides`と同じく共有描画計画から渡し、`serifRange`としてセグメントとstillのJSONへ残す。描画・manifestの行別矩形・QCは同じ計画を使う。描画前のL0は未検出相当の固定範囲で検査する。
- 2026-11-01のデータで、やられ25クリップ→7本（11.01〜51.13秒）、侍73クリップ→23本（10.20〜37.54秒）。本数はクリップの追加で変わるので、`split.test.js` は本数を固定せず「漏れなく分ける・各パートが minSec 以上」だけを実データで確かめる。

- `effects.punchFx`（既定 `enabled: false`、`--punch-fx` / `--no-punch-fx`）はダジャレのオチに集中線と拍子木の SE を付ける。ソース音声と強調記号を除いたセリフの最後のかたまりから Whisper で言い始め・言い終わりを推定し、単一かたまりは中央で分ける。Whisper が使えなければ最後の発話区間、発話も無ければ末尾 1.5 秒を使う。推定は `cache/createVideo/punch/<base>.json` にセリフ・区間・尺のキー付きで保存する。
- 集中線は `parts/focus-lines` を Chrome で透過動画に描き、クリップの ASS（subtitles）の前、whip の前に重ねる。`cache/createVideo/punch-fx/<hash>/` は設定・出力サイズ・尺・draw.js の内容で再利用し、still も同じ計画を使う。`focus` で長さ・中心・線を調整し、`overrides.<base>` の `punch/punchEnd`（クリップ先頭からの秒）、`off/focusY/se:false` で個別に上書きする。`se: null` で効果音なし。
- dev の `/__cv/punch/<config-*.json>/review`（DEV ツールバーの「オチの調整」）で波形・集中線・拍子木を確認し、時刻をプリセットの `effects.punchFx.overrides` に保存できる。保存後は表示された該当パートを `--part N --qc` で作り直す。
- `effects.startSe` は既定 null。`{file, volume: 1, at: 0, fadeOut: null}` で各パートの最初のセグメント（OP があれば OP）に効果音を重ねる。`fadeOut` があれば SE の頭からその秒数で絞って止める。オチ・トランジションの SE と同じ音声グラフで混ぜ、元の音量を保つ。両演出は `render.json` に残し、QC は集中線・SE の区間を避けて比較する。

### クリップごとのキーフレーム切り出し（effects.camera）

```
npm run cropVideo -- --input <mp4> --camera <keyframes.json> --aspect 9:16 --size 1080x1920 --scaler anime4k|lanczos [--out output/crop/x.mp4]
npm run cropVideo -- --clip <base> --aspect 9:16      # public/data のキーフレームと高画質キャッシュで書き出す
```

- クリップ JSON の `effects.camera` に縦横比（`"9:16"` / `"16:9"` / `"1:1"`）ごとのキーフレーム列 `[{ t, x, y, zoom, ease }]` を持つ。`t` は mp4 先頭からの秒、`x` / `y` は枠の中心（元映像の幅・高さ比）、`zoom` はその縦横比で元映像に収まる最大の枠を 1 とした倍率（1〜4）、`ease` はそのキーフレームから次までの動き（`smooth` 既定 / `linear` / `cut` = 次の時刻まで止めて切り替え）。中心は線形、倍率は対数で補間し、枠は毎フレーム元映像の内側に収める。最初より前・最後より後は端の枠のまま。ふつうは切り出しツール（crop.html）で作って保存する。
- createVideo は出力サイズの比で該当するキーフレーム列を選び、あればそのクリップでは reframe・zoom・顔回避を使わない（ログに出す）。無ければ従来どおり。`effects.camera.enabled: false` / `--no-camera` で全体を止められる。拡大方法は JSON に持たず、プリセットの `effects.enhance` に従う。
- 描画は `libplacebo` の `crop_x/y/w/h` に時刻 `t` の式を渡す（フレームごとに評価、小数位置なのでゆっくり寄ってもガタつかない。Anime4K の Upscale_CNN_x2 もそのまま効く。静的 crop との差は PSNR 75.6 dB、CNN 無しとは 35.7 dB）。式は `camera.js` の小さな AST から ffmpeg の文字列（`exprToString`）と JS の評価（`evalExpr`）を作り、`cameraRectAt`（プレビュー・QC・fallback が使う）と一致することをテストで確かめる。書き出した mp4 の各時刻のフレームは、`cameraRectAt` で求めた静的な枠と PSNR 46〜49 dB（crf18 の床）、0.1 秒ずらすと動いている区間で 15〜18 dB。
- libplacebo が使えないときは `sendcmd` で `crop` の w/h/x/y を毎フレーム変えて `scale=lanczos`（整数 px）にし、QC が `camera_fallback` を warn で出す。`sendcmd` で libplacebo の crop を変える方法は通らなかった（Filter not found）。
- 元映像の大きさは回転と SAR を考えた表示サイズ（`ffmpeg.js` の `displayVideoSize`）。ブラウザの `videoWidth` / `videoHeight` と同じ座標になる。
- 波形トリム・切り出しで先頭を切ると、切った位置と新しい末尾に補間したキーフレームを足して `t` をずらす（`shiftCamera`。`effects.zoom.at` は従来どおり補正しない）。
- `cropVideo` は任意の mp4 を同じフィルタで書き出す（fps は元のまま、h264 crf18、音声は `-map 0:a?` で aac）。`--scaler anime4k` は 720p 未満の入力にも Anime4K を掛ける。進捗は `🎬 [<pct>/100] 描画中: <name>` と `✅ 完成: <path>` で出し、設定エディタのジョブ表示がそのまま読める。1080p 7.5 秒の 9:16 書き出しは Anime4K で約 7.6 秒、Lanczos で約 4.4 秒（2026-11-01 実測）。
- render.json のセグメントに `camera`（縦横比・キーフレーム・元寸法・`backend` = libplacebo / sendcmd・fallback）が残る。QC の pHash は `-ss` を `-i` の前に置いて `t` が 0 から始まるため、式ではなく比較時刻の `cameraRectAt` で求めた静的な crop で同じ構図を作る。セリフの範囲（faceRange）は顔が分からないので固定範囲になる。

### 静止画プレビュー（still）

```
npm run -s still -- --config scripts/create-video/config-matome-01.json --still <base>
npm run -s still -- --videoId gr9WJDYS_u0 --still '#3' --at 50% --json
npm run -s still -- --videoId gr9WJDYS_u0 --still <base> --print-ass
npm run -s still -- --config scripts/create-video/config-mone.json --videoId gr9WJDYS_u0 --still <base> --zoom --avoid-face
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --sheet 8
npm run -s still -- --videoId gr9WJDYS_u0 --still '#1' --frames 6
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --still 'card:#2'   # 区切りカード
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --still opening     # OP（ED は ending）
```

- `--still survival` は ED 前の生存時間グラフを本番と同じ `planCardRender` で描く（`endcaps.survival.enabled: true` が必要）。
- 本番と同じ `planClipRender → buildAss → subtitles` を通し、1 フレームだけ PNG に焼く。reframe は既定で設定どおり適用し、顔検出・crop・Anime4K 拡大も共有する。`--part N --still '#1'` はそのパートの先頭。part 指定無しの `#N` は選択全体の順番で、番号表示・トランジションは所属パート内の条件に揃える。`--print-ass` は従来どおり検出・動画フィルタを実行しない。
- Real-ESRGAN の still も本番と同じ fps 列の後で対象の1枚だけを選び、同じ ESR・lanczos・可逆中間動画を通す。backend は設定と still のキャッシュキーに含める。start_time が0.0167秒のソースでは fps の初期 PTS を保持し、外部前景を `settb/setpts` で同じ時刻に置く。時刻・色の検証値は `docs/tasks/11-22-enhance-realesrgan.md` を参照。
- 区切りカード（`card:<base>` / `card:#N`）と OP / ED（`opening` / `ending`）も同じ考え方で、`planCardRender` と `buildCardVideoGraph` を本番（`card.js`）と共有する。背景・サムネイル・ASS の入力は本番と同一で、音声グラフだけ外す。`endcaps.*.video` に完成動画が指定されていればその動画から抜く。サムネイルはキャッシュ済みのものだけを使い、未取得なら `thumbnail_missing` を出して背景だけで描く。
- `-ss` は `-i` の後に置く。libass と zoom の PTS を本番フィルタチェーンと揃えるため。`-vf` 経路では `trim=start=<t-0.5 秒を 1/fps に切り下げ>` を本番チェーンの前に置き、それより前のフレームはデコードだけで捨てる（pts は保たれるので PNG は全フレーム処理と md5 一致。zoom punch の `filter_complex` は `setpts=PTS-STARTPTS` があるため前置しない）。
- 既定では zoom・顔回避は OFF で、テロップ位置は不変。`--zoom` `--avoid-face` で opt-in でき、顔検出が走ると +2〜3 秒ほど掛かる。
- `source: cache` のキャッシュミスでも yt-dlp は起動しない。期待パスを `source_missing` warning に出す。
- 256x144 の既存 mp4 を 1080p へ拡大する場合は `source_upscaled` を出す。
- 出力は既定で `cache/createVideo/preview/<preset>/`。単体 still は `<base>-t<sec>.png`、シートは `sheet-<n>x<cols>.png`。
- `--json` は 1 行 JSON。主要キーは `ok,out,assPath,at,requestedAt,index,total,clip,size,source,zoom,avoidFace,enhance,reframe,camera,elements,overlays,warnings,key,ms`。
- 2026-09-11 実測（1080p 出力）: ffmpeg 単体 約 0.6 秒、`renderStill` を同一プロセスで繰り返すと約 0.7 秒/枚（`resolveFfmpeg` はプロセス内で 1 回だけ）、CLI は node 起動込みで約 0.9 秒。`config-mone` の `--zoom --avoid-face` は顔検出込みで約 3.7 秒。3 セルの `--sheet 3` と `--frames 4` はどちらも約 1.2 秒。
- 本番との一致は「完成セグメントから抜いたフレームとの PSNR」で確認する。値は内容依存で、既定プリセットは 41 dB、zoom 全編は 37 dB。どちらも静止画を x264 crf23 で往復させた圧縮の床（39 dB / 36 dB）と同じ帯にあり、t±1 フレームとは 8 dB 以上離れる。ASS は `--print-ass` で本番 `clip-NNNN.ass` と完全一致する。
- カード / OP / ED も同様に、既定プリセットで 39.3 / 41.3 / 43.4 dB（それぞれの圧縮床は 40.8 / 42.7 / 44.9 dB）。ASS は本番 `card-NNNN.ass` / `opening.ass` / `ending.ass` と完全一致する。カードは背景がほぼ静止しているため t±1 フレームでも PSNR が下がらず、一致の根拠は ASS の一致と圧縮床との距離で見る。

## 生成動画の自動品質レビュー（QC）

`createVideo` の生成物を「意図（レンダー設定）と実物（ffprobe 実測）の差分」として検査する。

```
npm run qc -- --video output/xxx.mp4        # 既存 mp4 を単体レビュー
npm run qc -- --preflight --videoId xxx     # 生成せず L0 だけ（ffmpeg 不要・数十ms）
npm run qc -- --all [--dir output]          # ディレクトリ内の mp4 を一括レビューして表で出す
npm run qc -- --video xxx.mp4 --contact     # 代表フレーム一覧 PNG を書き出す
npm run qc -- --video xxx.mp4 --review      # 上記を claude CLI に読ませて指摘を書き出す（非ゲート）
npm run createVideo -- --videoId xxx --qc   # 生成前 L0 + 生成後 L1
```

- 実装は `scripts/create-video/qc/`（index/manifest/report/checks/*）。しきい値は `config.qc.*`。
- `--qc` を付けると生成時に `output/<name>.render.json`（レンダーマニフェスト）を書き出す。セグメントの実尺・テロップ矩形・zoom・concat 経路を残し、QC の期待値にする。`config.qc.manifest: false` で抑止可。manifest は `--qc` なしの通常実行でも書き出す（出力が 1 ファイル増えるだけで mp4 は変わらない）。
- **L0（生成前・ffmpeg 不要）**… 素材存在、テロップのはみ出し・重なり、autoShrink の張り付き、行数、禁則残存、クリップ重複、`--order` の単調性、チャプター要件。error があればエンコードを始めずに止める。`npm test` でも回る。
- `qc.allowEmptySerif: true` はセリフなしのクリップを許可し、個別の `static_serif_empty` 警告を件数付きの `static_serif_empty_allowed`（info）1 件にまとめる（0 本なら出さない、既定 false）。
- **L1（生成後）**… 署名と総尺、クリップ実尺とトリム期待尺の差（`clip_duration_mismatch`、`qc.thresholds.clipDurationMs` 既定 250ms。`expectedSec` の無い旧 manifest は対象外）、A/V 尺差（`probe_av_duration_gap`、`qc.thresholds.avGapMs` 既定 50ms）、音声 pts の穴（`probe_audio_pts_hole`、`qc.thresholds.audioHoleMs` 既定 10ms）、concat 経路、A/V 同期（音声相互相関）、クリップ同一性（pHash）、音量（ebur128）、無音、黒、フリーズ、テロップ焼き込み（矩形内の塗り色一致率）、概要欄の時刻。A/V 尺差と pts の穴は ffprobe だけで測れるので python 不在でも必ず効く。
- `sync_audio_drift` は出力を `-ss` で切り出して相互相関を取るため **pts を尊重した位置**を測る。サンプル列を連結し直す測り方（wav に落として numpy で切る等）では pts の穴が消えて 0 に見えるので、検証には使わない。
- 出力は `output/<name>.qc.json` と `output/<name>.qc.md`。**終了コードは error が 1 件以上で 1、warn / info のみなら 0。**
- `--contact` は各クリップの代表フレームをラベル付きで並べた `output/<name>.contact.png` を書き出す。`--review` はそれを `claude` CLI に読ませて `output/<name>.review.md` に指摘を残す。どちらも結果は info 扱いで、**合否には影響しない**（LLM の出力は非決定的なため）。
- render manifest には mp4 のサイズと SHA-256 が入る（version 2）。古い manifest が残っている場合は `manifest_stale` を error にする。検証目的で無視したいときだけ `--allow-stale-manifest` を使う。
- テロップの衝突は「不透明なボックスがあればボックス、無ければ行ごとの文字矩形」で判定する。`title` のボックスは全幅の背景バーで date と progress がその上に乗る意図的なデザインなので、判定から除く。
- ASS 出力は `scripts/create-video/__fixtures__/ass-golden.json` で固定している（3 プリセット × `public/data` 全クリップのハッシュ + 要注意 15 件の全文）。テロップ描画を意図的に変えたときは `npm run golden:ass` で更新する。`wrap-golden.json` は別物で再生成禁止。
- 音量の目標は **-23 LUFS ±2**（取り込み側の `ffmpeg-normalize` が EBU R128 / -23 LUFS で揃えるため）。YouTube 基準に寄せたい場合は `config.qc.thresholds.integratedLufsMin/Max` を変更する。
- 区切りカード・OP・ED は静止画背景で無音なため、manifest がある場合はフリーズ・無音・音量差の検査をクリップ区間だけに限定する。
- `reframe` は枠（はみ出し込みのframe）・重なりのcrop・元寸法・焦点の出所（face/manual/config/center）・顔高さ比faceHeight・pick・target・zoom・zoomReason（min/center/face size/cap）・zoomNeeded・fill（未使用null）・前景の出力矩形・fallbackを各セグメントに残す。顔未検出は `reframe_face_fallback` warn、余白使用は `reframe_fill` info。pHashは共有のreframeFiltersで同じ構図を再現する。serifRangeがある新構図では範囲下端＋2.5%より下（最小25%）〜75%を比較し、上のセリフと下のタイトルを避ける。比較余地が5%未満ならinfoでskipする。旧構図の範囲は維持する。space-linesのテロップにはlineSizes/lineRectsも残す。
- `camera` は縦横比・キーフレーム・元寸法・backend・fallback を各セグメントに残す。libplacebo が使えず sendcmd + Lanczos で切り出したクリップは `camera_fallback` warn。
- `effects.enhance` を設定したのに libplacebo 不可やシェーダ欠落で補正なしになったクリップは `enhance_fallback` を warn にする。manifest のセグメントに `enhance`（`applied` / `backend` / `restore` / `upscale` / `from`、ESR は `model/scale/frames/esrMs`、フォールバック時は `fallback/reason`）が残る。
- テロップの衝突は重なり面積比（既定 0.2）で判定する。文字矩形の幅は `charWidth` 推定で実測より広く出るため、端が触れただけでは error にしない。

注意:
- manifest が無い mp4 でも動くが、位置ズレ・クリップ抜け・焼き込み・音量差の検査は info で skip する。
- 日本語 OCR 辞書が無い環境を前提に、**文字認識には依存しない**。テロップは矩形と塗り色でのみ検証する。
- A/V 同期と pHash には python（numpy / cv2）が必要。無ければその検査だけ skip して続行する。

詳細は docs/tasks/09-10-video-qc.md を参照。

## YouTube アップロード

createVideo の mp4 と付随ファイルを非公開で上げ、サムネイルとコメントまで投稿する。公開への切り替えは Studio で手作業か、`--publish-start` で公開予約する。

```
npm run upload -- --login                    # 初回の OAuth 認可（macOS は open、WSL は Windows の既定のブラウザで開く）
npm run upload -- --video 'output/shorts/*.mp4' --dry-run
npm run upload -- --video output/0_reviewed/example.mp4
npm run upload -- --video output/0_reviewed/example.mp4 --retry-video
npm run upload -- --video a.mp4 --video b.mp4 --publish-start 2026-11-22T18:00+09:00 [--publish-interval-hours 24]
```

- `--publish-start`（タイムゾーン付きの日時だけ受ける）で公開予約する。`--video` の順に開始日時から `--publish-interval-hours`（既定 24）ずつずらした日時を `status.publishAt` に付けて送る。非公開のまま予約され、その時刻に YouTube が公開する。10 分より先でない日時は事前検査で error。upload.json に `publishAt` が残り、同じ一覧で再実行すれば各動画の日時は変わらない（glob は名前順なので、順番を決めたいときは `--video` を並べる）。`--source-playlist` とは併用できない。権利の最終確認などは予約の時刻までに Studio で済ませる。

- 実装は `scripts/youtube-upload/`。認証情報は `.env.local` の `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REFRESH_TOKEN` / `YOUTUBE_CHANNEL_ID`。優先順位はプロセス環境変数 > `.env.local` > `.env`。`VITE_` を付けない。Google Cloud でデスクトップアプリ用 OAuth クライアントを作り、同意画面を本番にして使う。
- `--login` は 127.0.0.1 の空きポートで OAuth（PKCE、offline、consent）を受け、認可されたチャンネルを表示する。設定済み ID と違えば token を保存しない。token 行と、未設定時のチャンネル行だけを書き換える。認証情報は端末に出さない。
- 字幕: mp4 の隣の `<名前>.<言語>.srt`（例 `01-obs-lag.en.srt`。言語は `en` / `pt-BR` の形）があれば、コメントの後に `captions.insert`（1 本 400 ユニット）で言語ごとに送り、upload.json の `captionIds` に残す。動画・サムネイル・コメントが済んだ記録でも、送っていない字幕があれば同じコマンドで字幕だけ送る。`--no-captions` で送らない。
- 付随ファイルは mp4 の隣 → output → output/0_reviewed。meta / youtube は必須、サムネイルとコメントは無ければ省略する。`--title` でタイトルを上書き、`--no-thumbnail` / `--no-comment` で段を省略できる。`--video` は繰り返し指定と glob に対応し、順に処理して失敗時は止まる。
- 事前検査は通信なし。タイトル 1〜100 文字・概要欄 5,000 バイト・両方の `< >`、タグ合計 500 文字（カンマと空白入りタグの引用符も含む）、サムネイル jpeg/png・50MB、manifest v2 の SHA-256、QC の error、二重アップロードを検査する。全候補の error が無い場合だけ送信する。QC は SHA が一致した manifest の隣にあるものだけ採用する。QC の error を目視で誤検出と確かめたときだけ `--allow-qc-error` で警告に下げられ、upload.json に `qcErrorAllowed: true` が残る（qc.json の形式不正は下げない）。
- 送信前にチャンネルを再確認する。`privacyStatus: private` は固定。動画は公式ライブラリの multipart 一括送信で、自動再送しない。`<name>.upload.json` に段ごとの結果とコメント ID を残し、再実行では未完了の段から再開する。API の失敗は、HTTP ステータス・応答の reason（例 `uploadLimitExceeded`）・応答の文言・通信エラーのコードだけを端末に出し、upload.json の `failures`（直近 10 件。送り直しが成功しても消さない）にも残す。例外そのもの（リクエスト本文・認証ヘッダーを含みうる）は出さない。送信中の中断も含め動画送信は `failed` を残すので、Studio で動画が無いことを確認してから `--retry-video`。SHA が変わったら古い動画を Studio で削除してから記録を削除する。
- `--source-playlist`（`[--playlist-privacy unlisted|public|private] [--playlist-title <text>]`、既定は限定公開・`【出典】<upload.title>`）は、動画は送らずに meta.json の `sources`（元配信、初登場順）を 1 本の再生リストにまとめる。元配信が多くて概要欄（5,000 バイト）に出典 URL が入りきらないとき、概要欄にはこの再生リストのリンクを載せる（ガハハは 159 本で URL だけでも 7,639 バイト）。`<name>.playlist.json` に再生リスト ID と追加済みの項目を残し、再実行では作り直さず、再生リスト側の項目も読んで未追加分だけ足す。割り当ては作成 50 + 1 本 50 で、159 本だと約 8,000 ユニット（既定の 1 日上限 10,000、動画の送信は 1,600）なので、動画の送信とは別の日に流す。実装は `playlist.js`。
- プリセットの `upload.title` は `{category}` / `{title}` / `{date}` / `{serif}` / `{serifs}` / `{n}` / `{part}` / `{parts}` を createVideo が解決して meta.json に書く。`{serifs}` は全クリップのセリフを「 / 」でつなぎ（公開済みの Shorts のタイトルの付け方。Shorts のプリセットはこれを使う）、100 文字を超えたら末尾のセリフから丸ごと外す。それでも超えたら全セリフ、先頭のセリフ、配信タイトルの順に「…」で詰める。未指定なら upload の `--title` が必要。`categoryId` は既定 `24`、`containsSyntheticMedia` は既定 false。設定エディタの「概要欄」で編集できる。`summary.maxBytes` は既定 5000 で概要欄の超過を警告する（既存の maxChars とは独立）。
- 完了後は Studio で権利の最終確認（二次創作ガイドライン・コラボ相手の条件・出典・非公式表記）、コメントのピン留め、終了画面、公開への切り替えを行う。分割コメントの 2 個目以降は先頭への返信になる。
- テストは `scripts/youtube-upload/*.test.js`。偽クライアントと一時ディレクトリだけを使い、実 API や手元の認証情報には触れない。

詳細・Google Cloud の準備・残件は docs/tasks/11-03-youtube-upload.md を参照。

## 設定エディタ（dev 専用 GUI）

`scripts/create-video/config*.json` を GUI で作成・編集・プレビュー・実行する。dev サーバ専用で、`vite build` には入らない。

```
npm run dev                 # いつもの dev サーバ
npm run editor              # /mone-button/editor.html を開く
http://localhost:5173/mone-button/editor.html?tab=preview&preset=config-mone.json
```

- 画面は `クリップ`（select の編集、files + as-listed のときドラッグ&ドロップ / Alt+↑↓ で並べ替え、「この選択を files に固定」）/ `プレビュー`（`npm run still` と同じレンダラで 1 フレーム、矩形オーバーレイ、セリフ改行の試し、`public/data に保存` と `プリセットに保存` の 2 ボタン。`OP / カード / クリップ / ED` の切り替えで区切りカードと OP/ED も見られる）/ `設定`（`config.schema.json` から生成したフォーム。明示 / 継承 / 未保存の 3 状態、× で継承に戻す、「継承項目を隠す」で差分ビュー）/ `ビルド`（`--limit` などを選んで createVideo を起動、SSE ログ、結果の動画・QC・コンタクトシート）/ `概要欄`（`.youtube.txt` / `.comment*.txt` / `meta.json` のコピー）。「＋ 新規」で `config-<name>.json` を空または複製で作る
- 設定フォームの種類は `$defs` の名前で決まる（`scripts/dev-server/lib/schema-walk.js` と `src/editor/schema-form/resolveSchema.ts` の `SPECIAL_DEFS`）。縁取りの配列（`$defs/outlines`）は 1 層 1 行の専用欄、`transitions` は「効果」タブに出る。オブジェクトの配列を新しく足すときは専用の種類を作らないと `schema walk classification` のテストが落ちる
- 保存は **`raw ∪ dirty`**（触った項目だけをファイルへ当てる）。解決済み全体や DEFAULTS からの差分は書かない。空 patch の保存は無変更。検証失敗でも保存は止めない
- 未保存の draft は `cache/createVideo/editor/<preset>.draft.json` に書き、検証（`runPreflight`）とプレビュー（`renderStill`）はそれを `--config` で読む。ビルドは保存済みプリセットで走る
- still / シートのキャッシュキーには入力ファイル（クリップ JSON・`public/videos`・高画質キャッシュ）の mtime と size が入る（`stillFileStamp`。クリップとカードはそのクリップだけ、OP / ED とシートは全件）。エディタ側の LRU もクリップの更新時刻で外すので、波形トリムや保存の後に古い画像は返らない
- API は `/__cv/*`（`plugins/vite-plugin-create-video.ts` → `scripts/dev-server/handlers/*.js`）。ハンドラは遅延 import なので **`scripts/dev-server/**` や `scripts/create-video/**` を直したら dev サーバを再起動する**（`r` + Enter）
- ガード: ループバック以外・Origin 不一致・`Sec-Fetch-Site: cross-site` は 403、プリセット名は `config-*.json` のみ、`/file` は kind ごとに基底ディレクトリ固定、ビルドオプションは allowlist。子プロセスは detached でグループ化し、cancel / サーバ close / Ctrl-C でまとめて止める。残った場合は `pkill -f create-video/index.js`
- テストは `scripts/dev-server/**/*.test.js`（`npm test` に含まれる）。ブラウザ操作テストは無いので、UI は headless Chrome のスクリーンショットで確認する（`?tab=` / `?preset=` / `?job=` / `?kind=` で初期状態を指定できる）

詳細は docs/tasks/09-11-config-editor.md を参照。

### 画面のスクリーンショット（shots）

エディタの各タブを headless Chrome で撮り、コンソール出力も拾う。UI を直したときの目視確認と
リグレッション検出に使う。

```
npm run shots                                # config-matome-01.json の 5 タブ
npm run shots -- --preset config-mone.json --tab preview,build
npm run shots -- --tab preview --kind card       # 区切りカードのプレビュー
npm run shots -- --strict                    # コンソールに深刻な出力があれば exit 1
npm run shots -- --page crop --clip <base> --at 1.5   # 切り出しツール（crop.html）
npm run shots -- --page clip-edit --clip <base> --viewport   # クリップ編集モーダル（dev の ?edit=<base>）
```

- 実装は `scripts/ui/shots.mjs` と `scripts/ui/cdp.mjs`（Node 組み込みの WebSocket だけで CDP を話す。依存は増やさない）。
- Chrome の `--screenshot` フラグは使わない。あれは「読み込みが落ち着いた」と Chrome が判断した瞬間に 1 枚撮って終わりで、後から届く `/__cv/clips` や `/__cv/still` の結果が写らず、さらに PNG を書いた後もプロセスが終了しない。CDP で `Page.loadEventFired` の後に `--settle`（既定 2500ms）待ってから `Page.captureScreenshot` する。
- 既定はページ全体（`Page.getLayoutMetrics` の高さ）。`--viewport` でビューポートだけにできる。
- dev サーバが動いていなければ自分で `npm run dev` を起動し、撮り終えたら止める。
- 出力は `cache/ui-shots/<preset>-<tab>.png` と `<preset>-console.log`（gitignore 済み）。
- `console.error` / 例外 / `net::ERR` / `Failed to load resource` / React の `Warning:` を要注意として数える。1 枚あたり約 2.8 秒。

## 切り出しツール（crop.html、dev 専用）

任意の動画をドロップし、元映像の上の枠とキーフレームで切り出し・拡大する。dev サーバ専用で、`vite build` には入らない。

```
npm run crop                # /mone-button/crop.html を開く
http://localhost:5173/mone-button/crop.html?clip=<base>&at=1.5&aspect=9:16
```

- dev サイトからも開ける。DEV ツールバー（並び替えの下）に「切り出しツール」「設定エディタ」、クリップ編集モーダルのファイル名の下に「切り出しツールで開く」（`crop.html?clip=<base>`）があり、どちらも別タブで開く。同じ所の「元動画を開く」は、YouTube の元配信を今のトリム位置（`trimming.startTime` の秒を切り捨て）から別タブで開く（`clipUrl` は取り込み時の窓の先頭なので、トリム後はずれる）

- 画面: 左に元映像と切り出し枠（中をドラッグで移動、四隅のドラッグとホイールで倍率、外を押すとそこへ中心を移す。枠の外は暗くする）、右に完成形の目安（ブラウザの拡大）、下にタイムライン（◆ = キーフレーム、帯の色 = 区間の動き。帯を押してシーク、◆ を横にドラッグで時刻変更）、数値欄、書き出し、クリップ。縦横比 9:16 / 16:9 / 1:1 ごとにキーフレームを別に持つ
- 枠を動かす・数値を変えると、再生位置のキーフレームを書き換える（無ければその時刻に差し込む）。再生中に枠を触ると止める。キーボード: Space 再生 / K 追加 / Delete 削除 / ←→ 1 フレーム（Shift で 1 秒）/ [ ] 前後のキーフレーム
- 読み込んだ動画はすぐ object URL で表示し、裏で `POST /__cv/crop/upload` に本文のまま送る（`cache/crop/uploads/`、上限 4GB、新しい 10 本だけ残す）。ファイル名が `public/data` のクリップ名なら照合し、保存済みのキーフレームを読み込む。サーバ上に同じ大きさの元動画（高画質キャッシュ・`public/videos`）があればアップロードを省く
- 「高画質で確認」（`POST /__cv/crop/still`）は本番と同じ拡大で 1 枚だけ描く（`-ss` を `-i` の前に置き、枠は時刻で求めた静的な値。1080×1920 の Anime4K で約 1.2 秒）。「書き出す」（`POST /__cv/crop/export`）はキーフレームを `cache/crop/jobs/` に書いて `cropVideo` を走らせ、`output/crop/<名前>-<縦横比>-<日時>.mp4` に出す。ビルドと同じ JobManager を共有するので、どちらかの実行中にもう片方を始めると 409（画面で知らせる）。ログ・キャンセルは `/build/<id>/*`
- クリップと照合できたら「クリップに保存（縦横比）」で `/__data/save` に `camera: { aspect, keyframes }` を送り、`effects.camera[aspect]` だけを書き換える（`keyframes: null` で消し、空になった `camera` / `effects` も消す）。保存すると createVideo の本番・still・QC にも効く
- 元動画はブラウザに実パスを渡さず `upload:<id>` / `cache:<base>` / `public:<base>` で指す（`scripts/dev-server/lib/crop-source.js`）。`/file?kind=crop-source`（Range 対応）と `kind=crop`（書き出し結果）で配る
- プラグインは経路を先に決め、`rawBody: true` の経路（アップロード）だけ JSON の解析を飛ばして `video/*` と `application/octet-stream` を許す。loopback・Origin・Sec-Fetch の検査は他の経路と同じ
- 実装は `src/crop/`（`CropApp` / `SourceView` / `OutputPreview` / `Timeline` / `KeyframeFields` / `ExportPanel` / `ClipPanel`）と `scripts/dev-server/handlers/crop.js`。枠の計算はブラウザも `scripts/create-video/camera.js` を import して本番と同じ式を使う
- UI の確認は `npm run shots -- --page crop --clip <base> --at 1.5 --aspect 9:16`

詳細は docs/tasks/11-01-crop-camera.md を参照。

## サムネイル（thumb.html、dev 専用）

横のまとめ動画の YouTube サムネイルをブラウザの canvas で作る。1280×720。`npm run thumb`、DEV ツールバーの「サムネイル」、設定エディタの概要欄の「サムネイルを作る」から開く。本番ビルドには含めない。

- `thumb.html?base=<出力名>&template=<name>`。output直下と0_reviewed直下のmp4を選び、meta・renderを両方から探す。クリップ一覧の構築ではffprobeを呼ばない。Shortsは対象外。
- 切り抜き風3テンプレート（左タイトル / 帯とコマ / 中央と左右の顔）から始め、レイヤーを移動・拡大・回転・並べ替え・複製・非表示・ロックできる。文字・図形の追加、画像差し替え、テンプレート保存に対応。矢印1px（Shiftで10px）、Delete、⌘Z / ⌘⇧Z。右下の再生時間領域は表示切替できる。
- コマは高画質キャッシュのみ。Anime4Kを要求し、Vulkanや描画が失敗したらLanczosへ戻して画面で知らせる。最大2560×1440のRGB PNG。recipeをプロジェクトに保存するのでキャッシュ削除後も再生成できる。
- もねの透過切り抜きは94枚（`assets/face-focus/`。公開サイトに載せないため public/ の外に置く。置き場所は `thumbnail-paths.js` の `thumbnailDirs().faces`）。rating順・種類フィルタ付き、一覧は256pxプレビュー。アップロード画像はPNG / JPEG / WebP（20MiBまで）をoutput/thumbnail-assetsに保持。
- Google Fontsの日本語OFLフォント26種を使用（2026-11-16 に汎用のゴシック体 8 種とバラエティ向き 8 種を追加。太さと公式metadataの根拠はタスク文書）。Darumadrop One・Rock 3D はかなと英数字だけ、Chokokutai も漢字 1 字だけで、漢字は代替フォントで描かれる（かなや数字の見出し向き）。Google Fonts 以外は入れない（ユーザー判断）。各familyのCSSと実文字列のfontロードを待って描く。フォントはプロパティ欄の見本付きの一覧（`src/thumb/FontPicker.tsx`。種類と注記は `fonts.ts`）で選ぶ。各項目は選んでいる文字の層の本文をそのフォントで描き、乗せる（フォーカスする）とキャンバスに即反映、クリックで確定（履歴 1 回）、一覧から外れる・Esc で元に戻す。編集の start / move / end（ドラッグと同じ）を使う。フォントを替えたときの太さは、今の太さが無ければ一番近いもの。文字の強調はASSと同じ `{語}` / `{語|RRGGBB}`。多重縁取り、画像の白フチ・影・反転・ぼかし・明るさ、矩形と文字色（行ごと / 全体）のグラデーションに対応。
- 保存はmp4の隣の `<base>.thumbnail.jpg` / `.png` と `.thumbnail.json`。出力なしはoutput/thumbnailsへ。JPEGは0.92から品質を下げて2MiB以内に収め、PNGの超過はエラーにする。表示と保存は同じrenderProjectを使う。
- 実装はsrc/thumbとscripts/dev-server/handlers/thumb.js。共有形式の検証はscripts/create-video/thumbnail.js、強調解析はemphasis.js。サムネイルのAPI・kind・キャッシュはthumbnail名に統一し、従来の配信サムネイルkind=thumbとは区別する。
- POSTの画像経路だけraw MIME型を指定する。上限付き書き込みはcropと共通。一時ファイルからrenameし、容量超過・中断で既存データを壊さない。テンプレートはscripts/create-video/thumbnail-templatesのJSONでgit管理する。
- `npm run shots -- --page thumb --base <出力名> --template kirinuki-left-title,kirinuki-band-frame,kirinuki-center-duo`。描画完了のdata-readyを待つ。ハンドラ変更後はdevサーバを再起動する。
- 2026-11-02 に Chrome で確認: 3 テンプレートの表示、ドラッグ・拡大・元に戻す・文字編集・コマともねの差し替え・保存（1280×720・約 230KB。画面の canvas と構図が一致）、Anime4K のコマ抽出（2560×1440・rgb24）、Google Fonts の描画、レビュー済み出力の横への保存。
- 切り抜きは正方形で切られているので、白フチは画像の矩形の内側だけに描く（切り口に白い線を出さない）。

詳細・判断・検証残件は docs/tasks/11-02-thumbnail.md を参照。

## あいさつバトル（battle.html、本番は未公開）

カテゴリ「あいさつ」の 2 本を聞き比べて新しい配信を当てる 1 人用のゲーム。出題・採点は `src/battle/game.js`（テストは `scripts/battle/game.test.js`）。仕様は docs/feature/0014-aisatsu-battle.md。

- 本番公開は保留している。`vite.config.ts` の build 入力に `battle.html` を入れず、メインのヘッダーのリンクも `import.meta.env.DEV` のときだけ出す。dev サーバでは `/mone-button/battle.html` で遊べる。公開するときは両方を戻す。
- 画面の確認は `npm run shots -- --page battle --seed 42`。

詳細は docs/tasks/11-27-aisatsu-battle-solo.md を参照。

## 音MAD の素材出力（otomad）

曲に合わせて声を音程合わせした音MAD を、Premiere Pro で仕上げるための素材一式として `output/otomad/assets-NN/`（既存の最大番号 + 1）に書き出す。最初のプロジェクトは天国と地獄（`assets/create-video/aux-enfers.mp3`、ポケットサウンド）の山場。

```
npm run otomad                                   # 既定プロジェクト tengoku-to-jigoku
npm run otomad -- --no-download --no-pitch-pack --candidates 2   # 軽い確認用
npm run otomad -- --import-boundaries output/otomad/assets-01    # 手で直した音節境界を取り込む
```

- 入力は `scripts/otomad/projects/<name>/` の project.json（拍・範囲・区間ごとの声・笑い声の小節の規則・句末アクセント・候補数・出力 1920x1080 60fps 48kHz）、melody.json（主旋律）、boundaries.json（手で決めた音節境界。public/videos の mp4 先頭からの秒）、plan.md（AI の編集方針）。拍 b の時刻 = offsetSec + b × 60 / bpm（天国と地獄は 168 BPM・0.045 秒・2 拍/小節）。旋律と拍は 2026-11-11 に一度だけ解析した値（essentia Melodia + basic-pitch。ツールの実行には Python は要らない）。
- 出力: README.md（Premiere での手順）、編集方針.md、`premiere/<name>.xml`（FCP7 XML。V1 映像、A1 曲、A2 旋律の声、A3 句末アクセント、A4 声の完成ミックス＝無効、小節・句頭・演出のマーカー）、beats/、melody/（json・csv・mid・正弦波 guide.wav）、score/（譜面）、audio/（backing・voice-mix・mix・events/）、video/cut/（拍に合わせて切った高画質映像）、video/preview.mp4（AI 案の通し。反転と中心ズームを焼く）、samples/（カテゴリごとの候補。clip.mp4・clip-hold.mp4・clip.wav・spectrogram.png・units.json・units/・units-clean/・pitch/<音名>.wav）。全 1 回で約 7 分・約 260MB。
- **声の頭はサンプル単位で拍に合わせる**。FCP XML はクリップ位置がフレーム単位なので、events の各 WAV の先頭に「直前のフレーム境界から声の頭までの無音」を足し、フレーム境界に置く。子音は最大 60ms 拍の前に出し、母音の始まりを拍に乗せる。
- 声は rubberband（`-3 -F`、R3・フォルマント保持）で音節ごとに音高を変える。f0 は YIN。オクターブは声ごとにずらし量の中央値が最小になる -24/-12/0、笑い声だけ音ごと。長さは次の音の頭まで（最大 1 拍）。
- samples の clip.mp4 は高画質キャッシュを 1920x1080・60fps 一定に変換したもの（キャッシュは 30/60fps が混在し、XML の in/out の解釈がぶれるため）。元動画が足りない所は Time Remap ではなく最後のフレームを止めた clip-hold.mp4 を置く。高画質と public/videos の時間差は音声の相互相関で測り、声は高画質の音声から切る（境界と clip.wav は public/videos 基準のまま）。
- 候補の高画質は createVideo と同じ `downloadHighQuality(normalize: true)` で、各カテゴリ上位 `downloadPerCategory`（5）件と使う素材だけ取る。音節の自動区切り（source: auto）は精度が低いので、使う素材は boundaries.json に手で決めた境界を入れる。「ガハハ」カテゴリの声は本人の笑い声ではなくダジャレ（チャットの反応が「ガハハ」）。「自立侍」は連濁して「じりつざむらい」。
- ffmpeg は `FFMPEG_BIN` があればそれ、無ければ createVideo の `resolveFfmpeg`（ffmpeg-full）。ffmpeg-full なら spectrogram に音節と秒数の文字を描く。rubberband・xmllint が必要。
- テストは `scripts/otomad/*.test.js`（`npm test` に含まれる）。Premiere Pro 本体での XML の読み込みは未確認。

詳細・判断・検証結果は docs/tasks/11-11-otomad-assets.md を参照。

## 長尺配信のやられ・叫び集（yarare）

手元にある長尺配信の mp4 から、ゲームでやられた所と叫んだ所を自動で探し、まとめ動画（全部版・厳選版・Shorts）にする。確認ページ（調整のページ）は dev サーバの `http://localhost:5173/__cv/yarare/<name>/review` で開き、「保存」で選択の JSON へ直接書く（チャットへのコピペは要らない。`scripts/dev-server/handlers/yarare.js`）。dev サイトの DEV ツールバーにプロジェクトごとの「やられ確認: <name>」リンクがある（設定と選択のあるプロジェクトを `/__cv/yarare/projects` で取る）。ページ構成・データ構成・変更の文字の決まりは docs/feature/0015-review-page.md（他のツールで同じ確認が要るときもこの形で作る）。最初のプロジェクトはスーパードンキーコング2 の #19（FRDMvO4-PIs、`cache/mone-kong-19.mp4`）と最終回のクルール戦（r9nast8PwPA、`cache/mone-kong.mp4`）。手元のファイルは YouTube と同じ時刻（既存の高画質キャッシュとの音声の相互相関でずれ約 0.03 秒）。

```
LIVE_CHAT_PARQUET=<yt-comment-archiver の live_chats.parquet> npm run yarare -- scan --project kong2-krool
npm run yarare -- candidates --project kong2-krool
npm run yarare -- transcribe --project kong2-krool [--kinds death+scream,death] [--min-score 1.2]
npm run yarare -- draft --project kong2-krool [--best 40] [--force]
npm run yarare -- review --project kong2-krool [--picked]   # output/yarare/kong2-krool/review/index.html
npm run yarare -- apply --project kong2-krool --file <変更.txt>   # 確認ページの「変更をコピー」を選択に当てる
npm run yarare -- short --project kong2-krool [--force]   # 短くつないだ版の 1〜3 秒の範囲
npm run yarare -- survival --project kong2-krool          # 挑戦ごとの生存時間（output/yarare/<name>/survival.json）
npm run yarare -- timing --project kong2-krool [--video <videoId>] [--only <id,...>] [--force]   # セリフの表示区間
npm run yarare -- export --project kong2-krool [--lists all,best,mix,mix-krool] [--promote] [--recut]
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-yarare-kong2-best.json --qc
```

- 設定は `scripts/yarare/projects/<name>.json`（配信・ゲーム画面の範囲・やられ／叫びのしきい値・チャットの反応語）。何を使うかは `<name>.selection.json`（AI の選択とユーザーの手直し。範囲と serif を自分で持つのでコミットする）。
- scan は配信を 1 回だけ通して `cache/yarare/<videoId>/` に、ゲーム画面（左 70%）の平均・最大輝度（10fps）、ebur128 の momentary loudness（10Hz）、ライブチャット（`LIVE_CHAT_PARQUET` を duckdb CLI で読む。`.env.local` でも可）を書く。映像は 13 倍速で、10.5 時間と 4 時間の 2 本を並行して約 50 分。音声とチャットは 1 分ほど。
- やられ = ゲーム画面の平均輝度が 20 以下の暗転で、長さ 1.05〜1.4 秒・直前 4 秒に別の暗転が無い・暗転に入る途中の明るさが 1〜3 サンプル（約 0.3 秒で暗くなる）のもの。ステージを抜ける（#19 の残機稼ぎ）・マップの場面切り替えも 1.2 秒暗転するが、一時停止からの瞬時の暗転か 1 秒かけたゆっくりの暗転なので入り方で外す。リセット（タイトル → Select Game）は暗転が数秒おきに続くので直前の暗転で外す。最大輝度で見ると暗転中の 1 画素で黒が途切れて取りこぼすので平均を使う。残機 0 のやられ（ゲームオーバー）は黒が約 2.5 秒と長く、明けると黒地に GAME OVER の文字だけなので、`death.gameOver`（黒 2.2〜2.7 秒・明けた後 1 秒の平均輝度 35 以下）で拾う（ステージへ入り直す暗転も 2〜3 秒だが、明けるとステージなので明るい）。穴に落ちる・スクリーチに競走で負ける・K.ルールの掃除機に吸い込まれるやられはゆっくり暗くなり、お店やステージを抜ける暗転と見分けられないので、コマ（右上の残機が 1 つ減る）で確かめた暗転の頭の秒を配信ごとの `extraDeaths` に書いて足す。誤検出はコマで見て selection の `rejected` に理由付きで書く（`draft --force` でも引き継ぐ）。
- 叫び = momentary loudness が周囲 60 秒の中央値より 10 LU 以上大きく -16 LUFS を超える山。やられの 7 秒前〜1 秒後に -12 LUFS 以上の山があれば「やられ＋叫び」、無ければ「静かなやられ」、やられと無関係で -12 LUFS 以上なら「叫びだけ」。点数 = 叫びの大きさ（-16 LUFS で 0、-8 で 1）＋チャットで反応語を書いた人数 / 10 ＋やられなら 0.3。音声はほぼモノラルで M/S では声とゲーム音を分けられない。
- 範囲はやられの暗転の 4.5 秒前（叫びの立ち上がりが早ければその 1.5 秒前）〜暗転の頭（暗転中も叫んでいれば明けるまで）。最長 10 秒。
- transcribe は候補の範囲だけを Whisper（`WHISPER_MODEL_PATH`）に掛け、`cache/yarare/<videoId>/transcripts.json` に範囲をキーにして残す。Whisper は 1 ファイルを 30 秒の窓で処理するので数秒の候補でも 1 件 10 秒前後かかる。候補を無音でつないで 1 本にすると、叫びの「来た来た…」の繰り返しが後ろの候補まで続いて壊れたので、1 候補 1 ファイルのまま 20 件ずつ 1 回の whisper-cli に渡す。20 件ずつ渡せば 1 件 3 秒ほど。温度フォールバック（既定）は止めない（`-nf` にしても速さは変わらず、「来た来た…」の繰り返しが崩れたまま残った）。長く走らせるときは `caffeinate -is` を付ける（操作が無いと Mac がスリープとダークウェイクを繰り返し、その間は止まって 1 件 15 分・50 秒のように見えた）。
- 短くつないだ版（mix）は、厳選のクリップは選択の範囲・セリフのまま、ほかのやられは「やられの瞬間」の 1〜3 秒（セリフ無し、左上のカウンターだけ）にして 2 配信を時系列に全部つなぐ（ユーザー指定）。短い範囲は `short` で selection の `clips[id].short` に付ける（手で直したものは `--force` のときだけ作り直す）。叫びがあれば叫びの立ち上がりの 0.2 秒前から、無ければ暗くなり始める前の 1.5 秒から、暗転の頭 +0.1 秒まで（叫びの山が暗転の後なら山の 0.5 秒後まで、黒は 1.3 秒まで）。厳選のクリップが短いやられの瞬間を含むときは短い方を流さず、厳選の方をその回として数える。やられではない厳選の叫びはカウンターを出さず数えない。kong2-krool は 440 本（やられ 433 回）・約 21 分。カウンターはクリップ JSON の `progress`（`{ index, total }` / `false`）で createVideo の進行表示を上書きする。短い所もクリップごとに -23 LUFS に揃えるが、上げる幅は +3 dB まで（`export.js` の `clipGain`）。そのまま揃えると静かなやられが最大 +7 dB 上がり、一瞬の物音まで大きくなったため（配信全体で 1 つのゲインにする案は、短い叫びが厳選より約 10 dB 大きく残って不採用）。プリセットはチャプターを「やられ 1〜50 回目」ごと（`summary.chapters.by: progress`）、固定コメントを厳選だけ（`summary.commentClips: serif`）、空のセリフを QC で許す（`qc.allowEmptySerif`）。
- export は `output/yarare/<name>/all`（全部版）・`best`（厳選版）・`mix`（短くつないだ版。short を付けたときだけ既定に入る）にクリップ JSON（public/data と同じ形、カテゴリ「やられ」）を書き、高画質キャッシュ `cache/createVideo/<videoId>/<base>.mp4` を手元の長尺から切り出す（crf 14、-23 LUFS、音声を映像の長さに合わせる。YouTube から取り直さない）。`--promote` で selection の promote を public/data と public/videos（256x144）にも置き、サイトのボタンにする（切り抜き動画に使った所をそのままサイトのクリップにする。ユーザーの評価が高い）。置いたクリップには `autoGenerated`（🆕 自動生成）を付けるので、dev サイトで人が確かめて調整する。public/data に既にあるもの（調整済み）は触らず、dev で削除して `trash/data` にあるものは作り直さない（選択の promote からも外す）。高画質キャッシュは既にあれば切らないので、音量の揃え方などを変えたときは `--recut` で書き出す一覧の分を切り直す。全部版・厳選版の進行表示は並びの番号で、選択の `clips[id].progress`（`false` / `{ index, total }`）があればそれを使う（mario-morton の最後に足したクリアの流れ `kind: clear` は `false` にしてやられとして数えない）。
- プリセットは `config-yarare-kong2-all.json`（全部版。左上に「やられ N 回目」）・`config-yarare-kong2-mix.json`（短くつないだ版）・`config-yarare-kong2-best.json`（厳選版）・`config-shorts-yarare-kong2.json`（厳選版の Shorts、`split.by: clip` で 50 秒前後に分ける）。見た目は侍まとめと同じ切り抜き風。
- 設定の `mixes`（`[{ name: "mix-<名前>", videos: [videoId...], survival: true }]`）で、配信を絞った短くつないだ版を別の一覧として書き出す（`export --lists mix-krool`）。kong2-krool の `mix-krool` は最終回のキャプテンクルール戦だけ（やられ 229 回 + クリア、232 本）。プリセットは `config-yarare-kong2-krool-mix.json`。
- 全部版に手で足す、やられではないクリップは `kind: clear`（クリアの流れ。生存時間はクリアの回）か `scene`（場面。生存時間・やられスタンプ無し）にする（`selection.js` の `NON_DEATH_KINDS`）。選択の `clips[id].audioGain`（`[{ start, end, db }]`、範囲の先頭からの秒）は、切り出すときにその区間だけ持ち上げてから -23 LUFS に揃える（端は 0.15 秒でつなぐ。`sectionGainFilter`。mario-morton はゲームの文字を小声で読んだ所を +12 dB）。
- export は全部版・厳選版のクリップ JSON にテロップの演出を付ける（`telopEffects`）。`deathAt` は id の秒（暗転の頭）からプロジェクトの `telop.deathLeadSec` を戻した秒（マリオは倒れて跳ねて落ちるまで 3.7 秒。選択の `clips[id].deathAt` に配信の秒を書けばそれ）。`serifBig` は配信の momentary loudness がかたまりの表示区間（無ければクリップ全体）で `telop.bigLufs`（既定 -12、mario-morton は -13）以上のもの（「」で始まるゲームの文字は除く。選択の `clips[id].serifBig` に `false` / `true` / 番号の配列を書けばそれ）。`announce` は選択の `clips[id].announce`。`clipTailSec` で書き出す範囲の終わりを延ばす（変えたら `--recut`）。
- survival の `restart`（`{ crop, y, v, fps, from, minSec }`）を書くと、挑戦の始まりを「元映像の crop の範囲の平均 Y / V がその幅に入る（マップ画面の枠の色）区間が終わった時刻」で決める（`restartRuns`。マリオの城は中の扉でも暗転するので、最後の黒では挑戦の始まりにならない）。結果は `cache/yarare/<videoId>/restart-*.tsv` に残す。`lists: ["all"]` で全部版のクリップ JSON にも `survival`（`elapsedSec` = 最初の挑戦の始まりからの秒を含む）を入れる。mario-morton はこれで 39 回の挑戦を測る。
- survival は設定の `survival: { videoId, clearAt }` の配信で、挑戦ごとの生存時間を測る。挑戦の始まりは、前のやられの暗転が明けてから次のやられの 0.3 秒前までの最後の黒（平均輝度 20 以下。マップ → 暗転 → ボス戦の入り）が明けた時刻、終わりはやられの暗転の頭。最後の挑戦は `clearAt`（クルールに最後の砲弾を当てた秒）まで測り、クリアとして数える。黒が見つからない挑戦は前のやられの暗転の明けから測る（fallback）。`mixes` の `survival: true` の一覧は各やられのクリップ JSON に `survival`（`{ index, total, sec, clear, history, maxSec }`）を入れ、createVideo の `telops.survival`（左上の生存時間と伸びる棒グラフ）と `endcaps.survival`（ED 前の全挑戦グラフ）が描く。クルール戦は 230 回の挑戦で 22.4〜232.5 秒（中央値 98.9 秒）、クリアの回は 224.3 秒。
- timing は厳選のセリフ（半角空白で 2 かたまり以上）に、言っている間だけ出す表示区間（createVideo の `serifTiming`）を `npm run serifTiming` と同じ推定（`estimateTimingFromWav`）で付け、選択の `clips[id].serifTiming` に推定した範囲 `range` と一緒に残す（クリップ JSON は export で作り直すため）。export は範囲・セリフが今の選択と合うものだけをクリップ JSON に入れ、mix で頭を詰めたクリップはその分ずらす。合わなければ付けずに一覧を出す。`source: manual` は推定し直さない。推定は叫びや短い声で 1〜3 秒ずれることがあり（声だけにした音で推定しても同じようにずれた）、クルール戦の 26 本は Demucs で声だけにした音の区間と Whisper の句から手で決めた（manual）。プリセットの `telops.serif.timing.enabled` で効く（`config-yarare-kong2-krool-mix.json` だけ有効）。
- 確認ページ（review）では、全部版・厳選版・サイトの印に加え、切り抜き範囲・セリフ・出る時刻（serifTiming）を直せる。プレビュー動画は範囲の前後 5 秒（`PREVIEW_PAD_SEC`）も切るので、その中で前後を削る・広げる（「開始＝今」「終わり＝今」・±0.5 秒、配信の中の秒。「▶ 範囲だけ再生」で確かめる）。範囲の頭を動かすと、決めてあるテロップの時刻は配信の中の同じ所に残るようずらす。操作は映像編集ソフトふうのタイムライン（目盛り・プレビュー音声の波形 `<mp4>.peaks`（10ms ごとの振幅の最大）・テロップの帯・再生位置）で、黄色の取っ手で範囲、帯の端と中のドラッグでテロップ、ほかを押して再生位置を動かす（再生位置に吸い付く）。キーは Space 再生 / I・O 範囲の開始・終わり / Q・W テロップの開始・終わり / ←→ 1 コマ（Shift で 1 秒）/ P 範囲だけ再生。時刻はプレビュー動画の先頭からの秒で、止めた位置を「開始＝今」「終わり＝今」で入れ、「前と一緒」で前のかたまりと同時に出す。再生すると動画の上にその時刻の文字が出る。「変更をコピー」の文字（`+all <id>` / `range <id> {"start","end"}` / `serif <id> "…"` / `timing <id> {"cues":[…]}`）を `apply` で選択に当てる（時刻は `source: manual` として範囲と一緒に残す。読めない行・今のセリフと合わない時刻が 1 つでもあれば何も書かない）。全部版・厳選版の行には未対応の印（赤: 未確認・セリフ未入力・時刻がおかしい、黄: 出る時刻なし）か「✓ 対応済み」を出し、上の帯に未対応の本数・「未対応だけ表示」・「次の未対応へ」を置く。範囲・セリフ・時刻を当てたクリップと、直す所が無くて「確認した」（`ok <id>`）を付けたクリップは、apply が選択の `clips[id].checked` を true にする（一覧の出し入れだけでは付けない）。全部版に手で足したクリップ（検出の候補に無いやられ・クリアの流れ）も、やられの欄に時刻順で載せる。`--picked` は選んだものだけを載せ、外した候補のプレビューを作らない。WSL など Chrome の無い環境では Windows のブラウザで `\\wsl.localhost\<distro>\…\review\index.html` を開く。
- テストは `scripts/yarare/yarare.test.js`（`npm test` に含まれる）。

詳細・判断・検証結果は docs/tasks/12-10-yarare-finder.md を参照。

## 1 ネタの縦 Shorts（gag-short）

長尺配信の 1 場面だけを、1 本 10 秒前後の縦の Shorts にする。最初のプロジェクトはスーパーマリオワールド完全初見配信（os5nL_EGbFg）の「きれいな落下」3 本（`scripts/gag-short/projects/mario-fall.json`）。手順は `.claude/skills/gag-short`。

```
npm run gagShort -- --project mario-fall [--only 01-ue-niwa-ue,...] [--sheet]
npm run upload -- --video output/gag-short/mario-fall/01-ue-niwa-ue.mp4 --dry-run
```

- 流れ: 頭で効果音 → 配信画面の全体 → キャラを色で追って寄る → 隙間を抜けた瞬間に白い光・効果音・白黒の止め絵（`punch.keepColor` の枠だけ色を残す）→ 反応した所で顔へ寄る（縦 760px の枠、Anime4K）→ 暗くせずに頭へつなぐ。音声は止め絵の間も流し続ける。
- 実装は `scripts/gag-short/`（index / ass / track）。寄りは createVideo の camera.js（libplacebo の時刻の式）、顔の拡大は `exportEnhance`、音量は loudness.js を共有する。時刻は手元の元動画（`cache/mone-mario-world-01.mp4`）の秒。
- テロップは動画の上に重ねず、その時の枠の下の黒地に出す。叫び（`big: true`）は `SHAKE_STYLES` の echo で揺らす（1/30 秒ごとに位置と角度を替え、前 4 回分の位置にピンクの縁の残像を重ねる）。普通のセリフは動かさない。
- 音量は、素材を -23 LUFS に揃えて dynaudnorm で小さい話し声を持ち上げ、acompressor で叫びを抑え、効果音を足した全体を -14 LUFS（YouTube の基準）に合わせて alimiter -2.5 dB で止める。一律の倍率だけだと、後半で叫ぶクリップほど前半の話し声が効果音より 15 dB 以上小さくなった。
- `npm run upload` が読む `.youtube.txt`・`.meta.json`・`.render.json`（version 2、mp4 の SHA-256）も書き出す。QC は対象外なので upload は警告だけ出す。描き直すと SHA が変わるので、差し替えは Studio で古い動画を削除してから `.upload.json` を消して送り直す。
- 候補探し（やられの検出・チャット・確認用の一覧）はスクリプトにしていない。テストも無い。

詳細・判断・検証結果は docs/tasks/12-13-gag-short.md を参照。

## 話し場面のカット編集 Shorts（talk-short）

配信の話している場面を、元動画の区間（cuts）を並べてテンポよく詰めた縦 Shorts にする。gag-short（寄り → 止め絵 → 顔の 1 本道）と部品（camera.js の寄り・Anime4K・音量・揺れるテロップ・アップロードの付随ファイル）を共有する別のツール。最初のプロジェクトはマリオ3 #7（W2Q238hGi9Y）の「OBS とラグの心配」（`scripts/talk-short/projects/mario3-obs-lag.json`）。

```
npm run talkShort -- --project mario3-obs-lag [--only 01-obs-lag] [--sheet] [--subs-only]
```

- 時刻はすべて配信の秒で書き、`sourceOffset`（手元の区間 mp4 の先頭が配信の何秒か）で手元の秒へ直す。セリフ・コメントなどはカットの並びから出力の秒へ直し、詰めた所に落ちた端は前後のカットの端へ寄せる（`outputTime`）。
- 画面は 1080x1920 の上下 2 段（参考: https://www.youtube.com/shorts/xW4F8WUQS4w 、ユーザー指定）。上 810px にゲーム画面（`views.game`、カットの `game` キーフレームで寄る）、下 1110px に顔（`views` の名前 = `face`、`push` で寄せる。Anime4K）。セリフは顔の枠の上端に ラノベPOP v2 190px のピンクに白縁 17px（ユーザーが見本から選んだ。BOOTH から取って `assets/create-video/fonts/LightNovelPOPv2.otf` に置く。ASS の名前は `LightNovelPopV2 V2` で、合わない名前を書くと libass は黙って別の書体で描くので `-v verbose` の `fontselect` で確かめる）。カットごとに `tint`（sad / dark / gray）・`shake`（顔だけ）・`flash`（game / face / all）・`se`。視聴者のコメントのカード（`comments`、normal / horror、投稿者名は出さない）・`impacts`（slam / sad / count。count に `icon`（PNG のパス）と `iconColor` を書くと、色の丸に白縁・白くしたアイコンの丸枠を弾ませて出し、文字はその下に出す。アイコンは `assets/create-video/icons/`、gitignore 済み）・流れるチャット（`chat`）はゲーム画面の側に ASS で重ねる（顔に重ねない）。
- 英語字幕: serifs・comments・impacts に `en`（英訳）を書くと、描画のたびに出力の秒で `<id>.en.srt` を書く（カードは `[Chat] ` 付き、`en` の無い行は出さない）。`--subs-only` は動画を作り直さずに字幕だけ書く（アップロード済みの mp4 の SHA を変えない）。`npm run upload` が mp4 の隣の字幕も送る。
- カットの中間ファイルは `cache/talk-short/<id>/` で使い回す。libplacebo 入りの ffmpeg が要る。音量は gag-short と同じ（-14 LUFS）。テストは `scripts/talk-short/talk-short.test.js`。

詳細・判断は docs/tasks/12-16-talk-short.md を参照。

## チルな横の切り抜き（chill-kirinuki）

配信の 1 場面を、柔らかい色と淡い光のチルな横動画にする。最初のプロジェクトはクソマロ配信（_J4UGy2Pl5U）の慣用句のクソマロ（`scripts/chill-kirinuki/projects/kusomaro-kanyouku.json`）。

```
npm run chillKirinuki -- --project kusomaro-kanyouku [--sheet] [--subs-only]
```

- 素材は createVideo の高画質キャッシュ（`source`）。時刻はその mp4 の先頭からの秒で書き、`cuts` を 0.8 秒のディゾルブでつないだ出力の秒へ直す（カットした所に落ちたテロップは止める）。頭に 1 コマ目をぼかしたタイトル（`intro`）、終わりにぼかした終了画面（`endscreen`）を付ける。`endscreen.playThrough: true` なら終了画面の間も配信の続きを流し（音は最後の 3 秒で絞る）、そのぶん素材が要るので `download`（`{ start, end }`、配信の秒）で `source` に高画質を取る。false なら最後のコマを止める。
- カメラは 1.10 → 1.15 倍へゆっくり寄り（camera.js・Anime4K）、配信画面上端の文字の帯を枠の外に出す。色は暖かく少し柔らかく、明るさだけ screen で光をにじませ、周辺減光と粒子を足す。色補正（colorbalance）の後は RGB になるので、blend の前に `format=yuv420p` に戻す（戻さないと c0 が G になって全体が緑になった）。姿（演者・マスコット）は色を変えない（ユーザー指定）: `keepColor.polygon`（出力の座標）を ASS でぼかして塗ったマスクで、補正前の映像を上に重ねる。
- テロップ（`ass.js`）: クソマロ 1 通 = 前振り（左下に 1 字ずつ浮かぶ。Kiwi Maru）→ オチの単語（言った瞬間に右へ縦に大きく、ぼけから焦点が合う。しっぽり明朝 B1 ExtraBold・桃色の光・星）→ 返し（はちまるポップ）。元の慣用句と解説は画面に出さず（ユーザー指定）、字幕ファイル `<id>.ja.srt`（慣用句・読み・意味）と `<id>.en.srt`（テロップの訳と慣用句の直訳・意味）に書く（`subs.js`。`--subs-only` で字幕だけ書き直す）。オチの所で `se`（チリン）、タイトルで `intro.se`（無ければ `se`。鈴）を声より 9 LU 小さく鳴らす。音量は全体を -16 LUFS に合わせる。
- `npm run upload` 用の `.youtube.txt`・`.meta.json`・`.render.json` も書く。QC は対象外。テストは無い。

## 朗読・台本読み上げの動画（reading-video）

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

## もねちかるた（karuta-video）

梢桃音さんの迷言・名言で作る「あいうえおかるた」の横動画。参考はルスタリオクリップスの「あいうえおかるた」（j--9OmlraoU）。句の正本はスプレッドシート「ライバーかるた2025」のシート「もねち2025」で、public/data にクリップがある句だけをプロジェクトに入れる（無い句は後日足す）。

```
npm run karutaVideo -- --project mone-karuta-2025 [--only お,ほ] [--out <mp4>] [--meta-only]
```

- 札ごとの動画と確認用のコマ（読み札が出きった所）を `output/karuta/<project>/<NN>-<仮名>.mp4` / `.png` に出す（NN は五十音の番号で、札の追加・並べ替えで変わらない。`.json` に入力のハッシュと句の設定のハッシュ。変わらなければ作り直さない）。
- 確認・編集ページ `karuta.html`（dev 専用。DEV ツールバーの「もねちかるた」、`?project=&kana=`）は、五十音の表で札の状態（作成済み・設定を変えた・未作成・場面不明）を見て、句ごとに作った動画を再生し、元の映像の上で読み札と字幕をドラッグして位置を直し、句・読み・札の出る秒・札の側と大きさ・source の範囲・字幕の表（「今」で再生位置を入れる）を編集する。「保存」でプロジェクトの JSON に書き（`scripts/dev-server/handlers/karuta.js` が検査してから一時ファイル経由で置き換える）、「この句を作る」で `karutaVideo --only <仮名>` を設定エディタのビルドと同じジョブで走らせる（同時に 1 つ。ほかのビルド中は 409）。「全体をつなぐ」で全体の mp4 を作る。API は `/__cv/karuta/*`、ファイルは出力・読み札の PNG・高画質キャッシュだけを配る。スクリーンショットは `npm run shots -- --page karuta --kana ゆ`。`--only` はその札だけ作って全体はつながない。開発中は句ごとに作ってユーザーに確認してもらう。

- 流れ: オープニング（赤丸の「も」「ね」「ち」と「かるた」）→ 札ごとに「和柄に赤丸の仮名の札カード（2 秒・太鼓。左下に配信日と配信タイトル）」→「クリップ」。句を言い始める秒（`at`）に、緑の枠の縦書きの読み札が拍子木と一緒にその場でフェードインし（0.4 秒。ユーザー指定）、字幕は同じ時間で札の反対側へ寄る。札は五十音順。
- 設定は `scripts/karuta-video/projects/<name>.json`（`cards` = `{ phrase, yomi?, clip | source, at, side?, subtitles? }`、場面の分からない句は `pending` = `[{ kana, phrases, note }]`）。場面は public/data のクリップ（`clip: <base>`）か、配信の区間（`source: { videoId, start, end, title, uploadDate }`、配信の秒）。source の高画質は `cache/createVideo/<videoId>/karuta-<videoId>-<start>-<end>.mp4` に取り、public/data には置かない（サイトのボタンにしない）。他人の切り抜き・YouTube のクリップしか無い句は、切り抜きの音声と元配信の音声の相互相関で元配信の秒を探して source に書く（切り抜きは途中を詰めていることがあるので、句の所だけで合わせる）。仮名は `yomi`（無ければ `phrase`）の 1 字目を清音にしたもの（ぽ → ほ）。`phrase` の半角空白は読み札の列の区切り。`subtitles` は `[開始, 終わり(null=最後), 文字]`（クリップ先頭からの秒。無ければ serif を字数で割り振る）。札は既定で左（もねちの立ち絵は右下が多い）、`side: "right"` で右。画面の UI と重なる句は `card: { x, y, scale }`（札の左上・倍率）と `sub: { x, y }`（字幕の帯 1240x260 の左上、札が出ている間）で手で直す。
- クリップは createVideo と同じ高画質キャッシュ（`cache/createVideo/<videoId>/<base>.mp4`、無ければ取る）。絵は headless Chrome で PNG に撮り（`scripts/lib/chrome-render.js`）、札ごとのセグメント（`cache/karuta-video/<project>/seg-*.mp4`、入力のハッシュで使い回す）を作ってから concat フィルタでつなぐ。声は +7 dB（キャッシュの -23 LUFS → 約 -16）。
- フォントは `assets/create-video/fonts/YujiBoku-Regular.ttf`（筆文字。かるたの字は太いほうがいい（ユーザー指定）ので、字と同じ色の縁でさらに太らせる）と `RocknRollOne-Regular.ttf`（字幕）。絵コンテの「玉ねぎ楷書「激」」や sozaino.site の背景を置いたら、プロジェクトの `assets.fonts.brush`（fonts の中のファイル名）と `assets.background`（リポジトリからのパス）で差し替える。効果音は `assets/create-video/se/` の和太鼓・拍子木。
- mp4 の隣に `npm run upload` 用の `.youtube.txt`・`.meta.json`・`.render.json`（version 2）を書く。チャプター（「お / 句」）は YouTube の要件（3 つ以上・各 10 秒以上）を満たすときだけ載せる。QC は対象外。
- テストは `scripts/karuta-video/karuta-video.test.js`（`npm test` に含まれる）。

詳細・判断は docs/tasks/12-15-karuta-video.md を参照。

## もねち算の検証動画（ghost-race）

「もねち算」（もねちのクリア時間は他の人の約 2 倍）を、他のライバーのクリア時間を名前の無いゴーストにして競走させて確かめる横動画。1 ラウンド = お題 → 本人の意気込み → もねち算の予想（中央値 × 2）→ ゴースト対決 → 判定。左上の枠にもねちの配信のダイジェスト、右と下に対決を同時に出す。ゲームはトウフ・しょぼん・百尺様・ゴブリン・夢の泉・ロックマン2。

```
npm run ghostRace -- [--round tofu,goblin] [--no-digest] [--concat]
```

- データの正本は `output/monechi-zan/data.json`（gitignore 済み。他のライバーの名前・URL・メモを入れてよい場所）。入力・調整は dev 専用の `ghost-race.html`（DEV ツールバーの「もねち算」、`?round=<番号>`）で行い、右でゴースト対決をその場で再生して確かめ、「保存」で data.json と `parts/ghost-race/rounds.js`（名前を落とした設定。パーツの見本サイト用）を書く。「このラウンドを書き出す」「全部書き出してつなぐ」は設定エディタのビルドと同じジョブ。API は `/__cv/ghost-race/*`（`scripts/dev-server/handlers/ghost-race.js`）。
- data.json から描画の設定への変換（`parts/ghost-race/convert.js`）はブラウザと Node で共有する。もねちの配信は枠ごとの「ゲーム開始〜やめた所」を足してゲーム内の経過時間にし、進み（`marks`: 配信・時刻・進み 0〜1・吹き出し・ダイジェストの時刻）でレーンの位置と吹き出しを決める。最後の進みがクリア。ゴーストの根拠が `archive`（配信の長さから推定）なら薄く描く（ユーザー判断で推定も数に入れる）。
- 画面は `parts/ghost-race/draw.js`（Canvas パーツ）。対決の時間割（中央値・予想・最後のゴースト・もねちのゴールで止まる）と、ダイジェストの枠に流す配信の区間（`plan`: 意気込みの場面・できごとの吹き出しが出てから次まで・クリアの 1 秒前から最後）を同じファイルで決める。書き出しは透過の画面（headless Chrome）の下に、区間を `downloadHighQuality`（-23 LUFS）で `cache/ghost-race/clips/` に取って重ね、音は +5 dB で時刻どおりに混ぜる。出力は `output/monechi-zan/rounds/<NN>-<key>.mp4` と `all-rounds.mp4`。
- 調査メモ・構成案は `output/monechi-zan/`（report.md・構成案.md）。ゴブリンのゴーストは wiki「ゴブリン・ノーム・ホーンまとめ」の初クリアタイム、他は配信アーカイブ（タイムスタンプのコメント、無ければ配信の長さ）から集めた。wikiwiki.jp は自動取得を 403 で拒むことがある。
- WSL では `npm run shots` が Windows の Chrome とつながらないので、画面の確認は Chrome の `--headless=new --screenshot --virtual-time-budget=15000 <dev の URL>` で撮る。

詳細は docs/tasks/12-18-ghost-race.md を参照。

## ドキュメント管理

- docs/draft.md - 仕様元
- docs/design-concept.md - デザイン
- docs/feature/* - 機能要件
- docs/tasks/* - 開発タスク
