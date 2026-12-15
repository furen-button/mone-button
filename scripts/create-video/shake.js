// テロップの揺れ。gag-short の叫びと、createVideo の叫びのセリフ（telops.serif.shake）が共有する。

// 揺らし方。px / deg は一番強いときの位置のずれと角度、stepSec は位置を替える間隔。
//   jitter     … 0.06 秒ごとにガクガク跳ねる。最初の 0.6 秒の後は 55%。
//   quake      … 地震。2 コマ（1/30 秒）ごとに上下左右へ不規則に揺れ、前の位置に薄い残像とぼかしを残す。
//   horizontal … 左右だけに速く小刻みに揺れる。
//   impact     … 出た瞬間に大きく揺れて 0.3 秒ほどで弱まり、その後は小さく震え続ける。
//   echo       … quake と同じ揺れに、前の ghosts 回分の位置の残像を重ねて尾を引かせる（荒ぶるテロップ）。
//   echoH      … 左右に速く震え、残像が横に流れる（横のモーションブラー風）。
// ghosts は残す残像の数（新しいほど濃く、古いほど薄くぼかす。一番新しい残像の透明度が ghostAlpha）。
// ghostColor があれば残像の縁をその色にする。mainBlur は動いた幅に応じて本体の文字もぼかす。
export const SHAKE_STYLES = {
  jitter: { px: 16, deg: 6, stepSec: 0.06, strongSec: 0.6, settle: 0.55 },
  quake: { px: 22, deg: 2.5, stepSec: 1 / 30, strongSec: 0.5, settle: 0.6, ghosts: 1, ghostAlpha: 0xA8, mainBlur: true },
  horizontal: { px: 24, deg: 0, stepSec: 0.04, strongSec: 0.5, settle: 0.5 },
  impact: { px: 42, deg: 8, stepSec: 1 / 30, decaySec: 0.25, floor: 0.08 },
  echo: { px: 26, deg: 2, stepSec: 1 / 30, strongSec: 0.6, settle: 0.7, ghosts: 4, motion: 'quake' },
  echoH: { px: 30, deg: 0, stepSec: 1 / 30, strongSec: 0.6, settle: 0.7, ghosts: 5, motion: 'horizontal' },
};

// 0〜1 の決まった並び（線形合同法）。乱数でも何度描いても同じ揺れになる。
function sequence(seed) {
  let state = (Math.floor(seed * 1000) * 2654435761) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// 揺れの 1 コマずつ（from〜to の秒と、ずらす px・角度、残像を出すなら一つ前のずれ）。
export function shakeSteps(from, to, shake = {}) {
  const style = shake.style ?? 'jitter';
  const base = SHAKE_STYLES[style];
  if (!base) {
    throw new Error(`shake.style は ${Object.keys(SHAKE_STYLES).join(' / ')} のどれかにしてください: ${style}`);
  }
  const k = { ...base, ...shake };
  // jitter は上下左右と角度を、続けて同じ向きにならないよう順に回す。
  const pattern = [[1, -0.6, 1], [-0.8, 0.7, -0.8], [0.5, 1, 0.6], [-1, -0.4, -1], [0.7, -1, 0.4], [-0.4, 0.5, -0.6]];
  const random = sequence(from);
  const signed = () => random() * 2 - 1;
  const motion = k.motion ?? style;
  const steps = [];
  for (let i = 0, t = from; t < to - 1e-6; i++, t = from + i * k.stepSec) {
    const elapsed = t - from;
    let dx = 0;
    let dy = 0;
    let deg = 0;
    if (motion === 'jitter') {
      const scale = elapsed < k.strongSec ? 1 : k.settle;
      const [px, py, pr] = pattern[i % pattern.length];
      dx = px * k.px * scale;
      dy = py * k.px * 0.6 * scale;
      deg = pr * k.deg * scale;
    } else if (motion === 'quake') {
      const scale = elapsed < k.strongSec ? 1 : k.settle;
      dx = signed() * k.px * scale;
      dy = signed() * k.px * scale;
      deg = signed() * k.deg * scale;
    } else if (motion === 'horizontal') {
      const scale = elapsed < k.strongSec ? 1 : k.settle;
      dx = (i % 2 === 0 ? 1 : -1) * (0.6 + 0.4 * random()) * k.px * scale;
      dy = signed() * 3 * scale;
    } else {
      const scale = Math.max(k.floor, Math.exp(-elapsed / k.decaySec));
      dx = signed() * k.px * scale;
      dy = signed() * k.px * scale;
      deg = signed() * k.deg * scale;
    }
    const step = { from: t, to: Math.min(to, t + k.stepSec), dx: round1(dx), dy: round1(dy), deg: round1(deg) };
    const ghosts = k.ghosts ?? 0;
    if (ghosts > 0 && steps.length > 0) {
      const previous = steps[steps.length - 1];
      // 新しい順。i 番目の残像は i + 1 回前の位置。
      step.ghosts = steps.slice(-ghosts).reverse().map((p) => ({ dx: p.dx, dy: p.dy, deg: p.deg }));
      if (k.mainBlur) {
        step.blur = round1(Math.min(3, Math.hypot(dx - previous.dx, dy - previous.dy) / 12));
      }
    }
    steps.push(step);
  }
  return steps;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}
