# YouTube アップロード

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

createVideo の mp4 と付随ファイルを非公開で上げ、サムネイルとコメントまで投稿する。公開への切り替えは Studio で手作業か、`--publish-start` で公開予約する。

```
npm run upload -- --login                    # 初回の OAuth 認可（macOS は open、WSL は Windows の既定のブラウザで開く）
npm run upload -- --video 'output/shorts/*.mp4' --dry-run
npm run upload -- --video output/0_reviewed/example.mp4
npm run upload -- --video output/0_reviewed/example.mp4 --retry-video
npm run upload -- --video a.mp4 --video b.mp4 --publish-start 2026-11-22T18:00+09:00 [--publish-interval-hours 24]
```

- `--publish-start`（タイムゾーン付きの日時だけ受ける）で公開予約する。`--video` の順に開始日時から `--publish-interval-hours`（既定 24）ずつずらした日時を `status.publishAt` に付けて送る。非公開のまま予約され、その時刻に YouTube が公開する。10 分より先でない日時は事前検査で error。upload.json に `publishAt` が残り、同じ一覧で再実行すれば各動画の日時は変わらない（glob は名前順なので、順番を決めたいときは `--video` を並べる）。`--source-playlist` とは併用できない。権利の最終確認などは予約の時刻までに Studio で済ませる。

- 実装は `scripts/youtube-upload/`。認証情報は `.env.local` の `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REFRESH_TOKEN` / `YOUTUBE_CHANNEL_ID`。優先順位はプロセス環境変数 > `.env.local` > `.env`。`VITE_` を付けない。Google Cloud でデスクトップアプリ用 OAuth クライアントを作り、同意画面を本番にして使う。
- `--login` は 127.0.0.1 の空きポートで OAuth（PKCE、offline、consent）を受け、認可されたチャンネルを表示する。設定済み ID と違えば token を保存しない。token 行と、未設定時のチャンネル行だけを書き換える。認証情報は端末に出さない。
- 字幕: mp4 の隣の `<名前>.<言語>.srt`（例 `01-obs-lag.en.srt`。言語は `en` / `pt-BR` の形）があれば、コメントの後に `captions.insert`（1 本 400 ユニット）で言語ごとに送り、upload.json の `captionIds` に残す。動画・サムネイル・コメントが済んだ記録でも、送っていない字幕があれば同じコマンドで字幕だけ送る。`--no-captions` で送らない。
- 付随ファイルは mp4 の隣 → output → output/0_reviewed。meta / youtube は必須、サムネイルとコメントは無ければ省略する。`--title` でタイトルを上書き、`--no-thumbnail` / `--no-comment` で段を省略できる。`--video` は繰り返し指定と glob に対応し、順に処理して失敗時は止まる。
- 事前検査は通信なし。タイトル 1〜100 文字・概要欄 5,000 文字（5,000 バイト超は警告）・両方の `< >`、タグ合計 500 文字（カンマと空白入りタグの引用符も含む）、サムネイル jpeg/png・50MB、manifest v2 の SHA-256、QC の error、二重アップロードを検査する。全候補の error が無い場合だけ送信する。QC は SHA が一致した manifest の隣にあるものだけ採用する。QC の error を目視で誤検出と確かめたときだけ `--allow-qc-error` で警告に下げられ、upload.json に `qcErrorAllowed: true` が残る（qc.json の形式不正は下げない）。
- 送信前にチャンネルを再確認する。`privacyStatus` は既定で `private`。`--privacy unlisted` で限定公開にできる（公開は選べない。公開予約とは併用できない）。動画は公式ライブラリの multipart 一括送信で、自動再送しない。`<name>.upload.json` に段ごとの結果とコメント ID を残し、再実行では未完了の段から再開する。API の失敗は、HTTP ステータス・応答の reason（例 `uploadLimitExceeded`）・応答の文言・通信エラーのコードだけを端末に出し、upload.json の `failures`（直近 10 件。送り直しが成功しても消さない）にも残す。例外そのもの（リクエスト本文・認証ヘッダーを含みうる）は出さない。送信中の中断も含め動画送信は `failed` を残すので、Studio で動画が無いことを確認してから `--retry-video`。SHA が変わったら古い動画を Studio で削除してから記録を削除する。
- `--source-playlist`（`[--playlist-privacy unlisted|public|private] [--playlist-title <text>]`、既定は限定公開・`【出典】<upload.title>`）は、動画は送らずに meta.json の `sources`（元配信、初登場順）を 1 本の再生リストにまとめる。元配信が多くて概要欄（5,000 バイト）に出典 URL が入りきらないとき、概要欄にはこの再生リストのリンクを載せる（ガハハは 159 本で URL だけでも 7,639 バイト）。`<name>.playlist.json` に再生リスト ID と追加済みの項目を残し、再実行では作り直さず、再生リスト側の項目も読んで未追加分だけ足す。割り当ては作成 50 + 1 本 50 で、159 本だと約 8,000 ユニット（既定の 1 日上限 10,000、動画の送信は 1,600）なので、動画の送信とは別の日に流す。`--playlist-sync` を足すと、作成済みの再生リストを今の `sources` に合わせる（足す・外す・並べる。1 件 50 ユニット。外すのはこの道具が入れた項目だけで、人が足した項目は残す）。実装は `playlist.js`。
- プリセットの `upload.title` は `{category}` / `{title}` / `{date}` / `{serif}` / `{serifs}` / `{n}` / `{part}` / `{parts}` を createVideo が解決して meta.json に書く。`{serifs}` は全クリップのセリフを「 / 」でつなぎ（公開済みの Shorts のタイトルの付け方。Shorts のプリセットはこれを使う）、100 文字を超えたら末尾のセリフから丸ごと外す。それでも超えたら全セリフ、先頭のセリフ、配信タイトルの順に「…」で詰める。未指定なら upload の `--title` が必要。`categoryId` は既定 `24`、`containsSyntheticMedia` は既定 false。設定エディタの「概要欄」で編集できる。`summary.maxBytes` は既定 5000 で概要欄の超過を警告する（既存の maxChars とは独立）。
- 完了後は Studio で権利の最終確認（二次創作ガイドライン・コラボ相手の条件・出典・非公式表記）、コメントのピン留め、終了画面、公開への切り替えを行う。分割コメントの 2 個目以降は先頭への返信になる。
- テストは `scripts/youtube-upload/*.test.js`。偽クライアントと一時ディレクトリだけを使い、実 API や手元の認証情報には触れない。

## Google Cloud の準備（初回だけ・手作業）

1. Google Cloud でプロジェクトを作り、YouTube Data API v3 を有効にする。
2. OAuth 同意画面を「外部」で作り、公開ステータスを「本番」にする（「テスト」のままだと refresh token が 7 日で切れる）。
3. 「デスクトップアプリ」の OAuth クライアントを作り、ID と secret を `.env.local` に書く。
4. `npm run upload -- --login` を実行する。

スコープは `youtube.upload` と `youtube.force-ssl`。後者は動画を削除できる権限なので、token が漏れたら Google アカウントの「サードパーティのアクセス」から取り消す。
