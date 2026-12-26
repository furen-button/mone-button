// カテゴリまとめの汎用オープニング（parts/category-opening）を mp4 にする。
//
//   npm run opening -- --config scripts/create-video/config-<slug>.json --style buttons|flash|zapping
//     [--title 題字] [--sub まとめ] [--name 梢桃音] [--out output/opening/<slug>-<style>.mp4]
//
// できた mp4 をプリセットの endcaps.opening.video に書くと、createVideo が本編の頭に付ける。
// コマは選ばれたクリップから等間隔に取る（高画質のキャッシュがあるものを優先し、無ければ public/videos）。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { loadConfig, parseArgs, projectRoot, resolveProjectPath } from '../create-video/config.js';
import { clipSourcePathFor } from '../create-video/clip.js';
import { videosDir } from '../create-video/assets.js';
import { resolveFfmpeg } from '../create-video/ffmpeg.js';
import { collectClips } from '../create-video/select.js';
import { makeShooter, renderFrameSheets, resolveChrome, sheetKey } from '../lib/chrome-render.js';

// コマの抜き方（grabFrame）を変えたら上げる。描いた画像を使い回す鍵に入る。
const GRAB_VERSION = 3;
const FPS = 30;
const DURATION = 3.9;
const TITLE_AT = 1.5;
const OUT_AT = 3.5;
const SE = 'assets/create-video/se';
const DON = { file: `${SE}/和太鼓でドン.mp3`, at: TITLE_AT + 0.05, volume: 0.45 };
const SHINE = { file: `${SE}/チリン.mp3`, at: TITLE_AT + 0.4, volume: 0.18 };
const SWITCH = { file: `${SE}/シーン切り替え1.mp3`, at: OUT_AT - 0.1, volume: 0.2 };
export const SOUNDS = {
  buttons: [
    ...Array.from({ length: 12 }, (_, k) => ({ file: `${SE}/${k % 3 === 2 ? 'ピコッ' : 'パッ'}.mp3`, at: 0.1 + (k * (TITLE_AT - 0.35)) / 12, volume: 0.16 })),
    DON, SHINE, SWITCH],
  flash: [
    ...Array.from({ length: 8 }, (_, k) => ({ file: `${SE}/パッ.mp3`, at: (k * (TITLE_AT - 0.1)) / 8, volume: 0.2 })),
    { ...DON, file: `${SE}/和太鼓でドドン.mp3`, volume: 0.35 }, SHINE, SWITCH],
  zapping: [
    { file: `${SE}/マイクのホワイトノイズ.mp3`, at: 0.05, volume: 0.9, until: TITLE_AT + 0.2 },
    ...Array.from({ length: 6 }, (_, k) => ({ file: `${SE}/ピコッ.mp3`, at: 0.25 + (k * (TITLE_AT - 0.25)) / 6, volume: 0.16 })),
    DON, SHINE, SWITCH],
};

function grabFrame({ ffmpeg, source, at, out }) {
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', String(at), '-i', source, '-frames:v', '1',
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=rgb24,'
    // PNG に bt709 のガンマが書かれると Chrome が色を変換して暗くなるので、sRGB として書く。
    + 'setparams=color_primaries=bt709:color_trc=iec61966-2-1', out]);
}

// 選ばれたクリップを、配信が偏らないよう等間隔に count 件（キャッシュがあるものを優先）。
export function pickSources(clips, count, sourceOf, exists = fs.existsSync) {
  const cached = clips.filter((clip) => exists(sourceOf(clip)));
  const pool = cached.length >= count ? cached : clips;
  const n = Math.min(count, pool.length);
  return Array.from({ length: n }, (_, i) => pool[Math.floor(((i + 0.5) * pool.length) / n)]);
}

function audioArgs(sounds) {
  const ses = sounds.filter((se) => fs.existsSync(path.join(projectRoot, se.file)));
  const chains = ses.map((se, i) => {
    const cut = se.until ? `,atrim=0:${(se.until - se.at).toFixed(3)}` : '';
    return `[${i + 1}:a]aresample=44100,aformat=channel_layouts=stereo${cut},volume=${se.volume},adelay=${Math.round(se.at * 1000)}:all=1[s${i}]`;
  });
  const base = `anullsrc=r=44100:cl=stereo,atrim=0:${DURATION}[base]`;
  const mix = `[base]${ses.map((_, i) => `[s${i}]`).join('')}amix=inputs=${ses.length + 1}:duration=first:normalize=0,`
    + `volume=1.7,alimiter=limit=0.7:level=0,afade=t=out:st=${DURATION - 0.25}:d=0.25,atrim=0:${DURATION}[a]`;
  return { inputs: ses.flatMap((se) => ['-i', path.join(projectRoot, se.file)]), filter: [base, ...chains, mix].join(';') };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.config) throw new Error('--config <プリセット> を指定してください。');
  const style = opts.style || 'buttons';
  if (!SOUNDS[style]) throw new Error(`--style は ${Object.keys(SOUNDS).join(' / ')} のどれかにしてください: ${style}`);
  const config = loadConfig(['--config', opts.config]);
  const clips = collectClips(config);
  const slug = path.basename(opts.config, '.json').replace(/^config-/, '');
  const out = resolveProjectPath(opts.out || `output/opening/${slug}-${style}.mp4`);
  const { ffmpeg } = resolveFfmpeg();
  const sourceOf = (clip) => clipSourcePathFor(clip, config);
  const usable = (clip) => (fs.existsSync(sourceOf(clip)) ? sourceOf(clip) : path.join(videosDir, `${clip.base}.mp4`));

  const picked = pickSources(clips, 12, sourceOf);
  const text = { name: opts.name || '梢桃音', title: opts.title || config.select.categories?.[0] || '名場面', sub: opts.sub ?? 'まとめ' };
  const partFiles = ['parts/_canvas/util.js', 'parts/category-opening/draw.js'].map((p) => path.join(projectRoot, p));
  const partCode = partFiles.map((p) => fs.readFileSync(p, 'utf8'));
  const key = sheetKey(GRAB_VERSION, style, JSON.stringify(text), usable(clips[0]), ...picked.map(usable), ...partCode);
  const dir = path.join(projectRoot, 'cache/opening', `${slug}-${style}-${key}`);
  fs.mkdirSync(dir, { recursive: true });
  grabFrame({ ffmpeg, source: usable(clips[0]), at: 0, out: path.join(dir, 'first.png') });
  picked.forEach((clip, i) => grabFrame({ ffmpeg, source: usable(clip), at: Math.max(0.3, clip.duration * 0.45), out: path.join(dir, `img-${i}.png`) }));

  const chrome = resolveChrome();
  const { fileUrl } = makeShooter(chrome);
  const partOpts = { style, ...text, titleAt: TITLE_AT, outAt: OUT_AT, to: DURATION };
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:'Dela Gothic One';src:url('${fileUrl(path.join(projectRoot, 'assets/create-video/fonts/DelaGothicOne-Regular.ttf'))}')}
html,body{margin:0;background:transparent}canvas{position:absolute}</style><body>
${partCode.map((code) => `<script>${code}</script>`).join('\n')}
<script>
const load = (src) => new Promise((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ng; i.src = src; });
(async () => {
  await document.fonts.load("100px 'Dela Gothic One'", ${JSON.stringify(text.name + text.title + text.sub)} + 'CH');
  const opts = ${JSON.stringify(partOpts)};
  opts.images = await Promise.all(${JSON.stringify(picked.map((_, i) => `img-${i}.png`))}.map(load));
  opts.first = await load('first.png');
  const first = Number(new URLSearchParams(location.search).get('first') || 0);
  for (let k = 0; k < 16; k += 1) {
    const c = document.createElement('canvas');
    c.width = 1920; c.height = 1080;
    c.style.left = (k % 4) * 1920 + 'px'; c.style.top = Math.floor(k / 4) * 1080 + 'px';
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1920, 1080);
    Parts['category-opening'].draw(ctx, Math.min((first + k) / ${FPS}, ${DURATION}), opts, first + k);
    document.body.append(c);
  }
})();
</script>`;
  const frames = Math.round(DURATION * FPS);
  const { video } = await renderFrameSheets({ chrome, dir, html, frames, fps: FPS, concurrency: 3, opaque: true, label: 'オープニング', ffmpeg });
  const audio = audioArgs(SOUNDS[style]);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', video, ...audio.inputs, '-filter_complex', audio.filter, '-map', '0:v', '-map', '[a]',
    // 中間動画は RGB から bt601 の係数で作られ、印が無い。本編のクリップ（bt709）と色が揃うように変えて印を付ける。
    '-vf', 'scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv',
    '-frames:v', String(frames), '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out],
  { stdio: 'inherit' });
  console.log(`✅ ${path.relative(projectRoot, out)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(projectRoot, 'scripts/opening/index.js')) {
  main().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  });
}
