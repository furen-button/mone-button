import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProject, applyTemplate, parseAssetRef, normalizeStyles, applyStyle } from './thumbnail.js';
import { thumbnailPathsFor } from './summary.js';
const project = (layers) => ({ version: 1, size: { width: 1280, height: 720 }, layers });
test('thumbnail: text gradient defaults and explicit values normalize', () => {
  const normalize = (gradient) => normalizeProject(project([{ id: 't', type: 'text', gradient }])).layers[0];
  assert.deepEqual(normalize({ type: 'linear' }).gradient, {
    type: 'linear', from: '#FFFFFF', to: '#FF4FA0', angle: 0, scope: 'line',
  });
  for (const scope of ['line', 'block']) {
    for (const angle of [-360, 90, 360]) {
      const gradient = { type: 'linear', from: '#abcdef80', to: '#123456', angle, scope };
      const layer = normalize(gradient);
      assert.deepEqual(layer.gradient, gradient);
      assert.equal(layer.color, '#FF4FA0');
    }
  }
  assert.equal(
    normalizeProject(project([{ id: 't', type: 'text', color: '#123456', gradient: { type: 'linear' } }]))
      .layers[0].gradient.to,
    '#123456',
  );
});
test('thumbnail: rejects invalid text gradients', () => {
  for (const gradient of [
    null, [], 'linear', 1, {}, { type: 'radial' },
    ...['red', '#FFF', '#GGGGGG', null, 123].flatMap((value) => [
      { type: 'linear', from: value }, { type: 'linear', to: value },
    ]),
    ...[-361, 361, NaN, Infinity, '90', null].map((angle) => ({ type: 'linear', angle })),
    ...['all', '', null, 1].map((scope) => ({ type: 'linear', scope })),
  ]) {
    assert.throws(() => normalizeProject(project([{ id: 't', type: 'text', gradient }])));
  }
});
test('thumbnail: templates retain text gradients when applying slots', () => {
  const gradient = { type: 'linear', from: '#FFFFFF', to: '#FF4FA0', angle: 45, scope: 'block' };
  const template = project([{ id: 't', type: 'text', slot: 'title', gradient }]);
  assert.deepEqual(normalizeProject(template, { template: true }).layers[0].gradient, gradient);
  const applied = applyTemplate(template, { title: '題' });
  assert.deepEqual(applied.layers[0].gradient, gradient);
  assert.equal(applied.layers[0].text, '題');
});
test('thumbnail: legacy text output is unchanged and undefined patch removes gradient', () => {
  const input = project([{ id: 't', type: 'text' }]);
  const expected = project([{
    id: 't', type: 'text', x: 640, y: 360, rotation: 0, opacity: 1, hidden: false, locked: false,
    text: 'タイトル', font: 'Dela Gothic One', weight: 400, size: 100, color: '#FF4FA0',
    emphasisColor: '#FFD800', outlines: [], lineHeight: 1.1, letterSpacing: 0, align: 'left',
  }]);
  assert.deepEqual(normalizeProject(input), expected);
  assert.deepEqual(normalizeProject(input, { template: true }), expected);
  const enabled = normalizeProject(project([{ ...input.layers[0], gradient: { type: 'linear' } }]));
  const disabled = normalizeProject(project([{ ...enabled.layers[0], gradient: undefined }]));
  assert.deepEqual(disabled, expected);
  assert.equal(Object.hasOwn(disabled.layers[0], 'gradient'), false);
  assert.equal(JSON.stringify(disabled).includes('gradient'), false);
});
test('thumbnail: validates bounds, types, ids and references', () => {
  for (const layer of [
    { id: 'x', type: 'text', size: NaN },
    { id: 'x', type: 'image', src: 'https://evil' },
    { id: 'x', type: 'rect', opacity: 2 },
    { id: 'x', type: 'text', hidden: 'yes' },
  ]) {
    assert.throws(() => normalizeProject(project([layer])));
  }
  assert.throws(() =>
    normalizeProject(
      project([
        { id: 'x', type: 'rect' },
        { id: 'x', type: 'rect' },
      ]),
    ),
  );
  assert.throws(() => normalizeProject(project(Array(81).fill({}))));
  assert.equal(parseAssetRef('face:../bad.png'), null);
});
test('thumbnail: template cannot point at temporary assets or contain slot src', () => {
  for (const src of ['frame:' + 'a'.repeat(40), 'image:' + 'a'.repeat(32)]) {
    assert.throws(() => normalizeProject(project([{ id: 'x', type: 'image', src }]), { template: true }));
  }
  assert.throws(() =>
    normalizeProject(project([{ id: 'x', type: 'image', slot: 'face', src: 'face:mone/a.png' }]), { template: true }),
  );
  assert.equal(
    normalizeProject(project([{ id: 'x', type: 'image', src: 'face:mone/a.png' }]), { template: true }).layers[0].src,
    'face:mone/a.png',
  );
});
test('thumbnail: apply slots without mutating template; sidecar names', () => {
  const template = project([
    { id: 't', type: 'text', slot: 'title' },
    { id: 'f', type: 'image', slot: 'frame' },
  ]);
  const result = applyTemplate(template, {
    title: '{やられ}集',
    frame: { src: 'frame:' + 'a'.repeat(40), recipe: { source: 'cache:abc', at: 3, upscale: 'none' } },
  });
  assert.equal(result.layers[0].text, '{やられ}集');
  assert.equal(result.layers[1].recipe.at, 3);
  assert.equal(template.layers[1].src, undefined);
  assert.deepEqual(thumbnailPathsFor('output/日本語.mp4'), {
    jpg: 'output/日本語.thumbnail.jpg',
    png: 'output/日本語.thumbnail.png',
    json: 'output/日本語.thumbnail.json',
  });
});

import fs from 'node:fs';
import path from 'node:path';
test('thumbnail: all shipped templates validate and apply every slot', () => {
  const dir = new URL('./thumbnail-templates/', import.meta.url);
  for (const name of fs.readdirSync(dir)) {
    const template = JSON.parse(fs.readFileSync(new URL(name, dir), 'utf8'));
    assert.ok(normalizeProject(template, { template: true }).layers.length);
    const applied = applyTemplate(template, {
      title: '題',
      subtitle: '副題',
      face: 'face:mone/test.png',
      frame: 'frame:' + 'a'.repeat(40),
    });
    assert.ok(
      applied.layers.some((l) => l.slot === 'title' && l.text === '題'),
      path.basename(name),
    );
  }
});
test('thumbnail: layer name is optional, trimmed, and capped at 60 characters', () => {
  const normalize = (name) => normalizeProject(project([{ id: 'r', type: 'rect', name }])).layers[0];
  assert.equal('name' in normalize(undefined), false);
  assert.equal('name' in normalize('   '), false);
  assert.equal(normalize('  コメント1 縁 ').name, 'コメント1 縁');
  assert.equal(normalize('あ'.repeat(60)).name.length, 60);
  assert.throws(() => normalize('あ'.repeat(61)));
  assert.throws(() => normalize(3));
});
test('thumbnail: skew, horizontal scale and outline blur are optional and omitted at defaults', () => {
  const normalize = (extra) => normalizeProject(project([{ id: 't', type: 'text', ...extra }])).layers[0];
  const plain = normalize({ outlines: [{ width: 8, color: '#000000' }] });
  // 既定の値は保存しない（前の形式と同じ JSON になる）。
  assert.equal('skewX' in plain, false);
  assert.equal('scaleX' in plain, false);
  assert.deepEqual(plain.outlines, [{ width: 8, color: '#000000' }]);
  const styled = normalize({ skewX: -12, scaleX: 0.85, outlines: [{ width: 8, color: '#FFFFFF', blur: 6 }] });
  assert.equal(styled.skewX, -12);
  assert.equal(styled.scaleX, 0.85);
  assert.equal(styled.outlines[0].blur, 6);
  assert.throws(() => normalize({ skewX: 46 }));
  assert.throws(() => normalize({ scaleX: 0.2 }));
  assert.throws(() => normalize({ outlines: [{ width: 1, blur: 51 }] }));
});
test('thumbnail: comment and shape parts normalize with defaults', () => {
  const [comment, reply, shape] = normalizeProject(
    project([
      { id: 'c', type: 'comment', icon: '#1E8FE8', text: '起きてる？', font: 'Noto Sans JP', weight: 900 },
      { id: 'r', type: 'comment', w: 770, h: 140 },
      { id: 's', type: 'shape', shape: 'arrow' },
    ]),
  ).layers;
  assert.equal(comment.icon, '#1E8FE8');
  assert.equal(comment.w, 620);
  assert.equal(comment.edgeWidth, 5);
  assert.equal(comment.weight, 900);
  assert.equal('icon' in reply, false);
  assert.equal(reply.h, 140);
  assert.deepEqual(
    { shape: shape.shape, w: shape.w, h: shape.h, fill: shape.fill, strokeWidth: shape.strokeWidth },
    { shape: 'arrow', w: 300, h: 200, fill: '#FFFFFF', strokeWidth: 6 },
  );
  assert.throws(() => normalizeProject(project([{ id: 's', type: 'shape', shape: 'star' }])));
  assert.throws(() => normalizeProject(project([{ id: 'c', type: 'comment', slot: 'title' }])));
});
test('thumbnail: text styles keep unique names and apply only the look', () => {
  const styles = normalizeStyles({
    version: 1,
    styles: [{ name: ' 黄の題字 ', style: { font: 'Noto Sans JP', weight: 900, color: '#FFF200', skewX: -8 } }],
  });
  assert.equal(styles.styles[0].name, '黄の題字');
  assert.equal(styles.styles[0].style.skewX, -8);
  assert.throws(() => normalizeStyles({ version: 1, styles: [{ name: 'a', style: {} }, { name: 'a', style: {} }] }));
  assert.throws(() => normalizeStyles({ version: 1, styles: [{ name: '', style: {} }] }));
  const layer = normalizeProject(
    project([
      {
        id: 't',
        type: 'text',
        text: '本文',
        size: 80,
        x: 10,
        scaleX: 0.8,
        gradient: { type: 'linear', from: '#FFFFFF', to: '#000000' },
      },
    ]),
  ).layers[0];
  const applied = applyStyle(layer, styles.styles[0].style);
  // 本文・大きさ・位置は残し、見た目だけを替える。スタイルに無い斜体以外の任意の項目は外す。
  assert.equal(applied.text, '本文');
  assert.equal(applied.size, 80);
  assert.equal(applied.x, 10);
  assert.equal(applied.color, '#FFF200');
  assert.equal(applied.skewX, -8);
  assert.equal('scaleX' in applied, false);
  assert.equal('gradient' in applied, false);
});

test('thumbnail: groups keep members adjacent and drop empty groups', () => {
  const base = { version: 1, size: { width: 1280, height: 720 } };
  const project = normalizeProject({
    ...base,
    groups: [{ id: 'g1', name: ' コメント ' }, { id: 'empty' }],
    layers: [
      { id: 'a', type: 'rect', group: 'g1' },
      { id: 'b', type: 'rect' },
      { id: 'c', type: 'rect', group: 'g1' },
      { id: 'd', type: 'rect', group: 'g2' },
    ],
  });
  // g1 はいちばん手前の c の位置に集まる。宣言の無い g2 は名前無しで足す。
  assert.deepEqual(project.layers.map((l) => l.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(project.groups, [{ id: 'g1', name: 'コメント' }, { id: 'g2' }]);
  assert.equal(normalizeProject({ ...base, layers: [{ id: 'a', type: 'rect' }] }).groups, undefined);
  assert.throws(() => normalizeProject({ ...base, layers: [{ id: 'a', type: 'rect', group: 'x y' }] }));
  assert.throws(() => normalizeProject({ ...base, groups: [{ id: 'g' }, { id: 'g' }], layers: [] }));
});

