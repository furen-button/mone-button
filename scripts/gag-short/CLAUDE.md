# 1 ネタの縦 Shorts（gag-short）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

長尺配信の 1 場面だけを、1 本 10 秒前後の縦の Shorts にする。最初のプロジェクトはスーパーマリオワールド完全初見配信（os5nL_EGbFg）の「きれいな落下」3 本（`scripts/gag-short/projects/mario-fall.json`）。手順は `.claude/skills/gag-short`。

```
npm run gagShort -- --project mario-fall [--only 01-ue-niwa-ue,...] [--sheet]
npm run upload -- --video output/gag-short/mario-fall/01-ue-niwa-ue.mp4 --dry-run
```

- 流れ: 頭で効果音 → 配信画面の全体 → キャラを色で追って寄る → 隙間を抜けた瞬間に白い光・効果音・白黒の止め絵（`punch.keepColor` の枠だけ色を残す）→ 反応した所で顔へ寄る（縦 760px の枠、Anime4K）→ 暗くせずに頭へつなぐ。音声は止め絵の間も流し続ける。
- 実装は `scripts/gag-short/`（index / ass / track）。寄りは createVideo の camera.js（libplacebo の時刻の式）、顔の拡大は `exportEnhance`、音量は loudness.js を共有する。時刻は手元の元動画（`cache/mone-mario-world-01.mp4`）の秒。
- テロップは動画の上に重ねず、その時の枠の下の黒地に出す。叫び（`big: true`）は `SHAKE_STYLES` の echo で揺らす（1/30 秒ごとに位置と角度を替え、前 4 回分の位置にピンクの縁の残像を重ねる）。普通のセリフは動かさない。
- 音量は、素材を -23 LUFS に揃えて dynaudnorm で小さい話し声を持ち上げ、acompressor で叫びを抑え、効果音を足した全体を -14 LUFS（YouTube の基準）に合わせて alimiter -2.5 dB で止める。一律の倍率だけだと、後半で叫ぶクリップほど前半の話し声が効果音より 15 dB 以上小さくなった。
- `npm run upload` が読む `.youtube.txt`・`.meta.json`・`.render.json`（version 2、mp4 の SHA-256）も書き出す。QC は対象外なので upload は警告だけ出す。描き直すと SHA が変わるので、差し替えは Studio で古い動画を削除してから `.upload.json` を消して送り直す。
- 候補探し（やられの検出・チャット・確認用の一覧）はスクリプトにしていない。テストも無い。

詳細・判断・検証結果は docs/tasks/12-13-gag-short.md を参照。
