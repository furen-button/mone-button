#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';
import { createApiClient, login } from './auth.js';
import { loadPlan } from './plan.js';
import { uploadPlan } from './api.js';
import { runSourcePlaylists } from './playlist.js';

export const STUDIO_CHECKLIST = `Studio で手作業すること:
1. 公開前の最終確認: 二次創作ガイドライン、コラボ相手の条件、出典と非公式表記
2. コメントのピン留め
3. 終了画面の要素
4. 公開に切り替える`;

export const STUDIO_CHECKLIST_SCHEDULED = `Studio で手作業すること（公開予約の時刻になると自動で公開されるので、それまでに）:
1. 公開前の最終確認: 二次創作ガイドライン、コラボ相手の条件、出典と非公式表記
2. コメントのピン留め
3. 終了画面の要素`;

// 公開予約の開始日時は日付のずれを防ぐため、タイムゾーン（Z または +09:00 など）付きだけを受ける。
const ZONED_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/u;

export function parseOptions(args) {
  const { values } = parseArgs({ args, options: {
    login: { type: 'boolean' }, video: { type: 'string', multiple: true },
    'dry-run': { type: 'boolean' }, title: { type: 'string' },
    'no-thumbnail': { type: 'boolean' }, 'no-comment': { type: 'boolean' }, 'no-captions': { type: 'boolean' }, 'retry-video': { type: 'boolean' },
    'allow-qc-error': { type: 'boolean' },
    'source-playlist': { type: 'boolean' }, 'playlist-sync': { type: 'boolean' },
    'playlist-privacy': { type: 'string' }, 'playlist-title': { type: 'string' },
    privacy: { type: 'string' },
    'publish-start': { type: 'string' }, 'publish-interval-hours': { type: 'string' },
  } });
  const publishStart = values['publish-start'];
  if (publishStart !== undefined && (!ZONED_DATETIME.test(publishStart) || Number.isNaN(Date.parse(publishStart)))) {
    throw new Error('--publish-start はタイムゾーン付きの日時（例 2026-11-22T18:00+09:00）で指定してください。');
  }
  const intervalText = values['publish-interval-hours'];
  const publishIntervalHours = intervalText === undefined ? 24 : Number(intervalText);
  if (!(publishIntervalHours > 0)) {
    throw new Error('--publish-interval-hours は正の数で指定してください。');
  }
  if (intervalText !== undefined && publishStart === undefined) {
    throw new Error('--publish-interval-hours は --publish-start と一緒に指定してください。');
  }
  if (publishStart !== undefined && values['source-playlist']) {
    throw new Error('--publish-start は --source-playlist と一緒に指定できません。');
  }
  // 公開にするのは人が Studio で行う。ここで選べるのは非公開（既定）と限定公開だけ。
  if (values.privacy !== undefined && !['private', 'unlisted'].includes(values.privacy)) {
    throw new Error('--privacy は private / unlisted を指定してください。');
  }
  if (values.privacy !== undefined && values['source-playlist']) {
    throw new Error('--privacy は動画用です。再生リストは --playlist-privacy を使ってください。');
  }
  if (values.privacy === 'unlisted' && publishStart !== undefined) {
    throw new Error('公開予約（--publish-start）は非公開のときだけ使えます。');
  }
  if (values.login && Object.keys(values).some((key) => key !== 'login')) {
    throw new Error('--login は単独で指定してください。');
  }
  if (!values.login && !values.video?.length) {
    throw new Error('--video <mp4> または --login を指定してください。');
  }
  if (values['playlist-privacy'] !== undefined && !['unlisted', 'public', 'private'].includes(values['playlist-privacy'])) {
    throw new Error('--playlist-privacy は unlisted / public / private を指定してください。');
  }
  if (!values['source-playlist'] && (values['playlist-privacy'] !== undefined || values['playlist-title'] !== undefined)) {
    throw new Error('--playlist-privacy / --playlist-title は --source-playlist と一緒に指定してください。');
  }
  if (values['playlist-sync'] && !values['source-playlist']) {
    throw new Error('--playlist-sync は --source-playlist と一緒に指定してください。');
  }
  return { login: values.login, videos: values.video || [], dryRun: values['dry-run'], title: values.title,
    sourcePlaylist: values['source-playlist'], playlistPrivacy: values['playlist-privacy'] ?? 'unlisted',
    playlistTitle: values['playlist-title'], playlistSync: values['playlist-sync'],
    noThumbnail: values['no-thumbnail'], noComment: values['no-comment'], noCaptions: values['no-captions'], retryVideo: values['retry-video'],
    allowQcError: values['allow-qc-error'], privacy: values.privacy ?? 'private', publishStart, publishIntervalHours };
}

// --video の順に、開始日時から間隔ずつずらした公開予約の日時（UTC の RFC 3339）を割り当てる。
// 途中で止まって同じ一覧で再実行しても、各動画の日時は変わらない。
export function publishSchedule(count, start, intervalHours) {
  const base = Date.parse(start);
  return Array.from({ length: count }, (_, i) => new Date(base + i * intervalHours * 3600 * 1000).toISOString().replace('.000Z', 'Z'));
}

// 表示用。日本時間で読めるようにする。
export function formatJst(iso) {
  return new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' JST';
}

export function expandVideos(patterns, root) {
  const files = [];
  for (const pattern of patterns) {
    const matches = /[*?[\]{}]/u.test(pattern) ? fs.globSync(pattern, { cwd: root }).sort() : [pattern];
    if (matches.length === 0) {
      throw new Error(`動画が見つかりません: ${pattern}`);
    }
    files.push(...matches.map((file) => path.resolve(root, file)));
  }
  return [...new Set(files)];
}

export async function main(args = process.argv.slice(2), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  { loadEnvironment = loadEnv, clientForEnv = createApiClient } = {}) {
  const options = parseOptions(args);
  if (options.login) {
    await login({ root, env: loadEnvironment(root) });
    return;
  }
  const videos = expandVideos(options.videos, root);
  if (options.sourcePlaylist) {
    await runSourcePlaylists(videos, { root, options, loadEnvironment, clientForEnv });
    return;
  }
  const schedule = options.publishStart ? publishSchedule(videos.length, options.publishStart, options.publishIntervalHours) : null;
  const planOptions = (i) => ({ projectRoot: root, ...options, publishAt: schedule?.[i] });
  const checklist = schedule ? STUDIO_CHECKLIST_SCHEDULED : STUDIO_CHECKLIST;
  // 全候補を通信前に検査する。後ろの候補に error があっても先に送らない。
  const plans = [];
  let invalid = false;
  for (const [i, videoPath] of videos.entries()) {
    try {
      const plan = await loadPlan(videoPath, planOptions(i));
      plans.push({ plan, index: i });
      console.log(`動画: ${path.relative(root, videoPath)}${schedule ? `（公開予約 ${formatJst(schedule[i])}）` : ''}`);
      for (const warning of plan.warnings) {
        console.warn(`警告: ${warning}`);
      }
      for (const error of plan.errors) {
        console.error(`エラー: ${error}`);
      }
      invalid ||= plan.errors.length > 0;
      console.log(JSON.stringify({ ...plan.requestBody,
        thumbnail: plan.thumbnail ? path.relative(root, plan.thumbnail.path) : null,
        comments: plan.comments, captions: plan.captions.map((c) => `${c.lang}: ${path.relative(root, c.path)}`),
        resume: plan.record?.steps || null }, null, 2));
    } catch (error) {
      invalid = true;
      console.error(`エラー: ${path.relative(root, videoPath)}: ${error.message}`);
    }
  }
  if (invalid) {
    throw new Error('事前検査で error があるため、何も送信しません。');
  }
  if (options.dryRun) {
    console.log('dry-run: 送信していません。');
    console.log(checklist);
    return;
  }
  const env = loadEnvironment(root);
  const client = clientForEnv(env);
  for (const { plan, index } of plans) {
    // 先行動画の処理中に変更された入力や記録をそのまま使わない。
    const current = await loadPlan(plan.videoPath, planOptions(index));
    const result = await uploadPlan(current, { client, channelId: env.YOUTUBE_CHANNEL_ID, ...options });
    const scheduled = result.publishAt ? `（公開予約 ${formatJst(result.publishAt)}）` : '';
    console.log(`${result.privacyStatus === 'unlisted' ? '限定公開' : '非公開'}でアップロードしました${scheduled}: ${result.url}`);
  }
  console.log(checklist);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
