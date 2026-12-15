import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildAss } from './ass.js';
import { buildCardCommand, planCardRender } from './card.js';
import { DEFAULTS, deepMerge, loadConfig } from './config.js';
import { buildTheaterElements, theaterAudioGraph } from './theater.js';

const size = { width: 1920, height: 1080, fps: 30 };
const theater = (extra = {}) => deepMerge(DEFAULTS, {
  endcaps: { opening: { enabled: true, layout: 'theater', duration: 4.6, title: '題名', subtitle: '副題', theater: extra } },
});

describe('開演の OP（layout: theater）', () => {
  it('幕は openAt から openSec かけて左右へ画面の外まで動き、題名は開く前に消え、飾り幕は最後に消える', () => {
    const elements = buildTheaterElements({ config: theater(), size, duration: 4.6, title: '題名', subtitle: '副題' });
    const curtain = elements.find((el) => el.name === 'theater-curtain');
    const moves = curtain.drawings.map((d) => d.move);
    assert.ok(moves.every((m) => m[4] === 2600 && m[5] === 4000));
    assert.ok(moves.some((m) => m[2] <= -998) && moves.some((m) => m[2] >= 998));
    const title = elements.find((el) => el.name === 'opening-title');
    assert.equal(title.end, 2.55);
    assert.ok(title.layer > Math.max(...curtain.drawings.map((d) => d.layer)));
    const valance = elements.find((el) => el.name === 'theater-valance');
    assert.ok(valance.drawings.every((d) => d.fade[1] === 400));

    const ass = buildAss(elements, size.width, size.height);
    assert.match(ass, /\\move\(0,0,-\d+,0,2600,4000\)/);
    assert.match(ass, /\\blur\d+/);
  });

  it('SE は時刻をずらして無音に重ね、OP の長さに揃えて最後を絞る。無い SE は飛ばす', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theater-'));
    const buzzer = path.join(dir, 'buzzer.mp3');
    fs.writeFileSync(buzzer, '');
    const config = theater({ se: [{ file: buzzer, at: 0.15, volume: 0.8 }, { file: path.join(dir, 'missing.mp3'), at: 2.5 }] });
    const audio = theaterAudioGraph({ config, duration: 4.6, audioIndex: 1 });
    assert.deepEqual(audio.inputs, ['-f', 'lavfi', '-t', '4.6', '-i', 'anullsrc=r=44100:cl=stereo', '-i', buzzer]);
    assert.match(audio.filter, /\[2:a\].*volume=0\.8,adelay=150\|150\[ts0\]/);
    assert.match(audio.filter, /amix=inputs=2:duration=first:dropout_transition=0:normalize=0,atrim=0:4\.6,afade=t=out:st=4\.000:d=0\.600/);
  });

  it('背景は最初のクリップの 1 枚目。本番と still は同じ計画を通り、設定の誤りは止める', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theater-'));
    const src = path.join(dir, 'clip.mp4');
    fs.writeFileSync(src, '');
    const config = deepMerge(theater(), { select: { dataDir: null } });
    const clips = [{ base: 'x', videoId: 'v', sourcePath: src, data: {}, meta: {} }];
    const plan = planCardRender({ kind: 'opening', clips, index: 0, total: 1, config, size, duration: 4.6 });
    assert.match(plan.ass, /\\move/);
    const command = buildCardCommand({ kind: 'opening', clips, assPath: '/tmp/a.ass', outPath: '/tmp/o.mp4', config, size, duration: 4.6 });
    const complex = command[command.indexOf('-filter_complex') + 1];
    assert.match(complex, /anullsrc|amix/);
    const file = path.join(dir, 'config.json');
    const load = (patch) => {
      fs.writeFileSync(file, JSON.stringify(patch));
      return loadConfig(['--config', file, '--videoId', '試験']);
    };
    assert.equal(load({}).endcaps.opening.layout, 'default');
    assert.throws(() => load({ endcaps: { opening: { layout: 'curtain' } } }), /opening\.layout/u);
    assert.throws(() => load({ endcaps: { opening: { layout: 'theater', theater: { se: [{ at: 1 }] } } } }), /theater\.se/u);
  });
});

describe('テロップの演出（やられスタンプ・叫びの揺れ・中央の予告）', () => {
  const enabled = deepMerge(DEFAULTS, {
    telops: {
      progress: { pop: { enabled: true, scale: 1.5, color: 'FF0000' } },
      serif: { shake: { enabled: true, style: 'echo' }, timing: { enabled: true } },
      announce: { enabled: true },
    },
  });
  const clipOf = (data) => ({ base: 'x', videoId: 'v', startTime: 0, endTime: 5, duration: 5, data: { serif: '', ...data }, meta: {} });

  it('deathAt で進行表示を弾ませる。出入りのホイップを避けて 0.3 秒〜終わりの 0.55 秒前に収める', async () => {
    const { progressPop } = await import('./clip.js');
    assert.deepEqual(progressPop({ clip: clipOf({}), config: enabled, duration: 5 }), {});
    assert.deepEqual(progressPop({ clip: clipOf({ deathAt: 2 }), config: DEFAULTS, duration: 5 }), {});
    const pop = progressPop({ clip: clipOf({ deathAt: 2 }), config: enabled, duration: 5 });
    assert.equal(pop.tags, '\\t(2000,2090,\\fscx150\\fscy150\\1c&H000000FF&)\\t(2090,2350,\\fscx100\\fscy100\\1c&H00FFFFFF&)');
    assert.equal(progressPop({ clip: clipOf({ deathAt: 9 }), config: enabled, duration: 5 }).popAt, 4.45);
    assert.equal(progressPop({ clip: clipOf({ deathAt: -1 }), config: enabled, duration: 5 }).popAt, 0.3);
  });

  it('serifBig のかたまりだけ揺らし、残像を重ねる。中央の予告は大きく出て縮む', async () => {
    const { buildClipElements } = await import('./clip.js');
    const timing = { source: 'manual', cues: [{ text: 'あ', start: 0, end: 1 }, { text: 'いい', start: 1, end: 2 }] };
    const elements = buildClipElements({
      clip: clipOf({ serif: 'あ いい', serifTiming: timing, serifBig: [1], announce: '39 回目' }),
      index: 0, total: 1, config: enabled, size, serifRange: null,
    });
    const serifs = elements.filter((el) => el.name === 'serif');
    assert.deepEqual(serifs.map((el) => Boolean(el.shake)), [false, true]);
    const ass = buildAss(elements, { ...size, font: 'Hiragino Sans' });
    const shaken = ass.split('\n').filter((line) => line.includes('いい'));
    assert.ok(shaken.length > 30, `揺れのコマ ${shaken.length}`);
    assert.ok(shaken.some((line) => /\\frz-?[\d.]+/.test(line) && /\\alpha&H/.test(line)));
    assert.equal(ass.split('\n').filter((line) => line.endsWith('}あ')).length, 1);
    assert.match(ass, /\\fscx180\\fscy180\\t\(0,220,\\fscx100\\fscy100\)}39 回目/);
  });
});

describe('開演の題名の飾り（theater.lineStyles）', () => {
  const opts = { lineStyles: ['plate', 'silver', 'gold'], lineSizes: [0.085, 0.12, 0.27], sparkles: 6 };
  const build = (extra = opts) => buildTheaterElements({ config: theater(extra), size, duration: 4.6, title: '梢桃音\nスーパーマリオワールド\nW2-城まとめ', subtitle: '' });

  it('主役（gold）は光・立体の影・縁・グラデーションの帯を下から順の layer で重ね、帯は次の帯と重なる', () => {
    const titles = build().filter((el) => el.name === 'opening-title' && el.text === 'W2-城まとめ');
    const layers = titles.map((el) => el.layer);
    assert.deepEqual([...new Set(layers)], [6, 7, 8, 9]);
    const bands = titles.filter((el) => el.layer === 9);
    assert.equal(bands.length, 20);
    const clips = bands.map((el) => el.tags.match(/\\clip\((\d+),(\d+),(\d+),(\d+)\)/).slice(1).map(Number));
    for (let i = 1; i < clips.length; i++) assert.ok(clips[i][1] < clips[i - 1][3], '帯は隙間なく重なる');
    assert.ok(new Set(bands.map((el) => el.color)).size > 10, '色が上から下へ変わる');
    assert.ok(titles.some((el) => el.posOffset?.dy > 0), '右下へずらした立体の影');
  });

  it('plate はプレートの図形を出し、その行の分だけ高さを取る。星は sparkles の数だけまたたく', () => {
    const elements = build();
    const plate = elements.find((el) => el.name === 'opening-plate');
    assert.ok(plate.drawings.length >= 4);
    const name = elements.find((el) => el.name === 'opening-title' && el.text === '梢桃音');
    const rect = plate.drawingRect;
    assert.ok(Math.abs(rect.y + rect.height / 2 - name.textPos.y) < 1, 'プレートの中心に名前');
    const sparkles = elements.find((el) => el.name === 'opening-sparkles');
    assert.equal(sparkles.drawings.filter((d) => d.tags).length, 6);
    assert.ok(sparkles.drawings.every((d) => d.end === 2.55), '星も題名と一緒に消える');
    const ass = buildAss(elements, size.width, size.height);
    assert.match(ass, /\\t\(\d+,\d+,\\1a&HB0&\)/);
  });

  it('lineStyles が無ければ従来どおり（1 行 1 要素・星なし）', () => {
    const elements = build({ lineSizes: [0.1, 0.12, 0.2] });
    assert.equal(elements.filter((el) => el.name === 'opening-title').length, 3);
    assert.equal(elements.find((el) => el.name === 'opening-sparkles'), undefined);
  });
});
