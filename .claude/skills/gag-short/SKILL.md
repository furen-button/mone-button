---
name: gag-short
description: 梢桃音さんの長尺配信の 1 場面（ゲームのきれいな落下・やられ・叫んだ所など）を、1 本 10 秒前後の縦の Shorts にする（キャラへの寄り → 白黒の止め絵 → 顔への寄り、叫びは揺れるテロップ）。「この配信の○○の所をショートにしたい」「きれいな落下のショート」「1 ネタのショート」「gag-short」などと言われたら使う。もねボタンのクリップを並べるまとめ動画や Shorts（createVideo・category-video）、長尺配信のやられ集（yarare）には使わない。
---

# 1 ネタの縦 Shorts（gag-short）

長尺配信の 1 場面を 1 本の縦 Shorts にする。実装は `scripts/gag-short/`（index / ass / track）、設定は `scripts/gag-short/projects/<name>.json`。
最初のプロジェクト `mario-fall.json`（マリオワールドのきれいな落下 3 本）が見本。設定の項目と描画の中身は `scripts/gag-short/CLAUDE.md` にある。

アップロード（`npm run upload`）は外部への公開なので、ユーザーがはっきり頼んだときだけ行う。

## 0. 最初に確認すること

- 配信の URL と、題材（何を見せるか）。候補をこちらで探すのか、時刻の指定があるのか
- 1 本に 1 場面か、まとめか（mario-fall は 1 本に 1 場面）
- 編集の参考動画があれば URL
- 必要な素材をユーザーに伝える: 頭と止める瞬間の効果音（`assets/create-video/` に置く。gitignore 済み）

## 1. 元動画とチャットを手元に用意する

- 1080p60 を `cache/<名前>.mp4` に取る（yt-dlp。長尺だと数 GB）
- ライブチャットは `yt-dlp --skip-download --write-subs --sub-langs live_chat`。作業ファイルは scratchpad に置く

## 2. 候補を探して選んでもらう

- 題材に合う検出を考える。マリオのやられは「画面が 3〜3.7 秒止まった後に 1.2 秒の暗転」（ゲーム画面 = 左 73%、TV range なので黒のしきい値は YAVG 25）
- チャットの反応語（綺麗・芸術・草 など）が重なる所を上位にする
- 候補ごとに mp4・文字起こし・チャットを並べた確認用の HTML を scratchpad に作り、ユーザーに選んでもらう

## 3. 設定を書く

`mario-fall.json` を写して `shorts[]` を書く。項目は `scripts/gag-short/CLAUDE.md` の表。

- `zoom.from`〜`zoom.to`: キャラを追って寄る範囲。`track.rgb` はキャラの色（マリオは赤）。赤い敵に引っ張られるときは short の `track.rgb` で絞る（マリオは `bMin: 45` で敵の赤・オレンジが外れる）。描く前に追跡点とコマを見比べる
- `punch.at`: 白黒に止める時刻。**隙間を抜けた瞬間**（早すぎると言われた。落ちる前には止めない）
- `face`: 反応した時刻と顔の枠（中心と横幅を使う）
- `serifs`: Whisper で起こし、叫びは `big: true`。語ごとの時刻（`-ml 1`）は当てにならないので、区間を切って起こし直して切れ目を探す
- `title`: 帯の文言。`{語}` は緑、`\n` で改行

## 4. 描いて確かめる

```sh
npm run gagShort -- --project <name> --only <id> --sheet
```

- `punch.at` は、止める前後を 1/30 秒ごとに番号付きで並べたコマで決める
- `keepColor`（止め絵で色を残す枠）は、止め絵のコマを `drawgrid` 付きで抜いて端を測り、ぴったりに詰める
- 見るもの: 寄りがキャラを追っているか / 隙間の両側が見えるか / 止め絵で色を残す所だけ色が残っているか / 顔の寄り / テロップが枠の下に収まっているか
- 帯・テロップの位置や大きさを変えたときは、`shorts-layout` スキルの `safe-zones.mjs` で YouTube の UI（y 約 1350 より下・右下のボタン）と一覧のサムネイルで切れる上下 180px に小さい文字が入っていないか見る
- 音はログの「仕上がり」で -14 LUFS・true peak -1 dBTP 以下を確かめる。Claude は音を聞けないので、効果音と声の釣り合いはユーザーに聞いて確かめてもらう

## 5. 見た目の決まりごと（ユーザーの判断）

- 止め絵に一言は乗せない。テロップは動画の上に重ねず、枠の下の黒地に出す。札は付けない
- 普通のセリフは動かさずに出す。叫びは `serifBig.shake`（既定 `echo`・残像の縁はピンク FF7AC8）で揺らす
- 終わりは暗くせず、頭へつなぐ（Shorts のくり返し）
- 揺らし方・色など見た目の選択を聞くときは、候補を並べた見本動画を scratchpad に作ってから聞く（言葉だけで聞かない）

## 6. アップロード（頼まれたときだけ）

```sh
npm run upload -- --video output/gag-short/<project>/<id>.mp4 [--video ...] --dry-run
npm run upload -- --video output/gag-short/<project>/<id>.mp4 [--video ...]
```

- 付随ファイル（`.youtube.txt` / `.meta.json` / `.render.json`）は gag-short が書き出す。タイトルは帯の文言 + `upload.titleSuffix`
- 警告「対応する QC が無い」は想定どおり（gag-short は QC の対象外）
- 送るのは非公開。公開は Studio での手作業
- 描き直した後に差し替えるときは、ユーザーに Studio で古い動画を削除してもらってから `.upload.json` を消して送り直す。古い動画が残ったまま送り直さない
- アップロードが成功したら、続けて `publish-checklist` スキルで公開前チェックリスト（文字・顔の大きさ、効果音のバランスなど）を作ってユーザーに見せる
