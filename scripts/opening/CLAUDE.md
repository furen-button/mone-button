# カテゴリまとめの汎用オープニング（opening）

カテゴリ名とクリップのコマを差し替えて使い回す、3.9 秒のオープニング動画を作る。絵は `parts/category-opening/draw.js`（Canvas パーツ）、音は `scripts/opening/index.js` の `SOUNDS`。

```
npm run opening -- --config scripts/create-video/config-<slug>.json --style buttons
```

- `--style`: `buttons`（もねボタン連打。既定）/ `flash`（名場面の連写）/ `zapping`（チャンネル替え）。`--name` `--title` `--sub` `--out` で文言と出力先を変えられる。題字は既定でプリセットのカテゴリ名。
- 出力は `output/opening/<slug>-<style>.mp4`。プリセットの `endcaps.opening` を `{ "enabled": true, "video": "<その mp4>" }` にすると本編の頭に付く。`output/` は gitignore なので、別の環境では先にこのコマンドを実行する。
- 最後は最初のクリップの 1 枚目が現れて本編へ繋がる。クリップの範囲や並びを変えたら作り直す。
- コマは高画質のキャッシュがあるクリップから等間隔に 12 枚取る。先に createVideo などでキャッシュを揃えておく。
