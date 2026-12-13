import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));

/** JSON ファイルを読み込む。 */
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** JSON を字下げして、一時ファイルからの rename で保存する（途中で止まっても前の版を壊さない）。 */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** プロジェクト名から設定を読み、作業場所（信号のキャッシュと出力）を決める。 */
export function loadProject(name) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name ?? '')) {
    throw new Error('プロジェクト名が不正です（英数字・-・_ のみ）');
  }
  const file = path.join(root, 'scripts/yarare/projects', `${name}.json`);
  const project = readJson(file);
  if (!Array.isArray(project.streams) || project.streams.length === 0) {
    throw new Error(`${name}: streams が空です`);
  }
  for (const s of project.streams) {
    if (!/^[\w-]{11}$/.test(s.videoId ?? '')) {
      throw new Error(`${name}: videoId が不正です: ${s.videoId}`);
    }
    if (!s.file || path.isAbsolute(s.file) || s.file.split(/[\\/]/).includes('..')) {
      throw new Error(`${name}: file はリポジトリ内の相対パスにしてください: ${s.file}`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.uploadDate ?? '')) {
      throw new Error(`${name}: uploadDate は YYYY-MM-DD にしてください: ${s.videoId}`);
    }
  }
  return {
    name,
    project,
    signalDir: (videoId) => path.join(root, 'cache/yarare', videoId),
    outDir: path.join(root, 'output/yarare', name),
    sourcePath: (stream) => path.join(root, stream.file),
  };
}
