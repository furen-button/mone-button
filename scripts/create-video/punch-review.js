import fs from 'node:fs';
import path from 'node:path';
import { formatDate, stripEmoji } from './ass.js';
import { DEFAULTS, deepMerge, projectRoot } from './config.js';
import { clipSourcePathFor } from './clip.js';
import { probeDuration, resolveFfmpeg } from './ffmpeg.js';
import { punchCacheKey, punchEvents } from './punch-fx.js';
import { collectClips } from './select.js';
import { partOutputPath, splitClips } from './split.js';
import { planTransitions, transitionHalf } from './transition.js';
import { manifestPathFor } from './qc/manifest.js';
import { clipBase, presetFileName } from '../dev-server/lib/guards.js';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readPunchPreset(preset, root = projectRoot) {
  if (!presetFileName(preset, { allowDefault: false })) {
    throw Object.assign(new Error('プリセット名は config-*.json で指定してください。'), { status: 400 });
  }
  const file = path.join(root, 'scripts/create-video', preset);
  const raw = readJson(file);
  if (raw?.effects?.punchFx?.enabled !== true) {
    throw Object.assign(new Error('オチの演出が有効なプリセットがありません。'), { status: 404 });
  }
  const config = deepMerge(DEFAULTS, raw);
  // collectClips の選択と並び順をそのまま使う。一時リポジトリでも同じ処理で検証できる。
  config.select.dataDir = path.resolve(root, config.select.dataDir || 'public/data');
  return { file, raw, config, clips: collectClips(config), preset, root };
}

export function listPunchPresets(root = projectRoot) {
  return fs.readdirSync(path.join(root, 'scripts/create-video'))
    .filter((name) => presetFileName(name, { allowDefault: false }))
    .filter((name) => readJson(path.join(root, 'scripts/create-video', name))?.effects?.punchFx?.enabled === true)
    .sort();
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

// resolveClipSource と同じ優先順位。確認用は DL せず、キャッシュ欠落時だけ public/videos へ戻す。
export function punchReviewSource(ctx, base) {
  const clip = ctx.clips.find((item) => item.base === base);
  if (!clip || !clipBase(base)) {
    return null;
  }
  const existing = path.join(ctx.root, 'public/videos', `${base}.mp4`);
  const preferred = clipSourcePathFor(clip, ctx.config, {
    cacheDir: path.join(ctx.root, 'cache/createVideo'), existingDir: path.join(ctx.root, 'public/videos'),
  });
  return [preferred, existing]
    .find((file) => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}

export function createDurationReader() {
  const cache = new Map();
  let tools;
  return (file) => {
    const stat = fs.statSync(file);
    const key = `${file}:${stat.mtimeMs}:${stat.size}`;
    if (!cache.has(key)) {
      tools ??= resolveFfmpeg();
      cache.set(key, probeDuration(tools.ffprobe, file));
    }
    return cache.get(key);
  };
}

export function readPunchEstimate(ctx, clip, sourceMp4, duration) {
  if (!sourceMp4) {
    return null;
  }
  const cached = readJson(path.join(ctx.root, 'cache/createVideo/punch', `${clip.base}.json`));
  if (cached?.key !== punchCacheKey({ clip, sourceMp4, duration })
      || !Number.isFinite(cached.punch) || !Number.isFinite(cached.punchEnd)) {
    return null;
  }
  return cached;
}

function outputPath(ctx) {
  const { config, clips, root } = ctx;
  if (config.output.name) {
    return path.resolve(root, config.output.name);
  }
  const date = formatDate(clips[0].meta?.uploadDate) || 'unknown-date';
  const suffix = config.select.mode === 'videoId' ? `${config.select.videoId}-combined`
    : config.select.mode === 'category'
      ? `category-${config.select.categories.join('-').replace(/[/:]/gu, '_')}-matome` : 'files-matome';
  return path.resolve(root, config.output.dir, stripEmoji(`${date}-${suffix}.mp4`));
}

export function effectivePunch(row, setting, override = row.override) {
  if (!row.estimate && override?.punch === undefined) {
    return null;
  }
  return punchEvents({
    setting, override: override || {}, duration: row.duration, transition: row.transition,
    timing: row.estimate || { punch: override.punch, punchEnd: row.duration, method: 'unestimated' },
    size: { width: 1080, height: 1920 },
  });
}

// 保存後の値を完成動画の記録と比較する。未保存の編集はこの印には含めない。
export function punchPartNeedsRebuild(rows, manifest, setting) {
  if (!Array.isArray(manifest?.segments)) {
    return true;
  }
  const segments = manifest.segments.filter((segment) => segment.kind === 'clip');
  return segments.length !== rows.length || rows.some((row, index) => {
    const segment = segments[index];
    const event = effectivePunch(row, setting);
    if (segment?.base !== row.base) {
      return true;
    }
    if (!event) {
      return row.override?.off ? Boolean(segment.punchFx) : true;
    }
    return !Number.isFinite(segment.punchFx?.punch) || !Number.isFinite(segment.punchFx?.punchEnd)
      || Math.abs(segment.punchFx.punch - event.punch) > 0.000001
      || Math.abs(segment.punchFx.punchEnd - event.punchEnd) > 0.000001;
  });
}

export function buildPunchReview(ctx, durationOf = createDurationReader()) {
  const setting = ctx.config.effects.punchFx;
  const out = outputPath(ctx);
  const parts = splitClips(ctx.clips, ctx.config.output.split).map((clips, index) => {
    const transitions = planTransitions(clips, ctx.config);
    const rows = clips.map((clip, i) => {
      const source = punchReviewSource(ctx, clip.base);
      const duration = source ? durationOf(source) : clip.duration || clip.endTime - clip.startTime;
      const half = transitionHalf(ctx.config, duration);
      return {
        base: clip.base, serif: clip.data.serif || '', duration, hasSource: Boolean(source),
        estimate: readPunchEstimate(ctx, clip, source, duration),
        override: ctx.raw.effects.punchFx.overrides?.[clip.base] ?? null,
        transition: {
          in: transitions[i].in ? { end: half } : null,
          out: transitions[i].out ? { start: duration - half } : null,
        },
      };
    });
    const video = ctx.config.output.split ? partOutputPath(out, index + 1) : out;
    const exists = fs.existsSync(video);
    return {
      number: index + 1, rows,
      duration: clips.reduce((sum, clip) => sum + clip.endTime - clip.startTime, 0),
      output: path.relative(ctx.root, video),
      generatedAt: exists ? fs.statSync(video).mtime.toISOString() : null,
      rebuild: !exists || punchPartNeedsRebuild(rows, readJson(manifestPathFor(video)), setting),
    };
  });
  return { preset: ctx.preset, setting, fps: ctx.config.output.fps, split: Boolean(ctx.config.output.split), parts };
}

export function savePunchOverrides(ctx, body, durationOf = createDurationReader()) {
  const errors = [];
  if (!object(body) || Object.keys(body).some((key) => key !== 'overrides') || !object(body.overrides)) {
    return { ok: false, errors: ['overrides オブジェクトが必要です。'] };
  }
  const byBase = new Map(ctx.clips.map((clip) => [clip.base, clip]));
  for (const [base, value] of Object.entries(body.overrides)) {
    if (!clipBase(base) || ['__proto__', 'constructor', 'prototype'].includes(base) || !byBase.has(base)) {
      errors.push(`選択にないクリップです: ${base}`);
      continue;
    }
    if (value === null) {
      continue;
    }
    if (!object(value) || Object.keys(value).some((key) => !['punch', 'punchEnd'].includes(key))) {
      errors.push(`${base}: punch と任意の punchEnd を指定してください。`);
      continue;
    }
    const source = punchReviewSource(ctx, base);
    if (!source) {
      errors.push(`${base}: ソース動画がないため尺を検証できません。`);
      continue;
    }
    const duration = durationOf(source);
    if (!Number.isFinite(value.punch) || value.punch < 0 || value.punch >= duration) {
      errors.push(`${base}: punch は 0 以上・動画の尺 ${duration} 秒未満の有限数にしてください。`);
    }
    if (value.punchEnd !== undefined && (!Number.isFinite(value.punchEnd) || value.punchEnd < value.punch)) {
      errors.push(`${base}: punchEnd は punch 以上の有限数にしてください。`);
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  const overrides = { ...ctx.raw.effects.punchFx.overrides };
  const changed = new Set();
  for (const [base, value] of Object.entries(body.overrides)) {
    if (value === null) {
      if (Object.hasOwn(overrides, base)) {
        delete overrides[base];
        changed.add(base);
      }
    } else {
      const next = { ...overrides[base], ...value };
      if (value.punchEnd === undefined) {
        delete next.punchEnd;
      }
      if (JSON.stringify(overrides[base]) !== JSON.stringify(next)) {
        overrides[base] = next;
        changed.add(base);
      }
    }
  }
  if (changed.size > 0) {
    if (Object.keys(overrides).length > 0) {
      ctx.raw.effects.punchFx.overrides = overrides;
    } else {
      delete ctx.raw.effects.punchFx.overrides;
    }
    // 検証から置換まで同期で行い、同じサーバ内の別の保存を途中へ挟まない。
    const temporary = `${ctx.file}.punch-review.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(ctx.raw, null, 2)}\n`);
      fs.renameSync(temporary, ctx.file);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  const parts = splitClips(ctx.clips, ctx.config.output.split)
    .flatMap((clips, index) => clips.some((clip) => changed.has(clip.base)) ? [index + 1] : []);
  return { ok: true, applied: changed.size, parts };
}
