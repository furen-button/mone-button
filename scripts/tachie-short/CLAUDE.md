# 立ち絵の縦 Shorts（tachie-short）

配信の一言を、大きい立ち絵・動く背景・1 字ずつ出るテロップで見せる縦 Shorts（1080x1920）にする（参考: https://youtube.com/shorts/7jtmDKvZQkY 、ユーザー指定）。最初のプロジェクトは「呼んでみただけ」（bPyy_-1AP5o）。

```
npm run tachieShort -- --project yonde-mita-dake
npm run upload -- --video output/tachie-short/yonde-mita-dake/yonde-mita-dake.mp4 --dry-run
```

- 設定は `projects/<name>.json`。`start` だけが配信の秒で、場面（`scenes`）・テロップ（`telops`）・吹き出し（`calls`）・効果音（`sounds`）の時刻は出力の秒。音声は区間をそのまま使う（詰めない）。
- 立ち絵は `assets/face-focus/mone-outfit/frames/` の緑幕のコマ（gitignore 済み）を、配信と同じ衣装から選ぶ。`face` は元のコマでの顔の中心（px）で、画面の (540, 815) に合わせる。0014 は手の上に小さい絵が残っているので使わない。
- コマは `page.js` の canvas を headless Chrome で描き（`scripts/lib/chrome-render.js`）、音声を ffmpeg で足す。設定に `wipe`（`crop`・`x`・`y`・`size`）を書くと、配信の顔を左上に重ねる（「呼んでみただけ」はユーザーの指定で無し）。区間・抜いた立ち絵・コマは `cache/tachie-short/<name>/` で使い回す。音量は gag-short と同じ -14 LUFS。
