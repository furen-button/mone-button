import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { buildAss, makeTextElement } from './ass.js';
import { buildClipElements } from './clip.js';
import { DEFAULTS, deepMerge, loadConfig } from './config.js';
import { MOTION_EFFECTS, motionSteps, pickMotion } from './motion.js';

const spec = {
  enabled: true,
  default: { in: 'spread', out: null },
  rules: [{ match: '消され', in: 'slant', out: 'blocks' }, { match: '然るべき機関', in: 'glitch' }],
};
const rect = { x1: 100, y1: 600, x2: 1100, y2: 1000 };

describe('pickMotion', () => {
  it('上の規則を優先し、改行・空白・強調記号をまたいで当て、無ければ default を使う', () => {
    assert.deepEqual(pickMotion('然るべき機関に消される', spec), { in: 'slant', out: 'blocks' });
    assert.deepEqual(pickMotion('然る\nべき {機関|FF0000}に', spec), { in: 'glitch', out: null });
    assert.deepEqual(pickMotion('天才', spec), { in: 'spread', out: null });
  });
  it('無効・割り当て無しなら null', () => {
    assert.equal(pickMotion('天才', { ...spec, enabled: false }), null);
    assert.equal(pickMotion('天才', { enabled: true, rules: [] }), null);
  });
});

describe('motionSteps', () => {
  it('隙間も重なりも無く表示区間を埋め、短い表示でも止まる時間を残す', () => {
    for (const effect of MOTION_EFFECTS) {
      for (const length of [0.2, 0.7, 3]) {
        const steps = motionSteps({ from: 1, to: 1 + length, motion: { in: effect, out: effect }, rect, fs: 180 });
        assert.equal(steps[0].from, 1);
        assert.ok(Math.abs(steps.at(-1).to - (1 + length)) < 1e-6, effect);
        steps.slice(1).forEach((step, i) => assert.ok(Math.abs(step.from - steps[i].to) < 1e-6));
        const hold = steps.find((step) => step.hold);
        assert.ok(hold.to - hold.from >= length * 0.25, `${effect} ${length}`);
      }
    }
  });
  it('何度描いても同じ', () => {
    const args = { from: 2, to: 4, motion: { in: 'glitch', out: 'blocks' }, rect, fs: 180 };
    assert.deepEqual(motionSteps(args), motionSteps(args));
  });
});

describe('ASS への出力', () => {
  const style = { ...DEFAULTS.telops.serif, box: { enabled: false }, outlines: [{ width: 9, color: 'FFFFFF' }, { width: 4, color: '6B3FA0' }], fade: [80, 80] };
  const ass = (motion) => buildAss([makeTextElement({ name: 'serif', text: '然るべき機関', style, width: 1920, height: 1080, duration: 2,
    overrides: { start: 0, end: 2, ...(motion ? { motion } : {}) } })], { width: 1920, height: 1080, font: 'X' });

  it('不正な数値を出さず、止まっている間は従来と同じ縁取りの本文を描く', () => {
    for (const effect of MOTION_EFFECTS) {
      const out = ass({ in: effect, out: effect });
      assert.doesNotMatch(out, /NaN|undefined|Infinity/u);
      assert.ok(out.split('\n').length > ass(null).split('\n').length);
    }
    assert.match(ass({ in: 'spread', out: null }), /\\fad\(0,80\)/u);
  });
});

describe('クリップへの割り当て', () => {
  const clip = { base: 'x', videoId: 'v', startTime: 0, endTime: 4, duration: 4, meta: { title: 't', uploadDate: '20240101' },
    data: { serif: '然るべき機関', serifBig: true } };
  const serifOf = (serif) => buildClipElements({ clip, index: 0, total: 1, size: { width: 1920, height: 1080, fps: 30 },
    config: deepMerge(DEFAULTS, { telops: { serif } }) }).find((el) => el.name === 'serif');

  it('motion は popIn より優先し、叫びの揺れには譲る', () => {
    const picked = serifOf({ motion: spec, popIn: { enabled: true } });
    assert.deepEqual(picked.motion, { in: 'glitch', out: null });
    assert.equal(picked.popIn, undefined);
    assert.equal(serifOf({ motion: spec, shake: { enabled: true } }).motion, undefined);
    assert.equal(serifOf({}).motion, undefined);
  });
});

describe('設定の検証', () => {
  const load = (motion) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'motion-')), 'config.json');
    fs.writeFileSync(file, JSON.stringify({ telops: { serif: { motion } } }));
    try {
      return loadConfig(['--config', file, '--videoId', 'abc123']).telops.serif.motion;
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true });
    }
  };
  it('既定は無効で、知らない演出・壊れた正規表現は止める', () => {
    assert.deepEqual(load({}), { enabled: false, default: { in: 'spread', out: null }, rules: null });
    assert.equal(load({ enabled: true, rules: spec.rules }).rules.length, 2);
    for (const motion of [{ enabled: 'yes' }, { rules: {} }, { default: { in: 'spin' } }, { rules: [{ match: '(' }] }, { rules: [{ in: 'zoom' }] }]) {
      assert.throws(() => load(motion), /telops\.serif\.motion/u);
    }
  });
});
