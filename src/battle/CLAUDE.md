# あいさつバトル（battle.html、本番は未公開）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

カテゴリ「あいさつ」の 4 本（A〜D）を聞いて、配信の古い順に並べる 1 回勝負の 1 人用ゲーム。4 本は互いに 60 日以上離れた日付から選ぶ（`MIN_GAP_DAYS`）。得点・時間制限・自己ベストは無い。出題と正解の判定は `src/battle/game.js`（テストは `scripts/battle/game.test.js`）。仕様は docs/feature/0014-aisatsu-battle.md。

- 本番公開は保留している。`vite.config.ts` の build 入力に `battle.html` を入れず、メインのヘッダーのリンクも `import.meta.env.DEV` のときだけ出す。dev サーバでは `/mone-button/battle.html` で遊べる。公開するときは両方を戻す。
- 画面の確認は `npm run shots -- --page battle --seed 42`。

docs/tasks/11-27-aisatsu-battle-solo.md は、前の形（2 択 × 8 問・得点あり）の記録。
