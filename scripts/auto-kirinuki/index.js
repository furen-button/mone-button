#!/usr/bin/env node
// 配信 1 本から、盛り上がった所を探して切り抜きの下書き（カット・テロップ入りの動画）を作り、確認ページにまとめる。
// 新しい配信が出たときに、ざっくり「どこが盛り上がったか」「どう編集するか」を見るための道具（auto-kirinuki）。
//
//   npm run autoKirinuki -- --input <動画ファイル | YouTube の URL | videoId> [--count 8] [--offset <秒>] [--hd] [--transcript whisper]
//   npm run autoKirinuki -- plan --id <id> [--count 8]      # 候補から plan.json を作り直す（手直しは消える）
//   npm run autoKirinuki -- render --id <id> [--only 01,03]  # plan.json の通りに描き直してページを更新
//   npm run autoKirinuki -- report --id <id>                 # ページだけ書き直す
//
// 流れ: 素材（配信情報・チャットのリプレイ・声の大きさ・Whisper の文字起こし・顔の位置）→ 盛り上がりの点数と候補
// → plan.json（編集の正本。無ければ上位 count 本を自動で書く）→ 1 本ずつ描画 → index.html。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { readJson, root, writeJson } from '../yarare/project.js';
import { buildTimeline } from './highlights.js';
import { draftPlan, findCandidates, materializeClip } from './plan.js';
import { renderClip } from './render.js';
import { loadSegmenter } from './segmenter.js';
import { candidatesMarkdown, hms, reportHtml, transcriptText } from './report.js';
import {
  cacheDir, detectFocus, fetchInfoAndChat, loudnessSeries, outputDir, resolveInput, sourceDuration, sourcePath, transcribe,
} from './sources.js';

const COMMANDS = ['run', 'plan', 'render', 'report'];

export function parseArgs(argv) {
  const args = { command: 'run', input: null, id: null, videoId: null, offset: undefined, count: 8, only: null, hd: false, chat: true, chatFile: null, replan: false, transcript: null };
  const rest = [...argv];
  if (rest[0] && COMMANDS.includes(rest[0])) {
    args.command = rest.shift();
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = () => {
      if (rest[i + 1] === undefined) {
        throw new Error(`${a} の値がありません`);
      }
      return rest[++i];
    };
    if (a === '--input') {
      args.input = value();
    } else if (a === '--id') {
      args.id = value();
    } else if (a === '--video-id') {
      args.videoId = value();
    } else if (a === '--offset') {
      args.offset = Number(value());
    } else if (a === '--count') {
      args.count = Number(value());
    } else if (a === '--only') {
      args.only = value().split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--hd') {
      args.hd = true;
    } else if (a === '--no-chat') {
      args.chat = false;
    } else if (a === '--chat') {
      args.chatFile = value();
    } else if (a === '--transcript') {
      args.transcript = value();
      if (!['whisper', 'youtube'].includes(args.transcript)) {
        throw new Error('--transcript は whisper か youtube です');
      }
    } else if (a === '--replan') {
      args.replan = true;
    } else if (!a.startsWith('-') && !args.input && args.command === 'run') {
      args.input = a;
    } else {
      throw new Error(`知らない引数です: ${a}`);
    }
  }
  if (!Number.isInteger(args.count) || args.count < 1) {
    throw new Error('--count は 1 以上の整数にしてください');
  }
  if (args.offset !== undefined && !Number.isFinite(args.offset)) {
    throw new Error('--offset は秒（数）で書いてください');
  }
  if (args.command !== 'run' && !args.id && !args.input) {
    throw new Error(`${args.command} には --id <id>（output/auto-kirinuki/<id>）を指定してください`);
  }
  return args;
}

/** 素材をそろえて、時系列・候補・全文を書き出す。 */
async function prepare(args, tools) {
  const state = resolveInput(args);
  const out = outputDir(state.id);
  fs.mkdirSync(out, { recursive: true });
  const duration = sourceDuration(state, tools);
  const { info, messages } = fetchInfoAndChat(state, { chat: args.chat, chatFile: args.chatFile });
  if (info.duration && duration < info.duration - 5 && state.offset === 0) {
    console.warn(`⚠️ 手元の動画（${hms(duration)}）は配信（${hms(info.duration)}）より短いので、配信の頭からの ${hms(duration)} として扱います（途中からなら --offset <秒>）`);
  }
  const loudness = await loudnessSeries(state, tools, duration);
  const segments = transcribe(state, tools).filter((seg) => seg.end > state.offset && seg.start < state.offset + duration);
  const focus = await detectFocus(state, tools, duration);
  const segmenter = await loadSegmenter();
  const origin = state.offset;
  const timeline = buildTimeline({ start: origin, end: origin + duration, messages, loudness, words: segments.flatMap((s) => s.words) });
  timeline.messageCount = messages.length;
  const { score, candidates } = findCandidates({ timeline, messages, segments, count: Math.max(args.count * 2, 12), origin, duration });
  writeJson(path.join(out, 'candidates.json'), { generatedAt: new Date().toISOString(), hasChat: timeline.hasChat, candidates });
  fs.writeFileSync(path.join(out, 'candidates.md'), candidatesMarkdown({ info, candidates, segments, hasChat: timeline.hasChat }));
  fs.writeFileSync(path.join(out, 'transcript.txt'), transcriptText(segments));
  console.log(`🔎 候補 ${candidates.length} 件（チャット ${messages.length} 件・発話 ${segments.length} 行・顔 ${focus ? `${focus.x}, ${focus.y}` : '不明'}）`);
  return { state, out, duration, info, messages, loudness, segments, focus, segmenter, origin, timeline, score, candidates };
}

function loadPlan(out) {
  const file = path.join(out, 'plan.json');
  return fs.existsSync(file) ? readJson(file) : null;
}

async function renderAll(ctx, plan, args, tools) {
  const size = args.hd ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  const probe = JSON.parse(execFileSync(tools.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', sourcePath(ctx.state)], { encoding: 'utf8' }));
  const srcSize = { width: probe.streams[0].width, height: probe.streams[0].height };
  const rendered = {};
  for (const clip of plan.clips) {
    const item = materializeClip({ clip, segments: ctx.segments, loudness: ctx.loudness, focus: plan.focus ?? ctx.focus, segmenter: ctx.segmenter });
    rendered[clip.id] = item;
    if (clip.skip || (args.only && !args.only.includes(clip.id))) {
      continue;
    }
    const result = await renderClip({ tools, source: sourcePath(ctx.state), offset: ctx.state.offset, clip: item, dir: path.join(ctx.out, 'clips'), size, srcSize });
    console.log(`${result.skipped ? '⏭️ ' : '🎬'} ${clip.id} ${clip.title}（${hms(clip.start)}〜${hms(clip.end)} → ${Math.round(item.duration)} 秒・${item.cuts.length - 1} カット・テロップ ${item.telops.length}${result.skipped ? '・変更なし' : `・${result.sec.toFixed(0)} 秒で描画`}）`);
  }
  return rendered;
}

function writeReport(ctx, plan, rendered) {
  const html = reportHtml({
    plan, info: ctx.info, candidates: ctx.candidates, rendered, timeline: ctx.timeline, score: ctx.score,
    origin: ctx.origin, duration: ctx.duration, hasChat: ctx.timeline.hasChat, focus: plan.focus ?? ctx.focus,
    segments: ctx.segments, transcriptSource: ctx.state.transcriptUsed,
  });
  const file = path.join(ctx.out, 'index.html');
  fs.writeFileSync(file, html);
  let windowsPath = null;
  try {
    windowsPath = execFileSync('wslpath', ['-w', file], { encoding: 'utf8' }).trim();
  } catch {
    // WSL 以外では無い。
  }
  console.log(`📄 確認ページ: ${path.relative(root, file)}${windowsPath ? `\n   Windows のブラウザで: ${windowsPath}` : ''}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tools = resolveFfmpeg();
  const ctx = await prepare(args, tools);
  let plan = loadPlan(ctx.out);
  if (args.command === 'plan' || args.replan || !plan) {
    if (plan && plan.generatedBy !== 'auto') {
      fs.copyFileSync(path.join(ctx.out, 'plan.json'), path.join(ctx.out, `plan.${Date.now()}.bak.json`));
      console.log('🗂  手直しした plan.json を plan.<時刻>.bak.json に残しました');
    }
    const chat = { messages: ctx.messages.length, delaySec: 4 };
    plan = draftPlan({ state: ctx.state, info: ctx.info, candidates: ctx.candidates, count: args.count, segments: ctx.segments, loudness: ctx.loudness, focus: ctx.focus, chat, segmenter: ctx.segmenter });
    writeJson(path.join(ctx.out, 'plan.json'), plan);
    console.log(`📝 plan.json に ${plan.clips.length} 本を書きました（上位 ${args.count} 件・自動）`);
  } else {
    console.log(`📝 plan.json（${plan.generatedBy}・${plan.clips.length} 本）を使います。候補から作り直すなら --replan`);
  }
  if (args.command === 'plan') {
    writeReport(ctx, plan, {});
    return;
  }
  const rendered = args.command === 'report'
    ? Object.fromEntries(plan.clips.map((clip) => [clip.id, materializeClip({ clip, segments: ctx.segments, loudness: ctx.loudness, focus: plan.focus ?? ctx.focus, segmenter: ctx.segmenter })]))
    : await renderAll(ctx, plan, args, tools);
  writeReport(ctx, plan, rendered);
  console.log(`   素材: ${path.relative(root, cacheDir(ctx.state.id))}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  });
}
