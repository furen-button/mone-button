import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfig } from './config.js';

function loader(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  return (effects, argv = []) => {
    fs.writeFileSync(file, JSON.stringify({ effects }));
    return loadConfig(['--config', file, '--videoId', 'test', ...argv]);
  };
}

describe('オチ・冒頭 SE の設定', () => {
  it('既定無効と CLI の有効・無効、ほかの演出との共存', (t) => {
    const load = loader(t);
    assert.equal(load({}).effects.punchFx.enabled, false);
    assert.equal(load({}).effects.startSe, null);
    const config = load({}, ['--punch-fx', '--zoom', '--no-enhance']);
    assert.equal(config.effects.punchFx.enabled, true);
    assert.equal(config.effects.zoom.enabled, true);
    assert.equal(config.effects.enhance.enabled, false);
    assert.equal(load({ punchFx: { enabled: true } }, ['--no-punch-fx']).effects.punchFx.enabled, false);
    assert.equal(load({ punchFx: { se: null } }).effects.punchFx.se, null);
    const overrides = { test: { punch: 0, punchEnd: 1, off: false, focusY: 0.6, se: false } };
    assert.deepEqual(load({ punchFx: { overrides } }).effects.punchFx.overrides, overrides);
    assert.equal(load({ startSe: { file: 'se.mp3' } }).effects.startSe.file, 'se.mp3');
  });
  it('focus の型・範囲・最短最長の関係を検証する', (t) => {
    const load = loader(t);
    const invalid = [
      ['enabled', 1], ['minSec', -1], ['maxSec', '2'], ['tail', -1],
      ['gapX', 101], ['gapY', -1], ['lineCount', 1.5], ['lineWidth', 0],
      ['variation', 101], ['frequency', 0], ['color', 'invalid'], ['fade', -1],
      ['centerY', 1.1], ['shadow', 10], ['shadowBlur', -1],
    ];
    for (const [key, value] of invalid) {
      assert.throws(() => load({ punchFx: { focus: { [key]: value } } }),
        new RegExp(`effects\\.punchFx\\.focus\\.${key}`));
    }
    assert.throws(() => load({ punchFx: { focus: { minSec: 3, maxSec: 2 } } }), /maxSec/u);
    assert.throws(() => load({ punchFx: { enabled: 'yes' } }), /punchFx.enabled/u);
    assert.throws(() => load({ punchFx: null }), /punchFx/u);
    assert.throws(() => load({ punchFx: { focus: null } }), /focus/u);
    assert.equal(load({ punchFx: { focus: { shadow: null } } }).effects.punchFx.focus.shadow, null);
  });
  it('overrides と SE の不正値を拒否する', (t) => {
    const load = loader(t);
    for (const override of [null, 1, { punch: -1 }, { punchEnd: '1' },
      { punch: 2, punchEnd: 1 }, { off: 1 }, { focusY: 2 }, { se: true }, { unknown: 1 }]) {
      assert.throws(() => load({ punchFx: { overrides: { test: override } } }), /overrides/u);
    }
    assert.throws(() => load({ punchFx: { overrides: [] } }), /overrides/u);
    for (const se of [false, { file: '' }, { file: 'se', volume: -1 }, { file: 'se', lead: -1 }]) {
      assert.throws(() => load({ punchFx: { se } }), /punchFx.se/u);
    }
    for (const startSe of [false, { file: '' }, { file: 'se', at: -1 },
      { file: 'se', volume: '1' }, { file: 'se', fadeOut: 0 }, { file: 'se', fadeOut: -1 }]) {
      assert.throws(() => load({ startSe }), /effects.startSe/u);
    }
  });
});
