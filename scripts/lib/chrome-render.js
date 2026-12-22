// headless Chrome で HTML を画像・透過のコマに描く下回り。reading-video の台本の帯・パネル・演出の層が使う。
//
// - resolveChrome / makeShooter: Chrome を探し、HTML を 1 枚の PNG に撮る。WSL から Windows の chrome.exe を
//   使うときは、パスを `wslpath -w` で Windows の形にし、`file:///` で `\\wsl.localhost` のファイルを読ませる
//   （CDP は WSL の NAT 越しに届かないので、`--screenshot` だけを使う）。
// - renderFrameSheets: 1 枚の画像に width x height のコマを tile x tile 枚並べたページを、`?first=<コマ番号>` を
//   変えながら並列で撮り、ffmpeg の untile でコマに戻して ffv1（yuva420p）の透過の中間動画にまとめる。
//   ページ側の約束: URL の first から順に tile*tile コマを、左上から行ごとに並べて描く。背景は透明にする。
//   撮った画像は dir に残し、次の呼び出しでは無いものだけを撮る（dir は描く内容のハッシュで分ける）。
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe',
  '/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

const BASE_ARGS = [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--default-background-color=00000000',
];

export function resolveChrome({ env = process.env, exists = fs.existsSync } = {}) {
  if (env.CHROME_BIN) return env.CHROME_BIN;
  const found = CHROME_CANDIDATES.find((c) => exists(c));
  if (!found) throw new Error('Chrome が見つからない。CHROME_BIN で実行ファイルを指定する。');
  return found;
}

// Chrome から見たパスと file URL。Windows の chrome.exe なら wslpath で直す。
export function chromePaths(chrome, { wslpath = (p) => execFileSync('wslpath', ['-w', p]).toString().trim() } = {}) {
  const windows = chrome.endsWith('.exe');
  const hostPath = (p) => (windows ? wslpath(p) : p);
  const fileUrl = (p) => (windows ? `file:///${hostPath(p).replaceAll('\\', '/')}` : `file://${p}`);
  return { hostPath, fileUrl };
}

export function makeShooter(chrome) {
  const { hostPath, fileUrl } = chromePaths(chrome);
  // html を dir/<name>.html に書いて w x h の PNG に撮る。
  const shot = (dir, name, html, w, h) => {
    const htmlPath = path.join(dir, `${name}.html`);
    const png = path.join(dir, `${name}.png`);
    fs.writeFileSync(htmlPath, html);
    fs.rmSync(png, { force: true });
    execFileSync(chrome, [
      ...BASE_ARGS, '--virtual-time-budget=8000',
      `--window-size=${w},${h}`, `--screenshot=${hostPath(png)}`, fileUrl(htmlPath),
    ], { stdio: 'ignore', timeout: 120000 });
    if (!fs.existsSync(png)) throw new Error(`Chrome の描画に失敗: ${name}`);
    return png;
  };
  return { shot, fileUrl, hostPath };
}

// 描く内容（HTML・読み込むスクリプトの中身など）から、撮った画像を置くフォルダの名前を決める。
export function sheetKey(...parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(String(p));
  return h.digest('hex').slice(0, 12);
}

export function sheetCount(frames, tile) {
  return Math.ceil(frames / (tile * tile));
}

// 透明な所の無い PNG か。Chrome は全面が不透明なら RGB（IHDR の色の種類 2）、透明が残ると RGBA（6）で書く。
export function isOpaquePng(file) {
  const head = Buffer.alloc(26);
  const fd = fs.openSync(file, 'r');
  try {
    return fs.readSync(fd, head, 0, 26, 0) === 26 && head[25] === 2;
  } finally {
    fs.closeSync(fd);
  }
}

// コマを描いて中間動画にする。opaque は全面を塗るページ用で、透明が残る画像（描き終わる前に撮れた空のコマ）を
// 撮り直す（最大 3 回）。残っている空の画像も撮り直す。
// 戻り値の video は ffmpeg の入力に渡せる透過の mkv（fps 一定・frames コマ以上）。
export async function renderFrameSheets({
  chrome, dir, html, frames, fps, tile = 4, width = 1920, height = 1080,
  concurrency = 6, budgetMs = 15000, opaque = false, label = 'コマ', ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg',
}) {
  const { hostPath, fileUrl } = chromePaths(chrome);
  const per = tile * tile;
  const sheets = sheetCount(frames, tile);
  const sheetPath = (i) => path.join(dir, `fx-${String(i).padStart(5, '0')}.png`);
  fs.mkdirSync(dir, { recursive: true });
  const htmlPath = path.join(dir, 'fx.html');
  fs.writeFileSync(htmlPath, html);
  const todo = [];
  for (let i = 0; i < sheets; i += 1) if (!fs.existsSync(sheetPath(i)) || (opaque && !isOpaquePng(sheetPath(i)))) todo.push(i);
  if (todo.length) console.log(`✨ ${label}を描画: ${todo.length}/${sheets} 枚（1 枚 ${per} コマ）`);
  else console.log(`✨ ${label}は描画済み（${path.basename(dir)}）`);
  const url = fileUrl(htmlPath);
  let done = 0;
  const one = (i, attempt = 1) => new Promise((resolve, reject) => {
    const png = sheetPath(i);
    const tmp = path.join(dir, `tmp-${i}.png`);
    fs.rmSync(tmp, { force: true });
    const child = spawn(chrome, [
      ...BASE_ARGS, `--virtual-time-budget=${budgetMs}`,
      `--window-size=${width * tile},${height * tile}`, `--screenshot=${hostPath(tmp)}`, `${url}?first=${i * per}`,
    ], { stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.on('exit', () => {
      clearTimeout(timer);
      if (!fs.existsSync(tmp)) {
        reject(new Error(`${label}の描画に失敗: ${i}`));
        return;
      }
      if (opaque && !isOpaquePng(tmp)) {
        fs.rmSync(tmp, { force: true });
        if (attempt >= 3) reject(new Error(`${label}に空の所が残ります: ${i}`));
        else {
          console.warn(`⚠️ ${label} ${i} が描き終わる前に撮れたので撮り直します（${attempt}/3）`);
          one(i, attempt + 1).then(resolve, reject);
        }
        return;
      }
      fs.renameSync(tmp, png);
      done += 1;
      if (done % 20 === 0 || done === todo.length) process.stdout.write(`  ${done}/${todo.length}\n`);
      resolve();
    });
  });
  const queue = [...todo];
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) await one(queue.shift());
  }));
  // 重ねるときに速いよう、コマを透過つき yuv の中間動画にまとめる（PNG のまま重ねると数倍遅い）
  const video = path.join(dir, 'fx.mkv');
  if (todo.length || !fs.existsSync(video)) {
    console.log(`✨ ${label}を中間動画にまとめる`);
    execFileSync(ffmpeg, ['-y', '-v', 'error', ...sheetsToVideoArgs({ dir, fps, tile }), `${video}.tmp.mkv`], { stdio: 'inherit' });
    fs.renameSync(`${video}.tmp.mkv`, video);
  }
  return { video, sheets, dir };
}

// 並べたコマの PNG 連番を ffv1 の透過動画にする ffmpeg の引数（出力先は後ろに足す）。
export function sheetsToVideoArgs({ dir, fps, tile }) {
  return [
    // Chrome は透明な所の無いコマを rgb24 で書くので、途中で形式が変わってもフィルタを作り直さない
    // （作り直すと setpts の N が 0 に戻って、そこから先のコマが捨てられる）
    '-reinit_filter', '0', '-framerate', `${fps}/${tile * tile}`, '-i', path.join(dir, 'fx-%05d.png'),
    '-vf', `format=rgba,untile=${tile}x${tile},setpts=N/${fps}/TB,format=yuva420p`,
    '-c:v', 'ffv1', '-threads', '8', '-slices', '16',
  ];
}
