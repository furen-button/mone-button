#!/usr/bin/env node
// 設定エディタ（dev 専用 GUI）の画面を headless Chrome で撮る道具。
// UI を直したときの目視確認とコンソールエラーの検出を再現可能にするためのもの。
//
//   npm run shots                                   # 既定プリセットの 5 タブ
//   npm run shots -- --preset config-mone.json      # プリセットを変える
//   npm run shots -- --tab preview,build            # タブを絞る
//   npm run shots -- --strict                       # コンソールに深刻な出力があれば exit 1
//   npm run shots -- --out output/screenshots       # 出力先を変える
//   npm run shots -- --page clip-edit --clip <base>                 # セリフ時刻の編集モーダル
//   npm run shots -- --page crop --clip <base> --at 1.5 --aspect 9:16   # 切り出しツール（crop.html）
//
// dev サーバが動いていなければ自分で `npm run dev` を起動し、撮り終えたら止める。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { capturePage, launchChrome } from './cdp.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EDITOR_PATH = '/mone-button/editor.html';
const CROP_PATH = '/mone-button/crop.html';
const THUMB_PATH = '/mone-button/thumb.html';
const PAGES = ['editor', 'crop', 'thumb', 'battle', 'clip-edit', 'karuta', 'ghost-race', 'punch'];
const TABS = ['clips', 'preview', 'settings', 'build', 'summary'];
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
// 見逃したくないもの。level が error のものに加えて、本文で拾う。
const SERIOUS_TEXT = [/Uncaught/u, /net::ERR/u, /Failed to load resource/u, /^Warning: /u];

function parseArgs(argv) {
  const options = {
    baseUrl: process.env.SHOTS_BASE_URL || 'http://localhost:5173',
    preset: 'config-matome-01.json',
    tabs: TABS,
    out: path.join(projectRoot, 'cache/ui-shots'),
    width: 1600,
    height: 1000,
    settleMs: 2500,
    timeoutMs: 45000,
    serverTimeoutMs: 90000,
    kind: null,
    page: 'editor',
    seed: null,
    base: null,
    templates: ['kirinuki-left-title'],
    clip: null,
    at: null,
    aspect: null,
    fullPage: true,
    keepServer: false,
    strict: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--base-url') {
      options.baseUrl = next().replace(/\/$/u, '');
    } else if (arg === '--preset') {
      options.preset = next();
    } else if (arg === '--tab' || arg === '--tabs') {
      options.tabs = next().split(',').map((tab) => tab.trim()).filter(Boolean);
    } else if (arg === '--out') {
      const value = next();
      options.out = path.isAbsolute(value) ? value : path.join(projectRoot, value);
    } else if (arg === '--width') {
      options.width = Number(next());
    } else if (arg === '--height') {
      options.height = Number(next());
    } else if (arg === '--kind') {
      options.kind = next();
    } else if (arg === '--page') {
      options.page = next();
    } else if (arg === '--seed') {
      options.seed = next();
    } else if (arg === '--base') {
      options.base = next();
    } else if (arg === '--template') {
      options.templates = next().split(',').map((name) => name.trim()).filter(Boolean);
    } else if (arg === '--view') {
      options.view = next();
    } else if (arg === '--kana') {
      options.kana = next();
    } else if (arg === '--project') {
      options.project = next();
    } else if (arg === '--clip') {
      options.clip = next();
    } else if (arg === '--at') {
      options.at = Number(next());
    } else if (arg === '--aspect') {
      options.aspect = next();
    } else if (arg === '--settle') {
      options.settleMs = Number(next());
    } else if (arg === '--timeout') {
      options.timeoutMs = Number(next());
    } else if (arg === '--viewport') {
      options.fullPage = false;
    } else if (arg === '--keep-server') {
      options.keepServer = true;
    } else if (arg === '--strict') {
      options.strict = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`不明なオプション: ${arg}`);
    }
  }

  if (!PAGES.includes(options.page)) {
    throw new Error(`不明なページ: ${options.page}（${PAGES.join(' / ')}）`);
  }
  if (options.page === 'punch' && !/^config-[a-z0-9][a-z0-9-]{0,40}\.json$/u.test(options.preset)) {
    throw new Error('punch の --preset は config-*.json で指定してください。');
  }
  if (options.page === 'clip-edit' && !/^[\w.-]+$/u.test(options.clip ?? '')) {
    throw new Error('clip-edit は --clip <base> が必要です。');
  }
  const unknown = options.tabs.filter((tab) => !TABS.includes(tab));
  if (unknown.length > 0) {
    throw new Error(`不明なタブ: ${unknown.join(', ')}（${TABS.join(' / ')}）`);
  }
  return options;
}

function usage() {
  console.log(`使い方: npm run shots -- [options]

  --preset <name>     プリセット（既定 config-matome-01.json）
  --tab <a,b>         撮るタブ（既定 ${TABS.join(',')}）
  --base-url <url>    dev サーバ（既定 http://localhost:5173）
  --out <dir>         出力先（既定 cache/ui-shots）
  --width/--height    ビューポート（既定 1600x1000。既定はページ全体を撮る）
  --viewport          ページ全体ではなくビューポートだけ撮る
  --kind <k>          プレビュー対象（clip / card / opening / ending）
  --page <p>          editor（既定）/ crop / thumb / battle / clip-edit（クリップ編集、--viewport 推奨）/ karuta / ghost-race（--seed でラウンドの番号）/ punch（オチの調整）
  --project / --kana  karuta: プロジェクトと選ぶ仮名（--view candidates で「案を選ぶ」）
  --seed <number>     battle: 出題の種
  --base <name>       thumb: 動画の出力名
  --template <a,b,c>  thumb: テンプレートをまとめて撮る
  --clip <base>       crop / clip-edit: public/data のクリップを開く
  --at <sec>          crop: 開いたあとシークする秒
  --aspect <a>        crop: 9:16 / 16:9 / 1:1
  --settle <ms>       load 後に待つ時間（既定 2500）
  --timeout <ms>      1 枚あたりの上限（既定 45000）
  --strict            コンソールに深刻な出力があれば exit 1
  --keep-server       自分で起動した dev サーバを止めない`);
}

function resolveChrome() {
  const fromEnv = process.env.CHROME_BIN;
  if (fromEnv) {
    if (!fs.existsSync(fromEnv)) {
      throw new Error(`CHROME_BIN が見つからない: ${fromEnv}`);
    }
    return fromEnv;
  }
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error('Chrome が見つからない。CHROME_BIN で実行ファイルを指定する。');
  }
  return found;
}

async function isServerUp(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}${EDITOR_PATH}`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerUp(baseUrl)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

// dev サーバは detached で起こしてプロセスグループごと止める（vite の子を残さない）。
function startDevServer() {
  console.log('🚀 dev サーバを起動します');
  const child = spawn('npm', ['run', 'dev'], {
    cwd: projectRoot,
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  child.unref();
  return child;
}

function stopDevServer(child) {
  if (!child?.pid) {
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // すでに終わっている
  }
}

function isSerious(message) {
  return message.level === 'error' || SERIOUS_TEXT.some((pattern) => pattern.test(message.text));
}

// 撮る画面の一覧。editor はタブごと、crop は 1 枚、thumb はテンプレートごと。
function shotTargets(options, presetBase) {
  if (options.page === 'punch') {
    return [{ tab: 'punch', out: path.join(options.out, `punch-${options.preset.replace(/\.json$/u, '')}.png`),
      url: `${options.baseUrl}/__cv/punch/${encodeURIComponent(options.preset)}/review` }];
  }
  if (options.page === 'clip-edit') {
    return [{ tab: 'clip-edit', out: path.join(options.out, `clip-edit-${options.clip}.png`),
      url: `${options.baseUrl}/mone-button/?edit=${encodeURIComponent(options.clip)}` }];
  }
  if (options.page === 'karuta') {
    const query = new URLSearchParams();
    if (options.project) query.set('project', options.project);
    if (options.kana) query.set('kana', options.kana);
    if (options.view) query.set('view', options.view);
    return [{ tab: 'karuta', out: path.join(options.out, `karuta${options.view ? `-${options.view}` : ''}${options.kana ? `-${options.kana}` : ''}.png`),
      url: `${options.baseUrl}/mone-button/karuta.html${query.size ? `?${query}` : ''}` }];
  }
  if (options.page === 'ghost-race') {
    const query = options.seed === null ? '' : `?round=${encodeURIComponent(options.seed)}`;
    return [{ tab: 'ghost-race', out: path.join(options.out, `ghost-race${options.seed === null ? '' : `-${options.seed}`}.png`), url: `${options.baseUrl}/mone-button/ghost-race.html${query}` }];
  }
  if (options.page === 'battle') {
    const query = options.seed === null ? '' : `?seed=${encodeURIComponent(options.seed)}`;
    return [{ tab: 'battle', out: path.join(options.out, 'battle.png'), url: `${options.baseUrl}/mone-button/battle.html${query}` }];
  }
  if (options.page === 'thumb') {
    return options.templates.map((template) => {
      const query = new URLSearchParams({ template });
      if (options.base) {
        query.set('base', options.base);
      }
      return { tab: template, out: path.join(options.out, `thumb-${template}.png`), url: `${options.baseUrl}${THUMB_PATH}?${query}` };
    });
  }
  if (options.page === 'crop') {
    const params = new URLSearchParams();
    for (const key of ['clip', 'at', 'aspect']) {
      if (options[key] !== null && options[key] !== undefined) {
        params.set(key, String(options[key]));
      }
    }
    const name = ['crop', options.clip, options.aspect?.replace(':', 'x'), options.at !== null ? `t${options.at}` : null]
      .filter(Boolean).join('-');
    const query = params.toString();
    return [{ tab: 'crop', out: path.join(options.out, `${name}.png`), url: `${options.baseUrl}${CROP_PATH}${query ? `?${query}` : ''}` }];
  }
  return options.tabs.map((tab) => {
    const suffix = options.kind && tab === 'preview' ? `-${options.kind}` : '';
    const kindQuery = options.kind ? `&kind=${encodeURIComponent(options.kind)}` : '';
    return {
      tab,
      out: path.join(options.out, `${presetBase}-${tab}${suffix}.png`),
      url: `${options.baseUrl}${EDITOR_PATH}?tab=${tab}&preset=${encodeURIComponent(options.preset)}${kindQuery}`,
    };
  });
}

function pageReadyExpression(page) {
  if (page === 'thumb' || page === 'punch') {
    return "document.body.dataset.ready === '1'";
  }
  if (page === 'ghost-race') {
    return "!!document.querySelector('.gr-preview canvas, .gr-preview-empty')";
  }
  if (page === 'karuta') {
    return "document.querySelector('.kr-shell')?.dataset.ready === '1' && (!location.search.includes('view=candidates') || !!document.querySelector('.kr-cands'))";
  }
  if (page === 'clip-edit') {
    // タイミング欄の読み込みを待つ。広い画面（2 列）は全体が見えているのでそのまま、
    // 狭い画面（タブ）はモーダル内をタイミング欄までスクロールして撮る。
    return `(() => {
      const editor = document.querySelector('.clip-edit-modal .serif-timing');
      if (editor?.dataset.ready !== 'true') {
        return false;
      }
      if (!document.querySelector('.clip-edit-modal.is-wide')) {
        editor.scrollIntoView({ block: 'center' });
      }
      return true;
    })()`;
  }
  return null;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return 0;
  }

  const chrome = resolveChrome();
  fs.mkdirSync(options.out, { recursive: true });

  let server = null;
  if (!(await isServerUp(options.baseUrl))) {
    server = startDevServer();
    if (!(await waitForServer(options.baseUrl, options.serverTimeoutMs))) {
      stopDevServer(server);
      throw new Error(`dev サーバが起動しない: ${options.baseUrl}`);
    }
  }

  const presetBase = options.page !== 'editor' ? options.page : options.preset.replace(/\.json$/u, '');
  const results = [];
  const session = await launchChrome({ chrome, width: options.width, height: options.height });
  try {
    for (const { tab, out, url } of shotTargets(options, presetBase)) {
      const startedAt = Date.now();
      try {
        const { data, messages } = await capturePage({
          browser: session.browser,
          url,
          width: options.width,
          height: options.height,
          settleMs: options.settleMs,
          timeoutMs: options.timeoutMs,
          fullPage: options.fullPage,
          readyExpression: pageReadyExpression(options.page),
        });
        fs.writeFileSync(out, data);
        const serious = messages.filter(isSerious);
        results.push({ tab, out, ok: true, ms: Date.now() - startedAt, messages, serious });
        console.log(`📸 ${tab.padEnd(9)} ${path.relative(projectRoot, out)} (${Date.now() - startedAt} ms)`);
        for (const message of serious) {
          console.log(`   ⚠️ [${message.level}] ${message.text.slice(0, 200)}`);
        }
      } catch (error) {
        results.push({ tab, out, ok: false, ms: Date.now() - startedAt, messages: [], serious: [], error });
        console.log(`❌ ${tab.padEnd(9)} ${error.message}`);
      }
    }
  } finally {
    await session.close();
    if (server && !options.keepServer) {
      stopDevServer(server);
    }
  }

  const logPath = path.join(options.out, `${presetBase}-console.log`);
  fs.writeFileSync(
    logPath,
    results.map((result) => `# ${result.tab}\n${result.messages.map((m) => `[${m.level}] ${m.text}`).join('\n')}\n`).join('\n'),
    'utf8',
  );

  const failed = results.filter((result) => !result.ok);
  const serious = results.reduce((sum, result) => sum + result.serious.length, 0);
  console.log(`\n${results.length - failed.length}/${results.length} 枚 · コンソール要注意 ${serious} 件 · ${path.relative(projectRoot, options.out)}`);
  if (failed.length > 0) {
    console.error(`撮影に失敗: ${failed.map((result) => result.tab).join(', ')}`);
    return 1;
  }
  return options.strict && serious > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
