# 自動切り抜きの下書き（auto-kirinuki）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

配信 1 本から盛り上がった所を探し、切り抜きの下書き（無音を詰めたカット・テロップ・見出し・寄り入りの横動画）と編集方針を作って、確認ページ 1 枚にまとめる。新しい配信が出たときに「どこが盛り上がったか」「どう編集するか」をざっくり見るための道具で、公開用の仕上げではない（仕上げは talk-short・chill-kirinuki・gag-short など）。`public/data` には書かない。

```
npm run autoKirinuki -- --input <動画ファイル | YouTube の URL | videoId> [--count 8] [--offset <秒>] [--hd] [--no-chat | --chat <file>] [--transcript whisper] [--replan]
npm run autoKirinuki -- plan --id <id>               # 候補から plan.json を作り直す（手直しは .bak に退避）
npm run autoKirinuki -- render --id <id> [--only 01,03]
npm run autoKirinuki -- report --id <id>             # ページだけ書き直す
```

- 素材は `cache/auto-kirinuki/<id>/`（配信情報 `yt.info.json`・チャットのリプレイ `yt.live_chat.json`・`loudness.txt`・Whisper の `transcript.json`・顔の位置 `focus.json`）、出力は `output/auto-kirinuki/<id>/`（`plan.json`・`candidates.md`・`transcript.txt`・`clips/NN.mp4`・`index.html`）。どちらも gitignore 済み。id はファイル名や URL の videoId、無ければ `local-<sha1>`。
- 手元のファイル名に `[videoId]` があれば、yt-dlp でチャットのリプレイと配信情報を取る（チャットが無い配信は声の大きさだけで探す）。手元の動画が配信の途中からなら `--offset`（手元の 0 秒が配信の何秒か）。時刻はすべて配信の秒。
- 文字起こしは既定で YouTube の自動字幕（json3、語の開始時刻付き）を yt-dlp で数秒で取って使う（`transcript.youtube.json`）。字幕が無い・videoId が無い・`--transcript whisper` のときは openai-whisper（`WHISPER_MODEL`、既定 turbo、語の時刻付き。GPU を他と分け合って 83 分の配信に約 17 分。`transcript.json`）。選んだ方は `source.json` に残り次回も使う。精度は同じくらいで、カタカナ語・句読点は YouTube、人名は Whisper が強い。YouTube の字幕は時刻の無い長い塊が混じる所を字数で割り振るので数秒ずれる。`cache/source/<videoId>/audio16k.json` などを `transcript.json` に置けば Whisper の結果を使い回す（語の時刻が無ければ文字数で割り振る）。
- 確認ページの下に文字起こしの全文を載せる（時刻は YouTube のその秒へのリンク、切り抜きの範囲の行は色と番号付き）。
- 盛り上がりの点数は 1 秒ごとに、チャットの勢い（周り ±150 秒の中央値比）・反応語（笑い・驚き・かわいい・すごい・こわい）を書いた人数・声の大きさの山から作り、上位を 90 秒以上離して選ぶ（配信の頭 90 秒・終わり 60 秒は除く）。範囲は山の 35 秒前〜12 秒後あたりの発話の間に寄せる（20〜90 秒）。
- `plan.json` が編集の正本。自動の下書き（`generatedBy: 'auto'`）を、人や Claude Code が直して `render` で描き直す。clip に `cuts`・`drop`・`telops`・`replace`（[誤, 正]）・`zooms`・`notes`・`title`・`skip` を書くと自動の代わりに使う（配信の秒）。`--replan` / `plan` は自動の下書きに戻す（手で直した plan は `plan.<時刻>.bak.json` に退避）。
- テロップは kuromoji の文節で 18 字以内に分け、声の大きい短い所（14 字以内）を音量の上位 2 つまで揺れる大テロップ（叫び）にして、顔へ寄る。顔の位置は create-video の lbpcascade_animeface で 8 コマから決める（create-video の `extractPaddedFrames` は長い配信だと遅いので、自前で `-ss` を前に置いて切り出す）。
- 描画は 1 本 1 回の ffmpeg（30fps にしてから残すコマを select、音は 1 コマ分ずつ aselect なので映像と音声がずれない）。1280x720（`--hd` は 1080p の素材を取り 1920x1080）。内容が前回と同じなら描き直さない。テストは `scripts/auto-kirinuki/auto-kirinuki.test.js`。
