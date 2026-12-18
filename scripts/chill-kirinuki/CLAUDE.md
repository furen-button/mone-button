# チルな横の切り抜き（chill-kirinuki）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

配信の 1 場面を、柔らかい色と淡い光のチルな横動画にする。最初のプロジェクトはクソマロ配信（_J4UGy2Pl5U）の慣用句のクソマロ（`scripts/chill-kirinuki/projects/kusomaro-kanyouku.json`）。

```
npm run chillKirinuki -- --project kusomaro-kanyouku [--sheet] [--subs-only]
```

- 素材は createVideo の高画質キャッシュ（`source`）。時刻はその mp4 の先頭からの秒で書き、`cuts` を 0.8 秒のディゾルブでつないだ出力の秒へ直す（カットした所に落ちたテロップは止める）。頭に 1 コマ目をぼかしたタイトル（`intro`）、終わりにぼかした終了画面（`endscreen`）を付ける。`endscreen.playThrough: true` なら終了画面の間も配信の続きを流し（音は最後の 3 秒で絞る）、そのぶん素材が要るので `download`（`{ start, end }`、配信の秒）で `source` に高画質を取る。false なら最後のコマを止める。
- カメラは 1.10 → 1.15 倍へゆっくり寄り（camera.js・Anime4K）、配信画面上端の文字の帯を枠の外に出す。色は暖かく少し柔らかく、明るさだけ screen で光をにじませ、周辺減光と粒子を足す。色補正（colorbalance）の後は RGB になるので、blend の前に `format=yuv420p` に戻す（戻さないと c0 が G になって全体が緑になった）。姿（演者・マスコット）は色を変えない（ユーザー指定）: `keepColor.polygon`（出力の座標）を ASS でぼかして塗ったマスクで、補正前の映像を上に重ねる。
- テロップ（`ass.js`）: クソマロ 1 通 = 前振り（左下に 1 字ずつ浮かぶ。Kiwi Maru）→ オチの単語（言った瞬間に右へ縦に大きく、ぼけから焦点が合う。しっぽり明朝 B1 ExtraBold・桃色の光・星）→ 返し（はちまるポップ）。元の慣用句と解説は画面に出さず（ユーザー指定）、字幕ファイル `<id>.ja.srt`（慣用句・読み・意味）と `<id>.en.srt`（テロップの訳と慣用句の直訳・意味）に書く（`subs.js`。`--subs-only` で字幕だけ書き直す）。オチの所で `se`（チリン）、タイトルで `intro.se`（無ければ `se`。鈴）を声より 9 LU 小さく鳴らす。音量は全体を -16 LUFS に合わせる。
- `npm run upload` 用の `.youtube.txt`・`.meta.json`・`.render.json` も書く。QC は対象外。テストは無い。
