// チルな切り抜きの縦（Shorts、1080x1920）のテロップ（ASS）。時刻はすべて出力の秒。
//
// 配置は shorts-layout スキルの範囲に合わせる: 見せたいもの（顔・前振り・オチ）は y 200〜1350、
// y 1350 より下と右下（x 880 より右・y 1050 より下）は YouTube の UI が重なるので小さい文字を置かない。
// 形は「王道」: 上に題名、真ん中に配信の映像（panel）、映像の中に前振り（左下）→ オチ（右に縦）→ 返し（前振りと入れ替わる）。
// 背景は配信の映像をぼかして画面いっぱいに敷く（index.js）。頭のタイトル画面と終了画面は付けず、終わりは頭へつなぐ。
import { assColor } from '../gag-short/ass.js';
import { roundRectDrawing } from '../talk-short/ass.js';
import { BOKEH_COLORS, COLORS, FONTS, circleDrawing, clean, dialogue, ms, rng, typewriter } from './ass.js';

export const SHORTS_CANVAS = { width: 1080, height: 1920 };

// 寄せて色を整えた横の映像（1920x1080）から切り出す横の範囲（srcX〜srcX+srcWidth、縦は全部）と、縦の画面での上端。
export const DEFAULT_PANEL = { srcX: 380, srcWidth: 1200, y: 360 };

export function panelRect(panel = {}) {
  const p = { ...DEFAULT_PANEL, ...panel };
  const scale = SHORTS_CANVAS.width / p.srcWidth;
  const height = Math.round((1080 * scale) / 2) * 2;
  return { ...p, scale, x: 0, width: SHORTS_CANVAS.width, height, bottom: p.y + height };
}

const TITLE_Y = 262;
const MARGIN_X = 56;
const TEXT_MAX_WIDTH = SHORTS_CANVAS.width - MARGIN_X - 40;
// cap = 下端（\\an1 の位置）から 1 行目の字の上端まで、adv = 2 行目からの行送り。どちらも文字の大きさに対する比で、
// libass で描いたコマを測った値（Kiwi Maru・はちまるポップ \\frz2）。見出しをこの字の上端のすぐ上に置く。
const SETUP = { size: 136, spacing: 3, cap: 0.84, adv: 0.99, maxChars: 7 };
const REPLY = { size: 120, spacing: 2, cap: 0.80, adv: 0.96, maxChars: 8 };
// gap = 見出しの字の下端から下の字の上端まで。descent = 見出しの位置（下端）から字の下端までの比。
const LABEL = { size: 58, gap: 22, descent: 0.2, cap: 0.72 };
const PUNCH_X = 930;
const PUNCH_TOP = 400;

// オチの単語の大きさ（縦に積むので字数で決める）。右の幅 約 230px に収まる大きさ。
export function shortsPunchSize(text) {
  const n = [...text].length;
  return n >= 3 ? 210 : n === 2 ? 270 : 330;
}

const KANJI = /[\u4E00-\u9FFF々]/;

// 縦は横より狭いので、max 字を超える文は 2 行に分ける。breaks（{ 元の文: 改行入りの文 }）で手で決められる。
// 切れ目の候補は「、」・空白の後ろと、かなの後ろに漢字が来る所（バシバシ｜売ってます）。長いほうの行が短くなる所を選び、
// 「、」と空白は 2.5 字ぶん優先する（ごめん、｜すっかり忘れてた。もねち、どこで｜買ってきたのよ は行の長さで勝つ）。
export function shortsLines(text, breaks = {}, max = SETUP.maxChars) {
  if (breaks[text]) {
    return breaks[text];
  }
  const chars = [...text];
  if (chars.length <= max) {
    return text;
  }
  let best = null;
  for (let i = 2; i <= chars.length - 2; i++) {
    const punct = /[、　 ]/.test(chars[i - 1]);
    const kanji = KANJI.test(chars[i]) && !KANJI.test(chars[i - 1]);
    if (!punct && !kanji) {
      continue;
    }
    const head = chars.slice(0, i).join('').trimEnd();
    const tail = chars.slice(i).join('').trimStart();
    const score = Math.max([...head].length, [...tail].length) + (punct ? 0 : 2.5);
    if (!best || score < best.score) {
      best = { score, text: `${head}\n${tail}` };
    }
  }
  return best ? best.text : text;
}

// いちばん長い行が幅に収まる大きさ（全角 1 字 ≒ 1em と見積もる）。
export function fitSize(text, base, spacing, maxWidth = TEXT_MAX_WIDTH) {
  const longest = Math.max(...text.split('\n').map((line) => [...line].length));
  return Math.min(base, Math.floor(maxWidth / longest - spacing));
}

function textWidth(text, size, spacing) {
  return Math.max(...String(text).split('\n').map((line) => [...line].length * (size + spacing)));
}

// 前振り・返しの後ろのうすい板（横と同じ。ぼかした角丸）。
function plate(from, to, top, bottom, width, [fadeIn, fadeOut] = [500, 600]) {
  const x = MARGIN_X - 34;
  return dialogue(5, from, to, 'Panel',
    `{\\an7\\pos(${x},${Math.round(top)})\\p1\\bord0\\shad0\\1c${assColor('2A1838')}\\alpha&H68&\\blur28\\fad(${fadeIn},${fadeOut})}${roundRectDrawing(Math.round(width + 68), Math.round(bottom - top), 36)}{\\p0}`);
}

// 前振りと返しは左下の同じ所に出す。返しが出たら前振りは消え、返しに入れ替わる（ユーザー指定）。
// 見出し（KuSoMaRo No.）は 2 つのうち高いほうの上に置き、1 通のあいだ動かさない。板も 1 通で 1 枚。
const SWAP_MS = 250;

function block(text, style) {
  const size = fitSize(text, style.size, style.spacing);
  return { text, size, height: size * (style.cap + style.adv * (text.split('\n').length - 1)), width: textWidth(text, size, style.spacing) };
}

// 全画面の縦書きにする返し（plan.fullscreen）。出たら左下の板・見出し・オチは消し、画面を暗くして真ん中に縦に大きく出す。
// 出し方は plan.shout（SHOUT_STYLES のどれか。既定 slam）。
const SHOUT = { fadeMs: 250 };
const W = SHORTS_CANVAS.width;
const H = SHORTS_CANVAS.height;
const CX = W / 2;
const CY = H / 2;
const FULL_RECT = `m 0 0 l ${W} 0 l ${W} ${H} l 0 ${H}`;

function scrim(from, to, color, alpha, fadeIn = 150) {
  return dialogue(24, from, to, 'Panel', `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\1c${assColor(color)}\\alpha&H${alpha}&\\fad(${fadeIn},${SHOUT.fadeMs})}${FULL_RECT}{\\p0}`);
}

function look(font, size, color, outline, bord, extra = '') {
  return `\\fn${font}\\fs${size}\\fsp0\\1c${assColor(color)}\\3c${assColor(outline)}\\bord${bord}${extra}`;
}

// 1/30 秒ごとに位置をずらして揺らす（大きさは少しずつ小さく）。
function shakeLines(layer, from, to, sec, amp, body, seed) {
  const rand = rng(seed);
  const lines = [];
  const step = 1 / 30;
  let t = from;
  for (; t < Math.min(to, from + sec) - 1e-6; t += step) {
    const k = 1 - (t - from) / sec;
    const dx = Math.round((rand() - 0.5) * 2 * amp * k);
    const dy = Math.round((rand() - 0.5) * 2 * amp * k);
    lines.push(dialogue(layer, t, Math.min(to, t + step), 'Shout', `{\\an5\\pos(${CX + dx},${CY + dy})${body.tags}}${body.text}`));
  }
  if (t < to) {
    lines.push(dialogue(layer, t, to, 'Shout', `{\\an5\\pos(${CX},${CY})${body.tags}\\fad(0,${SHOUT.fadeMs})}${body.text}`));
  }
  return lines;
}

// 集中線（画面の縁から真ん中へ向かう細い三角）。
function speedLines(count, seed, inner = 430) {
  const rand = rng(seed);
  const outer = Math.hypot(W, H);
  const parts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand() * 0.08;
    const w = 0.006 + rand() * 0.012;
    const r0 = inner + rand() * 220;
    const p = (ang, r) => `${Math.round(CX + Math.cos(ang) * r)} ${Math.round(CY + Math.sin(ang) * r)}`;
    parts.push(`m ${p(a, r0)} l ${p(a - w, outer)} l ${p(a + w, outer)}`);
  }
  return parts.join(' ');
}

export const SHOUT_STYLES = {
  // 叩きつけ: 大きい所から一瞬で収まる。しっぽり明朝・桃色の光（チルの見た目のまま）。
  slam(text, from, to) {
    const v = [...text].map(clean).join('\\N');
    const slam = '\\fscx175\\fscy175\\t(0,160,\\fscx96\\fscy96)\\t(160,240,\\fscx100\\fscy100)';
    return [
      scrim(from, to, '1A0E24', '60'),
      dialogue(25, from, to, 'Shout', `{\\an5\\pos(${CX},${CY})${look(FONTS.mincho, 300, COLORS.pink, COLORS.pink, 16)}${slam}\\alpha&H70&\\blur22\\fad(0,${SHOUT.fadeMs})}${v}`),
      dialogue(26, from, to, 'Shout', `{\\an5\\pos(${CX},${CY})${look(FONTS.mincho, 300, COLORS.cream, COLORS.pinkDeep, 10)}${slam}\\blur8\\t(0,200,\\blur0.8)\\fad(0,${SHOUT.fadeMs})}${v}`),
    ];
  },
  // 怒りの筆: 赤い筆文字に白い縁。叩きつけてから 0.6 秒揺れる。
  brush(text, from, to) {
    const v = [...text].map(clean).join('\\N');
    const tags = `${look('Yuji Boku', 330, 'D8102E', 'FFFFFF', 12, '\\shad6\\4c&H000000&\\4a&H60&')}\\fscx100\\fscy100`;
    return [
      scrim(from, to, '0A0408', '50', 60),
      dialogue(25, from, from + 0.12, 'Shout', `{\\an5\\pos(${CX},${CY})${look('Yuji Boku', 330, 'D8102E', 'FFFFFF', 12)}\\fscx210\\fscy210\\t(0,120,\\fscx100\\fscy100)}${v}`),
      ...shakeLines(25, from + 0.12, to, 0.6, 26, { tags, text: v }, 4242),
    ];
  },
  // 1 字ずつ落ちる: 上から 1 字ずつ落ちて弾む。Dela Gothic・白に桃の縁。
  drop(text, from, to) {
    const chars = [...text];
    const size = 280;
    const lineH = size * 1.02;
    const top = CY - (chars.length * lineH) / 2 + lineH / 2;
    const lines = [scrim(from, to, '1A0E24', '58')];
    chars.forEach((ch, i) => {
      const t0 = from + i * 0.09;
      const y = Math.round(top + i * lineH);
      lines.push(dialogue(25 + i, t0, to, 'Shout',
        `{\\an5\\move(${CX},${y - 260},${CX},${y},0,110)${look('Dela Gothic One', size, 'FFFFFF', 'E0287A', 12, '\\shad5\\4c&H000000&\\4a&H70&')}\\fscx100\\fscy100\\t(110,170,\\fscx118\\fscy82)\\t(170,260,\\fscx100\\fscy100)\\fad(60,${SHOUT.fadeMs})}${clean(ch)}`));
    });
    return lines;
  },
  // 漫画: 白く光ってから集中線。黄色い太字が小さい所から飛び出す。
  manga(text, from, to) {
    const v = [...text].map(clean).join('\\N');
    const lines = [
      scrim(from, to, '000000', '50', 0),
      dialogue(30, from, from + 0.22, 'Panel', `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\1c&HFFFFFF&\\alpha&H20&\\t(0,220,\\alpha&HFF&)}${FULL_RECT}{\\p0}`),
    ];
    // 集中線は 2 組を 1/15 秒ごとに入れ替えてちらつかせる。
    for (let t = from, k = 0; t < to - 1e-6; t += 1 / 15, k++) {
      lines.push(dialogue(24, t, Math.min(to, t + 1 / 15), 'Panel', `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\1c&HFFFFFF&\\alpha&H40&}${speedLines(56, k % 2 ? 7 : 11)}{\\p0}`));
    }
    lines.push(dialogue(26, from, to, 'Shout',
      `{\\an5\\pos(${CX},${CY})${look('Darumadrop One', 330, 'FFE14D', '2A1030', 14, '\\shad8\\4c&H000000&\\4a&H40&')}\\fscx30\\fscy30\\t(0,130,\\fscx115\\fscy115)\\t(130,220,\\fscx100\\fscy100)\\fad(0,${SHOUT.fadeMs})}${v}`));
    return lines;
  },
  // 静かな怒り: ほぼ真っ暗になり、暗い赤の明朝がぼけから浮かんでゆっくり迫る。
  cold(text, from, to) {
    const v = [...text].map(clean).join('\\N');
    const ms2 = Math.round((to - from) * 1000);
    return [
      scrim(from, to, '050206', '18', 300),
      dialogue(25, from, to, 'Shout', `{\\an5\\pos(${CX},${CY})${look(FONTS.mincho, 290, 'C0182E', '3A0008', 2)}\\alpha&H40&\\blur26\\fscx100\\fscy100\\t(0,${ms2},\\fscx108\\fscy108)\\fad(200,${SHOUT.fadeMs})}${v}`),
      dialogue(26, from, to, 'Shout', `{\\an5\\pos(${CX},${CY})${look(FONTS.mincho, 290, 'E0283C', '3A0008', 2)}\\blur10\\t(0,500,\\blur0.6)\\fscx100\\fscy100\\t(0,${ms2},\\fscx108\\fscy108)\\fad(300,${SHOUT.fadeMs})}${v}`),
    ];
  },
};

function shoutLines(text, from, to, style = 'slam') {
  const make = SHOUT_STYLES[style];
  if (!make) {
    throw new Error(`shorts.shout は ${Object.keys(SHOUT_STYLES).join(' / ')} のどれかにしてください: ${style}`);
  }
  return make(text, from, to);
}

// showPunch: false でオチの単語を出さない（JIZURA などで別に描いた演出を重ねるとき）。
// shoutDelay: 全画面の返しを声（replyFrom）からこれだけ遅れて出す秒。それまでは前振り・オチを残す。
function maroLines(m, panel, breaks, fullscreen, showPunch = true, shout = 'slam', shoutDelay = 0) {
  const lines = [];
  const end = m.end;
  const bottom = panel.bottom - 14;
  const full = Boolean(m.reply) && fullscreen.includes(m.reply);
  // 全画面の返しが出たら、それまでの物は SHOUT.fadeMs で消す。
  const fadeOut = full ? SHOUT.fadeMs : 600;
  const setup = block(shortsLines(m.setup, breaks), SETUP);
  const reply = m.reply && !full ? block(shortsLines(m.reply, breaks, REPLY.maxChars), REPLY) : null;
  const replyEnd = m.reply ? Math.max(end, m.replyTo + 0.3) : end;
  const shoutFrom = full ? m.replyFrom + shoutDelay : null;
  // 遅らせても 1.2 秒は出す。
  const shoutTo = full ? Math.max(replyEnd, shoutFrom + 1.2) : null;
  const boxEnd = full ? shoutFrom + SHOUT.fadeMs / 1000 : replyEnd;
  const punchEnd = full ? boxEnd : end;
  const labelBottom = Math.round(bottom - Math.max(setup.height, reply?.height ?? 0) - LABEL.gap + LABEL.size * LABEL.descent);
  const labelTop = labelBottom - LABEL.size * (LABEL.descent + LABEL.cap);
  lines.push(plate(m.setupFrom, boxEnd, labelTop - 34, panel.bottom - 4, Math.max(setup.width, reply?.width ?? 0, 520), [500, fadeOut]));
  lines.push(dialogue(10, m.setupFrom, boxEnd, 'Label',
    `{\\an1\\pos(${MARGIN_X + 4},${labelBottom})\\fad(500,${fadeOut})}KuSoMaRo  No.${String(m.no).padStart(2, '0')}`));
  const setupEnd = full ? boxEnd : m.reply ? m.replyFrom + SWAP_MS / 1000 : end;
  const dim = ms(m.punchAt - m.setupFrom);
  lines.push(dialogue(10, m.setupFrom, setupEnd, 'Setup',
    `{\\an1\\pos(${MARGIN_X},${bottom})\\fs${setup.size}\\blur1.2\\fad(0,${m.reply ? SWAP_MS : fadeOut})\\t(${dim},${dim + 500},\\1a&H50&\\3a&HB0&)}${typewriter(setup.text, m.setupFrom, m.setupTo)}`));

  if (showPunch) {
    // オチ: 右に縦に大きく、ぼけて大きい所から焦点が合って収まる（横と同じ動き）。
    const size = shortsPunchSize(m.punch);
    const n = [...m.punch].length;
    const lineH = size * 1.12;
    const cy = Math.round(PUNCH_TOP + (n * lineH) / 2);
    const vertical = [...m.punch].map(clean).join('\\N');
    const pos = `\\an5\\pos(${PUNCH_X},${cy})`;
    const settle = 750;
    lines.push(dialogue(20, m.punchAt, punchEnd, 'PunchGlow',
      `{${pos}\\fs${size}\\fsp0\\fscx150\\fscy150\\alpha&HFF&\\blur30\\t(0,${settle},0.5,\\fscx104\\fscy104\\alpha&H70&\\blur22)\\fad(0,${fadeOut})}${vertical}`));
    lines.push(dialogue(21, m.punchAt, punchEnd, 'Punch',
      `{${pos}\\fs${size}\\fscx135\\fscy135\\alpha&HFF&\\blur14\\t(0,${settle},0.5,\\fscx100\\fscy100\\alpha&H00&\\blur0.8)\\fad(0,${fadeOut})}${vertical}`));
    const rand = rng(m.no * 7919);
    for (let i = 0; i < 4; i++) {
      const angle = rand() * Math.PI * 2;
      const x = Math.round(Math.min(1050, PUNCH_X + Math.cos(angle) * (size * 0.75 + rand() * 40)));
      const y = Math.round(cy + Math.sin(angle) * ((n * lineH) / 2 + rand() * 30));
      const delay = ms(0.35 + i * 0.22 + rand() * 0.2);
      const s = Math.round(24 + rand() * 20);
      lines.push(dialogue(22, m.punchAt, punchEnd, 'Star',
        `{\\an5\\pos(${x},${y})\\fs${s}\\alpha&HFF&\\fscx40\\fscy40\\t(${delay},${delay + 400},\\alpha&H20&\\fscx100\\fscy100)\\t(${delay + 400},${delay + 1600},\\alpha&HB0&\\fscx70\\fscy70)\\fad(0,${fadeOut})}✦`));
    }
  }
  if (full) {
    lines.push(...shoutLines(m.reply, shoutFrom, shoutTo, shout));
  } else if (reply) {
    lines.push(dialogue(10, m.replyFrom, replyEnd, 'Reply',
      `{\\an1\\pos(${MARGIN_X + 8},${bottom})\\fs${reply.size}\\blur1.2\\fad(${SWAP_MS},${fadeOut})\\frz2}${clean(reply.text).replace(/\n/g, '\\N')}`));
  }
  return lines;
}

function asideLines(a, panel) {
  const bottom = panel.bottom - 14;
  const size = fitSize(a.text, REPLY.size, REPLY.spacing);
  return [
    plate(a.from, a.to + 0.4, bottom - size - 40, panel.bottom - 4, Math.max(textWidth(a.text, size, REPLY.spacing), 380)),
    dialogue(10, a.from, a.to + 0.4, 'Reply', `{\\an1\\pos(${MARGIN_X + 8},${bottom})\\fs${size}\\blur1.2\\fad(350,600)\\frz2}${clean(a.text)}`),
  ];
}

// 淡い光の玉。顔のあたり（映像の左寄り）は避け、画面全体にゆっくり漂わせる。
function bokehLines(from, to, panel) {
  const lines = [];
  const rand = rng(20250629);
  const life = 11;
  const face = { x0: 140, x1: 760, y0: panel.y + 60, y1: panel.y + panel.height * 0.62 };
  for (let t = from - life * 0.6; t < to; t += 0.7) {
    const x = Math.round(30 + rand() * 1020);
    const y = Math.round(80 + rand() * 1780);
    const rad = Math.round(16 + rand() * 50);
    const color = BOKEH_COLORS[Math.floor(rand() * BOKEH_COLORS.length)];
    const alpha = Math.round(0xB0 + rand() * 0x30).toString(16).toUpperCase();
    const dur = life * (0.8 + rand() * 0.4);
    const dy = Math.round(60 + rand() * 120);
    const dx = Math.round((rand() - 0.5) * 60);
    if (x > face.x0 && x < face.x1 && y > face.y0 && y < face.y1) {
      continue;
    }
    const start = Math.max(from, t);
    const endT = Math.min(to, t + dur);
    if (endT - start < 1) {
      continue;
    }
    const p0 = (start - t) / dur;
    const p1 = (endT - t) / dur;
    lines.push(dialogue(2, start, endT, 'Bokeh',
      `{\\an7\\move(${Math.round(x + dx * p0)},${Math.round(y - dy * p0)},${Math.round(x + dx * p1)},${Math.round(y - dy * p1)})\\p1\\1c${assColor(color)}\\alpha&H${alpha}&\\blur${Math.round(10 + rad * 0.35)}\\fad(1800,1800)}${circleDrawing(rad)}{\\p0}`));
  }
  return lines;
}

// 上の題名（ずっと出す。一覧のサムネイルで切れないよう y 200 より下）と、映像の上下の細い線。
function frameLines(plan, panel) {
  const end = plan.duration;
  const line = (y) => dialogue(3, 0, end, 'Line', `{\\an7\\pos(60,${y})\\p1\\bord0\\shad0\\alpha&H70&\\blur1}m 0 0 l 960 0 l 960 3 l 0 3{\\p0}`);
  return [
    dialogue(30, 0, end, 'Title', `{\\an5\\pos(540,${TITLE_Y})\\blur0.6}${clean(plan.title)}`),
    line(panel.y - 2),
    line(panel.bottom - 1),
  ];
}

export function buildShortsAss(plan) {
  const panel = panelRect(plan.panel);
  const st = (name, font, size, color, { outlineColor = COLORS.ink, bord = 0, spacing = 0, alpha = '00' } = {}) =>
    `Style: ${name},${font},${size},&H${alpha}${assColor(color).slice(2, -1)},&H000000FF,${assColor(outlineColor)},&H96000000,0,0,0,0,100,100,${spacing},0,1,${bord},0,5,0,0,0,1`;
  const styles = [
    st('Setup', FONTS.soft, SETUP.size, COLORS.white, { bord: 7, outlineColor: COLORS.lavender, spacing: SETUP.spacing }),
    st('PunchGlow', FONTS.mincho, 270, COLORS.pink, { bord: 16, outlineColor: COLORS.pink }),
    st('Punch', FONTS.mincho, 270, COLORS.cream, { bord: 6, outlineColor: COLORS.pinkDeep }),
    st('Label', FONTS.mincho, LABEL.size, COLORS.cream, { bord: 3, outlineColor: COLORS.ink, spacing: 6, alpha: '10' }),
    st('Shout', FONTS.mincho, 300, COLORS.cream, { bord: 10, outlineColor: COLORS.pinkDeep }),
    st('Star', FONTS.soft, 40, 'FFF3B8', { bord: 2, outlineColor: 'FFC86B' }),
    st('Reply', FONTS.hand, REPLY.size, COLORS.reply, { bord: 8, outlineColor: COLORS.ink, spacing: REPLY.spacing }),
    st('Bokeh', FONTS.soft, 10, COLORS.white),
    st('Panel', FONTS.soft, 10, COLORS.white),
    st('Title', FONTS.mincho, 110, COLORS.cream, { bord: 5, outlineColor: COLORS.pinkDeep, spacing: 8 }),
    st('Line', FONTS.soft, 10, COLORS.reply),
  ];
  const breaks = plan.breaks ?? {};
  const events = [
    ...bokehLines(0, plan.duration, panel),
    ...frameLines(plan, panel),
    ...plan.maros.flatMap((m) => maroLines(m, panel, breaks, plan.fullscreen ?? [], plan.punch !== false, plan.shout, plan.shoutDelay ?? 0)),
    ...plan.asides.flatMap((a) => asideLines(a, panel)),
  ];
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${SHORTS_CANVAS.width}`,
    `PlayResY: ${SHORTS_CANVAS.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

