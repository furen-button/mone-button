// エンドカード: 配信の場面をぼかして流し、白い雲の枠で囲む。左上と右下に一言だけ置き、真ん中は YouTube の終了画面のために空ける。
//   project.ending = { text: "Thank you|チャンネル登録はこちら", sec, scene: { kana, at }, frame, jingle, credits? }
// 見た目と音は、制作リポジトリの studio の「エンドカード」に合わせてある。
import { H, W } from './cards.js';

export const ENDING_SEC = 10;
const MAIN = '&H00A25FFF'; // #FF5FA2
const WHITE = '&H00FFFFFF';
const FONT = 'LightNovelPopV2 V2';

const assTime = (sec) => {
  const cs = Math.round(sec * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

// 一言は、白いにじみ → 桃色の縁 → 白い字の 3 枚を重ねる。弾んで出る。
export function endingAss(text, sec) {
  const [head, foot = ''] = text.split('|');
  const pop = '\\fscx60\\fscy60\\t(0,140,\\fscx105\\fscy105)\\t(140,220,\\fscx100\\fscy100)';
  const rows = [[head, 170, 118, 92, 7, 0.25], [foot, 92, 1802, 984, 3, 0.45]].filter(([line]) => line);
  const events = rows.flatMap(([line, size, x, y, align, at]) => [[17, WHITE, 4], [9.5, MAIN, 0.6], [0, WHITE, 0]].map(([bord, color, blur], i) => (
    `Dialogue: ${i},${assTime(at)},${assTime(sec)},Card,,0,0,0,,{\\an${align}\\pos(${x},${y})\\fs${size}\\bord${bord}\\blur${blur}\\1c${color}&\\3c${color}&${pop}}${line.replace(/[{}\\]/gu, '')}`)));
  return ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'ScaledBorderAndShadow: yes', 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Card,${FONT},100,${WHITE},${WHITE},${WHITE},${WHITE},0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...events, ''].join('\n');
}

// 入力は 0 = 場面、1 = 枠（白と緑だけ。赤の濃さがそのまま不透明度になる）、2 = 曲（gainDb で -20 LUFS にそろえる）
export function endingGraph({ sec, fps, ar, assPath, fontsDir, gainDb = null }) {
  const len = sec.toFixed(3);
  return [
    `[0:v]fps=${fps},tpad=stop=-1:stop_mode=clone,trim=0:${len},setpts=PTS-STARTPTS,scale=${W}:${H},setsar=1,gblur=sigma=26:steps=3,eq=brightness=0.03:saturation=1.15[bg]`,
    `[1:v]fps=${fps},trim=0:${len},setpts=PTS-STARTPTS,scale=${W}:${H},format=gbrp,extractplanes=r[mask]`,
    `color=white:s=${W}x${H}:r=${fps}:d=${len}[white]`,
    '[white][mask]alphamerge[rim]',
    `[bg][rim]overlay=format=auto:shortest=1,subtitles='${assPath}':fontsdir='${fontsDir}',setsar=1,format=yuv420p,fade=t=in:st=0:d=0.25,fade=t=out:st=${(sec - 0.5).toFixed(3)}:d=0.5[v]`,
    `anullsrc=r=${ar}:cl=stereo,atrim=0:${len}${gainDb === null ? '[a]' : '[quiet]'}`,
    ...(gainDb === null ? [] : [
      `[2:a]aresample=${ar},aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${(sec - 0.3).toFixed(3)},afade=t=out:st=${(sec - 0.8).toFixed(3)}:d=0.5,volume=${gainDb.toFixed(1)}dB,adelay=300:all=1[tune]`,
      '[quiet][tune]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=0[a]',
    ]),
  ].join(';\n');
}
