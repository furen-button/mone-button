# 生成動画の自動品質レビュー（QC）

> ルートの `CLAUDE.md` から移した、このツール専用の説明。共通の規則はルートの `CLAUDE.md` を見る。

`createVideo` の生成物を「意図（レンダー設定）と実物（ffprobe 実測）の差分」として検査する。

```
npm run qc -- --video output/xxx.mp4        # 既存 mp4 を単体レビュー
npm run qc -- --preflight --videoId xxx     # 生成せず L0 だけ（ffmpeg 不要・数十ms）
npm run qc -- --all [--dir output]          # ディレクトリ内の mp4 を一括レビューして表で出す
npm run qc -- --video xxx.mp4 --contact     # 代表フレーム一覧 PNG を書き出す
npm run qc -- --video xxx.mp4 --review      # 上記を claude CLI に読ませて指摘を書き出す（非ゲート）
npm run createVideo -- --videoId xxx --qc   # 生成前 L0 + 生成後 L1
```

- 実装は `scripts/create-video/qc/`（index/manifest/report/checks/*）。しきい値は `config.qc.*`。
- `--qc` を付けると生成時に `output/<name>.render.json`（レンダーマニフェスト）を書き出す。セグメントの実尺・テロップ矩形・zoom・concat 経路を残し、QC の期待値にする。`config.qc.manifest: false` で抑止可。manifest は `--qc` なしの通常実行でも書き出す（出力が 1 ファイル増えるだけで mp4 は変わらない）。
- **L0（生成前・ffmpeg 不要）**… 素材存在、テロップのはみ出し・重なり、autoShrink の張り付き、行数、禁則残存、クリップ重複、`--order` の単調性、チャプター要件。error があればエンコードを始めずに止める。`npm test` でも回る。
- `qc.allowEmptySerif: true` はセリフなしのクリップを許可し、個別の `static_serif_empty` 警告を件数付きの `static_serif_empty_allowed`（info）1 件にまとめる（0 本なら出さない、既定 false）。
- **L1（生成後）**… 署名と総尺、クリップ実尺とトリム期待尺の差（`clip_duration_mismatch`、`qc.thresholds.clipDurationMs` 既定 250ms。`expectedSec` の無い旧 manifest は対象外）、A/V 尺差（`probe_av_duration_gap`、`qc.thresholds.avGapMs` 既定 50ms）、音声 pts の穴（`probe_audio_pts_hole`、`qc.thresholds.audioHoleMs` 既定 10ms）、concat 経路、A/V 同期（音声相互相関）、クリップ同一性（pHash）、音量（ebur128）、無音、黒、フリーズ、テロップ焼き込み（矩形内の塗り色一致率）、概要欄の時刻。A/V 尺差と pts の穴は ffprobe だけで測れるので python 不在でも必ず効く。
- `sync_audio_drift` は出力を `-ss` で切り出して相互相関を取るため **pts を尊重した位置**を測る。サンプル列を連結し直す測り方（wav に落として numpy で切る等）では pts の穴が消えて 0 に見えるので、検証には使わない。
- 出力は `output/<name>.qc.json` と `output/<name>.qc.md`。**終了コードは error が 1 件以上で 1、warn / info のみなら 0。**
- `--contact` は各クリップの代表フレームをラベル付きで並べた `output/<name>.contact.png` を書き出す。`--review` はそれを `claude` CLI に読ませて `output/<name>.review.md` に指摘を残す。どちらも結果は info 扱いで、**合否には影響しない**（LLM の出力は非決定的なため）。
- render manifest には mp4 のサイズと SHA-256 が入る（version 2）。古い manifest が残っている場合は `manifest_stale` を error にする。検証目的で無視したいときだけ `--allow-stale-manifest` を使う。
- テロップの衝突は「不透明なボックスがあればボックス、無ければ行ごとの文字矩形」で判定する。`title` のボックスは全幅の背景バーで date と progress がその上に乗る意図的なデザインなので、判定から除く。
- ASS 出力は `scripts/create-video/__fixtures__/ass-golden.json` で固定している（3 プリセット × `public/data` 全クリップのハッシュ + 要注意 15 件の全文）。テロップ描画を意図的に変えたときは `npm run golden:ass` で更新する。`wrap-golden.json` は別物で再生成禁止。
- 音量の目標は **-23 LUFS ±2**（取り込み側の `ffmpeg-normalize` が EBU R128 / -23 LUFS で揃えるため）。YouTube 基準に寄せたい場合は `config.qc.thresholds.integratedLufsMin/Max` を変更する。
- 区切りカード・OP・ED は静止画背景で無音なため、manifest がある場合はフリーズ・無音・音量差の検査をクリップ区間だけに限定する。
- `reframe` は枠（はみ出し込みのframe）・重なりのcrop・元寸法・焦点の出所（face/manual/config/center）・顔高さ比faceHeight・pick・target・zoom・zoomReason（min/center/face size/cap）・zoomNeeded・fill（未使用null）・前景の出力矩形・fallbackを各セグメントに残す。顔未検出は `reframe_face_fallback` warn、余白使用は `reframe_fill` info。pHashは共有のreframeFiltersで同じ構図を再現する。serifRangeがある新構図では範囲下端＋2.5%より下（最小25%）〜75%を比較し、上のセリフと下のタイトルを避ける。比較余地が5%未満ならinfoでskipする。旧構図の範囲は維持する。space-linesのテロップにはlineSizes/lineRectsも残す。
- `camera` は縦横比・キーフレーム・元寸法・backend・fallback を各セグメントに残す。libplacebo が使えず sendcmd + Lanczos で切り出したクリップは `camera_fallback` warn。
- `effects.enhance` を設定したのに libplacebo 不可やシェーダ欠落で補正なしになったクリップは `enhance_fallback` を warn にする。manifest のセグメントに `enhance`（`applied` / `backend` / `restore` / `upscale` / `from`、ESR は `model/scale/frames/esrMs`、フォールバック時は `fallback/reason`）が残る。
- テロップの衝突は重なり面積比（既定 0.2）で判定する。文字矩形の幅は `charWidth` 推定で実測より広く出るため、端が触れただけでは error にしない。

注意:
- manifest が無い mp4 でも動くが、位置ズレ・クリップ抜け・焼き込み・音量差の検査は info で skip する。
- 日本語 OCR 辞書が無い環境を前提に、**文字認識には依存しない**。テロップは矩形と塗り色でのみ検証する。
- A/V 同期と pHash には python（numpy / cv2）が必要。無ければその検査だけ skip して続行する。

詳細は docs/tasks/09-10-video-qc.md を参照。
