import fs from 'node:fs';
import path from 'node:path';
import { root, readJson, writeJson } from './project.js';

// 何を使うかの決定（AI の選択とユーザーの手直し）。コミットするので、候補を作り直しても消えないよう
// 範囲と serif を自分で持つ。
//   clips    … id → { videoId, start, end, serif, kind, deathNo, note, short }
//              short = 短くつないだ版（mix）で使う 1〜3 秒の範囲 { start, end }（npm run yarare -- short）
//   all      … 全部版（やられを時系列で全部）に入れる id の並び
//   best     … 厳選版に入れる id の並び（この順で並べる）
//   promote  … public/data にも足す（サイトのボタンにする）id
//   rejected … id → 外した理由（全部版・厳選版のどちらにも入れない）

export function selectionPath(name) {
  return path.join(root, 'scripts/yarare/projects', `${name}.selection.json`);
}

export function readSelection(name) {
  const file = selectionPath(name);
  if (!fs.existsSync(file)) {
    return { clips: {}, all: [], best: [], promote: [], rejected: {} };
  }
  const s = readJson(file);
  return { clips: {}, all: [], best: [], promote: [], rejected: {}, ...s };
}

export function writeSelection(name, selection) {
  writeJson(selectionPath(name), selection);
}

/** 選択の整合性（参照先の有無・範囲・重複）を確かめ、問題を文字列の配列で返す。 */
export function validateSelection(selection) {
  const problems = [];
  for (const list of ['all', 'best', 'promote']) {
    const seen = new Set();
    for (const id of selection[list]) {
      if (!selection.clips[id]) {
        problems.push(`${list}: clips に無い id です: ${id}`);
      }
      if (seen.has(id)) {
        problems.push(`${list}: id が重複しています: ${id}`);
      }
      seen.add(id);
      if (selection.rejected[id]) {
        problems.push(`${list}: rejected の id が入っています: ${id}`);
      }
    }
  }
  for (const [id, c] of Object.entries(selection.clips)) {
    if (!(Number.isFinite(c.start) && Number.isFinite(c.end) && c.end - c.start >= 0.5)) {
      problems.push(`clips.${id}: 範囲が不正です（${c.start}〜${c.end}）`);
    }
    if (!/^[\w-]{11}$/.test(c.videoId ?? '')) {
      problems.push(`clips.${id}: videoId が不正です`);
    }
    if (c.short && !(Number.isFinite(c.short.start) && Number.isFinite(c.short.end) && c.short.end - c.short.start >= 0.5)) {
      problems.push(`clips.${id}: 短い範囲が不正です（${c.short.start}〜${c.short.end}）`);
    }
  }
  return problems;
}

// Whisper が無音や叫びで作りがちな定型文。
const HALLUCINATIONS = [/ご視聴ありがとうございました。?/gu, /チャンネル登録.*$/gu, /[(（]拍手[)）]/gu, /♪+/gu];

/** 文字起こしからテロップの案を作る。長ければ叫びのある後ろ側（やられの直前）を残す。 */
export function draftSerif(transcript, maxChars = 24) {
  let text = String(transcript ?? '');
  for (const re of HALLUCINATIONS) {
    text = text.replace(re, '');
  }
  // ！？の後ろも区切り（テロップの折り返し位置）にする。
  text = text.replace(/!/g, '！').replace(/\?/g, '？').replace(/[、。,.]+/g, ' ')
    .replace(/([！？]+)(?=[^\s！？])/g, '$1 ').replace(/\s+/g, ' ').trim();
  if ([...text].length <= maxChars) {
    return text;
  }
  const words = text.split(' ');
  const kept = [];
  for (let i = words.length - 1; i >= 0; i--) {
    const next = [words[i], ...kept].join(' ');
    if ([...next].length > maxChars) {
      break;
    }
    kept.unshift(words[i]);
  }
  return kept.length > 0 ? kept.join(' ') : [...text].slice(-maxChars).join('');
}

/**
 * 候補から選択の下書きを作る。全部版 = やられ全部（時系列）、厳選版 = 点数の高い順に、
 * 前後 gapSec 秒に既に選んだものが無いものを bestCount 件（時系列に並べ直す）。
 * rejected（id → 外した理由）の候補はどちらにも入れず、そのまま引き継ぐ。
 */
export function draftSelection({ candidates, transcriptOf, bestCount = 40, gapSec = 60, rejected = {} }) {
  const clips = {};
  const add = (c) => {
    clips[c.id] = {
      videoId: c.videoId,
      start: c.range.start,
      end: c.range.end,
      serif: draftSerif(transcriptOf(c)),
      kind: c.kind,
      ...(c.deathNo ? { deathNo: c.deathNo } : {}),
      note: `点数 ${c.score}`,
    };
  };
  const usable = candidates.filter((c) => !rejected[c.id]);
  // 外した分で「やられ N 回目」が飛ばないよう、残ったやられで番号を振り直す（全部版の進行表示と揃える）。
  const deaths = usable.filter((c) => c.death).map((c, i) => ({ ...c, deathNo: i + 1 }));
  deaths.forEach(add);
  const picked = [];
  for (const c of usable.filter((x) => x.kind !== 'death').sort((a, b) => b.score - a.score)) {
    if (picked.length >= bestCount) {
      break;
    }
    if (picked.some((p) => p.videoId === c.videoId && Math.abs(p.at - c.at) < gapSec)) {
      continue;
    }
    picked.push(c);
  }
  picked.forEach((c) => {
    if (!clips[c.id]) {
      add(c);
    }
  });
  const order = new Map(candidates.map((c, i) => [c.id, i]));
  const best = picked.map((c) => c.id).sort((a, b) => order.get(a) - order.get(b));
  return { clips, all: deaths.map((c) => c.id), best, promote: [], rejected: { ...rejected } };
}
