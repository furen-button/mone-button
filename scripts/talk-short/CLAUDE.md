# 話し場面のカット編集 Shorts（talk-short）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

配信の話している場面を、元動画の区間（cuts）を並べてテンポよく詰めた縦 Shorts にする。gag-short（寄り → 止め絵 → 顔の 1 本道）と部品（camera.js の寄り・Anime4K・音量・揺れるテロップ・アップロードの付随ファイル）を共有する別のツール。最初のプロジェクトはマリオ3 #7（W2Q238hGi9Y）の「OBS とラグの心配」（`scripts/talk-short/projects/mario3-obs-lag.json`）。

```
npm run talkShort -- --project mario3-obs-lag [--only 01-obs-lag] [--sheet] [--subs-only]
```

- 時刻はすべて配信の秒で書き、`sourceOffset`（手元の区間 mp4 の先頭が配信の何秒か）で手元の秒へ直す。セリフ・コメントなどはカットの並びから出力の秒へ直し、詰めた所に落ちた端は前後のカットの端へ寄せる（`outputTime`）。
- 画面は 1080x1920 の上下 2 段（参考: https://www.youtube.com/shorts/xW4F8WUQS4w 、ユーザー指定）。上 810px にゲーム画面（`views.game`、カットの `game` キーフレームで寄る）、下 1110px に顔（`views` の名前 = `face`、`push` で寄せる。Anime4K）。セリフは顔の枠の上端に ラノベPOP v2 190px のピンクに白縁 17px（ユーザーが見本から選んだ。BOOTH から取って `assets/create-video/fonts/LightNovelPOPv2.otf` に置く。ASS の名前は `LightNovelPopV2 V2` で、合わない名前を書くと libass は黙って別の書体で描くので `-v verbose` の `fontselect` で確かめる）。カットごとに `tint`（sad / dark / gray）・`shake`（顔だけ）・`flash`（game / face / all）・`se`。視聴者のコメントのカード（`comments`、normal / horror、投稿者名は出さない）・`impacts`（slam / sad / count。count に `icon`（PNG のパス）と `iconColor` を書くと、色の丸に白縁・白くしたアイコンの丸枠を弾ませて出し、文字はその下に出す。アイコンは `assets/create-video/icons/`、gitignore 済み）・流れるチャット（`chat`）はゲーム画面の側に ASS で重ねる（顔に重ねない）。
- 英語字幕: serifs・comments・impacts に `en`（英訳）を書くと、描画のたびに出力の秒で `<id>.en.srt` を書く（カードは `[Chat] ` 付き、`en` の無い行は出さない）。`--subs-only` は動画を作り直さずに字幕だけ書く（アップロード済みの mp4 の SHA を変えない）。`npm run upload` が mp4 の隣の字幕も送る。
- カットの中間ファイルは `cache/talk-short/<id>/` で使い回す。libplacebo 入りの ffmpeg が要る。音量は gag-short と同じ（-14 LUFS）。テストは `scripts/talk-short/talk-short.test.js`。

詳細・判断は docs/tasks/12-16-talk-short.md を参照。
