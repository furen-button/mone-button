# まとめ動画生成（createVideo）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

`public/data/*.json` のクリップを選択し、YouTube まとめ動画形式（OP/ED、区切りカード、タイトルバー、セリフボックス、進行表示）で 1 本の mp4 にする。既定プリセットは `scripts/create-video/config.json`。

| プリセット | 用途 |
|---|---|
| `config.json` | 既定。緑のタイトルバー + 白地のセリフボックス。`source existing`（144p）でエフェクト無し |
| `config-mone.json` | 紫 + ピンクの公開用の見た目。`source cache`・zoom 全編アップ。OP 無し |
| `config-matome-01.json` | 名場面集 #1。`select.mode files` に 99 件を固定し、概要欄の文言も入る |
| `config-hq.json` | **公開用 高画質のひな形**。`source cache` 1080p + zoom punch + 顔回避 + Anime4K 補正 + カード/OP/ED。`--videoId` で配信を指定する |
| `config-category.json` | **カテゴリ横断まとめのひな形**。`select.mode category`（既定は「やられ」）。OP タイトルはカテゴリ名から自動生成される |
| `config-kirinuki.json` | **切り抜き風のひな形**。紫の 1 行帯（配信タイトル、左に日付・右に元動画時刻。進行表示は無し）+ ボックス無しの二重縁取りセリフ + 配信が変わる所だけホイップパン + ED はピンクの肉球背景の 10 秒エンドカード動画（`endcaps.ending.video` = `assets/create-video/endcard-pink-04-pop-bg035.mp4`。gitignore 済みの素材で、無ければ 20 秒のエンドスクリーンを生成する）。OP・区切りカード・zoom 無し、`source cache` + Anime4K。`select.mode category`（既定は「やられ」） |
| `config-shorts.json` | **Shorts 用**。1080×1920 / 30fps、元映像の顔中心を縦に切り出し + Anime4K CNN 拡大。紫帯とピンク二重縁取り、配信が変わる所だけホイップパン。配信単位で短尺をまとめて分割（既定「やられ」）、OP・カード・ED 無し。`output/shorts/` に出力 |

```
npm run createVideo -- --videoId gr9WJDYS_u0
```

- 実装は `scripts/create-video/`（index/config/select/ass/clip/card/ffmpeg/assets）。
- `--mode videoId` / `--mode category` / `--mode files` に対応。既定は `videoId`。
- 進行表示（`telops.progress`）の番号は並びの何本目か。クリップ JSON の `progress` で上書きでき、`false` はそのクリップに出さない、`{ "index": 12, "total": 433 }` はその番号（`total` を省けば並びの本数）。`clip.js` の `clipProgress`。
- プリセットの `fontsDir` はリポジトリからの相対パスでも書ける（読み込み時に絶対パスにする）。WSL には Hiragino が無く Noto Sans JP で描かれるので、`config-yarare-mario-morton-all.json` は `assets/create-video/fonts/`（gitignore 済み）に Google Fonts の Dela Gothic One（回数・予告・OP・エンドカード）と RocknRoll One（セリフ）を置いて使う（OFL。各自 github.com/google/fonts の `ofl/delagothicone` / `ofl/rocknrollone` から取る）。
- 生存時間は `telops.survival.enabled`（既定 false）で、クリップ JSON の `survival` から文字と累積棒グラフを描く。`graph` は左上基準の出力比率、横軸は `total`、縦軸は `maxSec` で固定する。`endcaps.survival.enabled`（既定 false）は最後のクリップの後・ED の前に全挑戦グラフを挿入する（`duration: 6`、`movingAverage: 10`、背景は lastClip / cards）。データ無しなら省略する。
- クリップは既定で `public/data` から読む。プリセットの `select.dataDir`（リポジトリ内の相対パス）で別のフォルダを読める。サイトのボタンにしないクリップ（`npm run yarare` の書き出し）に使う。設定エディタの still のキャッシュキーは public/data を見るので、このフォルダの JSON を直したときはプレビューが古いことがある。
- 既定出力は `output/<YYYY-MM-DD>-<videoId>-combined.mp4`。`--out` または config の `output.name` で上書き可。
- 併せて YouTube 公開用のメタデータを 3 系統書き出す（実装は `summary.js`、設定は `summary.*`）。時刻は各クリップのブロック先頭（区切りカードがあればその開始）を実尺の積み上げから算出する。
  - `output/<name>.youtube.txt` … 概要欄本文。導入文 + 非公式表記 → チャプター → 出典 → 公式チャンネル → もねボタンのサイト → 末尾（ハッシュタグ）の順。サイト（`summary.siteUrl`）・公式チャンネル（`summary.officialChannelUrl`）・末尾（`summary.footer` = `#梢桃音 #にじさんじ #にじさんじ切り抜き`）は全プリセットの既定に入っていて、null・空にした節は見出しごと省く
  - `output/<name>.comment.txt` … 固定コメント用のクリップ単位一覧。1 クリップ = `[動画内での時間] [serif]` / `[元動画タイトル]` / `[clipUrl]` の 2〜3 行で、タイトルは直前と同じなら省略する。`summary.maxChars`（既定 5000）を超えると `.comment-1.txt` … へ分割し、各塊の先頭では必ずタイトルを出す
  - `output/<name>.meta.json` … タイトル案 / タグ / チャプター配列 / 出典。将来の Data API 自動化用
- チャプターは既定（`summary.chapters.by: clip`）でセリフ（クリップ）ごとに切る。YouTube の要件（先頭 0:00 必須 / 3 つ以上 / 各 10 秒以上）に合わせ、先頭は 0:00 から測り、`summary.chapters.minSec`（10 以上。YouTube の要件より短くはできない）に届くまで後続のクリップを前から順にまとめ、末尾だけ短く残ったら直前へ寄せる。見出しはまとめたセリフを「 / 」でつなぐ（セリフが無ければ配信タイトル）。出典はチャプターとは別に、元動画（videoId）ごとに 1 つにまとめて初登場の順に並べる。離れた位置で再登場したクリップも同じまとまりに入れ、見出し（時刻なし。行頭の時刻は YouTube がチャプターと読み取るため）はその動画のセリフを「 / 」でつなぎ、URL は初登場のクリップのタイムスタンプ付き URL を 1 本だけ出す。チャプターが 3 個未満で省かれても出典は残す。`summary.chapters.labels` はチャプター先頭のクリップ名（base）でチャプターの見出しだけを上書きする（出典の見出しには効かない）。meta.json のチャプターには `bases` と `urls` が入り、QC の `probe_chapter_time` は先頭クリップのブロック先頭と突き合わせる。
- `summary.chapters.by: progress` は進行番号を `progressStep`（既定 50）ごとに区切り、`progressLabel`（既定 `{from}〜{to}`）に各区間の番号の最小・最大を入れる（番号なしは直前へ、短い区間は既存と同じ規則でまとめる）。`summary.commentClips: serif` は固定コメントをセリフのあるクリップだけに絞る（既定 `all` は全件）。
- `summary.chapters.by: stream` は従来の配信単位。直前のクリップと videoId が変わった位置で切り、`minSec` 未満の区間は隣へ吸収し、3 個未満になったら警告して概要欄から省く。ラベルは配信タイトルの `【】` `『』` を整形して使い、`summary.chapters.labels` で `videoId` または `videoId#2`（同じ配信の 2 回目の登場）を指定して上書きできる。出典は配信一覧。
- `by: clip` のチャプターはクリップ数に、出典は元動画の本数に比例して長くなる（やられ 25 クリップ・7 本で概要欄 約 1400 文字、侍 73 クリップ・55 本で約 4300 文字。名場面集 #1 の 99 クリップ・14 本は出典だけで約 2900 文字）。そのため概要欄は次の順に作ってみて、`summary.maxBytes` と `summary.maxChars`（どちらも既定 5000。YouTube の上限は 5,000 バイト）に収まる最初のものを使う: ① 設定どおりのチャプター + 見出し付きの出典 → ② 同じチャプター + 出典は固定コメントへの案内文（`summary.sourcesCommentNote`）だけ → ③ 配信日の 3 か月ごとのチャプター + 見出し付きの出典 → ④ 3 か月ごと + 固定コメントへの案内。出典を先に外すのはチャプターを細かいまま残すため（ユーザー判断）。どれも入らなければ ④ を書いて警告し、①以外を選んだときも理由を警告に 1 行出す。採った形は meta.json の `description`（chapters / sources / bytes / chars）に残る。`summary.chapters.fallback: none` で ③④ を、`summary.sourcesOverflow: keep` で ②④ を試さない。3 か月ごと（`by: quarter` で最初から指定もできる）は、配信日（`uploadDate`、無ければファイル名の日付）が同じ四半期で並びが続くクリップをまとめ、10 秒未満は後ろへ・短い末尾は直前へ寄せる。見出しは `2024年7〜9月` / `2025年10月〜2026年3月`。2026-12-05 時点の選択: やられ ①、侍・異議あり・へんたい・あいさつ ②、ガハハ・然るべき機関・名場面集 #1 ④、Shorts は ①。
- `npm run createVideo -- --config <preset> --summary-only` は、動画を作らずに既存の `render.json` の時刻と総尺から youtube.txt・comment*.txt・meta.json だけを書き直す（ffmpeg 不要。分割は各パートの render.json、`--part N` も効く）。選んだクリップの名前・順序が render.json と違えば何も書かずに止まる。
- クリップ、カード、OP/ED はすべて h264/yuv420p/30fps + aac/44100/stereo に正規化してから concat する。署名が揃えば映像は `concat` デムクサで copy、音声は AAC プライミングの累積音ズレを避けるため各セグメントから直接 concat フィルタで再エンコードする（`concat-vcopy`）。署名不一致なら全再エンコードの concat filter に fallback。
- 音声は常に `AUDIO_RESAMPLE`（`aresample=44100:async=1:min_hard_comp=0.001:first_pts=0`、`ffmpeg.js`）で通す。yt-dlp の区間切り出しで作った **96kHz 音声のソースには数十 ms の pts の穴**（タイムスタンプだけ飛んでサンプルが無い）が混ざり、`async` 無しだと穴が AAC パケット 1 個の長い duration として残る。プレイヤーは pts を尊重するので穴以降の音声が遅れ、連結でクリップごとに積み上がる（2026-09 の 109 クリップ動画で 599ms）。`min_hard_comp` を 1ms に下げるのは、`async=1` だけだと既定 0.1 秒未満の穴が埋まらず、穴を捨てて音声が早まるため。44.1kHz のソースには穴は無い。
- `execClip` の音声に `apad` + `-shortest` を足してはいけない。`encodeArgs` の `-r`（CFR）と組み合わさると `-shortest` が効かず、無限長になった音声に映像フレームが追従してセグメントが際限なく伸びる（映像 11 秒に対し音声 79 秒、完成動画 147 秒→876 秒を実測）。
- `npm run fixCacheAudio [-- --dry-run] [--tolerance <ms>] [--dir <path>]` … `cache/createVideo/**` の高画質クリップで pts の穴がある（1ms 超）・音声長と映像長がずれている（既定 24ms = AAC 1 フレーム超）ものを、映像 copy のまま音声だけ再エンコードして揃える（`assets.js` の `alignAudioToVideo`。連結側と同じ `atrim`/`apad` で映像ストリーム尺ちょうどに揃える。`-shortest` は AAC フレーム粒度で ±23ms 残るので使わない）。再ダウンロード不要。`downloadHighQuality` は取得直後に同じ整列を掛け、yt-dlp の音声選択は `asr<=48000` の m4a を優先する。
- タイトル文言は `--title` > `telops.title.overrides[videoId]` > `telops.title.text` > `clip.data.title` > メタタイトル（絵文字除去）の順で解決する。手動改行は `telops.title.overrides` の文字列へ直接入れるか、CLI では `--title '上段\n下段'` のように 2 文字の `\n` で渡せる。
- セリフテロップは `public/data/*.json` の `serif` に生の改行を書ける。動画生成では手動改行を強制改行の起点として扱い、各セグメント内で自動折り返しと禁則処理を行う（ただし autoShrink は、改行した所以外では折らない大きさを優先する。下記）。空白のあった所で改行するときは「空白＋改行」と書くと、サイトでは空白として残る。Web サイト表示用の `serif` は `src/voiceData.ts` で改行を無かったものとして正規化する（元から空白で区切られていた箇所は空白を残し、語中で折っただけの箇所は詰める）ため、JSON 側の改行は保持される。dev のクリップ編集モーダルは正規化前の値（`VoiceClip.rawSerif`）を編集するので、保存しても改行と強調記法は消えない。
- `wrapText` は行頭禁則（句読点、終わり括弧、小書き仮名など）と行末禁則（始め括弧）を分割位置の後退で避ける。ぶら下げは使わない。`maxUnits < 4` では禁則と泣き別れ回避を無効化し、行数が増える場合も禁則より行数維持を優先する。折り返し後は各行の行頭・行末の空白を落とす（`\an5` の中央寄せでは行端の空白がその行だけ中心をずらすため）。`serif` の半角空白は折り返し位置の指定として扱い、空白で折った最終行が短いときの泣き別れ回避は、1 文字ずつではなく空白区切りの語ごと前の行から送る（語の途中では割らない。送ると前の行のほうが短くなる場合や、収まらない場合は送らない）。
- `autoShrink` は実際に折り返した行数から `boxHeightFor(lines, fs, pad, border)` を測り、二分探索で高さ上限に収まる最大の整数フォントサイズを選ぶ。`minSize` が `size` より大きい場合でも拡大しない。ボックスが無いときは `pad`・`border` を 0 として行数×行送りだけで測る。`serif` に手動改行があるときは、先に「改行した所以外では折れない（各行が 1 行に収まる）」最大の大きさを探し、`minSize` でも行の中で折れるときだけ従来どおり大きさ優先で折る（大きさ優先だけだと、2 行で小さく出すより行の中の空白で折った 3 行のほうが大きく出せて選ばれる。へんたいまとめで確認）。タイトルなど他のテロップの手動改行は従来どおり。
- `telops.*.outlines`（`[{ width, color }, ...]` 内側→外側）で二重縁取りにできる。外側ほど太い `\bord` の同じ本文を外側から同じ Layer に重ね（同 Layer は記述順に描かれる）、影は最外層だけに付ける。未指定なら従来どおり 1 行。
- `telops.serif.timing`（既定 `{ enabled: false, minShowSec: 0.7 }`）で、クリップ JSON の `serifTiming` に保存した表示区間で半角空白区切りのセリフを言っている間だけ出す。`--serif-timing` / `--no-serif-timing` で上書き可。欠落・古いデータは全文表示に戻り QC が warn、`space-lines` は対象外。かたまりが 1 つのセリフは推定しないが、手で表示区間を付けたときはそれで出す（無ければ全文をずっと出す）。`npm run serifTiming -- --category <name> [--only <base,...>] [--dry-run] [--force]` で推定する（manual は上書きしない）。表示区間のあるセリフは全部のかたまりを、一番小さくなるかたまりの大きさにそろえる。クリップ JSON の `serifFit: "each"` は、そろえずにかたまりごとに大きさを決める（長いかたまりが 1 つあって全体が小さくなるクリップ用。yarare では選択の `clips[id].serifFit`）。かたまりの中で折る位置は、serif に半角空白の無い改行を書いて決める。推定の本体は `serif-timing.js` の `estimateTimingFromWav`（yarare の timing と共有）。
- `telops.serif.alignOverrides`（`{ "<base>": "center" }`）で、セリフが画面の要素（コラボ相手の立ち絵など）と被るクリップだけ align を変えられる。プリセットに書くので、同じクリップでも Shorts など見た目の違うプリセットには効かない（public/data と ASS golden も変わらない）。描画・矩形（manifest・QC）・still は同じ要素を共有する。
- `serif` の強調記法: `{語}` は `telops.serif.emphasis.color`（既定 `FFD800`）、`{語|RRGGBB}` はその色で描く。閉じていない括弧・空の括弧は従来どおり文字（全角 ｛｝）。折り返し・autoShrink・QC の矩形は記号を除いた本文で測り、`wrapText` 自体は変えない（`wrap-golden.json` を守るため、記号除去 → 折り返し → 色の再適用の順）。強調は `serif` という名前のテロップ（クリップのセリフ・区切りカードの nextSerif）だけで解く。概要欄・固定コメント・ED の一覧・Web サイト（`src/voiceData.ts`）では記号だけを落とす。
- `telops.title.format` に `{date}`（YYYY/MM/DD）と `{title}` を書くと日付と配信タイトルを 1 本の文言にする（`telops.date.enabled: false` と併用）。`singleLine: true` で `marginH` の内側に 1 行で収まるまで `size` から `minSize` へ縮め、それでも入らなければタイトル末尾を「…」で省く。`--title` / `overrides` はタイトル部分だけを置き換える。帯の最低高さは `box.minHeight`（既定 0.07）で下げられる。

注意:
- 2 行タイトルは横幅も約 1711px（1080p）まで伸びるため、`telops.date`（top-right）と `telops.progress`（top-left）に重なることがある。公開用プリセットでは `telops.title.marginH: 0.16` 程度へ広げて回避する。

## オプション

| オプション | 既定 | 説明 |
|---|---|---|
| `--config <path>` | `scripts/create-video/config.json` | 設定 JSON |
| `--mode <videoId\|category\|files>` | `videoId` | クリップ選択モード |
| `--videoId <id>` | なし | 対象 videoId |
| `--category <name>` | なし | カテゴリー横断選択。カンマ区切り/複数指定可 |
| `--exclude <name>` | なし | 選択後に除外するクリップ。ファイル名（base）または videoId をカンマ区切りで指定し、videoId ならその配信の全クリップを落とす。全モードに適用 |
| `--order <date\|date-desc\|stream\|shuffle\|as-listed>` | `date` | 並び順 |
| `--limit <n>` | なし | クリップ上限 |
| `--source <existing\|cache>` | `existing` | `existing`=既存 `public/videos/*.mp4` / `cache`=高画質DL＋音量正規化して `cache/createVideo/<videoId>/` に保存 |
| `--normalize` / `--no-normalize` | 正規化する | `--source cache` の DL 時に `ffmpeg-normalize`（EBU R128 / -23 LUFS）で各クリップの音量を揃える |
| `--no-cards` | cards有効 | 区切りカードと OP/ED を無効化 |
| `--bgm` / `--no-bgm` | 無効 | BGM ミックスの有無 |
| `--zoom` / `--no-zoom` | 無効 | 音声ピークに合わせたパンチイン・ズームの有無 |
| `--enhance-backend <backend>` | anime4k | 拡大エンジンの上書き。Real-ESRGAN は reframe 前景専用。クリップ JSON の backend より優先 |
| `--enhance-cache` / `--no-enhance-cache` | 有効 | 補正済みの映像（`cache/createVideo/enhanced/`）を残して描き直しで使い回す |
| `--enhance` / `--no-enhance` | 無効 | Anime4K（ffmpeg libplacebo）でアニメの線を補正する。1080p の `--source cache` 向けで、144p の既存 mp4 には掛からない |
| `--title <text>` / `--no-title` | メタタイトル（絵文字除去） | タイトル文言 / 非表示。2 文字の `\n` は手動改行として扱う |
| `--date` / `--no-date` | 表示 | 日付の有無 |
| `--serif` / `--no-serif` | 表示 | セリフの有無 |
| `--time` / `--no-time` | 表示 | 時間（元動画タイムスタンプ）の有無 |
| `--progress` / `--no-progress` | 表示 | 進行表示の有無 |
| `--out <path>` | `output/...` | 出力先 |
| `--resolution <WxH>` | `1280x720` | 出力解像度 |
| `--font <name>` | `Hiragino Sans` | テロップフォント（fontconfig 名） |

設定ファイルでは `telops.*.align` に `top-left, top-center, top-right, middle-left, center, middle-right, bottom-left, bottom-center, bottom-right` を指定できる。色は RGB hex で書き、ASS の BGR 色へ変換する。

`--zoom` または `effects.zoom.enabled: true` で、ffmpeg astats の RMS ピーク直前から静的 crop+scale のパンチインを入れる。`effects.zoom.mode` は `punch`（既定。ピーク直前でカット）と `full`（最初から最後まで全編アップ）を指定できる。テロップは crop 後に焼くため画面上の位置は固定され、出力時間・fps・音声パスは変えないので `concat -c copy` を維持できる。焦点は `scripts/create-video/detect_anime_face.py` が scale+pad 済みフレームからアニメ顔を検出し、失敗時は `effects.zoom.focus.x/y`、さらに中央へフォールバックする。顔検出には `pip install "opencv-python-headless<5"` と `cache/createVideo/models/lbpcascade_animeface.xml`（無ければ自動取得）が必要。

クリップ JSON では `effects.zoom` で個別上書きできる。`false` は抑止、`true` は短尺/平坦スキップを無視して自動検出、`{"at": 2.5, "scale": 1.4, "x": 0.8, "y": 0.75}` は開始秒・倍率・焦点を手動指定、`{"mode": "full"}` はそのクリップだけ全編アップにする（`mode` はグローバル設定より優先。`at` 指定時は punch 扱い）。`--no-zoom` はグローバル kill switch として個別指定より優先する。

`telops.serif.avoidFace`（既定 有効）で、セリフボックスが演者の顔と重なるクリップだけ、顔の無い側へ寄せて幅を狭める。ボックスは画面下端に張り付いていて下へ逃がせないため、顔の左右どちらか広い側に収める（既定プリセットでは右に立つ演者を避けて左寄せになり、幅 1612px → 約 1180px）。顔は zoom と同じ `detect_anime_face.py` でクリップ全体から `frames`（既定 3）枚を抜いて検出し、検出した矩形はすべてまとめて避ける。zoom が効くクリップでは切り出し後の座標へ変換してから判定する。`gap`（既定 0.0125 = 24px）は顔との間隔、`minWidth`（既定 0.45）は狭めた幅の下限で、満たせないときは全幅のままにして QC が `serif_face_fallback` を warn で知らせる。顔が検出できない・重ならないときは従来どおり。折り返し幅もボックスに合わせて狭くなるため行数が増えることがある。`--avoid-face` / `--no-avoid-face` でグローバルに切り替え、クリップ JSON の `effects.avoidFace` で `false`（抑止）/ `true` / `{"side": "left"|"right"}`（寄せる側を指定）を個別指定できる。判断は render.json の `avoidFace` に残る。

`transitions`（既定 `mode: none`）は、クリップ同士の繋ぎ目に横モーションブラーのホイップパン（`type: whip`）を入れる。`stream` は直前のクリップと videoId が変わる繋ぎ目だけ、`all` はすべての繋ぎ目。区切りカードがあるとクリップが隣り合わないので、`cards.enabled: false` のときだけ効く。出る側は自分のセグメントの末尾 `duration/2` 秒（既定 0.25 秒、片側はクリップ尺の 1/3 まで）で加速しながら左へ流れ、入る側は先頭 `duration/2` 秒で右から減速して止まる。画面を横に回り込ませる 2 枚の `overlay`（`eval=frame` の `t` 式）と、速さに比例した横だけの `gblur`（`sigmaV=0`）を 1 フレームずつ `enable` で掛ける。ブラーが最大の瞬間に切り替わるので、2 本を素のカットで繋いでも継ぎ目は見えない。テロップを焼いた後に掛けるので帯もセリフも画面ごと流れる。各セグメントの中で完結するため、concat-vcopy・manifest の実尺・summary の時刻・still の共有経路は変わらない（still でトランジション中の時刻を指定すれば本番と同じ絵になる）。入る側の先頭に `transitions.se`（既定 `assets/create-video/シーン切り替え1.mp3`、gitignore 済みの素材なので各自で置く）を、`AUDIO_RESAMPLE` 後のクリップ音声へ `amix duration=first` で重ねる。この SE 単体は -18 LUFS と台詞（-23 LUFS）より大きいので、`config-kirinuki` は `volume: 0.5` にしている（1.0 だと QC の `loudness_segment_range` が 3 LU を超えた）。render.json のセグメントに `transition`（`in` / `out` の区間と SE）が残り、QC の pHash とテロップ焼き込みは入りの区間を避けて測る。

`endcaps.opening.layout: theater`（既定 `default`）で OP を「開演」にする（`theater.js`）。閉じた赤い幕（ひだ・上の金縁の飾り幕・題名に当てるぼかしたスポットライト）に題名と副題が浮かび、`theater.openAt` 秒から `openSec` 秒かけて幕が左右へ開き（ASS 図形の `\move`）、幕の向こうの最初のクリップの 1 枚目（静止）が現れる。題名は開く 0.05 秒前に消え、飾り幕は最後の `valanceFadeOut` 秒で消えるので、本編の 1 枚目へ素のカットで繋がる。ソースが無ければ通常のカード背景。音は `theater.se`（`[{ file, at, volume }]`。設定エディタでは `$defs/seList` の専用欄）を無音の上に時刻をずらして重ね、最後の `audioFadeOut` 秒で絞る。ASS の図形（`drawings`）は `move` / `fade` / `blur` / `layer` を受ける（無ければ従来の出力と同じ）。`theater.lineSizes` / `lineColors`（既定 null）で題名を行ごとの大きさ・色にし、スポットライトの中心に縦に積む（縁取りは行の大きさに比例）。`theater.lineStyles`（行ごとに `gold` = 金のグラデーション・立体の影・光の主役 / `silver` = 白系の副題 / `plate` = 金縁のプレートの名前 / `plain`）と `theater.sparkles`（主役のまわりの星の数）で題名を飾る（`theater-title.js`。グラデーションは横の帯に `\clip` で切って重ね、境目は 2px 重ねる）。mario-morton は「名前 / 作品名 / 主役」の 3 行に plate / silver / gold・0.085 / 0.12 / 0.27・星 6。詳細は docs/tasks/12-14-theater-title.md。
`transitions.audioFade`（既定 0 秒）は、ホイップの繋ぎ目でクリップの音を qsin のフェードで出入りさせる（片側はクリップ尺の 1/3 まで、SE には掛けない）。`audioFadeIn`（既定 null = audioFade と同じ）で入りだけ短くできる（mario-morton は出 0.3 秒・入り 0.05 秒。フェードで最後の声が欠けないよう、yarare の `clipTailSec: 0.1` で書き出しの終わりを延ばしている）。素のカットで音が切れるのを和らげる。QC の `sync_audio_drift` は入りのトランジションとその SE が鳴り終わった後の 2 秒で測る（SE は台詞より大きく、頭から測ると相互相関が SE に合って数百 ms ずれて見えた）。
テロップの演出（既定はどれも無効。実装は `clip.js` の `progressPop` / `serifBigChunk` / `buildAnnounceElement`、揺れは `shake.js`）:
- `telops.progress.pop`（やられスタンプ）… クリップ JSON の `deathAt`（先頭からの秒）で進行表示を `scale` 倍に弾ませて戻す（`color` は弾む間の文字色）。出入りのホイップを避けて 0.3 秒〜終わりの 0.55 秒前に収める。弾ませる要素は文字の矩形の中心に `\an5` で置き直す（右上揃えのままだと角から膨らむ）。`box.fit: true` は文字の幅に合わせた箱（幅は全角 1 字 = 文字サイズ × `box.glyphRatio`、既定 0.66、Dela Gothic One は 0.74 で合う）で、弾むときは箱も色を変えずに中心から一緒に膨らむ。
- `telops.serif.shake`（叫びの揺れ）… クリップ JSON の `serifBig`（`true` か半角空白区切りのかたまりの番号の配列）のセリフを、gag-short と同じ残像付きの揺れ（`SHAKE_STYLES`、既定 `echo`）で出す。ASS の要素は `shake` で 1/30 秒ごとの Dialogue に展開し、`tags`（追加の上書きタグ）と `posOffset` を受ける。
- `telops.serif.popIn`（既定 `{enabled:false, from:0.4, peak:1.18, ms:260}`）… 表示の頭で小さく出て弾み、等倍へ戻る。serifTiming は各 cue、space-lines は各行の中心から弾ませ、wrap も矩形の中心に `\an5` で置く（manifest・QC の矩形は維持）。揺れる表示区間では shake を優先する。
- `telops.serif.motion`（既定 `enabled:false`）… セリフの登場・退場。`rules` を上から見て `match`（空白・改行を除いた本文への正規表現）に当たった最初の `in` / `out` を、無ければ `default` を使う。演出は `spread` / `slant` / `zoom` / `wipe` / `glitch` / `blocks` / `pop` / `drop`（create-video-parts の「字幕演出」を ASS に移したもの。`motion.js`）。popIn より優先し、`serifBig` の揺れがある区間では揺れを優先する。例は `config-shikarubeki.json`。
- `edits`（既定 null）はクリップごとの編集（文字起こしのテロップ・演出の選び直し・顔アップなどの加工・効果音）の JSON のパス。描き方は `edits.js`、作り方と確認ページは `scripts/clip-edits/CLAUDE.md`。QC の同期・pHash は加工と効果音の区間を避けて測る。
- `telops.serif.lineHeight`（既定 null = 1.25）… space-lines の行送り（文字の大きさに対する倍率、0.8〜2）。`config-shorts-gahaha-20s.json` は 1.0。
- `telops.announce`（中央の予告）… クリップ JSON の `announce` の文言を、クリップの頭に画面中央へ `popIn` 倍から縮めて `sec` 秒出す。QC の pHash は予告が消えた後で比べる。

`endcaps.survival.titleSize` / `subtitleSize`（既定 null = size と size の 0.52 倍）で見出しと副題の大きさを変えられ、見出しにも `{total}` などを書ける。目盛りの文字は size の 0.52 倍のまま。`endcaps.survival.se`（`$defs/seList`、開演と同じ `seMixAudioGraph`）でカードに SE を鳴らす（既定は無音、最後の `audioFadeOut` 秒で絞る）。
`endcaps.survival.layout: deluxe`（既定 `default`）はクリア報告の画面を飾る（`survival-deluxe.js`。金の立体の見出し + 赤いリボン・王冠・星・紙吹雪、時計付きのかかった時間のプレート、金の枠のパネルに水色 → 紫の光る棒、クリアの棒は金で王冠と CLEAR!、縦軸に `yAxisLabel`（既定「生存時間」）を縦書き）。詳細は docs/tasks/12-14-survival-deluxe.md。
`endcaps.survival.chart.enabled`（既定 false）で、グラフをパーツ作成サイト `parts/survival-chart`（`index.html` はユーザーの Canvas のサイトそのまま、`render.js` はその描画を SVG に移したもの）の見た目で重ねる。フレームごとに本体と光の形の SVG を書き、ffmpeg の librsvg で描いて光は `gblur` でぼかす（SVG のフィルタは librsvg で 1 フレーム約 1 秒と遅い）。librsvg の無い ffmpeg では ASS のグラフに戻す。パーツ作成サイトの置き方は `parts/README.md`。
`endcaps.survival.stats`（既定 null）は生存時間のグラフの副題の下にもう 1 行出す。副題と同じく `{deaths}` `{total}` `{clearTime}` `{elapsed}`（最初の挑戦の始まりからクリアまで）`{playTime}`（挑戦の合計）`{average}` を使える（1 時間以上は h:mm:ss）。

`endcaps.ending.layout: endscreen` で ED を YouTube の終了画面用の枠にする。背景は最後のクリップの最終フレームをぼかして暗くした静止画（`endscreen.background.type: lastClip`、`-sseof -0.5` で末尾だけ読み、`reverse` で最後の 1 枚を採って `tpad` で複製）。画面ほぼいっぱいの枠を 1 つ描き、上辺左寄りに「おすすめアーカイブはこちら」、下辺右寄りに「登録がまだの方はこちら」を置いて、ラベルの所だけ枠線を途切れさせる。途切れの幅は `elementTextRect` の推定（全角 1 字 = 文字サイズ、QC 向けに広め）ではなく、libass で Hiragino を描いた実測（全角 1 字 ≈ 文字サイズ × 0.66、`frame.glyphRatio`）から求める。音声は無音（カード SE も鳴らさない）。ソースが無ければ `cards.background` に戻し、still は `card_background_fallback` を出す。要素（動画・登録ボタン）は YouTube Studio 側で置く。

`effects.enhance`（既定 無効）は、Anime4K の GLSL シェーダを ffmpeg の `libplacebo` フィルタで掛けるアニメ向け線補正。YouTube 1080p の圧縮でにじんだ線を整える用途で、`--source cache` の 1080p ソースを想定する。scale+pad+fps の後に等倍の復元（`restore`、既定 `Restore_CNN_M`）を入れ、zoom の切り出し後の拡大を lanczos から CNN（`upscale`、既定 `Upscale_CNN_x2_M`）に置き換える（Anime4K 公式の Mode A = Restore → Upscale の順。1080p に復元を 2 回掛けると過剰シャープになるので 1 回だけ）。シェーダ名は `Anime4K_` 接頭辞と `.glsl` を除いた形で、`Restore_CNN_{S,M,L,VL,UL}` / `Restore_CNN_Soft_*`（軽いボケ向き）/ `Upscale_CNN_x2_*` から選ぶ。サイズは 1 段上がるごとに処理時間が約 2 倍。`Anime4K_Clamp_Highlights` を先頭に付けて元より明るくならないよう抑える（`clampHighlights`）。`minSourceHeight`（既定 720）未満のソースには掛けないので `public/videos`（256×144）は自動で対象外。Anime4K はフィルタ列に入るだけなので、顔検出やテロップ座標は変わらない。描き直しを速くするため、普通の流れ（camera・reframe・Real-ESRGAN 以外）では scale〜Anime4K の復元までを済ませた映像を `cache/createVideo/enhanced/<フォルダ>/<元の名前>-<鍵>.mp4`（crf 12、音声はそのまま）に残し、次からはそれを入力にしてテロップ・つなぎ目だけを焼く（`enhance-cache.js`、`effects.enhance.cache` 既定 true、`--no-enhance-cache` で止める）。鍵は元のファイル（パス・大きさ・更新時刻）・フィルタ列・シェーダの中身・ffmpeg・fps で、テロップ・進行表示・つなぎ目を変えても使い回す。zoom の切り出し後の CNN 拡大は毎回掛かる。2 回目はクリップ 1 本 2〜3 秒（補正込みは約 15 秒）、出来上がりは補正込みと PSNR 平均 41 dB（crf 23 の床と同じ帯）・音声はビット一致。詳細は docs/tasks/12-19-enhance-cache.md。`--enhance` / `--no-enhance` でグローバルに切り替え、クリップ JSON の `effects.enhance` で `false` / `true`（`minSourceHeight` を無視）/ `{"restore": "Restore_CNN_Soft_M", "upscale": null}` を個別指定できる。判断は render.json の `enhance` に残り、libplacebo が使えない・シェーダが無いときは警告して補正なしで続行し、QC が `enhance_fallback` を warn で知らせる（`required: true` なら error で停止）。

`effects.enhance.backend` は `anime4k`（既定）/ `realesrgan`。後者は reframe の前景を `crop → setsar → fps → Real-ESRGAN → lanczos で前景サイズへ縮小` の順で処理し、Anime4K の restore は掛けない。背景・ASS・音声・whip・concat は共有する。`effects.enhance.realesrgan` は `{"model":"realesr-animevideov3","scale":"auto","tile":0}` が既定（scale は auto / 2 / 3 / 4。数字の文字列も受ける。tile は 0=自動または32以上）。`auto` は前景に必要な拡大率（前景の出力サイズ ÷ 切り出しサイズ）を満たす最小の倍率を選ぶ（2 倍以下は x2、3 倍以下は x3、それ以上は x4 で、4 倍を超える分は lanczos）。大きい切り出しまで x4 にすると出力画素が x2 の 4 倍になり、ESR が 1 fps を切っていた（ガハハ 33 本で 2 倍以下 46 クリップに 100 分）。1.08 倍のクリップで ESR 333 → 132 秒、2.81 倍で 106 → 62 秒、x4 との差は PSNR 43 / 42 dB・SSIM 0.99 で目視でも見分けられない（2026-11-22）。ログには `x3（前景 2.81 倍・auto）` のように出る。クリップ JSON の `effects.enhance: {"backend":"realesrgan"}` で個別指定でき、`--enhance-backend` があればそれを優先する。backend の選択だけでは enabled は変更しない。camera・横動画の zoom・reframe 無効時はログを出して Anime4K を使う。ESR の取得・実行に失敗したら設定済みの Anime4K restore/upscale へ戻し、`fallback/reason` と QC の `enhance_fallback` warn を残す。`required:true` は停止する。成功時は render.json に backend/model/scale/frames/esrMs を残す。

注意:
- npm の仕様上、引数は `--` の後に渡す（`--videoId=...` 形式の `npm_config_*` フォールバックにも対応）。
- テロップ焼き込みには `subtitles`(libass) 対応の ffmpeg が必要。通常の Homebrew `ffmpeg` は非対応のため `brew install ffmpeg-full` を導入する（keg-only。既存 ffmpeg は壊さない）。スクリプトが `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` を自動検出し、`FFMPEG_BIN` 環境変数で上書きも可。
- 区切りカードの背景/SE/BGM は `assets/create-video/` の素材を参照する。欠落時は該当機能をスキップして続行する。
- Real-ESRGAN は macOS の初回だけ xinntao/Real-ESRGAN v0.2.5.0 の macOS release zip を取得し、SHA-256 `e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a` を照合して展開・chmodする。既定は `cache/createVideo/tools/realesrgan/`。`REALESRGAN_BIN` と `REALESRGAN_MODELS`（省略時はバイナリ横の models）で上書きする。macOS 以外は自動取得しない。モデルは `realesr-animevideov3-x2/x3/x4` の param/bin を用意する。マシン固有のパスは設定に保存しない。Vulkan/Metal が利用できる実行環境が必要。
- `--enhance` は `libplacebo` フィルタ入りの ffmpeg（`ffmpeg-full`）と Vulkan ドライバが必要。macOS では `brew install molten-vk`（無いと `VK_ERROR_INCOMPATIBLE_DRIVER` で補正だけスキップされる）。シェーダは初回に bloc97/Anime4K の release zip（GLSL テキスト）を `cache/createVideo/tools/anime4k/glsl/` へ自動取得し、連結したプリセットを同所の `.presets/` に置く。
- 高画質DLは音量正規化・音声尺合わせの前に映像ストリーム尺をトリム期待尺と比較する（ffprobe がある場合）。250ms を超えて短い、映像・音声の尺が読めない（映像が 0 フレームのまま yt-dlp が成功扱いにすると、ffmpeg-normalize が空の映像を落として音声だけのキャッシュになる）、yt-dlp が異常終了した（googlevideo が一時的に HTTP 403 を返す）ときは、途中ファイルを削除して一度だけ再 DL し、再び失敗したらキャッシュを削除して生成を停止する（どれも 2026-11 のガハハで発生）。yt-dlp の ffmpeg には取り込み（`download.js`）と同じ再接続と 20 秒の読み取りタイムアウト（`FFMPEG_INPUT_ARGS`、定義は `assets.js`）を渡し、1 回 15 分（`DOWNLOAD_TIMEOUT_MS`）で SIGINT で中断して取り直す（無いと googlevideo の無応答で ffmpeg が永久に固まる。ガハハで 6 時間止まった）。既存キャッシュの再利用時はこの DL 検査を行わない。
- 高画質DLには yt-dlp が必要。`--source cache` の音量正規化には `ffmpeg-normalize` が必要（不在時は警告して生DLを使用）。映像は copy で高画質のまま、音声のみ正規化する。サムネイルは `cache/createVideo/thumbnails/` にキャッシュする。

## 縦切り出しと分割（Shorts）

```
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-shorts.json --part 1 --qc
PATH=/opt/homebrew/bin:$PATH npm run createVideo -- --config scripts/create-video/config-shorts.json --category 侍 --qc
```

- `effects.reframe` は既定 `enabled: false`。元映像の座標系でクリップ全体から等間隔に `frames`（既定3）枚を抽出し、フレームごとに選んだ顔の中心を各軸の中央値でまとめる。顔の高さの中央値（元高さ比）も `faceHeight` に残す。`detectFaceRects` / `detect_anime_face.py` を共有し、`allFaces: true` のときだけフレームごとの全候補を返す（既存のzoom・顔回避の呼び出しは最大顔のまま）。
- `pick`（既定 `largest`）は `right` なら最大顔（面積）の高さの50%以上の候補から中心xが最も右の顔を選ぶ。Shortsプリセットは全クリップで演者が右側にいるため `right`。全体設定の `x/y`（既定null、0〜1）は顔未検出時の予備位置で、両方無ければ中央。Shortsは `x: 0.92 / y: 0.72`。Detroitの右端で顔が切れるクリップをstillで確認して採用した。`python` は既定 `python3`、`cascade` は既定null。cv2入りのPythonをPATHで選び、マシン固有のパスは設定に保存しない。
- `target`（既定 `{x:0.5,y:0.45}`）は出力上の顔中心の目標位置（xは0〜1、yは0〜0.5）。倍率は **max(zoom下限, targetに顔を置いて枠が元映像内に収まる最小倍率, minFaceHeightに届く倍率)** を1〜`maxZoom`に制限する。`zoom`は既定1、`maxZoom`は既定3（ともに1〜3）、`minFaceHeight`は既定0（顔サイズによる追加ズーム無し）。顔未検出・手動位置では顔サイズ条件を使わない。Shortsは **target=(0.5,0.46)、maxZoom=1.8、minFaceHeight=0.26**。指定10クリップのstillで、前回より少し下・中央より上に顔が来ることを確認した。拡大上限1.8は維持する。
- 上限で枠が収まらなければ横だけ元映像内にクランプし、縦は顔の目標高さを守る。`fill`（既定 `blur`、`blur | black`）で縦の不足を埋める。blurは元映像全体をcoverで敷き、1/4出力サイズでboxblurして少し暗くし、拡大した背景に前景をoverlayする。blackはpad。前景は枠と元映像の重なりだけをcropし、fps → restore → CNN upscale → ASS → whipの順。`reframeFilters` が本番・still（先頭trim付きの-vf）・QCで共有され、QCと補正無効時の前景拡大はLanczos。背景と前景のfpsも揃える。旧横動画のフィルタ順は変えない。
- 公開用の前景拡大は `--enhance-backend realesrgan` で選ぶ。下書き・プレビュー向けのプリセット既定は Anime4K のまま。ESR は遅く、M3 Pro の事前実験で約2.4〜4.2fps。PNG は最大48枚の可変チャンクで処理し、前景サイズの可逆 H.264 中間動画にして直ちに削除する。2 GiB の一時ディスク予算から PNG と蓄積動画を見積もり、収まらなければフォールバックする。最終合成後は ESR 一時ディレクトリを消す（KEEP_WORKDIR 時も同じ）。PNG（RGB）から中間動画へ戻すときは `out_color_matrix=bt709:out_range=tv` で変換し、ESR の PNG に無い primaries / transfer は `setparams` でフレームに付ける（省くと BT.601 で変換されて紫・ピンクが明るくなり、タグの無いクリップと Anime4K のクリップの継ぎ目で QC のスキャンがフィルタを作り直して ebur128 が途中から測り直す）。龍のクリップ（14 秒・2.81 倍）で Anime4K 12 秒に対して 129 秒、still は 4.7 秒（2026-11-22 実測）。
- 縦長のプリセット（`config-shorts*.json` と `config-sake.json`）の補正は `Restore_CNN_Soft_M` + `Upscale_Denoise_CNN_x2_M`（Anime4K 公式の Mode B の復元 + 拡大時のノイズ除去）。横の既定の `Restore_CNN_M` は、2〜3 倍に拡大する縦の前景では YouTube 圧縮のブロックや線まわりのノイズまで強調して輪郭がギザギザになるため。O3kaWzTJW_s のショート（83 秒）で作成時間は 111 → 105 秒と変わらず、同じ crf でファイルが 7% 小さくなった（2026-11-22）。
- クリップJSONの `effects.reframe: false` で個別OFF、`{"x":0.8,"y":0.7,"zoom":1.2}` で手動焦点と倍率の下限を指定（全体OFFでも有効）。zoomのみなら検出を継承。reframe中は `effects.zoom` と `effects.avoidFace` / `telops.serif.avoidFace` を警告してスキップする。個別OFFのクリップは従来のscale+padへ戻る。
- `output.split` は既定null。`{"by":"stream","minSec":10}` で、選択・除外・並び替え・limit 後のクリップ列を**連続する**同じ videoId の塊へ分け、合計尺が minSec 未満なら次の塊を足し、短い末尾だけ直前へ寄せる。尺は各 `endTime - startTime` の和で、OP/カード/ED は含まない。離れた位置で再登場する配信は別の塊。全体が短ければ1本になる。`targetSec` を足すと、塊を割らずに各パートの尺が targetSec に近くなる切り方（(尺 - targetSec)² の和が最小）を選び、minSec 未満のパートは作らない（前から詰める方式は余りが末尾の 1 本に溜まり、ガハハの 11 以降を 50 秒で分けると最後が 113 秒になった）。`config-shorts-gahaha-50s.json` はアップロード済みの 01〜10 のクリップを `select.exclude` で除き、残りを targetSec 50 で 25 本（44〜55 秒、末尾だけ 60 秒の塊を含むので 78 秒）にする。`by: "clip"` はクリップ 1 本ずつを塊にして配信の途中でも切る（1 配信の長尺から多数のクリップを取った `config-shorts-yarare-kong2.json` 用。by stream だと配信の数より多くは分かれない）。
- `output.split.maxSec`（既定 null、1 秒以上）は `by: "stream"` のとき、その秒数を超える配信の塊だけをクリップ単位へ分解してから分割する。ほかの塊は保ち、`by: "clip"` では無視する（パート尺の上限ではない）。例: 60.1 秒の塊（25 / 4.9 / 7.5 / 11.2 / 11.5 秒）は `maxSec:30, targetSec:20` で 25 / 12.4 / 22.7 秒になる。
- `<name>-01.mp4`, `-02.mp4` …（1本だけでも `-01`）とし、render.json / youtube.txt / comment.txt / meta.json / QC も同じ連番名で各パートへ出す。自動名の基準日は選択全体の先頭で固定。`--out` のファイル名にも連番を挿入する。`--part N` は分割後の1始まり番号を選び、他パートを描画しない（split 無効・範囲外はエラー）。ffmpeg の解決は全パートを通じて1回。
- `telops.title.layout` は既定 `default`（従来のformat/singleLine）、Shortsは `date-title`。末尾の【…】/『…』をchapterLabelForの最初の置換と同じ規則で取り、タイトル最大2行＋最下行に日付YYYY/MM/DDの1行にする（帯を最下部に置くので、日付が動画の最下部に来る。ユーザー指定）。【の直前・】の直後で改行し、それぞれを幅20（`charWidth`。全角1・半角0.5）ごとに折る。英数字の語の途中や行頭禁則の文字（】など）の前に当たったら行内の最後の空白で折り、空白が無ければ当たらない位置まで戻す（「【Detroit: Become Hum / an】」のような割れ方を避ける）。2行を超えたら2行目を幅19以内＋…にする。このモードはsize/minSize/autoShrink/format/singleLineを使わず、20全角文字が内幅へ収まる最大サイズを算出する（1080幅・左右3.5%=38pxずつで48px）。`box.anchor` は既定 `top`、Shortsは **bottom**。`box.offsetY:0` はユーザー指定のまま保ち、`minHeight:0.11 / pad:8` で帯の下端を出力下端に付ける（高さ211px、上端1709px）。offsetYは指定した端からの距離で、anchor未指定の上端配置は変えない。日付を帯の1行目に置くので独立したdateは非表示。元動画時刻・進行表示も非表示。
- `telops.serif.layout` は既定 `wrap`（既存のwrapText/autoShrink）、Shortsは `space-lines`。半角スペースと手動改行のみで分け（連続区切りの空行は捨てる）、全角空白を区切りへ変換しない。同じ画面のセリフは全行を同じ大きさにする（ユーザー指定）。最も長い行が内幅に収まる大きさ（上限size）に揃え、合計行送りがmaxHeightを超えたら全行を同じだけ縮める。行の幅はlibassで描くHiraginoの実測（全角1字≈fs×0.66、`GLYPH_RATIO`）で見積もる（「1字=fs」の推定だと実際は約2/3の幅にしかならない）。minSize・自動折り返し・禁則での送り・karaokeは使わない。行ごとのDialogueでも強調記法・outlines・fadeを維持し、行サイズと位置は描画・矩形・QCで共有する。意図した行数や禁則はL0で警告せず、画面外・衝突は検査する。
- Shortsのセリフは **marginH=50/1080（各50px、内幅980px）/ size:0.5（上限960px）**、配色は config-kirinuki と同じピンク文字 FF4FA0＋白縁 9px＋紫 6B3FA0 の外縁 4px＋影 3（白＋濃紫の太縁も試したが、ユーザーの判断でこの配色に戻した）。トランジションの SE は鳴らさない（`transitions.se.enabled:false`、ホイップパンの映像は残す）。`telops.serif.faceRange`（既定enabled:false）で上端〜前髪付近に収める。Shortsは `enabled:true / top:0.02 / minHeight:0.12 / maxHeight:0.30 / fallbackBottom:0.24`。顔の枠の上端をreframeの元座標から実出力へ写し、topからそこまでの高さを12〜30%に制限する。reframeなし・顔未検出・手動焦点で顔サイズ不明のときは固定2〜24%。範囲内で上下中央に置き、合計行送りが範囲を超えると全行を同率縮小する（fitSpaceLinesの0.97の余裕は維持）。狭い範囲を最低12%に広げた場合は前髪への軽い重なりを許す。rangeを`serifOverrides`と同じく共有描画計画から渡し、`serifRange`としてセグメントとstillのJSONへ残す。描画・manifestの行別矩形・QCは同じ計画を使う。描画前のL0は未検出相当の固定範囲で検査する。
- 2026-11-01のデータで、やられ25クリップ→7本（11.01〜51.13秒）、侍73クリップ→23本（10.20〜37.54秒）。本数はクリップの追加で変わるので、`split.test.js` は本数を固定せず「漏れなく分ける・各パートが minSec 以上」だけを実データで確かめる。

- `effects.punchFx`（既定 `enabled: false`、`--punch-fx` / `--no-punch-fx`）はダジャレのオチに集中線と拍子木の SE を付ける。ソース音声と強調記号を除いたセリフの最後のかたまりから Whisper で言い始め・言い終わりを推定し、単一かたまりは中央で分ける。Whisper が使えなければ最後の発話区間、発話も無ければ末尾 1.5 秒を使う。推定は `cache/createVideo/punch/<base>.json` にセリフ・区間・尺のキー付きで保存する。
- 集中線は `parts/focus-lines` を Chrome で透過動画に描き、クリップの ASS（subtitles）の前、whip の前に重ねる。`cache/createVideo/punch-fx/<hash>/` は設定・出力サイズ・尺・draw.js の内容で再利用し、still も同じ計画を使う。`focus` で長さ・中心・線を調整し、`overrides.<base>` の `punch/punchEnd`（クリップ先頭からの秒）、`off/focusY/se:false` で個別に上書きする。`se: null` で効果音なし。
- dev の `/__cv/punch/<config-*.json>/review`（DEV ツールバーの「オチの調整」）で波形・集中線・拍子木を確認し、時刻をプリセットの `effects.punchFx.overrides` に保存できる。保存後は表示された該当パートを `--part N --qc` で作り直す。
- `effects.startSe` は既定 null。`{file, volume: 1, at: 0, fadeOut: null}` で各パートの最初のセグメント（OP があれば OP）に効果音を重ねる。`fadeOut` があれば SE の頭からその秒数で絞って止める。オチ・トランジションの SE と同じ音声グラフで混ぜ、元の音量を保つ。両演出は `render.json` に残し、QC は集中線・SE の区間を避けて比較する。

## クリップごとのキーフレーム切り出し（effects.camera）

```
npm run cropVideo -- --input <mp4> --camera <keyframes.json> --aspect 9:16 --size 1080x1920 --scaler anime4k|lanczos [--out output/crop/x.mp4]
npm run cropVideo -- --clip <base> --aspect 9:16      # public/data のキーフレームと高画質キャッシュで書き出す
```

- クリップ JSON の `effects.camera` に縦横比（`"9:16"` / `"16:9"` / `"1:1"`）ごとのキーフレーム列 `[{ t, x, y, zoom, ease }]` を持つ。`t` は mp4 先頭からの秒、`x` / `y` は枠の中心（元映像の幅・高さ比）、`zoom` はその縦横比で元映像に収まる最大の枠を 1 とした倍率（1〜4）、`ease` はそのキーフレームから次までの動き（`smooth` 既定 / `linear` / `cut` = 次の時刻まで止めて切り替え）。中心は線形、倍率は対数で補間し、枠は毎フレーム元映像の内側に収める。最初より前・最後より後は端の枠のまま。ふつうは切り出しツール（crop.html）で作って保存する。
- createVideo は出力サイズの比で該当するキーフレーム列を選び、あればそのクリップでは reframe・zoom・顔回避を使わない（ログに出す）。無ければ従来どおり。`effects.camera.enabled: false` / `--no-camera` で全体を止められる。拡大方法は JSON に持たず、プリセットの `effects.enhance` に従う。
- 描画は `libplacebo` の `crop_x/y/w/h` に時刻 `t` の式を渡す（フレームごとに評価、小数位置なのでゆっくり寄ってもガタつかない。Anime4K の Upscale_CNN_x2 もそのまま効く。静的 crop との差は PSNR 75.6 dB、CNN 無しとは 35.7 dB）。式は `camera.js` の小さな AST から ffmpeg の文字列（`exprToString`）と JS の評価（`evalExpr`）を作り、`cameraRectAt`（プレビュー・QC・fallback が使う）と一致することをテストで確かめる。書き出した mp4 の各時刻のフレームは、`cameraRectAt` で求めた静的な枠と PSNR 46〜49 dB（crf18 の床）、0.1 秒ずらすと動いている区間で 15〜18 dB。
- libplacebo が使えないときは `sendcmd` で `crop` の w/h/x/y を毎フレーム変えて `scale=lanczos`（整数 px）にし、QC が `camera_fallback` を warn で出す。`sendcmd` で libplacebo の crop を変える方法は通らなかった（Filter not found）。
- 元映像の大きさは回転と SAR を考えた表示サイズ（`ffmpeg.js` の `displayVideoSize`）。ブラウザの `videoWidth` / `videoHeight` と同じ座標になる。
- 波形トリム・切り出しで先頭を切ると、切った位置と新しい末尾に補間したキーフレームを足して `t` をずらす（`shiftCamera`。`effects.zoom.at` は従来どおり補正しない）。
- `cropVideo` は任意の mp4 を同じフィルタで書き出す（fps は元のまま、h264 crf18、音声は `-map 0:a?` で aac）。`--scaler anime4k` は 720p 未満の入力にも Anime4K を掛ける。進捗は `🎬 [<pct>/100] 描画中: <name>` と `✅ 完成: <path>` で出し、設定エディタのジョブ表示がそのまま読める。1080p 7.5 秒の 9:16 書き出しは Anime4K で約 7.6 秒、Lanczos で約 4.4 秒（2026-11-01 実測）。
- render.json のセグメントに `camera`（縦横比・キーフレーム・元寸法・`backend` = libplacebo / sendcmd・fallback）が残る。QC の pHash は `-ss` を `-i` の前に置いて `t` が 0 から始まるため、式ではなく比較時刻の `cameraRectAt` で求めた静的な crop で同じ構図を作る。セリフの範囲（faceRange）は顔が分からないので固定範囲になる。

## 静止画プレビュー（still）

```
npm run -s still -- --config scripts/create-video/config-matome-01.json --still <base>
npm run -s still -- --videoId gr9WJDYS_u0 --still '#3' --at 50% --json
npm run -s still -- --videoId gr9WJDYS_u0 --still <base> --print-ass
npm run -s still -- --config scripts/create-video/config-mone.json --videoId gr9WJDYS_u0 --still <base> --zoom --avoid-face
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --sheet 8
npm run -s still -- --videoId gr9WJDYS_u0 --still '#1' --frames 6
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --still 'card:#2'   # 区切りカード
npm run -s still -- --videoId gr9WJDYS_u0 --limit 3 --still opening     # OP（ED は ending）
```

- `--still survival` は ED 前の生存時間グラフを本番と同じ `planCardRender` で描く（`endcaps.survival.enabled: true` が必要）。
- 本番と同じ `planClipRender → buildAss → subtitles` を通し、1 フレームだけ PNG に焼く。reframe は既定で設定どおり適用し、顔検出・crop・Anime4K 拡大も共有する。`--part N --still '#1'` はそのパートの先頭。part 指定無しの `#N` は選択全体の順番で、番号表示・トランジションは所属パート内の条件に揃える。`--print-ass` は従来どおり検出・動画フィルタを実行しない。
- Real-ESRGAN の still も本番と同じ fps 列の後で対象の1枚だけを選び、同じ ESR・lanczos・可逆中間動画を通す。backend は設定と still のキャッシュキーに含める。start_time が0.0167秒のソースでは fps の初期 PTS を保持し、外部前景を `settb/setpts` で同じ時刻に置く。時刻・色の検証値は `docs/tasks/11-22-enhance-realesrgan.md` を参照。
- 区切りカード（`card:<base>` / `card:#N`）と OP / ED（`opening` / `ending`）も同じ考え方で、`planCardRender` と `buildCardVideoGraph` を本番（`card.js`）と共有する。背景・サムネイル・ASS の入力は本番と同一で、音声グラフだけ外す。`endcaps.*.video` に完成動画が指定されていればその動画から抜く。サムネイルはキャッシュ済みのものだけを使い、未取得なら `thumbnail_missing` を出して背景だけで描く。
- `-ss` は `-i` の後に置く。libass と zoom の PTS を本番フィルタチェーンと揃えるため。`-vf` 経路では `trim=start=<t-0.5 秒を 1/fps に切り下げ>` を本番チェーンの前に置き、それより前のフレームはデコードだけで捨てる（pts は保たれるので PNG は全フレーム処理と md5 一致。zoom punch の `filter_complex` は `setpts=PTS-STARTPTS` があるため前置しない）。
- 既定では zoom・顔回避は OFF で、テロップ位置は不変。`--zoom` `--avoid-face` で opt-in でき、顔検出が走ると +2〜3 秒ほど掛かる。
- `source: cache` のキャッシュミスでも yt-dlp は起動しない。期待パスを `source_missing` warning に出す。
- 256x144 の既存 mp4 を 1080p へ拡大する場合は `source_upscaled` を出す。
- 出力は既定で `cache/createVideo/preview/<preset>/`。単体 still は `<base>-t<sec>.png`、シートは `sheet-<n>x<cols>.png`。
- `--json` は 1 行 JSON。主要キーは `ok,out,assPath,at,requestedAt,index,total,clip,size,source,zoom,avoidFace,enhance,reframe,camera,elements,overlays,warnings,key,ms`。
- 2026-09-11 実測（1080p 出力）: ffmpeg 単体 約 0.6 秒、`renderStill` を同一プロセスで繰り返すと約 0.7 秒/枚（`resolveFfmpeg` はプロセス内で 1 回だけ）、CLI は node 起動込みで約 0.9 秒。`config-mone` の `--zoom --avoid-face` は顔検出込みで約 3.7 秒。3 セルの `--sheet 3` と `--frames 4` はどちらも約 1.2 秒。
- 本番との一致は「完成セグメントから抜いたフレームとの PSNR」で確認する。値は内容依存で、既定プリセットは 41 dB、zoom 全編は 37 dB。どちらも静止画を x264 crf23 で往復させた圧縮の床（39 dB / 36 dB）と同じ帯にあり、t±1 フレームとは 8 dB 以上離れる。ASS は `--print-ass` で本番 `clip-NNNN.ass` と完全一致する。
- カード / OP / ED も同様に、既定プリセットで 39.3 / 41.3 / 43.4 dB（それぞれの圧縮床は 40.8 / 42.7 / 44.9 dB）。ASS は本番 `card-NNNN.ass` / `opening.ass` / `ending.ass` と完全一致する。カードは背景がほぼ静止しているため t±1 フレームでも PSNR が下がらず、一致の根拠は ASS の一致と圧縮床との距離で見る。
