import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromePaths, resolveChrome, sheetCount, sheetKey, sheetsToVideoArgs } from './chrome-render.js';
import { kfExpr, kfValue } from './ffmpeg-expr.js';

test('resolveChrome は CHROME_BIN を優先し、無ければ候補から探す', () => {
  assert.equal(resolveChrome({ env: { CHROME_BIN: '/x/chrome' }, exists: () => false }), '/x/chrome');
  assert.equal(resolveChrome({ env: {}, exists: (p) => p.endsWith('chrome.exe') }), '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe');
  assert.throws(() => resolveChrome({ env: {}, exists: () => false }), /Chrome が見つからない/);
});

test('chromePaths は Windows の chrome.exe のときだけパスを Windows の形にする', () => {
  const win = chromePaths('/mnt/c/x/chrome.exe', { wslpath: (p) => `\\\\wsl.localhost\\Ubuntu${p.replaceAll('/', '\\')}` });
  assert.equal(win.hostPath('/home/a/b.png'), '\\\\wsl.localhost\\Ubuntu\\home\\a\\b.png');
  assert.equal(win.fileUrl('/home/a/b.html'), 'file://///wsl.localhost/Ubuntu/home/a/b.html');
  const linux = chromePaths('/usr/bin/google-chrome', { wslpath: () => assert.fail('呼ばない') });
  assert.equal(linux.hostPath('/home/a/b.png'), '/home/a/b.png');
  assert.equal(linux.fileUrl('/home/a/b.html'), 'file:///home/a/b.html');
});

test('コマの枚数とハッシュ、中間動画の引数', () => {
  assert.equal(sheetCount(16, 4), 1);
  assert.equal(sheetCount(17, 4), 2);
  assert.equal(sheetKey('a', 1), sheetKey('a', 1));
  assert.notEqual(sheetKey('a', 1), sheetKey('a', 2));
  const args = sheetsToVideoArgs({ dir: '/d', fps: 30, tile: 4 });
  // 形式が変わってもフィルタを作り直さない（作り直すと後ろのコマが捨てられる）
  assert.deepEqual(args.slice(0, 2), ['-reinit_filter', '0']);
  assert.ok(args.includes('30/16'));
  assert.ok(args.some((a) => a.startsWith('format=rgba,untile=4x4,setpts=N/30/TB')));
});

test('kfExpr は kfValue と同じ折れ線になる', () => {
  const kf = [[1, 0], [3, 1], [3, 0.5], [7, 0.5], [9, 2]];
  const js = kfExpr(kf).replaceAll('if(', 'iff(');
  const f = Function('t', `const iff = (c, a, b) => (c ? a : b); const lt = (a, b) => a < b; return ${js}`);
  for (let t = 0; t <= 10; t += 0.25) assert.ok(Math.abs(f(t) - kfValue(kf, t)) < 1e-9, `t=${t}`);
  assert.equal(kfExpr([]), '0');
});
