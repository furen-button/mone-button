# 立ち絵の縦 Shorts（tachie-short）

配信の一言を、大きい立ち絵・動く背景・1 字ずつ出るテロップで見せる縦 Shorts（1080x1920）にする（参考: https://youtube.com/shorts/7jtmDKvZQkY 、ユーザー指定）。最初のプロジェクトは「呼んでみただけ」（bPyy_-1AP5o）。

```
npm run tachieShort -- --project yonde-mita-dake
npm run upload -- --video output/tachie-short/yonde-mita-dake/yonde-mita-dake.mp4 --dry-run
```

- 設定は `projects/<name>.json`。`start` だけが配信の秒で、場面（`scenes`）・テロップ（`telops`）・吹き出し（`calls`）・効果音（`sounds`）の時刻は出力の秒。音声は区間をそのまま使う（詰めない）。
- 長い話は `start`・`duration` の代わりに `segments`（配信の秒の `[from, to]` の並び）を書くと、離れた区間を順につなぐ（`wipe` とは併用不可。例: `santa-baito`）。効果音は `duration` で途中まで、`titleHat` で題名の枠にサンタ帽、背景 `xmas`・`green`・`night` は雪が降る。
- 立ち絵は `assets/face-focus/mone-outfit/frames/` の緑幕のコマ（gitignore 済み）を、配信と同じ衣装から選ぶ。`face` は元のコマでの顔の中心（px）で、画面の (540, 815) に合わせる。0014 は手の上に小さい絵が残っているので使わない。
- 元のコマは 1920x1080 で画面では 1.7〜1.95 倍になるので、緑幕を抜く前に Real-ESRGAN（`realesr-animevideov3` の x2、1 枚 約 8 秒）で 2 倍にする。`face` と `scale` は元のコマの px のまま書く。WSL では `REALESRGAN_BIN` と `REALESRGAN_MODELS` が要る（`scripts/create-video/realesrgan.js`）。
- コマは `page.js` の canvas を headless Chrome で描き（`scripts/lib/chrome-render.js`）、音声を ffmpeg で足す。設定に `wipe`（`crop`・`x`・`y`・`size`）を書くと、配信の顔を左上に重ねる（「呼んでみただけ」はユーザーの指定で無し）。区間・抜いた立ち絵・コマは `cache/tachie-short/<name>/` で使い回す。音量は gag-short と同じ -14 LUFS。
- 調整ページ: `npm run tachieShort -- --project <name> --review` で素材（声・縮めた立ち絵・語の時刻）を `cache/tachie-short/<name>/review/` に作り、dev サーバの `/__cv/tachie/<name>/review` を開く。テロップ・文字ごとの出現・立ち絵の切り替え・効果音の時刻を直して `projects/<name>.json` に保存する（書き出しは別）。`segments` を変えたら `--review` をやり直す。画面は `client.js`、描画は書き出しと同じ `page.js` の `createPainter`、検査と保存は `project.js`、API は `scripts/dev-server/handlers/tachie.js`。
- テロップの `chars` は、文字ごとの出現（`from` からの秒、文字の数だけ）。あれば `speak`（等間隔）の代わりに使う。
- 再現劇風（例: `santa-baito`。参考: https://www.youtube.com/shorts/MqHQqGzcypk 、ユーザー指定）: `items`（小物の絵）と `sets`（場所 = 背景と小物の組）を決め、場面に `set`・`props`・`actor`（顔を置く位置。`false` で立ち絵なし）・`hat`・`dim`（後ろをぼかして暗く）・`shiver` を書く。小物の `delay` は場面が始まってからの秒で、書くと弾んで出る（`slide` なら滑り込む）。描ける形は `page.js` の `SHAPES`。テロップの `style` は `boss`（店の人の言葉の帯）と `mincho`（強い一言）も使える。`titleLabel`・`titleTo` で題名を冒頭だけの「あらすじ」にする。
- 投稿の題名は、画面の `title` と変えたいときだけ `upload.title` に書く（末尾の `titleSuffix` は自動で付く）。
- 小物の絵は `assets/create-video/irasutoya/`（いらすとや。gitignore 済み）。1 本の動画で 20 点まで無料。
- 文字は一度に出す（`speak: 0`）と、全体が 1 つの塊で弾む。`santa-baito` はユーザーの指定で全部これ。立ち絵は腰・胸まで見せるのが好み（小物が主役の場面は別）。全身を横切る机（`table`）で切ると不自然なので、立ち絵は画面の下まで届く大きさ（`scale` 1.74 前後、顔の y 700〜770）にし、右手前に `stand`（売り台・机）を置く。
