import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { publicDataPlugin, quietClipJsonWarningPlugin } from '../plugins/vite-plugin-public-data.ts';
import { isClipJsonModule, PRIVATE_CLIP_FIELDS, publicClipJson, stripPublicDataDir, toPublicClip } from './public-data.js';

const clip = {
  videoId: 'abcdefghijk',
  serif: 'ガハハ',
  ruby: 'がはは',
  categories: ['ガハハ'],
  clipUrl: 'https://youtube.com/watch?v=abcdefghijk&t=10s',
  memo: '文字起こし: ないしょ',
  liveChat: { message: 'ガハハ', at: 12 },
  autoEdit: { by: 'claude', at: '2026-12-04', changes: ['trim'], transcript: '文字起こし', note: 'AI のメモ' },
  trimming: { startTime: 10, endTime: 12, duration: 2 },
  videoFile: { metadata: { videoId: 'abcdefghijk', title: 't' } },
};

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mone-public-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('toPublicClip は memo と autoEdit だけを落とし、元のオブジェクトは変えない', () => {
  const result = toPublicClip(clip);
  for (const key of PRIVATE_CLIP_FIELDS) {
    assert.equal(key in result, false);
  }
  assert.deepEqual(Object.keys(result), ['videoId', 'serif', 'ruby', 'categories', 'clipUrl', 'liveChat', 'trimming', 'videoFile']);
  assert.equal(clip.memo, '文字起こし: ないしょ');
  assert.throws(() => toPublicClip([]), /オブジェクトではありません/u);
  assert.throws(() => publicClipJson('{'), SyntaxError);
});

test('isClipJsonModule は public/data 直下の JSON だけを対象にする', () => {
  const dataDir = path.join('/repo', 'public', 'data');
  assert.equal(isClipJsonModule('/repo/public/data/a.json', dataDir), true);
  assert.equal(isClipJsonModule('/repo/public/data/a.json?import', dataDir), true);
  assert.equal(isClipJsonModule('/repo/public/data/sub/a.json', dataDir), false);
  assert.equal(isClipJsonModule('/repo/public/i18n/ja.json', dataDir), false);
  assert.equal(isClipJsonModule('/repo/public/data/a.mp4', dataDir), false);
  assert.equal(isClipJsonModule('\0virtual:/repo/public/data/a.json', dataDir), false);
  assert.equal(isClipJsonModule('/repo/public/data/a.json', ''), false);
});

test('stripPublicDataDir は JSON だけを書き換え、壊れた JSON ではファイル名を付けて止まる', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(clip));
  fs.writeFileSync(path.join(dir, 'note.txt'), 'memo');
  assert.equal(stripPublicDataDir(dir), 1);
  assert.equal('memo' in JSON.parse(fs.readFileSync(path.join(dir, 'a.json'), 'utf8')), false);
  assert.equal(fs.readFileSync(path.join(dir, 'note.txt'), 'utf8'), 'memo');
  assert.equal(stripPublicDataDir(path.join(dir, 'missing')), 0);

  fs.writeFileSync(path.join(dir, 'broken.json'), '{');
  assert.throws(() => stripPublicDataDir(dir), /broken\.json/u);
});

test('publicDataPlugin は build のバンドルと dist/data の両方から memo を落とす', (t) => {
  const root = tempDir(t);
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(path.join(publicDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dist', 'data'), { recursive: true });
  const source = path.join(publicDir, 'data', 'a.json');
  fs.writeFileSync(source, JSON.stringify(clip));
  fs.writeFileSync(path.join(root, 'dist', 'data', 'a.json'), JSON.stringify(clip));

  const plugin = publicDataPlugin();
  assert.equal(plugin.apply, 'build');
  plugin.configResolved({ root, publicDir, build: { outDir: 'dist', copyPublicDir: true } });

  const loaded = JSON.parse(plugin.load(source));
  assert.equal('memo' in loaded, false);
  assert.equal(loaded.serif, 'ガハハ');
  assert.equal(plugin.load(path.join(publicDir, 'i18n', 'ja.json')), null);
  // 元ファイルはそのまま。
  assert.equal(JSON.parse(fs.readFileSync(source, 'utf8')).memo, clip.memo);

  plugin.closeBundle();
  assert.equal('memo' in JSON.parse(fs.readFileSync(path.join(root, 'dist', 'data', 'a.json'), 'utf8')), false);
});

test('dev のプラグインはクリップ JSON の import の警告だけを止める', () => {
  const plugin = quietClipJsonWarningPlugin();
  assert.equal(plugin.apply, 'serve');
  const seen = [];
  const logger = { warn: (message) => seen.push(message) };
  plugin.configResolved({ logger });

  const importWarning = (file) => `\u001b[33mAssets in public directory cannot be imported from JavaScript.\nuse \u001b[36m/src/x\u001b[33m instead of \u001b[36m/public/${file}\u001b[33m.\u001b[39m`;
  logger.warn(importWarning('data/2024-06-22-eguxJoekMyM-000088-000092.json'));
  assert.deepEqual(seen, []);

  const others = [importWarning('i18n/ja.json'), importWarning('data/sub/a.json'), 'ほかの警告 /public/data/a.json'];
  others.forEach((message) => logger.warn(message));
  assert.deepEqual(seen, others);
});
