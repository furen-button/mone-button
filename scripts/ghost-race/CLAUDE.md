# もねち算の検証動画（ghost-race）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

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
