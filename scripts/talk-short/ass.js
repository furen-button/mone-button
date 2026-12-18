// 話し場面の縦 Shorts（talk-short）のテロップを ASS で組み立てる。
// 画面は 1080x1920 を上下 2 段に分け、上にゲーム画面（GAME）、下に顔の寄り（FACE）を置く
// （参考: 叶羽さんの切り抜き https://www.youtube.com/shorts/xW4F8WUQS4w ）。
// セリフは顔の枠の上端（髪のあたり）に大きなピンクの文字で出し、顔には重ねない。
// 視聴者のコメントのカード・流れるチャット・大きな一言はゲーム画面の側に出す。
// 時刻はすべて出力の先頭からの秒。
import { assColor, assTime, emphasisText, fitSize, shakeSteps, SHAKE_STYLES, stripEmphasis, textUnits } from '../gag-short/ass.js';

export const CANVAS = { width: 1080, height: 1920 };
// 上のゲーム画面と下の顔の枠。カットが替わっても位置と大きさは変えない（セリフの位置が跳ねないように）。
export const GAME = { x: 0, y: 0, width: 1080, height: 810 };
export const FACE = { x: 0, y: 810, width: 1080, height: 1110 };
const PANELS = { game: GAME, face: FACE, all: { x: 0, y: 0, width: 1080, height: 1920 } };

export const DEFAULT_STYLE = {
  font: 'Noto Sans JP Black',
  // タイトル帯（null なら出さない。参考の Shorts に合わせて既定は無し）。
  band: null,
  title: { size: 84, color: 'FFFFFF', emphasis: 'FFE14D', outline: '3A0A14', bord: 5, shadow: 4 },
  // セリフ。参考の Shorts と同じく、太いポップ体のピンクに太い白縁。顔の枠の上端から gap だけ下に上端を揃える。
  // 書体はラノベPOP v2（fontna.com の BOOTH 版。assets/create-video/fonts/LightNovelPOPv2.otf）。libass で合う名前は
  // 'LightNovelPopV2 V2'（'LightNovelPopV2' だと黙って別の書体になる）。見本で 190px・太らせなしに決めた。
  // fat は文字と同じ色の縁を重ねて線を太らせる px（0 で重ねない）。
  serif: { font: 'LightNovelPopV2 V2', size: 190, maxWidth: 1050, color: 'FF5FA2', emphasis: '8E44FF', outline: 'FFFFFF', bord: 17, fat: 0, shadow: 3, gap: 24 },
  serifBig: { font: 'LightNovelPopV2 V2', size: 210, maxWidth: 1050, color: 'FF3F8E', outline: 'FFFFFF', bord: 18, fat: 0, shadow: 4, gap: 24,
    shake: { style: 'echo', ghostColor: 'FF7AC8' } },
  // 視聴者のコメントのカード。normal は白地にピンクの縁、horror は黒紫の地に紫の縁。
  comment: {
    size: 60, maxWidth: 980, padX: 44, padY: 30, radius: 28, border: 7, y: 610,
    label: 'コメント', labelSize: 34,
    normal: { fill: 'FFFFFF', border: 'FF4FA0', text: '2A2030', label: 'FF4FA0', labelText: 'FFFFFF' },
    horror: { fill: '160A22', border: '9B4DE0', text: 'E6D2FF', label: '9B4DE0', labelText: 'FFFFFF' },
  },
  // 流れるチャット（ニコニコ風）。枠の中の lanes 本の行を順に使う。
  chat: { font: 'RocknRoll One', size: 60, color: 'FFFFFF', outline: '000000', bord: 4, sec: 3.2, lanes: 6, top: 90, lineGap: 112 },
  impact: {
    // 画面いっぱいに叩きつける大文字（超常現象）。
    slam: { font: 'Dela Gothic One', size: 230, maxWidth: 1040, color: 'FFE14D', outline: '4A137A', bord: 16, shadow: 8, y: 400,
      shake: { style: 'impact' } },
    // 青く沈む一言（悲しいほどに）。ゆっくり浮かんで少しずつ大きくなる。
    sad: { font: 'Shippori Mincho B1', size: 150, maxWidth: 1000, color: 'D6E6FF', outline: '13224D', bord: 8, shadow: 0, blur: 2, y: 400 },
    // 数を数える小さなポップ（1名 2名 3名）。
    count: { font: 'Dela Gothic One', size: 120, color: 'FFFFFF', outline: 'E0284F', bord: 10, shadow: 5 },
  },
  // impacts の icon（PNG）を出す丸枠。色の丸に白い縁、中に白くしたアイコン。index.js が画像にして (x, y) を中心に重ね、
  // 文字（1名 など）は丸の下に labelSize で出す。pop は出だしの倍率（1/30 秒ごと、count の文字と同じ弾み方）。
  badge: { size: 210, ring: 11, iconScale: 0.6, color: 'FF5FA2', labelSize: 96, labelGap: 8,
    pop: [1.8, 1.45, 1.1, 0.92, 0.96, 1] },
  flash: { color: 'FFFFFF', alpha: 0x30, fadeMs: 220 },
};

function rectDrawing(width, height) {
  return `m 0 0 l ${width} 0 l ${width} ${height} l 0 ${height}`;
}

// 角の丸い四角（0 起点）。
export function roundRectDrawing(width, height, r) {
  const w = Math.round(width);
  const h = Math.round(height);
  const k = Math.round(r * 0.45);
  return [
    `m ${r} 0 l ${w - r} 0 b ${w - k} 0 ${w} ${k} ${w} ${r}`,
    `l ${w} ${h - r} b ${w} ${h - k} ${w - k} ${h} ${w - r} ${h}`,
    `l ${r} ${h} b ${k} ${h} 0 ${h - k} 0 ${h - r}`,
    `l 0 ${r} b 0 ${k} ${k} 0 ${r} 0`,
  ].join(' ');
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function plain(text) {
  return emphasisText(text, 'FFFFFF', 'FFFFFF').replace(/\{\\1c&H[0-9A-F]+&\}/g, '');
}

// plan: { duration, title, cuts: [{ start, end, flash: game|face|all }], serifs, comments, impacts, chat }（どれも出力の秒）。
export function buildAss(plan, style = DEFAULT_STYLE) {
  const s = style;
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${CANVAS.width}`,
    `PlayResY: ${CANVAS.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${s.font},80,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = [];
  const dialogue = (layer, from, to, text) => {
    if (to > from) {
      events.push(`Dialogue: ${layer},${assTime(from)},${assTime(to)},Default,,0,0,0,,${text}`);
    }
  };
  const end = plan.duration;
  const cx = CANVAS.width / 2;

  // タイトル帯（全編、くり返しでつながるのでフェードしない）。
  const band = s.band;
  if (band) dialogue(0, 0, end, `{\\an7\\pos(${band.x},${band.y})\\bord0\\shad0\\1c${assColor(band.color)}\\p1}${rectDrawing(band.width, band.height)}`);
  if (band && plan.title) {
    const t = s.title;
    const size = fitSize(plan.title, t.size, band.width - 60);
    dialogue(1, 0, end, `{\\an5\\pos(${cx},${band.y + band.height / 2})\\fs${size}\\fsp2\\1c${assColor(t.color)}\\3c${assColor(t.outline)}\\4c&H000000&\\4a&H60&\\bord${t.bord}\\shad${t.shadow}}${emphasisText(plan.title, t.color, t.emphasis)}`);
  }

  // カットの頭の白い光（flash: game / face / all の枠だけ。true は all）。
  for (const cut of plan.cuts) {
    if (!cut.flash) {
      continue;
    }
    const panel = PANELS[cut.flash === true ? 'all' : cut.flash];
    if (!panel) {
      throw new Error(`cuts の flash は game / face / all / true のどれかにしてください: ${cut.flash}`);
    }
    const f = s.flash;
    const alpha = f.alpha.toString(16).toUpperCase().padStart(2, '0');
    dialogue(2, cut.start, cut.start + f.fadeMs / 1000, `{\\an7\\pos(${panel.x},${panel.y})\\bord0\\shad0\\1c${assColor(f.color)}\\1a&H${alpha}&\\fad(0,${f.fadeMs})\\p1}${rectDrawing(panel.width, panel.height)}`);
  }

  // 流れるチャット。右端の外から左端の外まで sec 秒で流す。行は順に回す。
  const c = s.chat;
  (plan.chat ?? []).forEach((item, i) => {
    const lane = i % c.lanes;
    const y = GAME.y + c.top + lane * c.lineGap;
    const width = textUnits(item.text) * c.size;
    const from = item.at;
    dialogue(3, from, Math.min(end, from + c.sec), `{\\an4\\move(${CANVAS.width + 10},${y},${round1(-width - 10)},${y})\\fn${c.font}\\fs${c.size}\\1c${assColor(c.color)}\\3c${assColor(c.outline)}\\bord${c.bord}\\shad2\\4a&H80&}${plain(item.text)}`);
  });

  // 大きな一言（impacts）。
  for (const item of plan.impacts ?? []) {
    const k = s.impact[item.style ?? 'slam'];
    if (!k) {
      throw new Error(`impacts の style は ${Object.keys(s.impact).join(' / ')} のどれかにしてください: ${item.style}`);
    }
    const size = item.size ?? (k.maxWidth ? fitSize(stripEmphasis(item.text), k.size, k.maxWidth) : k.size);
    const x = item.x ?? cx;
    const y = item.y ?? k.y;
    const look = `\\fn${k.font}\\fs${size}\\1c${assColor(item.color ?? k.color)}\\3c${assColor(k.outline)}\\4c&H000000&\\4a&H60&\\bord${k.bord}\\shad${k.shadow}${k.blur ? `\\blur${k.blur}` : ''}`;
    const body = plain(item.text);
    const ms = Math.round((item.to - item.from) * 1000);
    if (item.style === 'sad') {
      dialogue(6, item.from, item.to, `{\\an5\\pos(${x},${y})${look}\\fad(450,0)\\fscx96\\fscy96\\t(0,${ms},\\fscx110\\fscy110)}${body}`);
      continue;
    }
    if (item.style === 'count' && item.icon) {
      // アイコンの丸枠の下に、丸と同じ時刻に弾ませて出す。
      const b = s.badge;
      const ly = round1(y + b.size / 2 + b.labelGap);
      dialogue(6, item.from, item.to, `{\\an8\\pos(${x},${ly})${look}\\fs${b.labelSize}\\fscx180\\fscy180\\t(0,110,\\fscx92\\fscy92)\\t(110,180,\\fscx100\\fscy100)}${body}`);
      continue;
    }
    if (item.style === 'count') {
      dialogue(6, item.from, item.to, `{\\an5\\pos(${x},${y})${look}\\fscx220\\fscy220\\t(0,110,\\fscx92\\fscy92)\\t(110,180,\\fscx100\\fscy100)}${body}`);
      continue;
    }
    // slam: 大きく出て叩きつけ、その後は impact の揺れで震え続ける。
    const landing = Math.min(item.to, item.from + 0.15);
    dialogue(6, item.from, landing, `{\\an5\\pos(${x},${y})${look}\\fscx260\\fscy260\\alpha&H60&\\t(0,150,\\fscx100\\fscy100\\alpha&H00&)}${body}`);
    for (const step of shakeSteps(landing, item.to, k.shake)) {
      dialogue(6, step.from, step.to, `{\\an5\\pos(${round1(x + step.dx)},${round1(y + step.dy)})\\frz${step.deg}${look}}${body}`);
    }
  }

  // コメントのカード。カードと文字は同じ中心で 30% → 108% → 100% に弾ませ、札は弾み終わってから出す。
  const cm = s.comment;
  for (const item of plan.comments ?? []) {
    const colors = cm[item.style ?? 'normal'];
    if (!colors) {
      throw new Error(`comments の style は normal / horror のどちらかにしてください: ${item.style}`);
    }
    const lines = item.text.split('\n');
    const size = item.size ?? cm.size;
    const fs = Math.min(size, Math.floor(cm.maxWidth / Math.max(...lines.map(textUnits))));
    const width = Math.round(Math.max(...lines.map(textUnits)) * fs + cm.padX * 2);
    const height = Math.round(lines.length * fs * 1.25 + cm.padY * 2);
    const y = item.y ?? cm.y;
    const pop = '\\fscx30\\fscy30\\t(0,120,\\fscx108\\fscy108)\\t(120,200,\\fscx100\\fscy100)';
    const b = cm.border;
    dialogue(7, item.from, item.to, `{\\an5\\pos(${cx},${y})\\bord0\\shad6\\4c&H000000&\\4a&H70&\\1c${assColor(colors.border)}${pop}\\p1}${roundRectDrawing(width + b * 2, height + b * 2, cm.radius + b)}`);
    dialogue(8, item.from, item.to, `{\\an5\\pos(${cx},${y})\\bord0\\shad0\\1c${assColor(colors.fill)}${pop}\\p1}${roundRectDrawing(width, height, cm.radius)}`);
    dialogue(9, item.from, item.to, `{\\an5\\pos(${cx},${y})\\fs${fs}\\1c${assColor(colors.text)}\\bord0\\shad0${pop}}${plain(item.text)}`);
    // 左上の札「コメント」。
    const lw = Math.round(textUnits(cm.label) * cm.labelSize + 36);
    const lh = Math.round(cm.labelSize * 1.5);
    const lx = cx - width / 2 - b + 16;
    const ly = y - height / 2 - b - lh / 2;
    const labelFrom = item.from + 0.2;
    dialogue(10, labelFrom, item.to, `{\\an7\\pos(${round1(lx)},${round1(ly)})\\bord0\\shad0\\1c${assColor(colors.label)}\\fad(80,0)\\p1}${roundRectDrawing(lw, lh, lh / 2)}`);
    dialogue(11, labelFrom, item.to, `{\\an5\\pos(${round1(lx + lw / 2)},${round1(ly + lh / 2)})\\fs${cm.labelSize}\\1c${assColor(colors.labelText)}\\bord0\\shad0\\fad(80,0)}${cm.label}`);
  }

  // セリフ。顔の枠の上端に揃える。big は叫びで、残像付きで揺らす（gag-short と同じ）。
  for (const serif of plan.serifs ?? []) {
    const sf = serif.big ? s.serifBig : s.serif;
    const size = fitSize(serif.text, sf.size, sf.maxWidth);
    const body = emphasisText(serif.text, sf.color, sf.emphasis ?? sf.color);
    const y = FACE.y + sf.gap;
    const look = `\\fn${sf.font}\\fs${size}\\1c${assColor(sf.color)}\\3c${assColor(sf.outline)}\\4c&H000000&\\4a&H70&\\bord${sf.bord}\\shad${sf.shadow}`;
    // 太らせ: 文字と同じ色の細い縁を白縁の上に重ねる（強調の色の所はその色の縁）。
    const fatLook = `\\fn${sf.font}\\fs${size}\\1c${assColor(sf.color)}\\3c${assColor(sf.color)}\\bord${sf.fat ?? 0}\\shad0`;
    const fatBody = body.replace(/\{\\1c(&H[0-9A-F]+&)\}/g, '{\\1c$1\\3c$1}');
    if (!serif.big) {
      dialogue(12, serif.from, serif.to, `{\\an8\\pos(${cx},${y})${look}}${body}`);
      if (sf.fat) {
        dialogue(13, serif.from, serif.to, `{\\an8\\pos(${cx},${y})${fatLook}}${fatBody}`);
      }
      continue;
    }
    const lineCount = serif.text.split('\n').length;
    const cy = y + (lineCount * size) / 2;
    const shake = { ...SHAKE_STYLES[sf.shake.style], ...sf.shake };
    for (const step of shakeSteps(serif.from, serif.to, sf.shake)) {
      const ghosts = step.ghosts ?? [];
      for (let j = ghosts.length - 1; j >= 0; j--) {
        const g = ghosts[j];
        const alpha = Math.min(0xE0, (shake.ghostAlpha ?? 0x50) + j * 0x28).toString(16).toUpperCase().padStart(2, '0');
        dialogue(12, step.from, step.to, `{\\an8\\pos(${round1(cx + g.dx)},${round1(y + g.dy)})\\org(${cx},${cy})\\frz${g.deg}${look}\\3c${assColor(shake.ghostColor)}\\shad0\\blur${round1(1 + j * 0.8)}\\alpha&H${alpha}&}${body}`);
      }
      const at = `\\an8\\pos(${round1(cx + step.dx)},${round1(y + step.dy)})\\org(${cx},${cy})\\frz${step.deg}`;
      dialogue(13, step.from, step.to, `{${at}${look}}${body}`);
      if (sf.fat) {
        dialogue(14, step.from, step.to, `{${at}${fatLook}}${fatBody}`);
      }
    }
  }

  return `${header.join('\n')}\n${events.join('\n')}\n`;
}
