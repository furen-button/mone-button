import fs from 'node:fs';
import path from 'node:path';
import { root, readJson, writeJson } from './project.js';
import { validateSerifTiming } from '../create-video/serif-chunks.js';

// 何を使うかの決定（AI の選択とユーザーの手直し）。コミットするので、候補を作り直しても消えないよう
// 範囲と serif を自分で持つ。
//   clips    … id → { videoId, start, end, serif, kind, deathNo, note, short }
//              short = 短くつないだ版（mix）で使う 1〜3 秒の範囲 { start, end }（npm run yarare -- short）
//   all      … 全部版（やられを時系列で全部）に入れる id の並び
//   best     … 厳選版に入れる id の並び（この順で並べる）
//   promote  … public/data にも足す（サイトのボタンにする）id
//   rejected … id → 外した理由（全部版・厳選版のどちらにも入れない）

// やられではない、全部版に手で足すクリップの種類（clear = クリアの流れ、scene = 初めてボス部屋に入った所などの場面）。
// 生存時間の挑戦に数えず、やられスタンプも付けない。
export const NON_DEATH_KINDS = new Set(['clear', 'scene']);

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

/**
 * 確認ページの「変更をコピー」の文字を選択に当てる。新しい選択と、当てた内容・当てられなかった理由を返す（元の選択は変えない）。
 *   +all <id> / -all <id>（best・promote も同じ）… 一覧への出し入れ（all は範囲の頭の順に並べ直す）
 *   range <id> {"start":<秒>,"end":<秒>}         … 切り抜き範囲（配信の中の秒）
 *   serif <id> "<JSON 文字列>"                     … セリフ
 *   timing <id> {"cues":[...]}                     … 出る時刻（クリップの先頭からの秒）。手で決めたもの（source: manual）として、今の範囲と一緒に残す
 *   ok <id>                                        … 「確認した」（直す所が無かった）。range・serif・timing を当てたクリップと同じく clips[id].checked を true にする
 * range・serif を先に当ててから timing を今の範囲・セリフと照らす（範囲だけ変えると、残っていた timing は古い扱いになる）。空行と # で始まる行は読み飛ばす。
 */
export function applyReviewChanges(selection, text) {
  const next = structuredClone(selection);
  const applied = [];
  const errors = [];
  const lines = String(text).split(/\r?\n/u).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  const parsed = lines.map((line) => {
    const m = line.match(/^([+-])(all|best|promote) (\S+)$/u) || line.match(/^(range|serif|timing) (\S+) (.+)$/u)
      || line.match(/^(ok) (\S+)$/u);
    if (!m) {
      errors.push(`読めない行: ${line}`);
      return null;
    }
    if (m[1] === 'ok') {
      return { kind: 'ok', id: m[2], line };
    }
    if (m[1] === '+' || m[1] === '-') {
      return { kind: 'list', add: m[1] === '+', list: m[2], id: m[3], line };
    }
    try {
      return { kind: m[1], id: m[2], value: JSON.parse(m[3]), line };
    } catch {
      errors.push(`JSON が読めない: ${line}`);
      return null;
    }
  }).filter(Boolean);
  const order = { list: 0, ok: 0, range: 1, serif: 2, timing: 3 };
  parsed.sort((a, b) => order[a.kind] - order[b.kind]);
  for (const change of parsed) {
    const clip = next.clips[change.id];
    if (!clip) {
      errors.push(`clips に無い id: ${change.line}`);
      continue;
    }
    // 範囲・セリフ・時刻を直した、または「確認した」を付けたクリップは、手で見たもの（checked）として残す。
    if (change.kind !== 'list') {
      clip.checked = true;
    }
    if (change.kind === 'ok') {
      applied.push(`ok ${change.id}`);
    } else if (change.kind === 'list') {
      const list = next[change.list];
      const has = list.includes(change.id);
      if (change.add && !has) {
        list.push(change.id);
        if (change.list === 'all') {
          list.sort((a, b) => next.clips[a].start - next.clips[b].start);
        }
      } else if (!change.add && has) {
        list.splice(list.indexOf(change.id), 1);
      }
      applied.push(`${change.add ? '+' : '-'}${change.list} ${change.id}`);
    } else if (change.kind === 'range') {
      const start = Number(change.value?.start);
      const end = Number(change.value?.end);
      if (!(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end - start >= 0.5)) {
        errors.push(`範囲がおかしい: ${change.line}`);
        continue;
      }
      applied.push(`range ${change.id}: ${clip.start}–${clip.end} → ${start}–${end}`);
      clip.start = start;
      clip.end = end;
    } else if (change.kind === 'serif') {
      if (typeof change.value !== 'string') {
        errors.push(`serif が文字列でない: ${change.line}`);
        continue;
      }
      clip.serif = change.value;
      applied.push(`serif ${change.id}: ${change.value || '（なし）'}`);
    } else {
      const duration = Math.round((clip.end - clip.start) * 1000) / 1000;
      const cues = Array.isArray(change.value?.cues)
        ? change.value.cues.map(({ text, start, end }) => ({ text, start: Number(start), end: Number(end) }))
        : null;
      const timing = { source: 'manual', cues };
      if (!cues || !validateSerifTiming(clip.serif, timing, duration)) {
        errors.push(`時刻が今のセリフ・範囲と合わない: ${change.line}`);
        continue;
      }
      clip.serifTiming = { range: { start: clip.start, end: clip.end }, ...timing };
      applied.push(`timing ${change.id}: ${cues.map((c) => `${c.start}–${c.end} ${c.text}`).join(' | ')}`);
    }
  }
  return { selection: next, applied, errors };
}


/**
 * 確認ページの変更の文字を選択に当てて保存する（CLI の apply と dev サーバの保存で共有）。
 * 読めない行・合わない値・選択の検査に引っかかる所が 1 つでもあれば、何も書かずに errors を返す。
 */
export function applyAndSaveReviewChanges(name, text) {
  const { selection, applied, errors } = applyReviewChanges(readSelection(name), text);
  if (errors.length > 0) {
    return { ok: false, applied, errors };
  }
  const problems = validateSelection(selection);
  if (problems.length > 0) {
    return { ok: false, applied, errors: problems };
  }
  writeSelection(name, selection);
  return { ok: true, applied, errors: [] };
}
