// 確認ページのデータと入れ物。見た目と操作は client.js（ブラウザ）が受け持つ。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectRoot } from '../create-video/config.js';
import { BIG_STYLES } from '../create-video/big-text.js';
import { FX_TYPES, SE_DIR, SUB_STYLES } from '../create-video/edits.js';
import { MOTION_EFFECTS, pickMotion } from '../create-video/motion.js';
import { SHAKE_STYLES } from '../create-video/shake.js';
import { clipSerifTiming } from '../create-video/clip.js';
import { formatDate } from '../create-video/ass.js';
import { previewPath } from './render.js';

const MOTION_LABELS = { spread: '字間が広がる', slant: 'せり上がる', zoom: 'ドンと縮む', wipe: '線が走る', glitch: '色ずれ', blocks: 'ブロック崩し', pop: '弾む', drop: '落ちてくる' };
const SHAKE_LABELS = { jitter: 'ガクガク', quake: '地震', horizontal: '左右に震え', impact: '衝撃', echo: '残像で荒ぶる', echoH: '残像が横に流れる' };

export const editTag = (edit) => crypto.createHash('sha256').update(JSON.stringify(edit ?? null)).digest('hex').slice(0, 16);
export const listSes = () => {
  const dir = path.join(projectRoot, SE_DIR);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /^[^:]+\.(mp3|wav|m4a|ogg)$/u.test(name)).sort() : [];
};

// 文字起こしの語と時刻（足したテロップの下書きと、タイムラインの目印に使う）。無ければ空。
function transcriptWords(ctx, clip) {
  try {
    const { segments } = JSON.parse(fs.readFileSync(path.join(ctx.cacheDir, 'transcript', `${clip.base}.json`), 'utf8'));
    return segments.flatMap((segment) => (segment.words ?? []).map((word) => [word.s, word.e, word.w.trim()]));
  } catch {
    return [];
  }
}

export function pageModel(ctx) {
  const motion = ctx.config.telops.serif.motion;
  return {
    preset: ctx.preset,
    editsFile: ctx.config.edits,
    clips: ctx.clips.map((clip) => {
      const edit = ctx.edits[clip.base] ?? {};
      const timing = clipSerifTiming(clip, ctx.config);
      const duration = clip.endTime - clip.startTime;
      const cues = timing.applied ? timing.cues : [{ text: clip.data.serif ?? '', start: edit.serifAt?.start ?? 0, end: edit.serifAt?.end ?? duration }];
      const preview = previewPath(ctx, clip);
      return {
        base: clip.base, date: formatDate(clip.meta?.uploadDate), title: clip.meta?.title ?? '', duration, edit, tag: editTag(ctx.edits[clip.base]),
        cues: cues.map((cue) => ({ text: cue.text, start: cue.start, end: cue.end, auto: pickMotion(cue.text, motion) })),
        words: transcriptWords(ctx, clip),
        preview: fs.existsSync(preview) ? path.basename(preview) : null,
      };
    }),
    motions: Object.fromEntries(MOTION_EFFECTS.map((name) => [name, MOTION_LABELS[name] ?? name])),
    shakes: Object.fromEntries(Object.keys(SHAKE_STYLES).map((name) => [name, SHAKE_LABELS[name] ?? name])),
    bigs: Object.fromEntries(Object.entries(BIG_STYLES).map(([key, { label, about }]) => [key, { label, about }])),
    fxTypes: FX_TYPES,
    subStyles: Object.fromEntries(Object.entries(SUB_STYLES).map(([key, value]) => [key, value.label])),
    ses: listSes(),
  };
}

export function buildPage(model) {
  const data = JSON.stringify(model).replace(/</gu, '\\u003c').replace(/\u2028/gu, '\\u2028').replace(/\u2029/gu, '\\u2029');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>編集の確認: ${model.preset.replace(/[<&]/gu, '')}</title></head><body>
<script>window.MODEL = ${data};</script><script src="/__cv/edits/client.js"></script></body></html>`;
}
