# あいさつバトル（battle.html、本番は未公開）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

カテゴリ「あいさつ」の 2 本を聞き比べて新しい配信を当てる 1 人用のゲーム。出題・採点は `src/battle/game.js`（テストは `scripts/battle/game.test.js`）。仕様は docs/feature/0014-aisatsu-battle.md。

- 本番公開は保留している。`vite.config.ts` の build 入力に `battle.html` を入れず、メインのヘッダーのリンクも `import.meta.env.DEV` のときだけ出す。dev サーバでは `/mone-button/battle.html` で遊べる。公開するときは両方を戻す。
- 画面の確認は `npm run shots -- --page battle --seed 42`。

詳細は docs/tasks/11-27-aisatsu-battle-solo.md を参照。
