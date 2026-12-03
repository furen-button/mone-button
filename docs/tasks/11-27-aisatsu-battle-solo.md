# あいさつバトル 1 人モード

## 実装の到達点

`docs/feature/0014-aisatsu-battle.md` のうち 1 人モードを `/mone-button/battle.html` に実装した。オンライン開催・Firebase は追加していない。メインの AppHeader から移動でき、バトルからメインに戻れる。コミット・ステージングは行っていない。

**本番公開は保留（2026-12-04）**: `battle.html` を `vite build` の入力から外し、メインのヘッダーのリンクも dev サーバ（`import.meta.env.DEV`）だけで出す。dist には `index.html` だけが入る。dev サーバでは従来どおり `/mone-button/battle.html` で遊べる。公開するときは `vite.config.ts` に `build.rolldownOptions.input: ['index.html', 'battle.html']` を戻し、`AppHeader.tsx` の DEV の条件を外す。以下の検証記録のうち dist を `vite preview` で配信したものは、外す前の確認。

## 実装判断

- `src/battle/game.js` と型定義を純粋な出題・採点モジュールとした。テストは `scripts/battle/game.test.js` に置き、アプリの TypeScript 設定に Node 型を追加しない。
- 既存 `voiceClips` からカテゴリ「あいさつ」と有効な uploadDate を持つ素材を抽出する。現在の実データは 644 件。UTC の暦日で日数を計算し、同日を除外する。ファイル名順に正規化するので glob の入力順に依存しない。
- mulberry32 と候補ペアの Fisher–Yates シャッフルを使用。3 問（180 日以上）→3 問（30〜180 日）→2 問（1〜30 日）。境界の 180 日と 30 日は仕様どおり隣接する難易度の両方で許容する。クリップ ID は 1 回に 1 度だけ使う。候補不足の場合はバックトラックし、成立しなければ条件を緩めずエラー表示する。
- 通常の種は crypto.getRandomValues の uint32。整数の `?seed=` は uint32 に正規化する。固定 URL の「もう一度」は同じ問題、通常 URL は新しい種で遊べる。問題生成方式や素材が変われば同じ種でも問題は変わる（将来のオンライン版の版管理は今回の範囲外）。
- 音声の重複とモバイルブラウザーの再生許可の継承を考慮し、1 個の video をマウントしたまま使い回す。CSS Grid で再生中の A/B カードに配置する。スタートで A を再生し、終了または 8 秒で B に切り替える。「次へ」後は自動的に次問の A を再生する。両方の再生完了後は各カードの聞き直しボタンを有効にする。
- `playing` イベントで B の実再生開始を記録し、回答ボタンを有効にする。B の初回再生終了を記録し、performance.now() による終了後の経過時間で速さを計算する。再試行や聞き直しでボーナスの時計は戻さない。回答は 1 問につき 1 回で、回答時に再生・タイマーを止める。
- 正解 100 点 + round(50 × clamp(1 − (B 終了からの経過秒 − 1)/7, 0, 1))、最終問は合計を 2 倍。満点 1350 点。答え合わせと最終結果には日付（YYYY/MM/DD）・差・正誤・得点・元配信情報を表示する。
- 音量は既存の VOLUME_STORAGE_KEY を使う。自己ベストは `mone-button-battle-best`。storage の読み書きは try/catch で保護し、使えない場合もゲームを続行する。
- 次問の動画 2 本を preload=auto の非再生 video で先読みする。画面を離れると再生とタイマーを解除する。
- loadLocale、LocaleProvider、既存の言語設定キーと言語チップを使用。UI 文言は t() に集約し、日本語・英語のキーを揃えた。既存デザイントークンを使用し、540px 以下ではカードを縦に並べる。
- Vite 8.3.5 のインストール済み型定義と [公式 build.rolldownOptions の説明](https://vite.dev/config/build-options#build-rolldownoptions) を確認し、`build.rolldownOptions.input: ['index.html', 'battle.html']` を使用。実ビルドで確認した。

## 変更・追加ファイル

- `battle.html`
- `src/battle/main.tsx`
- `src/battle/BattleApp.tsx`
- `src/battle/BattleQuestion.tsx`
- `src/battle/BattleReview.tsx`
- `src/battle/useBattlePlayback.ts`
- `src/battle/battle.css`
- `src/battle/game.js`
- `src/battle/game.d.ts`
- `scripts/battle/game.test.js`
- `scripts/ui/shots.mjs`
- `src/components/AppHeader.tsx`
- `public/i18n/ja.json`
- `public/i18n/en.json`
- `package.json`
- `vite.config.ts`
- `docs/tasks/11-27-aisatsu-battle-solo.md`

既存のユーザー変更（public/data、public/videos、ASS 関連、CLAUDE.md 等）は保持した。`src/lib/playCount.ts` と Firebase 関連は編集していない。

## コマンドによる検証（Node v26.13.0）

| コマンド | 結果 |
| --- | --- |
| `npm run check:i18n` | 成功。i18n key parity check passed. |
| `npx tsc -b` | 成功、出力なし。 |
| `npm run build` | 成功。Vite v8.3.5 で index.html と battle.html を生成。 |
| dist の HTML 一覧を列挙 | `battle.html`, `index.html` のみ。editor.html / crop.html / thumb.html は存在しない。 |
| `npm test` | 終了コード 1。482 件中 481 件成功、既存の ASS golden 1 件失敗。下記参照。 |
| `node --test scripts/battle/game.test.js` | 6 件すべて成功。実データ・64 種の種、入力順の独立性、難易度、同日除外、16 件の重複なし、PRNG、得点境界・最終問・満点を確認。 |
| `npx eslint src/battle src/components/AppHeader.tsx` | 成功、出力なし。 |
| `npm run shots -- --page battle --seed 42` | 成功。PC 幅（1600px）と 360px 幅でスタート前の画面を撮影。コンソールの要注意 0 件。 |

ビルドは既存 Vite plugin の拡張子なし import 警告と、voiceData 共通チャンクの 500KB 超警告を出す（どちらも以前から出ている）。

`npm test` で落ちる 1 件は `scripts/create-video/ass-golden.test.js` で、作業ツリーにある未コミットの public/data（新しいクリップ）と ass.js の変更によるもの。あいさつバトルの変更とは関係しないので、ここでは直していない。

## ブラウザでの確認（2026-11-27）

以下は Claude 側で実施した初版の確認記録。得点の数値は改修前の式によるもので、今回の改修のブラウザー検証結果ではない。

`npm run build` の後に `vite preview` で dist を配信し、headless Chrome を CDP で操作して `battle.html?seed=42` を 8 問通した（ボタンは実際のマウスイベントで押す）。

- 各問で A → B の順に 1 本ずつ再生され、B の再生が始まると回答ボタンが有効になる（スタートから回答できるまで 4.9〜7.8 秒）。
- 2 問目で B の再生が終わった後にカードを押し、聞き直しが再生されることを確認した。
- 得点は速さボーナスどおりに付く（すぐ答えて 150 点、0.8 秒後で 147 点）。最終問題は 2 倍の 300 点。
- 結果画面に合計点と 8 問の振り返りが出て、自己ベストが localStorage の `mone-button-battle-best` に入る。
- 360px 幅で答え合わせと結果画面を撮り、横スクロールが出ないこと（scrollWidth 360）を確認した。
- コンソールのエラー・例外は 0 件。メインページのヘッダーのリンクも表示される。


## 表示・得点の改修（2026-11-27）

### 変更と判断

- 両カードに、再生しない muted / playsInline / preload="metadata" の video を追加した。メディアフラグメントで先頭 0.5 秒（短い素材はトリム尺の半分）の静止画を表示する。音を出す video は引き続き 1 個を使い回す。音つき再生中だけ同じ位置に重ね、終了・回答時には静止画を見せる。無効な聞き直しボタンでも映像を薄くしない。
- 答え合わせでは新しいカードの枠を強調し、両カードに YYYY/MM/DD の日付、新しい側に「新しい」、自分が選んだ側に「あなたの回答」を表示する。共通の CardOutcome コンポーネントを答え合わせと結果画面の振り返りに使用し、表示を揃えた。
- メインページのリンクを app-battle-link クラスで装飾した。App.css の既存トークンで背景・丸枠・ホバー・フォーカスを指定し、最大幅を親幅以内に制限した。battle.css にあったメインページ向けの無効なセレクタは削除した。
- 見出しと紹介文に text-wrap: balance と word-break: auto-phrase を指定した。未対応ブラウザーでは通常の折り返しになるよう word-break: normal を先に宣言し、固定幅や改行禁止は使わない。
- ユーザーの更新した機能仕様に合わせ、速さボーナスを B の初回再生終了基準に変更した。自然終了と 8 秒での打ち切りを同じ終了処理で扱い、終了時刻は一度だけ保存する。B の再生中は満額、終了 1 秒後まで満額、その後 7 秒で線形に 0 点まで減衰する。聞き直し・再試行では終了時刻を更新しない。回答可能になる時刻は B の再生開始のまま。
- calculateScore の第 2 引数は「B の初回再生終了からの経過秒」に変更した。終了前の回答は 0 以下として満額にする。型定義・日本語と英語の説明・境界値テストを更新した。正解 100 点、最終問 2 倍、満点 1350 点は維持した。
- public/data 全件、CLAUDE.md、更新済み機能仕様、指定の ASS 関連ファイル、src/lib/playCount.ts は変更前後のハッシュが一致した。Firebase 関連は変更していない。コミット・git add はしていない。

### 今回変更したファイル

- src/battle/BattleQuestion.tsx
- src/battle/BattleReview.tsx
- src/battle/useBattlePlayback.ts
- src/battle/battle.css
- src/battle/game.js
- src/battle/game.d.ts
- scripts/battle/game.test.js
- src/components/AppHeader.tsx
- src/App.css
- public/i18n/ja.json
- public/i18n/en.json
- docs/tasks/11-27-aisatsu-battle-solo.md

### 今回の検証結果

| コマンド | 結果 |
| --- | --- |
| npm run check:i18n | 成功。日本語・英語のキー構造一致。 |
| npx tsc -b | 成功、出力なし。 |
| npm run build | 成功。dist の HTML は index.html / battle.html のみ。既存の import 警告とチャンクサイズ警告あり。 |
| node --test scripts/battle/game.test.js | 6 件すべて成功。終了前・t ≤ 1・t = 4.5・t = 8・t > 8・丸め・不正解・最終問 2 倍・満点を確認。 |
| npm test | 482 件中 481 件成功、既存 ASS golden 1 件のみ失敗。今回の変更に関係する失敗なし。 |
| npx eslint src/battle src/components/AppHeader.tsx | 成功、出力なし。 |
| git diff --check | 成功。 |

全体テストの失敗箇所は scripts/create-video/ass-golden.test.js の「3 プリセット × public/data 全クリップの buildClipElements → buildAss 出力が一致する」。既存の未コミットデータと fixture の差によるため、修正していない。

### 改修後のブラウザでの確認（2026-11-27）

初版と同じく `vite preview` で dist を配信し、headless Chrome で `battle.html?seed=42` を 8 問通した。

- スタート前から両方のカードに静止画が出る。B の再生中も A の静止画が残る。
- 答え合わせで新しい方のカードの枠が強調され、両方のカードに日付、新しい方に「新しい」、選んだ方に「あなたの回答」が出る。360px 幅でも崩れない（横スクロールなし）。
- 紹介文が語の途中で折れなくなった（「新しい配信を／当てよう。」で折れる）。
- メインページのリンクがボタン風の見た目になり、1280px・360px 幅とも崩れない。
- 速さボーナスを答えるタイミングを変えて実測し、式どおりだった。

| 答えたタイミング | 得点 |
| --- | --- |
| B の再生中 | 150 |
| B 終了 1.7 秒後（A を聞き直している途中） | 145 |
| B 終了 4.5 秒後 | 125 |
| B 終了 9.0 秒後 | 100 |
| 最終問題を B の再生中に | 300 |

- コンソールのエラー・例外は 0 件。
