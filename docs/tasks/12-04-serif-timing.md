# セリフテロップを言っているタイミングで切り替える（serifTiming）

## 背景

まとめ動画（createVideo）のセリフテロップは、クリップの最初から最後まで全文を 1 枚で出している。
長いセリフ（「天才！天才！… やっぱ然るべき機関か ゴリ押しなんだよなこの世界は」など）では、
まだ言っていない部分まで先に見えてしまう。セリフを「かたまり」に分け、言っているかたまりだけを
言っているタイミングで出すようにする（2026-12-04 ユーザー依頼）。

## 決めたこと（ユーザー判断）

| 項目 | 決定 |
|---|---|
| 出し方 | **切り替え**。言っているかたまりだけを出し、次のかたまりになったら入れ替える |
| 区切り | **serif の半角空白**（「空白＋改行」を含む）で分ける。空白の無い手動改行はかたまりの中の改行。新しい記法は増やさない |
| 時刻 | **自動で推定してクリップ JSON に保存**し、手で直せるようにする（毎回推定はしない） |
| 対象 | **新しい設定で有効にしたプリセットだけ**。既定は従来どおり全文（ASS golden は変わらない）。まず config-shikarubeki で有効にする |
| 文字の大きさ | **クリップ内で揃える**（いちばん長いかたまりが収まる大きさに全部揃える） |
| 間の扱い | **次まで前のかたまりを残す**。最初のかたまりは喋り出しから出し、最後のかたまりはクリップの終わりまで出す |
| 進め方 | **2 段階**。1 段階目で推定と動画への反映、2 段階目で dev 画面の手直し UI |

## 1 段階目の仕様

### かたまり（chunks）

- 共有モジュール `scripts/create-video/serif-chunks.js` に置く（createVideo・推定 CLI・2 段階目の dev 画面が同じ関数を使う。camera.js と同じくブラウザからも import できる純粋関数にする）。
- `splitSerifChunks(serif)` は、半角空白の並び（前後の改行を含む。「空白＋改行」「改行＋空白」も 1 つの境目）で分ける。
  - 空白の無い `\n` はかたまりの中に残す（そのかたまりの手動改行になる）。
  - 強調記法 `{語}` / `{語|RRGGBB}` の中では分けない。
  - 全角空白では分けない。空のかたまりは捨てる。
- かたまりが 1 つしか無いセリフは、タイミングがあっても無くても従来どおりの表示。
- `chunkKey(text)` … 照合用の正規化（改行と強調記号を除き、前後の空白を落とす）。

### データ（public/data/*.json）

トップレベルに `serifTiming` を足す。時刻はクリップ mp4 の先頭からの秒（`effects.zoom.at`・`effects.camera` の `t` と同じ基準。public/videos と高画質キャッシュはどちらもトリム範囲の先頭から始まる）。

```json
"serifTiming": {
  "source": "auto",
  "method": "align",
  "confidence": 0.86,
  "cues": [
    { "text": "天才、もしかして？", "start": 0.42, "end": 1.71 },
    { "text": "然るべき機関に\n送った方がいい？", "start": 1.86, "end": 4.05 }
  ]
}
```

- `source` は `auto`（推定）/ `manual`（2 段階目の手直し）。`method`（`align` / `proportional`）と `confidence`（0〜1）は auto のときだけ。
- `text` はそのときのかたまり。`end` は発話の終わり（情報用。今回の表示は `start` だけで決まる）。
- 有効の判定（`validateSerifTiming(serif, serifTiming, duration)`）: かたまり数が同じ、各 `chunkKey` が一致、`start` が単調増加で 0〜duration の中。どれかが外れたら「古い（stale）」として使わない。
- JSON の書き出しは dev のデータエディタと同じ `JSON.stringify(data, null, 2)`。`serifTiming` 以外のキーは変えない。

### 表示（createVideo）

- 設定 `telops.serif.timing`（既定 `{ "enabled": false, "minCueSec": 0.3 }`）。CLI `--serif-timing` / `--no-serif-timing` でグローバルに上書きする。`config.schema.json` と設定エディタのフォームにも出す（オブジェクトの配列は足さない）。
- 有効かつ、かたまりが 2 つ以上で、`serifTiming` が有効なクリップだけ、serif をかたまりごとの要素に分ける。
  - かたまり i の表示区間は `[start_i, start_{i+1})`。最後のかたまりはセグメントの終わりまで。最初のかたまりより前は何も出さない（`start_0` が 0.1 秒未満なら 0 にする）。
  - 文字の大きさは、各かたまりを今の wrap / autoShrink（手動改行を優先する規則を含む）で収めた大きさの**最小値**に揃え、各かたまりをその大きさで折り返す。ボックスの高さはかたまりの行数に従う。
  - fade は、最初のかたまりに入り（fade[0]）、最後のかたまりに出（fade[1]）だけを付け、間の切り替えはカット。
  - 強調記法・outlines・`alignOverrides`・顔回避の余白・`serifRange` は、今の serif 要素と同じものを各かたまりに当てる。
  - `layout: space-lines`（Shorts）は 1 段階目では対象外。有効でも従来どおりの表示にしてログに出す。
- 設定が無効なとき・タイミングが無い / 古いときは従来どおり全文（ASS は完全に同じ。`npm run golden:ass` の結果が変わらないこと）。
- 判断は render.json のセグメントに `serifTiming: { applied, cues, reason }` で残す（reason は `disabled` / `single-chunk` / `missing` / `stale` / `layout` など）。

### QC・still

- L0: かたまりごとの要素に、はみ出し・重なり・行数・禁則の検査が今の serif と同じように効くこと。有効なのにタイミングが無いクリップは `serif_timing_missing`、古いクリップは `serif_timing_stale` を warn にする（かたまりが 1 つのクリップは対象外）。
- L1 のテロップ焼き込み検査（矩形内の塗り色一致率）は、その要素が出ている区間の中の時刻で測る。
- manifest のテロップ矩形はかたまりごとに `start` / `end` 付きで残す。
- still は指定時刻に出ているかたまりがそのまま焼ける（同じ ASS を使うので）。`--json` の `elements` / `overlays` は、その時刻に出ている要素だけにする。
- 概要欄・固定コメント・meta.json・ED の一覧は従来どおり全文。

### 推定 CLI

```
npm run serifTiming -- --config scripts/create-video/config-shikarubeki.json [--dry-run] [--force]
npm run serifTiming -- --category 然るべき機関 [--only <base,...>]
```

- 対象はかたまりが 2 つ以上のクリップ。有効なタイミングがあれば飛ばす（`--force` で auto を作り直す。`source: manual` は `--force` でも上書きしない）。古いタイミングは作り直す。
- 音声は `public/videos/<base>.mp4` を 16kHz mono の wav にして使う。
- whisper-cli を `-ojf`（トークンごとの時刻）で 1 本ずつ走らせる。設定は `scripts/dev-server/lib/transcribe.js` の `resolveWhisperConfig`（`WHISPER_CLI` / `WHISPER_MODEL_PATH`、`.env.local`）を使う。whisper の時刻は 0.5 秒ほどずれることがある（clip-auto-trim で確認済み）。
- 発話区間は音量の包絡（10〜20ms 窓の RMS）から取る。
- 突き合わせ: かたまりの文字と whisper のトークンを、kuromoji の読み（`toRuby`）でひらがなにそろえ、編集距離の DP で文字単位に対応づける。トークン内の時刻は文字数で按分する。かたまりの開始 = 最初に対応した文字の時刻。そのあと発話区間の始まりへ寄せる。
  - 2 つ目以降のかたまり: ±0.8 秒以内でいちばん近い発話の始まり。ただし前のかたまりの開始＋`minCueSec` より前の始まりは候補にしない。
  - 最初のかたまり: 推定がある発話区間の途中にあり、その始まりが 1.2 秒以内なら、そこへ戻す。無ければ上と同じ。
  - 最初に決めた ±0.35 秒では足りなかった。然るべき機関の 6 本で、whisper のずれが 0.6〜1.1 秒あった（「天才！」×5 の先頭が 1.1 秒遅れる、話の間の後のかたまりが 0.7〜0.8 秒早く出るなど）。直したあと 11 本を見て、話の間で区切れるクリップは発話の始まりに揃った。間の無い一続きの発話の中の境目は whisper の時刻のままなので、2 段階目の手直しで直す。
- 対応できた文字の割合が低い（0.5 未満）ときは、発話区間の長さをかたまりの読みの長さで按分する（`method: proportional`）。
- 開始は単調増加・`minCueSec` 以上の間隔・0〜duration-0.1 に収める。
- 終わりに表で出す（base / かたまり数 / 開始時刻 / method / confidence）。`--dry-run` は書き込まない。
- テストは whisper を呼ばず、合成したトークン列で突き合わせ・按分・寄せ・検証を確かめる。

### トリム・範囲を広げる・切り出し

`scripts/dev-server/lib/trim.js` で `effects.camera` をずらしている所で、`serifTiming` の `start` / `end` も同じだけずらす（先頭を切ったら引き、広げたら足す。新しい長さの外に出たものは端に寄せる）。かたまりの本文は変わらないので有効なまま残る。切り出しはコピーしてから同じようにずらす。

## 2 段階目（後で）

- dev のクリップ編集モーダルに「⏱ タイミング」パネル。かたまりと開始時刻の一覧、波形上の印をドラッグで直す、かたまりの頭から再生、「自動推定」ボタン（推定 CLI と同じ処理を dev サーバ API で呼ぶ）。保存すると `source: manual`。
- 要対応バッジ・DEV ツールバーに「⏱ タイミング未設定 / 古い」を足すか検討。

## 検証

- `npm test` が通る。設定が無効なとき ASS golden が変わらない。
- 然るべき機関の数本で推定し、still でかたまりごとの時刻のコマを見て、言っている所と合っているかを確かめる。
- 推定の全件実行と createVideo の本番生成は、実装を確かめてから行う。
