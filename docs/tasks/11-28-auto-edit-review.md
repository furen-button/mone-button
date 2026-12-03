# AI 自動修正クリップの未レビュー印

## 目的

AI が自動で直したクリップを、人が dev サイトで動画・serif と照合して承認する。
既存の要対応判定に `auto`（🤖 AI 修正）を追加し、`autoEdit` が plain object なら未レビューとして扱う。
未DL・未カット・ルビ・区切りの判定はそれぞれ独立して行う。
既存の仕組みは [10-30-clip-review-status.md](10-30-clip-review-status.md) を参照。

## データ形式

`public/data/*.json` に任意の `autoEdit` を持つ。承認するとキーごと削除する。

```json
{
  "autoEdit": {
    "by": "claude",
    "at": "2026-11-28T10:00:00+09:00",
    "changes": ["trim", "serif", "ruby", "categories"],
    "before": {
      "serif": "修正前のセリフ",
      "ruby": "しゅうせいまえのせりふ",
      "categories": ["挨拶"],
      "trimming": { "startTime": 100, "endTime": 130, "duration": 30 }
    },
    "transcript": "判断に使った文字起こし",
    "note": "カテゴリとの関係や確認してほしい注意点"
  }
}
```

- `by`: 1〜40 字の文字列。`at`: Date で解釈できる ISO 8601 の文字列。
- `changes`: `trim` / `serif` / `ruby` / `categories` の配列、1 項目以上。正規化時に順序を保って重複を除く。
- `before`: 任意の object。`serif` / `ruby` は文字列、`categories` は文字列配列、`trimming` は有限の数値の `startTime` / `endTime` / `duration` を持つ。各項目は省略できる。
- `transcript`: 任意の文字列、2000 字まで。`note`: 任意の文字列、1000 字まで。

共有の `normalizeAutoEdit`（`scripts/dev-server/lib/clip-review.js`）は各階層の未知キーを除去し、不正なら undefined を返す。
保存 API は不正な値を 400 と項目ごとの理由で返し、ほかの編集も書き込まない。
`autoEdit` 未指定なら既存値を維持し、object 指定なら正規化して保存、null 指定なら削除する。
既存の不完全な object も要対応には残し、表示可能な変更項目だけをメッセージに出す。
判断材料は検証済みの値から表示するため、不正なデータで画面を壊さない。

## UI と承認の流れ

1. dev のカードに水色の 🤖 AI 修正バッジを出す。DEV ツールバーで件数と種類別の絞り込みを提供する。
2. 編集モーダルの要対応パネルに、before にある serif・ruby・カテゴリ・範囲の「変更前 → 入力中の値」を出す。範囲は startTime〜endTime 秒と長さを表示する。
3. 実行者・実行日時と AI のメモを表示し、文字起こしは `<details>` に折りたたむ。
4. 動画と serif を確認して「確認した」を押すと、モーダルの state に承認を保持し、「✓ AI 修正 確認済み（保存で確定）」と「取り消す」を出す。
5. 保存時だけ `autoEdit: null` を送る。成功レスポンスを一覧・情報モーダル・編集モーダルへ反映し、バッジと件数を更新する。元のクリップへの spread で削除済みキーが復活しないよう、autoEdit を明示的に上書きする。

保存せず閉じた場合や「取り消す」を押した場合、JSON の印は維持される。失敗した場合は入力と承認状態を残してモーダルを開いておく。
`auto` は `ACKNOWLEDGEABLE_KINDS` に含めず、`review.auto` では承認できない。
UI は既存の dev 編集機能と同じく本番では表示せず、文言は i18n を通さない。

波形トリムと範囲拡張は同じクリップへの操作なので `autoEdit` をそのまま維持する。
「別クリップに切り出す」で人が作る新しいクリップには引き継がない。元のクリップは変更しない。

## テスト

- `node --test scripts/dev-server/lib/clip-review.test.js scripts/dev-server/lib/trim.test.js`: auto の有無・plain object・表示順・他の判定との独立性・review で承認できないこと・件数、正規化の正常系・上限・不正入力・未知キー・重複除去、trim / extend の維持と excerpt の除去を検証する。
- `npm test`: 全体の回帰確認。作業開始時からある無関係の ASS golden の不一致は除外して評価する。
- `npx tsc --noEmit -p tsconfig.app.json` と `npx tsc --noEmit -p tsconfig.node.json`: UI と保存 API の型検査。
- 変更した TypeScript / JavaScript ファイルに `npx eslint` を実行する。

実データを変更せずに確認する場合、メモリ上のクリップとファイル入出力の代替を使い、承認の取り消し、保存まで未書き込み、保存成功後のバッジ消去、不正な保存で書き込みなしを確認する。

## 検証結果

- 対象の node テストは 46 件すべて成功。`npm test` は 489 件中 488 件成功で、失敗は指定された既知の ASS golden 1 件のみ。
- app / node 両方の型検査と、変更した TypeScript / JavaScript ファイルの ESLint は成功。
- 一時的な検証スクリプトから実際の保存ミドルウェアを呼び、ファイル入出力をメモリ上に置き換えて確認した。不正な autoEdit は 400 と理由を返し、同時に送った serif も含め書き込みなし。未指定での維持、object の正規化、null での削除も成功。
- React の静的レンダリングで、判断材料・折りたたみ文字起こし・承認待ち表示・取り消しボタンを確認した。
- 2026-11-28 に実データ 1 件（`2025-02-08-LmYhkghDtU4-016176-016206`。AI が前を 6 秒広げて切り、serif / ruby を直して `autoEdit` を付けた）で、動いている dev サーバに headless Chrome（`scripts/ui/cdp.mjs`）から確認した。DEV ツールバーに「🤖 AI 修正 1」が出て絞り込むとそのカードだけが残り、カードに 🤖 AI 修正 のバッジ、編集モーダルに変更前 → 今の serif・ruby・範囲、AI のメモ、折りたたみの文字起こしが出る。「確認した」で「確認済み（保存で確定）」と「取り消す」に変わる。コンソールのエラーは無し。人の確認待ちの印を残すため、保存後のバッジ消去はブラウザでは試していない（保存 API の null での削除は上の検証で確認済み）。
- 保存 API に不正な autoEdit（`by` が空）を送ると 400 で、JSON は書き換わらないことも実サーバで確かめた。
- public/data・public/videos・trash・cache の実ファイルは変更していない。コミットは作成しない。
