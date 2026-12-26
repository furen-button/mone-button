# クリップごとの編集（clip-edits）

まとめ動画の各クリップに、発話を起こしたテロップ・テロップの演出の選び直し・映像の加工（顔アップなど）・効果音を付ける道具。AI が案を書き、確認ページで人が選ぶ。

```
npm run clipEdits -- transcribe --config config-<slug>.json   # 全クリップを Whisper（large-v3・語の時刻付き）で起こす
npm run clipEdits -- faces --config config-<slug>.json        # 0.5 秒ごとのアニメ顔の位置（寄る中心を決める材料）
npm run clipEdits -- render --config config-<slug>.json [--only <base,...>] [--part 1/5]   # 編集後の見本（--part で並列）
```

- 正本はプリセットの `edits` が指す JSON（例 `scripts/create-video/edits-shikarubeki.json`）。形は `scripts/create-video/edits.js` の頭のコメント。`public/data` は変えない。`npm run createVideo` は同じ JSON を読んで描く。
- 確認ページは dev サーバの `/__cv/edits/config-<slug>.json/review`（DEV ツールバーの「編集の確認」）。「保存して描き直す」で JSON に書き、そのクリップだけ描き直す。開いた後に JSON が変わっていたら上書きせず 409。
- 画面は動画編集ソフトの並び（左 = クリップと素材、中央 = 画面、右 = 選んだものの設定、下 = タイムライン）。見た目も操作も `client.js` 1 つにあり、直したらページを読み直すだけでよい（渡すデータ `page.js`・API・`edits.js` を直したら dev サーバの再起動が要る）。「編集中」の画面はブラウザが重ねる仮の見た目なので、`edits.js`・`big-text.js` の描き方を変えたら `client.js` の `paint` 以下も合わせる。
- 画面全体に出す文字（中央にドン・縦書き・帯・暗転・増殖など）は `big-text.js` の `BIG_STYLES`。`subs` と `serif` の `"big"` で選び、`in`・`out`・`shake` より優先する。
- 加工の種類は `edits.js` の `FX_TYPES`、テロップの見た目は `SUB_STYLES`、演出は `motion.js` と `shake.js`。どれもクリップの長さを変えない（尺・音声・概要欄の時刻がそのまま使える）。描き方を変えたら `render.js` の `VERSION` を上げる。
- 寄り（`face`・`slam` など）は libplacebo が要る。使えない環境では寄りだけ飛ばして知らせる。縦の配信は `fill` で左右を埋める。
- `transcript/`・`faces.json`・`preview/` は `cache/clip-edits/<slug>/`（gitignore 済み）。文字起こしは笑い声や小声で誤るので、案にするときはセリフと照らして直し、自信の無いものに `"check": true` を付ける（ページで「聞取？」と出る）。
