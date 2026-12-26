# 3 画面同時のやられ集（sameSpot）

同じゲームを遊んだ 3 人の「同じ場所でやられる瞬間」を 3 画面で同時に見せ、そのあと 1 人ずつの反応を見せる横動画。設定は `projects/<名前>.json`（`smb3`・`choumakaimura`）、素材は `cache/`、完成は `output/`（どちらも gitignore）。

```
npm run sameSpot -- smb3                 # 全部を書き出す（変わった場面だけ描き直す）
npm run sameSpot -- smb3 --scene 0,1     # その場面だけ（0 から数える）
npm run sameSpot -- smb3 --prepare       # 調整ページ用の軽い映像と波形
python3 scripts/same-spot/describe.py smb3   # 概要欄の下書き（完成の隣の .description-draft.md）
python3 scripts/same-spot/loud.py smb3       # 声が大きい所と、字幕ごとの大きさ（叫びの演出を付ける目安）
python3 scripts/same-spot/stills.py smb3 /tmp/s.png   # 止め絵を目盛りつきで並べる（spot を赤枠で示す）
python3 scripts/same-spot/thumb.py smb3      # サムネイルの下書き（thumb.html?base=<完成の名前> で直す。既にあれば --force が要る）
```

- 調整ページ: dev サーバの `/__cv/same-spot/<名前>/review`（DEV ツールバーの「3 画面やられ集」）。保存は設定 JSON に書く。画面で直した後は、元の変換スクリプトで設定を作り直さない。
- 時刻は素材 `<work>/hd/<clip>.mp4` の先頭からの秒。`from` は元配信の秒。`death` が止め絵。
- 止め絵は「やられた絵が出たコマ」。空中や被弾の前で止めない。穴落ちは画面の下に消える直前。暗転だけで探すと、土管・ロード・クリアも混ざるので必ず絵で確かめる。
- クリップ: `spot`（やられた本人の位置。素材 1920×1080 の座標。止め絵の寄りと輪の中心）・`ring`（輪の半径、既定 88）・`cause`（原因の短い文字）・`miss`（既定「ミス！」）・`missY`（3 画面の「ミス！」の高さ。無ければ自動）。
- 字幕の `style: "yell"` は叫び（炎の色で揺れる）。3 画面の字幕にも付けられる。1 人の場面の `shouts`（`{from,to,kind}`）は画面側の演出で、`shake`・`face`（顔の特大の寄り）・`red`（1 回だけ赤く光る。点滅させない）。大きい声の所だけに付ける。
- 顔への寄り（`zooms`、0.8 秒以上）の間は、空いた側に「さっきのミス」の小窓が出る。`replay` で別のクリップ（`""` で出さない）、`replayLabel` で文字を変える。
- 骸骨と人の絵が 1 コマごとに入れ替わるので、止め絵は 30fps に間引いた映像からではなく、素材から直に 1 コマ取る。
- 設定の項目を足したら `project.js` の `applyEdit` にも足す（足さないと画面から保存したときに消える）。
- `thumb.py` は下書き用。工房で直した後に `--force` を付けると、直した内容が消える。
- 字幕の `who` は、2 人の配信で話している人の色にするときだけ書く。
- 描き方（build.py）を変えたら `VERSION` を上げ、`client.js` の仮の見た目も合わせる。
- 書体は通常が源暎ゴシックP Heavy、太字が RocknRoll One、叫び・「ミス！」が玉ねぎ楷書「激」（`build.py` の `MAIN`・`BIG`・`GEKI`。`assets/create-video/fonts/` に置く。玉ねぎ楷書は BOOTH の無料版で再配布禁止）。玉ねぎ楷書の「〜」（U+301C）は字形が空なので、`geki()` で「～」に替えて描く。
- 題名の場面は `look`（`cutin`: 3 人の顔が飛び込んで金の題名が落ちる / `brush`: 白黒の顔に赤い筆の線、題名が 3 拍で出る）と `faces`（左から 3 人の透過 PNG・顔の中心・倍率）で描く（`title.py`）。曲は題名が決まる時刻（`HIT`）から入る。`look` が無ければ普通の仕切り。
