// もねち算の検証動画のデータ（output/monechi-zan/data.json）の読み書き。
// 変換の本体はブラウザと共有する parts/ghost-race/convert.js（globalThis.GhostRaceConvert）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA_PATH = path.join(ROOT, 'output/monechi-zan/data.json');
export const ROUNDS_JS = path.join(ROOT, 'parts/ghost-race/rounds.js');
export const OUT_DIR = path.join(ROOT, 'output/monechi-zan/rounds');

let loaded = false;
export async function loadParts() {
  if (loaded) return globalThis;
  globalThis.Parts = globalThis.Parts || {};
  globalThis.PartsUtil = globalThis.PartsUtil || {};
  for (const f of ['parts/_canvas/util.js', 'parts/ghost-race/convert.js', 'parts/ghost-race/draw.js']) await import(path.join(ROOT, f));
  loaded = true;
  return globalThis;
}

export function readData(file = DATA_PATH) {
  if (!fs.existsSync(file)) throw Object.assign(new Error(`データがありません: ${path.relative(ROOT, file)}`), { status: 404 });
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// パーツの見本サイト（parts/ghost-race/index.html）が読む、名前を落としたラウンドの設定を書く
export function writeRoundsJs(data, file = ROUNDS_JS) {
  const rounds = globalThis.GhostRaceConvert.convert(data);
  writeAtomic(file, `// もねち算の検証動画のラウンドの設定。output/monechi-zan/data.json から入力ページの保存・scripts/ghost-race が生成する（手で直さない）。\n// ゴーストは [クリア秒, 1=確認 / 0=配信の長さから推定]。他のライバーの名前は入れない。\nglobalThis.GhostRaceRounds = ${JSON.stringify(rounds)};\n`);
  return rounds;
}

const ROUND_KEYS = ['key', 'round', 'title', 'use', 'guess', 'source', 'streams', 'marks', 'ghosts'];

// 保存前の検査。形が違うものは 400、入力の誤り（problems）は保存してよいが一覧で返す
export function validateData(data) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (!data || !Array.isArray(data.rounds)) throw bad('rounds の配列が必要です');
  const keys = new Set();
  for (const r of data.rounds) {
    if (!r || typeof r !== 'object') throw bad('ラウンドはオブジェクト');
    for (const k of Object.keys(r)) if (!ROUND_KEYS.includes(k)) throw bad(`知らない項目: ${k}`);
    if (!/^[a-z0-9-]+$/u.test(r.key || '')) throw bad(`key は英小文字・数字・- : ${r.key}`);
    if (keys.has(r.key)) throw bad(`key が重なっています: ${r.key}`);
    keys.add(r.key);
    for (const k of ['streams', 'marks', 'ghosts']) if (!Array.isArray(r[k])) throw bad(`${r.key}: ${k} は配列`);
  }
  return Object.fromEntries(data.rounds.map((r) => [r.key, globalThis.GhostRaceConvert.problems(r)]));
}

export async function saveData(data, file = DATA_PATH) {
  await loadParts();
  const problems = validateData(data);
  writeAtomic(file, `${JSON.stringify(data, null, 1)}\n`);
  writeRoundsJs(data);
  return problems;
}
