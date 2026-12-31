# もねちかるた（karuta-video）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

梢桃音さんの迷言・名言で作る「あいうえおかるた」の横動画。参考はルスタリオクリップスの「あいうえおかるた」（j--9OmlraoU）。句の正本はスプレッドシート「ライバーかるた2025」のシート「もねち2025」で、public/data にクリップがある句だけをプロジェクトに入れる（無い句は後日足す）。

```
npm run karutaVideo -- --project mone-karuta-2025 [--only お,ほ] [--out <mp4>] [--meta-only]
```

- 札ごとの動画と確認用のコマ（読み札が出きった所）を `output/karuta/<project>/<NN>-<仮名>.mp4` / `.png` に出す（NN は五十音の番号で、札の追加・並べ替えで変わらない。`.json` に入力のハッシュと句の設定のハッシュ。変わらなければ作り直さない）。
- 確認・編集ページ `karuta.html`（dev 専用。DEV ツールバーの「もねちかるた」、`?project=&kana=`）は、五十音の表で札の状態（作成済み・設定を変えた・未作成・場面不明）を見て、句ごとに作った動画を再生し、元の映像の上で読み札と字幕をドラッグして位置を直し、句・読み・札の出る秒・札の側と大きさ・切り抜く範囲（前後 30 秒を読み込んで決める）・字幕の表（種類と話者も選ぶ）（「今」で再生位置を入れる）を編集する。「保存」でプロジェクトの JSON に書き（`scripts/dev-server/handlers/karuta.js` が検査してから一時ファイル経由で置き換える）、「この句を作る」で `karutaVideo --only <仮名>` を設定エディタのビルドと同じジョブで走らせる（同時に 1 つ。ほかのビルド中は 409）。「全体をつなぐ」で全体の mp4 を作る。API は `/__cv/karuta/*`、ファイルは出力・読み札の PNG・高画質キャッシュだけを配る。スクリーンショットは `npm run shots -- --page karuta --kana ゆ`。`--only` はその札だけ作って全体はつながない。開発中は句ごとに作ってユーザーに確認してもらう。
- まだ札にしていない句の案は `candidates/<project>.json` に置き、`karuta.html` の「案を選ぶ」（`?view=candidates&round=第2回`）で再生しながら採用・検討・見送り、回、句、メモ、札に使う範囲（配信の秒）を決める。選ぶとその場で JSON に保存する（スプレッドシートには書かない）。クリップのある案は public/videos を流し、無い案は `node scripts/karuta-video/candidates.js --project <name>` で `cache/karuta-video/<name>/candidates/` に取った前後約 30 秒を流す（ある分は飛ばす）。

- 流れ: オープニング（赤丸の「も」「ね」「ち」→「かるた」→ 立ち絵 → 副題 → ウインク。`opening.js`。立ち絵は `opening.tachie.images` で、`--only op` でここだけ作る。最後のエンドカードは `ending.js`・`ending`・`--only ed`）→ 札ごとに「和柄に赤丸の仮名の札カード（2 秒・太鼓。元の配信のサムネイル・配信日時・タイトル。`videos.js` が `cache/karuta-video/videos/` に取る）」→「クリップ」。句を言い始める秒（`at`）に、緑の枠の縦書きの読み札が拍子木と一緒にその場でフェードインし（0.4 秒。ユーザー指定）、字幕は同じ時間で札の反対側へ寄る。札は五十音順。
- 設定は `scripts/karuta-video/projects/<name>.json`（`cards` = `{ phrase, yomi?, clip | source, at, side?, subtitles?, zoom? }`。`zoom` = `{ from, x, y, scale }` は途中から寄る設定で、Anime4K で拡大する（`--draft` なら通常の拡大）。`picture` = `{ videoId, at, crop, x, y, w, from?, to? }` は配信の別の時刻のコマを枠付きで重ねる設定、場面の分からない句は `pending` = `[{ kana, phrases, note }]`）。場面は public/data のクリップ（`clip: <base>`）か、配信の区間（`source: { videoId, start, end, title, uploadDate }`、配信の秒）。source の高画質は `cache/createVideo/<videoId>/karuta-<videoId>-<start>-<end>.mp4` に取り（実際の範囲は隣の `.range.json`。違えば取り直す）、public/data には置かない（サイトのボタンにしない）。他人の切り抜き・YouTube のクリップしか無い句は、切り抜きの音声と元配信の音声の相互相関で元配信の秒を探して source に書く（切り抜きは途中を詰めていることがあるので、句の所だけで合わせる）。仮名は `yomi`（無ければ `phrase`）の 1 字目を清音にしたもの（ぽ → ほ）。`phrase` の半角空白は読み札の列の区切り。`subtitles` は `[開始, 終わり(null=最後), 文字]`（クリップ先頭からの秒。無ければ serif を字数で割り振る）。4 つ目に `{ kind: "comment" }`（リスナーのコメント。吹き出しで出す）か `{ speaker: "名前" }`（話者の色。色はプロジェクトの `speakers`）を付けられる。札は既定で左（もねちの立ち絵は右下が多い）、`side: "right"` で右、`"center"` で中央（字幕に掛からないよう 0.8 倍で上寄せ）。読み札の字は紙に収まる最大の大きさを自動で選び、`textSize`（px）で固定できる。`reading: { from, title?, avatar: { x, y, w, h } }` を付けた札は、`from` 秒から朗読動画（reading-video）と同じ見た目になり、それ以降の字幕が縦書きの台本になる（立ち絵の拡大も Anime4K）。画面の UI と重なる句は `card: { x, y, scale }`（札の左上・倍率）と `sub: { x, y }`（字幕の帯 1240x260 の左上、札が出ている間）で手で直す。
- クリップは createVideo と同じ高画質キャッシュ（`cache/createVideo/<videoId>/<base>.mp4`、無ければ取る）。絵は headless Chrome で PNG に撮り（`scripts/lib/chrome-render.js`）、札ごとのセグメント（`cache/karuta-video/<project>/seg-*.mp4`、入力のハッシュで使い回す）を作ってから concat フィルタでつなぐ。声は +7 dB（キャッシュの -23 LUFS → 約 -16）。
- フォントは `assets/create-video/fonts/YujiBoku-Regular.ttf`（筆文字。かるたの字は太いほうがいい（ユーザー指定）ので、字と同じ色の縁でさらに太らせる）と `RocknRollOne-Regular.ttf`（字幕）。絵コンテの「玉ねぎ楷書「激」」や sozaino.site の背景を置いたら、プロジェクトの `assets.fonts.brush`（fonts の中のファイル名）と `assets.background`（リポジトリからのパス）で差し替える。効果音は `assets/create-video/se/` の和太鼓・拍子木。
- mp4 の隣に `npm run upload` 用の `.youtube.txt`・`.meta.json`・`.render.json`（version 2）を書く。チャプター（「お / 句」）は YouTube の要件（3 つ以上・各 10 秒以上）を満たすときだけ載せる。QC は対象外。
- 横サムネイルは `node scripts/karuta-video/thumb.js --project <name>` で作る（作った札の読み札を敷き詰め、題字の札・見せたい句の札・本人の顔を重ねる。文字・句・顔はプロジェクトの `thumbnail`）。出力は mp4 の隣の `<name>.thumbnail.jpg`。
- テストは `scripts/karuta-video/karuta-video.test.js`（`npm test` に含まれる）。
