// サイトの build で公開しないクリップ JSON の項目と、その除去。
// memo（文字起こし・作業メモ）と autoEdit（AI のメモ・文字起こし・変更前の値）は dev の編集用で、サイトでは使わない。
// 使うのは plugins/vite-plugin-public-data.ts。public/data の元ファイルと dev サーバは変えない。
import fs from 'node:fs';
import path from 'node:path';

export const PRIVATE_CLIP_FIELDS = Object.freeze(['memo', 'autoEdit']);

export function toPublicClip(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('クリップ JSON がオブジェクトではありません。');
  }
  const result = { ...data };
  for (const key of PRIVATE_CLIP_FIELDS) {
    delete result[key];
  }
  return result;
}

export function publicClipJson(text) {
  return JSON.stringify(toPublicClip(JSON.parse(text)), null, 2);
}

// import.meta.glob で読む public/data 直下の JSON か。id にクエリが付いていても見る。
export function isClipJsonModule(id, dataDir) {
  if (typeof id !== 'string' || id.startsWith('\0') || !dataDir) {
    return false;
  }
  const file = id.split('?')[0];
  return path.extname(file) === '.json' && path.dirname(path.resolve(file)) === path.resolve(dataDir);
}

// public/ から dist/data へそのまま写ったファイルを書き換える。書き換えた件数を返す。
export function stripPublicDataDir(dir) {
  if (!dir || !fs.existsSync(dir)) {
    return 0;
  }
  let count = 0;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (path.extname(name) !== '.json' || !fs.lstatSync(file).isFile()) {
      continue;
    }
    try {
      fs.writeFileSync(file, publicClipJson(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    count++;
  }
  return count;
}
