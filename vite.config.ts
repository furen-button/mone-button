import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { dataEditorPlugin } from './plugins/vite-plugin-data-editor'
import { createVideoEditorPlugin } from './plugins/vite-plugin-create-video'
import { publicDataPlugin } from './plugins/vite-plugin-public-data'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    dataEditorPlugin(),
    createVideoEditorPlugin(),
    // build だけ。public/data の memo・autoEdit をバンドルと dist/data から落とす。
    publicDataPlugin(),
  ],
  base: '/mone-button/',
  // あいさつバトル（battle.html）は本番公開を保留しているので build 入力に入れない。
  // 公開するときは build.rolldownOptions.input: ['index.html', 'battle.html'] を戻す。
})
