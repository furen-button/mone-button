import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fxConfig } from './fx.js';
import { kfExpr, PALETTES, scrollExpr, scrollX, stripLayout, stripWidth } from './index.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'projects');
const projects = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'))
  .map((f) => [f, JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))]);

// ffmpeg の式を JS で評価する（clip と四則演算だけ）
function evalExpr(expr, t) {
  const js = expr.replaceAll('clip(', 'Math.min(Math.max(').replace(/,0,1\)/g, ',0),1)');
  return Function('t', `const gte = (a, b) => (a >= b ? 1 : 0); return ${js}`)(t);
}

test('kfExpr はキーフレームの折れ線と同じ値になる', () => {
  const kf = [[1, 0], [3, 1], [3, 0.5], [7, 0.5], [9, 2]];
  const js = kfExpr(kf).replaceAll('if(', 'iff(').replaceAll('lt(', 'lt(');
  const f = Function('t', 'const iff=(c,a,b)=>c?a:b; const lt=(a,b)=>a<b; return ' + js);
  const ref = (t) => {
    if (t < 1) return 0;
    if (t < 3) return (t - 1) / 2;
    if (t < 7) return 0.5;
    if (t < 9) return 0.5 + 1.5 * (t - 7) / 2;
    return 2;
  };
  for (let t = 0; t <= 10; t += 0.25) assert.ok(Math.abs(f(t) - ref(t)) < 1e-9, `t=${t}`);
});

for (const [file, project] of projects) {
  test(`${file}: 列は時刻順で範囲内、1 列に収まる字数`, () => {
    const { columns, source } = project;
    columns.forEach(([t, text, kind], i) => {
      assert.ok(t >= source.start && t <= source.end, `${text} の時刻 ${t} が範囲外`);
      if (i > 0) assert.ok(t > columns[i - 1][0], `${text} が前の列より早い`);
      assert.ok([...text].length <= (kind === 'note' ? 22 : 16), `${text} が長すぎる`);
    });
  });

  test(`${file}: 読み始めから 1 秒後にはその列が読む位置に来ている`, () => {
    const { source } = project;
    const columns = project.columns.filter(([, , kind]) => kind !== 'dark' && kind !== 'off');
    const breaks = project.scenes?.scriptBreaks || [];
    const expr = scrollExpr(columns, source.start, breaks);
    const { xs, last, width } = stripLayout(columns, breaks);
    assert.equal(stripWidth(0, columns, breaks), width);
    columns.forEach(([t], i) => {
      const local = t - source.start + 1;
      const x = scrollX(columns, source.start, local, breaks);
      assert.ok(Math.abs(evalExpr(expr, local) - x) < 1e-6);
      // 列 i の中心 = MARGIN + last - xs[i] + PITCH/2。読む位置は x + CX。
      const next = columns[i + 1]?.[0];
      if (next === undefined || next - t > 1.5) {
        const center = 840 + 84 + last - xs[i] + 42;
        assert.ok(Math.abs(x + 250 - center) < 1, `列 ${i} が読む位置にない`);
      }
      assert.ok(x >= 0 && x + 840 <= width);
    });
  });

  if (project.scenes?.scriptBreaks) {
    test(`${file}: 場面の切れ目の前後の列は同時に画面に出ない`, () => {
      const { source } = project;
      const columns = project.columns.filter(([, , kind]) => kind !== 'dark' && kind !== 'off');
      const breaks = project.scenes.scriptBreaks;
      const { xs, last } = stripLayout(columns, breaks);
      for (const b of breaks) {
        const i = columns.findIndex(([t]) => t >= b);
        for (const local of [b - source.start - 0.01, b - source.start + 0.01]) {
          const x = scrollX(columns, source.start, local, breaks);
          const seen = (j) => { const left = 840 + 84 + last - xs[j] - x; return left > -84 && left < 840; };
          assert.ok(!(seen(i - 1) && seen(i)), `${b} の前後が同時に見える`);
        }
      }
    });
  }

  if (project.scenes) {
    test(`${file}: 演出の時刻は範囲内、パネルの色は定義済み`, () => {
      const { scenes, source } = project;
      const end = source.end + (scenes.ending?.epilogue || 0);
      const inRange = (t, what) => assert.ok(t >= source.start - 1 && t <= end, `${what} の時刻 ${t} が範囲外`);
      for (const [t, name] of scenes.palette || []) {
        inRange(t, name);
        assert.ok(PALETTES[name], `パネルの色 ${name} が無い`);
      }
      for (const w of scenes.washes || []) {
        inRange(w.from, w.shape);
        assert.ok(w.to > w.from);
      }
      for (const s of scenes.sounds || []) inRange(s.from, s.file);
      const lines = scenes.blackout?.lines || [];
      lines.forEach((l, i) => {
        inRange(l.at, l.text);
        if (i > 0) assert.ok(l.at > lines[i - 1].at, `${l.text} が前の行より早い`);
      });
    });

    test(`${file}: 心音の脈は鳴っている間だけ`, () => {
      const layout = { sparkleX: 0, sparkleY: 0 };
      const fx = fxConfig(project, { start: project.source.start, duration: 300, layout });
      const hb = fx.heartbeat;
      if (!hb) return;
      assert.ok(hb.beats.length > 4);
      hb.beats.forEach((b, i) => {
        assert.ok(b >= hb.from && b <= hb.to);
        if (i > 0) assert.ok(b > hb.beats[i - 1]);
      });
    });
  }
}
