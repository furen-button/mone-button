import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { isClipJsonImportWarning, isClipJsonModule, publicClipJson, stripPublicDataDir } from '../scripts/public-data.js'

// サイトの build で、public/data のクリップ JSON から公開しない項目（memo・autoEdit）を落とす。
// 対象は 2 つ。import.meta.glob でバンドルに入る JSON（load で差し替える）と、
// public/ からそのまま dist/data へ写るファイル（closeBundle で書き換える）。
// apply: 'build' なので dev サーバ（編集モーダルが memo を読み書きする）は対象外。public/data の元ファイルも変えない。
export function publicDataPlugin(): Plugin {
  let dataDir = ''
  let outDataDir = ''
  return {
    name: 'mone-public-data',
    apply: 'build',
    enforce: 'pre',
    configResolved(config) {
      dataDir = config.publicDir ? path.join(config.publicDir, 'data') : ''
      outDataDir = config.publicDir && config.build.copyPublicDir !== false
        ? path.resolve(config.root, config.build.outDir, 'data')
        : ''
    },
    load(id) {
      if (!isClipJsonModule(id, dataDir)) {
        return null
      }
      return publicClipJson(fs.readFileSync(id.split('?')[0], 'utf8'))
    },
    closeBundle() {
      stripPublicDataDir(outDataDir)
    },
  }
}

// dev サーバで、クリップ JSON の import に 1 件ずつ出る Vite の警告（開くたびにクリップの数だけ出る）を止める。
// ほかの警告はそのまま出す。
export function quietClipJsonWarningPlugin(): Plugin {
  return {
    name: 'mone-quiet-clip-json-warning',
    apply: 'serve',
    configResolved({ logger }) {
      const warn = logger.warn.bind(logger)
      logger.warn = (message, options) => {
        if (!isClipJsonImportWarning(message)) {
          warn(message, options)
        }
      }
    },
  }
}
