# createVideo の Real-ESRGAN 前景拡大

2026-11-22。作業ブランチは `feat/enhance-realesrgan`。

## 経緯

Shorts の縦切り出し（effects.reframe）は前景を 2〜3.2 倍に拡大する。過去の Shorts の 401 クリップを数えると、尺の 61% が 2.4 倍以上だった。O3kaWzTJW_s のショート（2.0〜2.4 倍）と「龍の上で滑るなんて どうりゅうことだ」（`2026-07-22-n5QHz9H5Rq0-001776-001806`、2.81 倍）で比べた結果、次の 2 つを決めた。

- 縦長のプリセットは、既定の Anime4K を `Restore_CNN_Soft_M` + `Upscale_Denoise_CNN_x2_M` にする（コミット e0cf57d）。今の `Restore_CNN_M` は圧縮のブロックまで強調して輪郭がギザギザになっていた。作成時間は変わらない。
- 公開用には、時間をかけてでも Real-ESRGAN（`realesr-animevideov3` ×4）を選べるようにする。動いている手のように素材が荒れた所でも、Anime4K ではどの組み合わせでも消えない圧縮のブロックを消し、輪郭を描き直せる。

## 設計・判断

- 下書き用プリセットの Anime4K 設定は変更しない。`effects.enhance.backend` と CLI `--enhance-backend` で公開用の ESR を選ぶ。優先順位は CLI → クリップ JSON → プリセット。既存の `--no-enhance` を kill switch として保つ。
- 対象は reframe 前景だけ。camera、zoom、reframe 無効時は Anime4K の計画へ進み、ログを出す。ESR に Anime4K restore を重ねない。
- モデルは同梱の `realesr-animevideov3` だけに限定。scale=auto（既定）/ 2 / 3 / 4、tile=0または32以上。チャンク数は設定へ増やさず、固定ディスク予算から計算する。
- scale の auto は、前景に必要な拡大率（前景の出力サイズ ÷ 切り出しサイズの大きい方）を満たす最小の倍率を選ぶ（後述「倍率の自動選択」）。設定エディタの選択欄（EnumField）は文字列の候補しか出さないので、スキーマの候補は `"auto" / "2" / "3" / "4"` にし、検証は数字の文字列と数値の両方を受ける（当初の数値だけの enum はエディタで候補が 1 つも出なかった）。
- `reframeSourceFilters` で crop → setsar → fps を共有。`reframeFilters` は `foregroundInput` を受ける明示的なグラフを組み、文字列置換を使わない。外部前景なしの QC/pHash は既存の lanczos 経路。
- `renderRealesrgan` が PNG 抽出・ESR・前景サイズへの lanczos 縮小・可逆 H.264（libx264 qp=0 / yuv420p）を担当。最大48枚の可変チャンクで処理し、各チャンクの PNG を削除する。動画チャンクは再圧縮せず連結する。
- PNG の非圧縮 RGBA 相当サイズ×1.1とヘッダーを見積もる。2 GiB から1 GiBを動画・連結用に予約し、蓄積動画分も差し引いて次の枚数を決める。PNG生成後の実サイズと連結時の倍増も検査する。予算に収まらない長尺・巨大 crop はエラーから通常のフォールバックへ進む。
- チャンクごとにソースの先頭からデコードし、fps の後に select を置く。入力シークと fps 前の trim は使わない。再デコードのコストは増えるが、チャンク境界でフレーム選択が変わらない最小の実装を選んだ。
- 初回抽出の showinfo から fps の初期 PTS を読み、外部入力に `settb=1/fps,setpts=N+初期フレーム位置` を設定する。キャッシュの mp4 には video の start_time が 0.0167 秒のものがあり、MKV のミリ秒時刻や連結の丸めを合成へ持ち込まないため。
- still は同じ fps 列の後で `t >= at` の最初の1枚だけ処理する。同じ中間動画と合成計画を使う。ESR用一時物は成功・失敗・中断時に削除し、KEEP_WORKDIRでも保持しない。
- 元入力・SE・外部前景の順で入力を足す。SE の音声番号は1のまま、前景はSEなしで1、ありで2。背景・音声・ASS・whip・concat は共有する。
- ESR 失敗時は Anime4K の既存設定で再計画する。補正を適用できた fallback も manifest / QC に残す。両方失敗すれば補正なし。required=true では停止する。成功時に model/scale/frames/esrMs を残す。

## 色の扱い（実機確認で見つけて直した）

最初の実装は、ESR の PNG（RGB）を中間動画（YUV）へ戻すときに変換の行列を指定していなかった。swscale はタグの無い RGB → YUV を BT.601 で変換するので、BT.709 のソースより紫・ピンクが明るくなる（龍のクリップの顔より下の Y 平均が、補正なし 150.6 に対して 153.8）。さらに色のタグが付かないため、Anime4K のまま描くクリップ（camera など）と連結した所でタグが変わる。すると QC のメディアスキャンで ffmpeg がフィルタを作り直し（`Reconfiguring filter graph because video parameters changed`）、ebur128 の Summary が 2 回出る。QC は後半だけを読むので、同じ音声（MD5 一致、実測 -22.9 LUFS）なのに -26〜-28 LUFS の `loudness_integrated` warn が実行のたびに揺れて出ていた。

- 中間動画への変換を `scale=...:flags=lanczos:out_color_matrix=bt709:out_range=tv` にした。
- Real-ESRGAN の PNG は primaries / transfer を持たない。ffmpeg ではフレームの値が `-color_primaries` などの出力オプションより優先されるので、`setparams=color_primaries=bt709:color_trc=bt709` でフレームに付ける（画素は変わらない。PSNR inf）。出力オプションの `-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709` も付けている。
- createVideo の対象は `minSourceHeight` 720 以上の YouTube 1080p で、キャッシュはどれも bt709 / tv のタグを持つため BT.709 に固定した。
- 直した後: Y 平均 151.8（補正なし 150.6、Anime4K v3 149.0。どちらも拡大方法そのものの差の範囲）、U/V は Anime4K 版とほぼ同じ値。出力の 4 つのタグはすべて bt709 / tv。QC のスキャンでのフィルタの作り直しは 0 回、Summary は 1 回になり、loudness の warn は消えた。

## バイナリ取得

既定の配置先は `cache/createVideo/tools/realesrgan/`。`REALESRGAN_BIN` と `REALESRGAN_MODELS` で上書きする。models 未指定時はバイナリと同階層の models。

macOS だけ以下を自動取得する。SHA-256 不一致は展開しない。検証・展開・実行権限と同梱モデルを確認したものを既定の場所へ移す。失敗時のダウンロード用ディレクトリは削除する。取得・実行関数はテストで差し替え可能。

- URL: https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip
- SHA-256: `e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a`
- macOS 以外では明示したバイナリが必要。既存配置物を利用するときは通信しない。
- 2026-11-22 に実機で自動取得（約 51MB）・SHA 照合・展開・実行まで通ることを確認した。

## 実機での検証（M3 Pro、2026-11-22）

### 1 クリップ（龍のクリップ、crop 384x684 → 1080x1920、2.81 倍、14.07 秒）

一時プリセットは config-shorts-gahaha.json の select を `files` にし、補正を `Restore_CNN_Soft_M` + `Upscale_Denoise_CNN_x2_M` にしたもの。

| 項目 | Anime4K（v3） | Real-ESRGAN |
| --- | --- | --- |
| 作成時間（顔検出込み） | 12 秒 | 129〜135 秒（ESR 107 秒 / 421 フレーム） |
| 出力 | 422 フレーム / 14.066667 秒 | 同左 |
| crop | 1522,396 384x684 | 同左 |

- 既存の動きが壊れていない: 変更後のコードの Anime4K の出力は、変更前のコードの出力と SHA-256 まで一致した。
- 位置合わせ: Anime4K 版との SSIM（顔付近を 270x300 に縮小）はオフセット 0 が 0.983、±1 フレームが 0.859。
- 事前実験のスクリプト（PNG をそのまま 2 本目の入力にしたもの）の出力とは PSNR 44.0 dB（色を直す前の比較）。中間動画の yuv420p を挟む分だけの差。
- チャンク分けの負担: 事前実験 117 秒に対して 129〜135 秒。チャンクは PNG の容量を実物（1 枚約 12〜15MB）より大きく見積もるので細かく分かれ、チャンクごとにソースの読み直しと ESR のモデル読み込みが入る。

### still

`npm run still -- --config <一時プリセット> --still <base> --at 7 --enhance-backend realesrgan` は 4.7 秒（ESR 0.73 秒、1 フレーム）。本番の 7 秒のフレームとの PSNR は 36.5 dB、前後のフレームとは 20.7 / 22.5 dB。crf23 で静止画を往復させた圧縮の床は 34.8 dB。

### whip を含む複数クリップ

`config-shorts.json --part 8`（4 クリップ・2 配信、ホイップパンの出と入りあり。最後のクリップは effects.camera を持つので Anime4K のまま）。

| 項目 | Anime4K | Real-ESRGAN |
| --- | --- | --- |
| 作成時間 | 25 秒 | 129 秒（ESR 66 + 40 + 226 フレーム） |
| QC | error 1（probe_fps）/ info 1 | 同左 |

- `probe_fps`（29.917 / 期待 30）は Anime4K でも同じで、以前に作った `2024-07-13-category-やられ-shorts-07` の QC でも出ている元からの問題（Shorts の QC 136 件中この 1 件）。今回の変更とは関係しない。
- 音声は 2 本で MD5 一致。

### テスト

`npm test` は 466 件中 465 件成功。失敗の 1 件は ASS golden で、作業ツリーにある未追跡の public/data（132 件）で全体の件数（進行表示）が変わるため。記録済みの 1339 件に限って比べると一致することを確認した（ASS は変わっていない）。Codex は golden のテストを「記録済みの集合だけで比べる」形に変えていたが、新しく足したクリップで golden の更新漏れに気づけなくなるので、このブランチには入れていない。`tsc -b` と変更ファイルの ESLint は成功。

## 倍率の自動選択（2026-11-22 追加）

ガハハの未公開 Shorts 33 本（1,466 秒）を x4 固定で作り直すと 5.2 時間かかり、ESR だけで 250 分だった。拡大率ごとに分けると、遅いのは大きい切り出しだった。

| 拡大率 | クリップ | ESR の時間 | 速さ |
| --- | --- | --- | --- |
| 2 倍以下 | 46 | 100 分 | 1.6 fps |
| 2〜3 倍 | 82 | 107 分 | 3.0 fps |
| 3 倍超 | 67 | 43 分 | 5.6 fps |

x4 は出力画素が x2 の 4 倍・x3 の 1.8 倍になる。1.1〜2 倍で足りる切り出し（854x1518 など）まで x4 にしてから縮めていたのが無駄だった。

- `resolveRealesrganScale`（realesrgan-options.js）が、前景の出力サイズ ÷ 切り出しサイズの大きい方を満たす最小の倍率を x2 / x3 / x4 から選ぶ。4 倍を超える分は合成時の lanczos で伸ばす（従来どおり）。矩形が無ければ x4。
- 描画計画の `enhance` に選んだ `scale`・設定値 `scaleSetting`・拡大率 `ratio` を入れ、ログに `x3（前景 2.81 倍・auto）` と出す。render.json の `scale` は選んだ倍率。

| クリップ | 拡大率 | x4 | auto | auto と x4 の差 |
| --- | --- | --- | --- | --- |
| 2026-01-22-EBUFTVqux6M-001839-001869（縦長配信、crop 約 1000x1778） | 1.08 | 379 秒（ESR 333 秒） | x2: 153 秒（ESR 132 秒） | PSNR 43.3 dB / SSIM 0.992 |
| 2026-07-22-n5QHz9H5Rq0-001776-001806（龍、crop 384x684） | 2.81 | 134 秒（ESR 106 秒） | x3: 89 秒（ESR 62 秒） | PSNR 41.8 dB / SSIM 0.991 |

顔付近の等倍と目元の 2 倍拡大で並べても、x2・x3 と x4 の差は目視で見分けられなかった。33 本の実績に当てはめると、ESR は 250 分から 150 分前後になる見込み（2 倍以下 100 分 ÷ 2.5 + 2〜3 倍 107 分 ÷ 1.7 + 3 倍超 43 分で概算）。

## 見送り・判断が要る点

- チャンクの見積もりを実測の PNG 容量に寄せれば、読み直しとモデル読み込みの回数が減って速くなる余地がある（今は事前実験より 1 割ほど遅い）。
- Real-ESRGAN は reframe の前景だけ。camera（キーフレーム切り出し）・横動画の zoom・crop.html の書き出しには使えない。
- モデル追加・チャンクサイズ設定・ディスク quota・長尺用の動画ストリーム処理は追加しない。2 GiB 予算に収まらないクリップは fallback する。
- 実装は Codex に委任した。サンドボックスでは GPU（Metal/Vulkan）と `.git` への書き込みが使えなかったため、実機の確認・色の修正・コミットは Claude が行った。

## 変更ファイル一覧

- 設定: `scripts/create-video/config.js`、`config.schema.json`、`config.test.js`。
- ESR: `scripts/create-video/realesrgan.js`、`realesrgan-options.js`、`realesrgan.test.js`（新規）。
- 描画: `scripts/create-video/enhance.js`、`reframe.js`、`clip.js`、`preview.js`。
- manifest/QC: `scripts/create-video/qc/manifest.js`、`manifest.test.js`、`checks/probe.js`。
- エディタ: `scripts/dev-server/lib/build-options.js`、`build-options.test.js`、`schema-walk.test.js`、`src/editor/panels/BuildPanel.tsx`、`src/editor/types.ts`。
- 文書: `CLAUDE.md`、本ファイル。
