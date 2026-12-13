# YouTube 概要欄テンプレート（2026-12-05）

YouTube 概要欄は upload の事前検査でも 5,000 バイトが上限。クリップ数の多いカテゴリは従来の「セリフごとのチャプター＋元動画ごとの見出し付き出典」では収まらず、output/*.youtube.txt.bak を元に手直ししていた。へんたい・ガハハでは 3 か月ごとの見出しと固定コメントへの出典案内を使っていた。

## 決まった仕様

1. 全プリセットの既定にサイト `https://furen-button.github.io/mone-button/`、公式チャンネル `https://www.youtube.com/@KozueMone`、末尾 `#梢桃音 #にじさんじ #にじさんじ切り抜き` を追加する。描画順は冒頭→サイト→公式チャンネル→チャプター→出典→末尾。matome-01 の URL の null 指定は削除し、既定を継承する。他のプリセットにこの URL・footer の上書きはない。
2. 次の候補を順に試し、有効なバイト数・文字数の上限を両方満たす最初のものを使う。全候補が超過なら最後の候補を使い、従来の超過警告を出す。①以外の採用理由は warnings に 1 行で残す。

   | 候補 | チャプター | 出典 |
   |---|---|---|
   | ① | 設定どおり | 見出し付き |
   | ② | 設定どおり | 固定コメントへ案内 |
   | ③ | 3 か月ごと | 見出し付き |
   | ④ | 3 か月ごと | 固定コメントへ案内 |

   by:stream の出典は従来どおり配信一覧。案内時は `◆出典` と案内文だけを置く。固定コメントには引き続きクリップの時刻・セリフ・配信タイトル・時刻付き URL を出力する。
3. 下表の設定を DEFAULTS・検証・schema で揃える。schema の説明は日本語、設定エディタの schema walk で enum / string として分類する。
4. 配信日の四半期が同じ、かつ並び順で連続するクリップをまとめる。日付は entry.uploadDate（実データは YYYYMMDD、YYYY-MM-DD も対応）、未収録なら base 先頭の YYYY-MM-DD。短いまとまりは minSec に達するまで後ろと結合し、短い末尾は直前へ寄せる。見出しは `2024年7〜9月`、`2026年1〜6月`、`2025年10月〜2026年3月` の形式。先頭 0:00、他は先頭クリップの atSec を clip と同じ整数秒へ丸める。3 個未満は警告して省略。QC 用に bases / urls を保持する。
5. meta.json.chapters は実際に採用したものにする。description に chapters（clip / stream / quarter）、sources（description / comment）、bytes、chars を残す。再生リスト用の sources 配信一覧は維持する。
6. `--summary-only` は通常と同じ select / exclude / order / limit / part で選択する。既存 render.json の kind:clip・base・atSec と総尺を使い、writeSummary のみ呼ぶ。全対象パートのクリップ名・順序・時刻・総尺を事前検証し、欠落・不一致なら何も書かずエラー。動画・render.json は変更せず、ffmpeg / ffprobe は不要。

## 設定項目

| 項目 | 既定 | 挙動 |
|---|---|---|
| summary.chapters.by | clip | clip / stream / quarter。quarter は常に 3 か月ごと |
| summary.chapters.fallback | quarter | none なら③④を試さない |
| summary.chapters.minSec | 10 | 各まとまりの最短秒数（10 以上） |
| summary.sourcesOverflow | comment | keep なら②④を試さない |
| summary.sourcesCommentNote | 元配信へのリンク（場面ごとの時刻付き）は固定コメントにまとめています。 | 出典節の案内文 |
| summary.maxBytes | 5000 | 0 でバイト制限を無効化（upload の検査は別） |
| summary.maxChars | 5000 | 0 で文字制限を無効化。固定コメントの分割にも使用 |
| summary.siteUrl / officialChannelUrl | 上記 URL | null で該当節を省く |
| summary.footer | 上記ハッシュタグの配列 | 末尾の段落 |

fallback:none と sourcesOverflow:keep を同時指定すると①のみ。by:quarter は四半期候補を重複させず、chapters.enabled:false はチャプターを追加しない。

## 選択例（現在の選択条件・既存マニフェストから算出）

| カテゴリ | 候補 | バイト数 |
|---|---|---|
| 然るべき機関 | ④：四半期＋固定コメント | 774 |
| へんたい | ②：clip＋固定コメント | 4205 |
| 侍 | ②：clip＋固定コメント | 2406 |
| 異議あり | ②：clip＋固定コメント | 3149 |

既存マニフェストの無い・古いプリセットは、クリップ尺の積み上げで概算した（カードの無いプリセットなので時刻の桁だけの差）。

| カテゴリ | 候補 | バイト数（概算） |
|---|---|---|
| やられ（config-kirinuki） | ①：clip＋見出し付き出典 | 3581 |
| あいさつ | ②：clip＋固定コメント | 3572 |
| ガハハ | ④：四半期＋固定コメント | 762 |
| 名場面集 #1（config-matome-01） | ④：四半期＋固定コメント | 804 |
| 侍の Shorts（先頭 3 パート） | ① | 657〜805 |

へんたいは過去の手直しと異なり、現行設定では②で収まるためチャプターを維持する。ガハハの既存マニフェストは現在の選択クリップと一致しなかったため、再利用結果は記載しない。小さい本文なら①、チャプター短縮だけで収まれば③となる（①〜④すべての採用例を単体テストで確認）。

## 概要欄だけ再生成

```sh
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-shikarubeki.json --summary-only
```

同じ場所の youtube.txt・comment*.txt・meta.json を再生成する。output.split 有効時は `<name>-01.render.json` など各パートのマニフェストを使用する。`--part N` を併用するとそのパートだけが対象になる。

## 検証結果

- npm test：576 件中 575 成功、1 失敗（ASS golden の既存差分）。新規 21 件は成功。
- TypeScript / lint：終了コード 0。schema walk 成功。
- golden:ass -- --check：終了コード 1。2024-09-29-Vw4PrrEqyNU-006513-006543 の 3 プリセットに差分。今回の設定変更前のコードを一時コピーで読み込んでも同じ差分で、変更前後の全 ASS 出力は一致。public/data と golden fixture は変更していない。
- 然るべき機関：summary-only 成功、④採用、774 バイト、412 文字。動画は再生成していない。
