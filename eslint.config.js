import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // .gitignore の生成物・作業フォルダ（中に他所の js が入ることがある）
  globalIgnores(['dist', 'cache', 'output', 'tmp', 'trash', 'raw', 'assets']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // scripts（Node）と parts・src の js（ブラウザ。ブラウザと Node で共有するものもある）
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_', caughtErrors: 'none' }],
      // 子プロセスの stderr（モデルの絶対パス等）や API の例外（認証ヘッダー等）をわざと捨てて言い換えている所がある。
      // cause を付けると Node が未捕捉の例外と一緒に表示してしまうので使わない。
      'preserve-caught-error': 'off',
      // 制御文字・ANSI エスケープ・絵文字の異体字セレクタを消す正規表現を意図して書いている。
      'no-control-regex': 'off',
      'no-misleading-character-class': 'off',
      // try の前に null で初期化してから代入する書き方を許す。
      'no-useless-assignment': 'off',
      'no-irregular-whitespace': ['error', { skipRegExps: true }],
    },
  },
])
