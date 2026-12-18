# 切り出しツール（crop.html、dev 専用）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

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
