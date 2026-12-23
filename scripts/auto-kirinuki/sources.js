// 配信 1 本の素材をそろえる: 入力（手元の mp4 / URL / videoId）の解決、配信情報とチャット（yt-dlp）、
// 声の大きさ（ebur128）、文字起こし（Whisper）、立ち絵の顔の位置（createVideo の顔検出）。
// どれも cache/auto-kirinuki/<id>/ に置き、あれば使い回す。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { ensureCascade, hasCv2 } from '../create-video/effects.js';
import { probeDuration, readMetadataSeries, scanAudio } from '../yarare/scan.js';
import { readJson, root, writeJson } from '../yarare/project.js';
import { parseLiveChatJsonl } from './highlights.js';
import { cleanSegments, json3ToWhisper } from './edit.js';

export const CACHE_ROOT = path.join(root, 'cache/auto-kirinuki');
export const OUTPUT_ROOT = path.join(root, 'output/auto-kirinuki');
const ID_RE = /^[\w-]{11}$/;
const WHISPER_PROMPT = '以下は、日本語の配信の書き起こしです。';

/** "https://www.youtube.com/watch?v=xxx" / "https://youtu.be/xxx" / "xxx" / ファイル名の "[xxx]" から videoId を取る。 */
export function videoIdFrom(text) {
  const s = String(text ?? '');
  const patterns = [/[?&]v=([\w-]{11})/, /youtu\.be\/([\w-]{11})/, /\/(?:live|shorts)\/([\w-]{11})/, /\[([\w-]{11})\]/];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      return m[1];
    }
  }
  return ID_RE.test(s) ? s : null;
}

export const cacheDir = (id) => path.join(CACHE_ROOT, id);
export const outputDir = (id) => path.join(OUTPUT_ROOT, id);

/** リポジトリ直下と cache/ に、ファイル名に [videoId] か videoId を含む動画があれば返す。 */
function findLocalVideo(videoId) {
  for (const dir of [root, path.join(root, 'cache'), cacheDir(videoId)]) {
    if (!fs.existsSync(dir)) {
      continue;
    }
    const hit = fs.readdirSync(dir).find((name) => /\.(mp4|mkv|webm)$/i.test(name) && name.includes(videoId) && !name.endsWith('.part'));
    if (hit) {
      return path.join(dir, hit);
    }
  }
  return null;
}

/**
 * 入力を { id, videoId, source, offset } にする。前に解決した id は source.json から読む。
 *   - 手元のファイル: videoId は --video-id かファイル名の [xxx]。無ければチャット・YouTube の情報なしで進める
 *   - URL / videoId: 手元に同じ videoId の動画があればそれを、無ければ yt-dlp で cache/auto-kirinuki/<id>/source.mp4 に取る
 * transcript（whisper / youtube）は source.json に残し、次からも同じ文字起こしを使う。
 */
export function resolveInput({ input, id, videoId: givenId, offset, hd, transcript }) {
  if (!input && id) {
    const file = path.join(cacheDir(id), 'source.json');
    if (!fs.existsSync(file)) {
      throw new Error(`${id} の素材がありません。先に --input で動画を渡してください`);
    }
    const state = readJson(file);
    if (transcript && transcript !== (state.transcript ?? 'youtube')) {
      state.transcript = transcript;
      writeJson(file, state);
    }
    return state;
  }
  if (!input) {
    throw new Error('--input <動画ファイル | YouTube の URL | videoId> を指定してください');
  }
  const asFile = path.resolve(process.cwd(), input);
  let source;
  let videoId = givenId ?? null;
  if (fs.existsSync(asFile) && fs.statSync(asFile).isFile()) {
    source = asFile;
    videoId ??= videoIdFrom(path.basename(asFile));
  } else {
    videoId ??= videoIdFrom(input);
    if (!videoId) {
      throw new Error(`入力が読めません（ファイルが無く、YouTube の URL / videoId でもない）: ${input}`);
    }
    source = findLocalVideo(videoId) ?? downloadVideo(videoId, hd);
  }
  const resolvedId = videoId ?? `local-${createHash('sha1').update(path.basename(source)).digest('hex').slice(0, 8)}`;
  const state = { id: resolvedId, videoId, source: path.relative(root, source).startsWith('..') ? source : path.relative(root, source), offset: offset ?? 0 };
  const file = path.join(cacheDir(resolvedId), 'source.json');
  const prev = fs.existsSync(file) ? readJson(file) : {};
  const merged = { ...prev, ...state, offset: offset ?? prev.offset ?? 0, transcript: transcript ?? prev.transcript ?? 'youtube' };
  writeJson(file, merged);
  return merged;
}

export const sourcePath = (state) => (path.isAbsolute(state.source) ? state.source : path.join(root, state.source));

function downloadVideo(videoId, hd) {
  const dir = cacheDir(videoId);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'source.mp4');
  const height = hd ? 1080 : 720;
  console.log(`⬇️  ${videoId} を ${height}p で取得します（cache/auto-kirinuki/${videoId}/source.mp4）`);
  const result = spawnSync('yt-dlp', [
    '-f', `bv*[height<=${height}][ext=mp4]+ba[ext=m4a]/b[height<=${height}]`, '--merge-output-format', 'mp4',
    '-o', out, `https://www.youtube.com/watch?v=${videoId}`,
  ], { stdio: 'inherit' });
  if (result.status !== 0 || !fs.existsSync(out)) {
    throw new Error(`yt-dlp で ${videoId} を取得できませんでした`);
  }
  return out;
}

/** 配信情報（題名・日付・長さ）とチャット。yt-dlp の info.json と live_chat.json を cache に残す。 */
export function fetchInfoAndChat(state, { chat = true, chatFile = null } = {}) {
  const dir = cacheDir(state.id);
  fs.mkdirSync(dir, { recursive: true });
  const infoFile = path.join(dir, 'yt.info.json');
  const chatOut = path.join(dir, 'yt.live_chat.json');
  if (chatFile) {
    fs.copyFileSync(path.resolve(process.cwd(), chatFile), chatOut);
  }
  if (state.videoId && (!fs.existsSync(infoFile) || (chat && !fs.existsSync(chatOut)))) {
    console.log('💬 配信情報とチャットのリプレイを取得します（yt-dlp）');
    const args = ['--skip-download', '--write-info-json', '--no-progress', '-o', path.join(dir, 'yt')];
    if (chat) {
      args.push('--write-subs', '--sub-langs', 'live_chat');
    }
    const result = spawnSync('yt-dlp', [...args, `https://www.youtube.com/watch?v=${state.videoId}`], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (result.status !== 0) {
      console.warn('⚠️ yt-dlp で配信情報・チャットを取れませんでした（無しで進めます）');
    }
  }
  const info = fs.existsSync(infoFile) ? readJson(infoFile) : {};
  let messages = [];
  if (chat && fs.existsSync(chatOut)) {
    messages = parseLiveChatJsonl(fs.readFileSync(chatOut, 'utf8'));
  } else if (chat && state.videoId) {
    console.warn('⚠️ チャットのリプレイがありません（チャットを切った配信・メン限など）。声の大きさだけで探します');
  }
  const date = String(info.upload_date ?? '');
  return {
    info: {
      title: info.title ?? path.basename(state.source).replace(/\.[^.]+$/, ''),
      uploadDate: /^\d{8}$/.test(date) ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : null,
      duration: info.duration ?? null,
      channel: info.channel ?? null,
      url: state.videoId ? `https://www.youtube.com/watch?v=${state.videoId}` : null,
    },
    messages: messages.map((m) => ({ ...m, t: Math.round(m.t * 1000) / 1000 })),
  };
}

/** 声の大きさ（ebur128 の momentary、10Hz）。配信の秒にして返す。 */
export async function loudnessSeries(state, tools, durationSec) {
  const dir = cacheDir(state.id);
  await scanAudio({ ffmpeg: tools.ffmpeg, input: sourcePath(state), dir, durationSec, label: '🔊 声の大きさ' });
  const series = readMetadataSeries(path.join(dir, 'loudness.txt'), 'lavfi.r128.M');
  const t = Float64Array.from(series.t, (x) => x + state.offset);
  return { t, v: series.v };
}

/**
 * 全編の文字起こし。既定（state.transcript が youtube か未設定）は YouTube の自動字幕（数秒で取れる）。
 * whisper のとき・videoId が無いとき・字幕が無いときは Whisper（openai-whisper の CLI、既定 turbo）で文字起こしする。語の時刻（--word_timestamps）を取り、
 * 長い配信で前の文に引きずられて同じ語が続くのを避けるため --condition_on_previous_text False にする。
 * 結果は cache/auto-kirinuki/<id>/transcript.json。配信の秒の segments を返す。
 */
export function transcribe(state, tools) {
  const dir = cacheDir(state.id);
  if ((state.transcript ?? 'youtube') === 'youtube' && state.videoId) {
    const segments = youtubeCaptions(state);
    if (segments) {
      state.transcriptUsed = 'youtube';
      return segments;
    }
    console.warn('⚠️ YouTube の自動字幕が取れないので Whisper で文字起こしします');
  }
  const out = path.join(dir, 'transcript.json');
  const raw = path.join(dir, 'audio16k.json');
  const wav = path.join(dir, 'audio16k.wav');
  if (!fs.existsSync(out) && fs.existsSync(raw)) {
    fs.renameSync(raw, out);
  }
  if (!fs.existsSync(out)) {
    const model = process.env.WHISPER_MODEL || 'turbo';
    const whisper = process.env.WHISPER_BIN || 'whisper';
    if (spawnSync(whisper, ['--help'], { stdio: 'ignore' }).status !== 0) {
      throw new Error('文字起こしに openai-whisper の whisper コマンドが要ります（uv tool install openai-whisper。WHISPER_BIN で場所を指定できます）');
    }
    console.log(`📝 文字起こし（Whisper ${model}。長い配信は数十分かかります）`);
    execFileSync(tools.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', sourcePath(state), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    const result = spawnSync(whisper, [
      wav, '--model', model, '--language', 'ja', '--task', 'transcribe',
      '--word_timestamps', 'True', '--condition_on_previous_text', 'False', '--hallucination_silence_threshold', '2',
      '--initial_prompt', WHISPER_PROMPT, '--output_format', 'json', '--output_dir', dir, '--verbose', 'False',
    ], { stdio: 'inherit' });
    if (result.status !== 0 || !fs.existsSync(raw)) {
      throw new Error('Whisper の文字起こしに失敗しました');
    }
    fs.renameSync(raw, out);
  }
  if (fs.existsSync(wav)) {
    fs.rmSync(wav);
  }
  state.transcriptUsed = 'whisper';
  return cleanSegments(readJson(out), state.offset);
}

/**
 * YouTube の自動字幕（日本語）を yt-dlp で取り、配信の秒の segments にする。字幕が無ければ null。
 * 取った json3 は cache/auto-kirinuki/<id>/yt.<lang>.json3、変換したものは transcript.youtube.json に残す。
 */
export function youtubeCaptions(state) {
  if (!state.videoId) {
    return null;
  }
  const dir = cacheDir(state.id);
  const out = path.join(dir, 'transcript.youtube.json');
  const find = () => ['ja-orig', 'ja'].map((lang) => path.join(dir, `yt.${lang}.json3`)).find((file) => fs.existsSync(file));
  if (!fs.existsSync(out)) {
    if (!find()) {
      console.log('📝 YouTube の自動字幕を取得します（yt-dlp）');
      spawnSync('yt-dlp', [
        '--skip-download', '--write-auto-subs', '--sub-langs', 'ja-orig,ja', '--sub-format', 'json3', '--no-progress',
        '-o', path.join(dir, 'yt'), `https://www.youtube.com/watch?v=${state.videoId}`,
      ], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
    const file = find();
    if (!file) {
      return null;
    }
    writeJson(out, json3ToWhisper(readJson(file)));
  }
  // YouTube の字幕は配信の秒なので offset は足さない。手元の動画の外の行は使わない。
  return cleanSegments(readJson(out), 0);
}

/**
 * 立ち絵の顔の中心（元映像の幅・高さ比）。配信の 10〜90% から 8 枚取って中央値。見つからなければ null。
 * 検出器は createVideo と同じ detect_anime_face.py（lbpcascade_animeface）。長い配信でも速いよう、
 * コマは -ss を -i の前に置いて取る（createVideo の抜き方は先頭からデコードするので 5 時間の配信で 1 枚数分かかった）。
 */
export async function detectFocus(state, tools, durationSec) {
  const dir = cacheDir(state.id);
  const file = path.join(dir, 'focus.json');
  if (fs.existsSync(file)) {
    return readJson(file).focus;
  }
  const probe = JSON.parse(execFileSync(tools.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', sourcePath(state)], { encoding: 'utf8' }));
  const size = { width: probe.streams[0].width, height: probe.streams[0].height };
  const times = Array.from({ length: 8 }, (_, i) => Math.round(durationSec * (0.1 + (0.8 * i) / 7)));
  const rects = await faceRects({ tools, source: sourcePath(state), times, dir });
  let focus = null;
  if (rects.length > 0) {
    const mid = (values) => values.sort((a, b) => a - b)[values.length >> 1];
    focus = {
      x: Math.round((mid(rects.map((r) => r.x + r.w / 2)) / size.width) * 1000) / 1000,
      y: Math.round((mid(rects.map((r) => r.y + r.h / 2)) / size.height) * 1000) / 1000,
      faceHeight: Math.round((mid(rects.map((r) => r.h)) / size.height) * 1000) / 1000,
      frames: rects.length,
    };
  }
  writeJson(file, { focus, size, times });
  return focus;
}

async function faceRects({ tools, source, times, dir }) {
  const python = 'python3';
  if (!hasCv2(python)) {
    console.warn('⚠️ opencv-python-headless<5 が無いので顔の位置を探しません（寄りなし）');
    return [];
  }
  const cascade = await ensureCascade(null);
  if (!cascade) {
    return [];
  }
  const framesDir = path.join(dir, 'focus-frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const frames = times.map((t) => {
    const out = path.join(framesDir, `${t}.png`);
    if (!fs.existsSync(out)) {
      execFileSync(tools.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-ss', String(t), '-i', source, '-frames:v', '1', '-vf', 'setsar=1', out]);
    }
    return out;
  }).filter((f) => fs.existsSync(f));
  const script = path.join(root, 'scripts/create-video/detect_anime_face.py');
  const detections = JSON.parse(execFileSync(python, [script, '--cascade', cascade, ...frames], { encoding: 'utf8' }));
  return detections
    .map((d) => (d.faces ?? []).sort((a, b) => b.w * b.h - a.w * a.h)[0])
    .filter(Boolean);
}

export function sourceDuration(state, tools) {
  return probeDuration(tools.ffprobe, sourcePath(state));
}
