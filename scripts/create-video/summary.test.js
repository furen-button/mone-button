import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadConfig } from './config.js';

import {
  resolveUpload,
  buildQuarterChapters,
  selectYoutubeDescription,
  writeSummary,
  buildChapters,
  buildClipSources,
  buildMeta,
  buildSources,
  buildSummaryEntry,
  chapterLabelFor,
  groupClipChapters,
  renderCommentList,
  renderYoutubeDescription,
  summaryPathsFor,
} from './summary.js';

function entry(atSec, videoId, title, serif = 'せりふ') {
  return {
    atSec,
    base: `${videoId}-${atSec}`,
    serif,
    videoId,
    title,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
    uploadDate: '20240622',
    clipUrl: `https://youtube.com/watch?v=${videoId}&t=${atSec}s`,
  };
}

describe('チャプターの整数秒境界', () => {
  for (const by of ['clip', 'stream']) {
    it(`${by}: 丸め後に末尾が 9.6 秒になる場合は結合し、3 個未満なら省く`, () => {
      const entries = [0, 10.6, 20.6].map((sec, i) => entry(sec, `v${i}`, `配信${i}`));
      const result = buildChapters(entries, 30.6, { by, minSec: 10 });
      assert.deepEqual(result.chapters, []);
      assert.equal(result.warnings.length, 1);
    });

    it(`${by}: 末尾の実尺が 10 秒ちょうどなら結合しない`, () => {
      const entries = [0, 10.6, 20.6].map((sec, i) => entry(sec, `v${i}`, `配信${i}`));
      assert.deepEqual(buildChapters(entries, 31, { by }).chapters.map((c) => c.sec), [0, 11, 21]);
    });

    it(`${by}: 内部の境界は丸めてから判定し、出力の各区間が minSec を満たす`, () => {
      const entries = [0, 10.49, 20.51, 30.49].map((sec, i) => entry(sec, `v${i}`, `配信${i}`));
      const { chapters, warnings } = buildChapters(entries, 40.49, { by });
      assert.deepEqual(warnings, []);
      assert.deepEqual(chapters.map((c) => c.sec), by === 'clip' ? [0, 10, 21] : [0, 10, 30]);
      for (const [i, chapter] of chapters.entries()) {
        const end = chapters[i + 1]?.sec ?? 40.49;
        assert.ok(end - chapter.sec >= 10);
      }
    });

    it(`${by}: OP があっても先頭は 0 秒から長さを測る`, () => {
      const entries = [3, 10.4, 20.4].map((sec, i) => entry(sec, `v${i}`, `配信${i}`));
      assert.deepEqual(buildChapters(entries, 30, { by }).chapters.map((c) => c.sec), [0, 10, 20]);
    });
  }

  it('clip のまとまりは丸め後に短い末尾を直前へ結合する', () => {
    const entries = [0, 10.6, 20.6].map((sec, i) => entry(sec, `v${i}`, `配信${i}`));
    const groups = groupClipChapters(entries, 30.6);
    assert.deepEqual(groups.map((g) => [g.start, g.end]), [[0, 11], [11, 30.6]]);
  });
});

describe('chapterLabelFor', () => {
  it('先頭の【】を見出しに、末尾の【演者名】を落とす', () => {
    assert.equal(
      chapterLabelFor('【初配信】これはきっと運命の出会い【梢桃音/にじさんじ】'),
      '初配信 - これはきっと運命の出会い',
    );
  });

  it('先頭の【】しかないときはその中身だけを使う', () => {
    assert.equal(chapterLabelFor('【雑談】【梢桃音/にじさんじ】'), '雑談');
  });

  it('【】が無いタイトルはそのまま使う', () => {
    assert.equal(chapterLabelFor('ふつうのタイトル'), 'ふつうのタイトル');
  });
});

describe('buildChapters（by: stream）', () => {
  const stream = { by: 'stream' };

  it('videoId の変わり目で切り、先頭は必ず 0:00 にする', () => {
    const entries = [
      entry(1.5, 'aaa', 'A'), entry(20, 'aaa', 'A'),
      entry(40, 'bbb', 'B'),
      entry(70, 'ccc', 'C'),
    ];
    const { chapters, warnings } = buildChapters(entries, 100, stream);
    assert.deepEqual(warnings, []);
    assert.deepEqual(chapters.map((c) => [c.time, c.videoId]), [
      ['0:00', 'aaa'], ['0:40', 'bbb'], ['1:10', 'ccc'],
    ]);
  });

  it('10 秒未満の区間は直前へ吸収する', () => {
    const entries = [
      entry(0, 'aaa', 'A'),
      entry(30, 'bbb', 'B'),
      entry(33, 'ccc', 'C'),
      entry(60, 'ddd', 'D'),
    ];
    const { chapters } = buildChapters(entries, 100, stream);
    // bbb は 30→33 秒の 3 秒しかないので直前の aaa に吸収される
    assert.deepEqual(chapters.map((c) => c.videoId), ['aaa', 'ccc', 'ddd']);
  });

  it('先頭が短いときは後続へ寄せたうえで 0:00 を保つ', () => {
    const entries = [
      entry(0, 'aaa', 'A'),
      entry(4, 'bbb', 'B'),
      entry(40, 'ccc', 'C'),
      entry(70, 'ddd', 'D'),
    ];
    const { chapters } = buildChapters(entries, 100, stream);
    assert.equal(chapters[0].sec, 0);
    assert.equal(chapters[0].videoId, 'bbb');
  });

  it('最終チャプターの長さは総尺から測る', () => {
    const entries = [entry(0, 'aaa', 'A'), entry(30, 'bbb', 'B'), entry(60, 'ccc', 'C')];
    const short = buildChapters(entries, 63, stream).chapters;
    // ccc が 3 秒しかないので bbb に吸収され、3 個未満になって省かれる
    assert.deepEqual(short, []);
    const enough = buildChapters(entries, 90, stream).chapters;
    assert.equal(enough.length, 3);
  });

  it('3 個未満になったら警告してチャプターを省く', () => {
    const entries = [entry(0, 'aaa', 'A'), entry(30, 'bbb', 'B')];
    const { chapters, warnings } = buildChapters(entries, 60, stream);
    assert.deepEqual(chapters, []);
    assert.equal(warnings.length, 1);
  });

  it('labels で videoId ごとに名前を上書きできる', () => {
    const entries = [entry(0, 'aaa', 'A'), entry(30, 'bbb', 'B'), entry(60, 'ccc', 'C')];
    const { chapters } = buildChapters(entries, 90, { ...stream, labels: { bbb: '手書きの名前' } });
    assert.equal(chapters[1].label, '手書きの名前');
  });
});

describe('buildChapters（by: clip、既定）', () => {
  it('セリフごとに切り、10 秒未満は前から順にまとめて見出しを「 / 」でつなぐ', () => {
    const entries = [
      entry(1.5, 'aaa', 'A', 'いち'), entry(5, 'aaa', 'A', 'に'), entry(15, 'aaa', 'A', 'さん'),
      entry(30, 'bbb', 'B', 'よん'), entry(33, 'bbb', 'B', 'ご'), entry(45, 'ccc', 'C', 'ろく'),
    ];
    const { chapters, warnings } = buildChapters(entries, 60);
    // 先頭は 0:00 から測るので、いち（0〜5 秒）は に と合わせて 15 秒になる。
    assert.deepEqual(warnings, []);
    assert.deepEqual(chapters.map((c) => [c.time, c.label]), [
      ['0:00', 'いち / に'], ['0:15', 'さん'], ['0:30', 'よん / ご'], ['0:45', 'ろく'],
    ]);
  });

  it('末尾だけ短く残ったら直前へ寄せる', () => {
    const entries = [
      entry(0, 'aaa', 'A', 'いち'), entry(12, 'aaa', 'A', 'に'),
      entry(24, 'bbb', 'B', 'さん'), entry(36, 'bbb', 'B', 'よん'),
    ];
    const { chapters } = buildChapters(entries, 40);
    assert.deepEqual(chapters.map((c) => c.label), ['いち', 'に', 'さん / よん']);
  });

  it('クリップ名と URL を持ち、labels はチャプター先頭のクリップ名で見出しを上書きする', () => {
    const entries = [entry(0, 'aaa', 'A', 'いち'), entry(5, 'aaa', 'A', 'に'), entry(12, 'bbb', 'B'), entry(30, 'ccc', 'C')];
    const { chapters } = buildChapters(entries, 45, { labels: { 'bbb-12': '手書きの名前' } });
    assert.deepEqual(chapters[0].bases, ['aaa-0', 'aaa-5']);
    assert.deepEqual(chapters[0].urls, ['https://youtube.com/watch?v=aaa&t=0s', 'https://youtube.com/watch?v=aaa&t=5s']);
    assert.equal(chapters[1].label, '手書きの名前');
  });

  it('セリフが空のクリップだけのチャプターは配信タイトルから見出しを作る', () => {
    const entries = [
      entry(0, 'aaa', '【雑談】ほげ【梢桃音/にじさんじ】', ''), entry(15, 'bbb', 'B'), entry(30, 'ccc', 'C'),
    ];
    assert.equal(buildChapters(entries, 45).chapters[0].label, '雑談 - ほげ');
  });
});

describe('buildClipSources', () => {
  it('動画ごとにまとめて初登場の URL だけを出し、チャプターが 3 個未満で省かれても出典は残す', () => {
    const entries = [entry(0, 'aaa', 'A', 'いち'), entry(4, 'aaa', 'A', 'に'), entry(15, 'bbb', 'B', 'さん')];
    assert.deepEqual(buildChapters(entries, 30).chapters, []);
    assert.deepEqual(buildClipSources(entries), [
      { label: 'いち / に', url: 'https://youtube.com/watch?v=aaa&t=0s' },
      { label: 'さん', url: 'https://youtube.com/watch?v=bbb&t=15s' },
    ]);
  });

  it('チャプターの切れ目とは関係なく、離れて再登場した動画も初登場の位置にまとめる', () => {
    const entries = [
      entry(0, 'aaa', 'A', 'いち'), entry(20, 'bbb', 'B', 'に'),
      entry(25, 'bbb', 'B', 'さん'), entry(40, 'aaa', 'A', 'よん'),
    ];
    assert.deepEqual(buildChapters(entries, 60).chapters.map((c) => c.label), ['いち', 'に / さん', 'よん']);
    assert.deepEqual(buildClipSources(entries), [
      { label: 'いち / よん', url: 'https://youtube.com/watch?v=aaa&t=0s' },
      { label: 'に / さん', url: 'https://youtube.com/watch?v=bbb&t=20s' },
    ]);
  });

  it('セリフが無ければ配信タイトルを見出しにし、videoId の無いクリップはまとめない', () => {
    const entries = [
      entry(0, 'aaa', '【雑談】ほげ【梢桃音/にじさんじ】', ''),
      { ...entry(10, '', 'B', 'に'), clipUrl: 'https://example.test/1' },
      { ...entry(20, '', 'C', 'さん'), clipUrl: 'https://example.test/2' },
    ];
    assert.deepEqual(buildClipSources(entries), [
      { label: '雑談 - ほげ', url: 'https://youtube.com/watch?v=aaa&t=0s' },
      { label: 'に', url: 'https://example.test/1' },
      { label: 'さん', url: 'https://example.test/2' },
    ]);
  });
});

describe('buildMeta のチャプター', () => {
  it('by: clip のチャプターはクリップ名と出典 URL も残す', () => {
    const entries = [entry(0, 'aaa', 'A'), entry(15, 'bbb', 'B'), entry(30, 'ccc', 'C')];
    const { chapters } = buildChapters(entries, 45);
    const meta = buildMeta({ entries, chapters, sources: [], summary: {}, totalSec: 45, videoOutPath: '/tmp/x.mp4' });
    assert.deepEqual(meta.chapters[1], {
      sec: 15, time: '0:15', label: 'せりふ', bases: ['bbb-15'], urls: ['https://youtube.com/watch?v=bbb&t=15s'],
    });
  });
});

describe('buildSources', () => {
  it('配信単位でまとめ、初出の順を保つ', () => {
    const entries = [entry(0, 'aaa', 'A'), entry(10, 'bbb', 'B'), entry(20, 'aaa', 'A')];
    assert.deepEqual(buildSources(entries).map((s) => s.videoId), ['aaa', 'bbb']);
  });
});

describe('renderYoutubeDescription', () => {
  const chapters = [{ sec: 0, time: '0:00', label: 'A' }, { sec: 30, time: '0:30', label: 'B' }];
  const sources = [{ title: 'A の配信', url: 'https://example.test/a' }];

  it('設定が空の節は見出しごと落とす', () => {
    const text = renderYoutubeDescription({ chapters, sources, summary: {} });
    assert.ok(!text.includes('◆ボタンで遊べるサイト'));
    assert.ok(!text.includes('◆梢桃音さん 公式チャンネル'));
    assert.ok(!text.includes('null'));
    assert.ok(text.includes('◆チャプター'));
    assert.ok(text.includes('◆出典（配信一覧）'));
  });

  it('設定した URL と文言を出す', () => {
    const text = renderYoutubeDescription({
      chapters,
      sources,
      summary: {
        intro: 'どうも', notice: '※非公式', siteUrl: 'https://example.test/site',
        officialChannelUrl: 'https://example.test/ch', footer: ['#タグ'],
      },
    });
    assert.ok(text.startsWith('どうも\n※非公式'));
    assert.match(text, /^https:\/\/example\.test\/site$/m);
    const order = ['◆チャプター', '◆出典', '◆梢桃音さん 公式チャンネル', '◆ボタンで遊べるサイト「もねボタン」', '#タグ'].map((h) => text.indexOf(h));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), `節の順番: ${order}`);
    assert.ok(text.trimEnd().endsWith('#タグ'));
  });

  it('チャプターが空なら節ごと出さない', () => {
    const text = renderYoutubeDescription({ chapters: [], sources, summary: {} });
    assert.ok(!text.includes('◆チャプター'));
  });

  it('clipSources があれば動画ごとに見出しと URL を並べ、配信一覧は出さない', () => {
    const clipSources = [
      { label: 'いち / に', url: 'https://example.test/1' },
      { label: 'さん', url: 'https://example.test/3' },
    ];
    const text = renderYoutubeDescription({ chapters, sources, clipSources, summary: {} });
    assert.ok(text.includes('◆出典\nいち / に\nhttps://example.test/1\n\nさん\nhttps://example.test/3'));
    assert.ok(!text.includes('◆出典（配信一覧）'));
    // 出典の見出しに時刻を付けると、YouTube がそれもチャプターとして読み取ってしまう。
    const sourceLines = text.split('◆出典\n')[1].split('\n');
    assert.ok(sourceLines.every((line) => !/^\d+:\d{2}/.test(line)));
  });
});

describe('renderCommentList', () => {
  const entries = Array.from({ length: 40 }, (_, i) => entry(i * 5, 'aaa', 'A', `せりふ${i}`));

  it('上限内なら 1 つにまとめる', () => {
    assert.equal(renderCommentList(entries, 5000).length, 1);
  });

  it('上限を超えたら空行の区切りで分割し、どの塊も上限に収まる', () => {
    const chunks = renderCommentList(entries, 600);
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 600, `chunk が ${chunk.length} 文字`);
    }
  });

  it('分割しても取りこぼさない', () => {
    const chunks = renderCommentList(entries, 600);
    const joined = chunks.join('');
    for (const e of entries) {
      assert.ok(joined.includes(e.serif), `${e.serif} が欠落`);
    }
  });
});

describe('summaryPathsFor', () => {
  it('出力 mp4 と同じ場所に 3 系統を並べる', () => {
    const paths = summaryPathsFor('/tmp/out/matome-01.mp4');
    assert.equal(paths.youtube, '/tmp/out/matome-01.youtube.txt');
    assert.equal(paths.comment, '/tmp/out/matome-01.comment.txt');
    assert.equal(paths.meta, '/tmp/out/matome-01.meta.json');
  });
});

describe('chapterLabelFor の実データ変種', () => {
  it('末尾が 『』 表記の配信でも落とし、残った区切り記号も取る', () => {
    assert.equal(
      chapterLabelFor('#梢桃音3D お披露目 - 魔法のお守り-  『 にじさんじ / 梢桃音 』'),
      '#梢桃音3D お披露目 - 魔法のお守り',
    );
  });
});

describe('同じ配信が再登場するチャプター', () => {
  // 総集編は末尾に名場面を集めるため、既出の配信がもう一度チャプターになる。
  it('labels を "videoId#N" で出現回ごとに上書きできる', () => {
    const entries = [
      entry(0, 'aaa', 'A'), entry(30, 'bbb', 'B'), entry(60, 'aaa', 'A'),
    ];
    const { chapters } = buildChapters(entries, 90, {
      by: 'stream',
      labels: { 'aaa#2': 'フィナーレ' },
    });
    assert.deepEqual(chapters.map((c) => c.label), ['A', 'B', 'フィナーレ']);
    assert.deepEqual(chapters.map((c) => c.occurrence), [1, 1, 2]);
  });

  it('videoId 指定は全出現に効き、#N 指定が優先される', () => {
    const entries = [
      entry(0, 'aaa', 'A'), entry(30, 'bbb', 'B'), entry(60, 'aaa', 'A'),
    ];
    const { chapters } = buildChapters(entries, 90, {
      by: 'stream',
      labels: { aaa: '共通', 'aaa#2': '個別' },
    });
    assert.deepEqual(chapters.map((c) => c.label), ['共通', 'B', '個別']);
  });
});

describe('分割した固定コメントの出典', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    atSec: i * 5,
    serif: `せりふ${i}`,
    videoId: 'aaa',
    title: '配信タイトルA',
    clipUrl: `https://example.test/${i}`,
  }));

  it('どの塊も先頭に配信タイトルを出す', () => {
    const chunks = renderCommentList(entries, 400);
    assert.ok(chunks.length > 1);
    for (const [i, chunk] of chunks.entries()) {
      const firstBlock = chunk.split('\n\n')[0].split('\n');
      assert.equal(firstBlock[1], '配信タイトルA', `chunk${i + 1} に出典が無い`);
    }
  });

  it('先頭へタイトルを足しても上限を超えない', () => {
    for (const limit of [300, 400, 700]) {
      for (const chunk of renderCommentList(entries, limit)) {
        assert.ok(chunk.length <= limit, `limit=${limit} で ${chunk.length} 文字`);
      }
    }
  });

  it('途中の同じ配信ではタイトルを繰り返さない', () => {
    const [chunk] = renderCommentList(entries, 100000);
    assert.equal(chunk.split('配信タイトルA').length - 1, 1);
  });
});

describe('buildSummaryEntry の強調記法', () => {
  it('serif の {語} / {語|RRGGBB} は記号を落として固定コメントに出す', () => {
    const clip = {
      videoId: 'abc',
      startTime: 12,
      meta: { title: '配信', uploadDate: '20240622' },
      data: { serif: 'なんか{キャサリン}が今\n{すごい|9B59D0}気に' },
    };
    assert.equal(buildSummaryEntry(clip, 0).serif, 'なんかキャサリンが今 すごい気に');
  });
});

describe('アップロード用タイトル', () => {
  it('全ひな形とカテゴリ・配信タイトル・日付・分割数を解決する', () => {
    const { upload, warnings } = resolveUpload({
      entries: [entry(0, 'a', '【雑談】こんにちは【梢桃音/にじさんじ】', '{強調|FF0000}\nつぎ'), entry(10, 'b', 'B')],
      config: { select: { categories: ['侍', 'やられ'] }, upload: { title: '{category}/{title}/{date}/{serif}/{n}/{part}/{parts}', categoryId: '22', containsSyntheticMedia: true } },
      part: 3, parts: 12,
    });
    assert.equal(upload.title, '侍・やられ/雑談 - こんにちは/2024/06/22/強調 つぎ/2/3/12');
    assert.equal(upload.categoryId, '22');
    assert.equal(upload.containsSyntheticMedia, true);
    assert.deepEqual(warnings, []);
  });

  it('100 文字超過時はセリフ、配信タイトルの順に … で詰める', () => {
    const config = { upload: { title: '{serif}|{title}末尾' } };
    const first = entry(0, 'a', '題'.repeat(50), '声'.repeat(70));
    let result = resolveUpload({ entries: [first], config });
    assert.equal([...result.upload.title].length, 100);
    assert.ok(result.upload.title.startsWith('声'.repeat(46) + '…|'));
    assert.ok(result.upload.title.endsWith('題'.repeat(50) + '末尾'));
    result = resolveUpload({ entries: [{ ...first, title: '題'.repeat(120) }], config });
    assert.equal([...result.upload.title].length, 100);
    assert.ok(result.upload.title.startsWith('…|'));
    assert.ok(result.upload.title.endsWith('…末尾'));
  });

  it('{serifs} は全クリップのセリフを / でつなぎ、超過時は末尾のセリフから丸ごと外す', () => {
    const config = { upload: { title: '{serifs}【梢桃音/にじさんじ切り抜き】' } };
    const entries = [
      entry(0, 'a', 'A', '{天才|FF0000}侍'), entry(5, 'a', 'A', ''), entry(9, 'a', 'A', 'うそうそ\n侍'), entry(12, 'b', 'B', '天才侍'),
    ];
    assert.equal(resolveUpload({ entries, config }).upload.title, '天才侍 / うそうそ 侍 / 天才侍【梢桃音/にじさんじ切り抜き】');
    const long = [entry(0, 'a', 'A', '声'.repeat(40)), entry(5, 'a', 'A', '音'.repeat(40)), entry(9, 'a', 'A', '侍')];
    assert.equal(resolveUpload({ entries: long, config }).upload.title, `${'声'.repeat(40)} / ${'音'.repeat(40)}【梢桃音/にじさんじ切り抜き】`);
    const longer = [entry(0, 'a', 'A', '声'.repeat(60)), entry(5, 'a', 'A', '音'.repeat(40))];
    assert.equal(resolveUpload({ entries: longer, config }).upload.title, `${'声'.repeat(60)}【梢桃音/にじさんじ切り抜き】`);
    const huge = [entry(0, 'a', 'A', '声'.repeat(120)), entry(5, 'a', 'A', '音')];
    const title = resolveUpload({ entries: huge, config }).upload.title;
    assert.equal([...title].length, 100);
    assert.equal(title, `${'声'.repeat(84)}…【梢桃音/にじさんじ切り抜き】`);
  });

  it('繰り返した変数も数え、固定部分の超過と禁止文字を警告する', () => {
    const result = resolveUpload({ entries: [entry(0, 'a', 'A', '声'.repeat(100))], config: { upload: { title: '{serif}/{serif}' } } });
    assert.ok([...result.upload.title].length <= 100);
    assert.equal(resolveUpload({ entries: [], config: { upload: { title: '<' + '題'.repeat(101) } } }).warnings.length, 2);
    assert.deepEqual(resolveUpload({ entries: [] }).upload, { title: '', categoryId: '24', containsSyntheticMedia: false });
  });

  it('meta.json に upload を書き、maxBytes は既存 maxChars と別に警告する', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'youtube-summary-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const videoOutPath = path.join(root, 'video.mp4');
    const config = { summary: { intro: 'あ'.repeat(1700), maxChars: 5000, chapters: { enabled: false } }, upload: { title: '題 {part}/{parts}' } };
    let result = writeSummary({ videoOutPath, entries: [], totalSec: 1, config, part: 2, parts: 9 });
    assert.ok(result.warnings.some((warning) => warning.includes('バイト')));
    assert.ok(!result.warnings.some((warning) => warning.includes('文字で上限')));
    assert.equal(JSON.parse(fs.readFileSync(summaryPathsFor(videoOutPath).meta, 'utf8')).upload.title, '題 2/9');
    config.summary.maxBytes = 0;
    result = writeSummary({ videoOutPath, entries: [], totalSec: 1, config });
    assert.ok(!result.warnings.some((warning) => warning.includes('バイト')));
    config.summary.maxChars = 10;
    result = writeSummary({ videoOutPath, entries: [], totalSec: 1, config });
    assert.ok(result.warnings.some((warning) => warning.includes('文字で上限')));
  });
});

describe('配信日の四半期チャプター', () => {
  const dated = (sec, date) => ({ ...entry(sec, `v${sec}`, '配信'), uploadDate: date });
  it('単独の四半期、同年の結合、年またぎの見出しを作る', () => {
    assert.equal(buildQuarterChapters([dated(0, '20240701')], 20)[0].label, '2024年7〜9月');
    assert.equal(buildQuarterChapters([dated(0, '20260101'), dated(4, '20260401')], 25)[0].label, '2026年1〜6月');
    assert.equal(buildQuarterChapters([dated(0, '20251001'), dated(4, '20260101')], 25)[0].label, '2025年10月〜2026年3月');
  });
  it('連続した四半期だけをまとめ、先頭 0:00 と bases / urls を保つ', () => {
    const entries = [dated(3, '2024-07-01'), dated(8, '20240901'), dated(24.6, '20241001'), dated(45, '20240701')];
    const { chapters } = buildChapters(entries, 70, { by: 'quarter' });
    assert.deepEqual(chapters.map((c) => c.time), ['0:00', '0:25', '0:45']);
    assert.deepEqual(chapters.map((c) => c.label), ['2024年7〜9月', '2024年10〜12月', '2024年7〜9月']);
    assert.deepEqual(chapters[0].bases, entries.slice(0, 2).map((e) => e.base));
    assert.deepEqual(chapters[0].urls, entries.slice(0, 2).map((e) => e.clipUrl));
  });
  it('短いまとまりは後ろとまとめ、末尾だけ短ければ直前へ寄せる', () => {
    const entries = ['20260101', '20260401', '20260701', '20261001'].map((d, i) => dated([2, 4, 20, 40][i], d));
    const chapters = buildQuarterChapters(entries, 44);
    assert.deepEqual(chapters.map((c) => [c.sec, c.label]), [[0, '2026年1〜6月'], [20, '2026年7〜12月']]);
    assert.equal(buildChapters(entries, 44, { by: 'quarter' }).warnings.length, 1);
  });
  it('uploadDate が無いとき base の日付を使い、不明な日付はエラーにする', () => {
    const e = { ...dated(0, ''), base: '2024-07-01-video' };
    assert.equal(buildQuarterChapters([e], 20)[0].label, '2024年7〜9月');
    assert.throws(() => buildQuarterChapters([{ ...e, base: 'unknown' }], 20), /四半期を判定できません/);
  });
});

describe('概要欄の候補選択', () => {
  // 各四半期に長いセリフを 2 件ずつ置き、候補のサイズが ① > ② > ③ > ④ になる構成。
  const entries = Array.from({ length: 6 }, (_, i) => ({
    ...entry(i * 20, `v${i}`, '配信', 'あ'.repeat(100)),
    uploadDate: ['20240101', '20240101', '20240401', '20240401', '20240701', '20240701'][i],
  }));
  const labels = Object.fromEntries(entries.map((e) => [e.base, '章'.repeat(200)]));
  const sources = buildSources(entries);
  const clipSources = buildClipSources(entries);
  const textFor = (by, comment, summary = {}) => renderYoutubeDescription({
    chapters: buildChapters(entries, 120, { by, labels }).chapters, sources, clipSources,
    sourcesInComment: comment, summary,
  });
  const sizes = [textFor('clip', false), textFor('clip', true), textFor('quarter', false), textFor('quarter', true)].map((text) => Buffer.byteLength(text));
  for (const [i, expected] of [['clip', 'description'], ['clip', 'comment'], ['quarter', 'description'], ['quarter', 'comment']].entries()) {
    it(`候補 ${i + 1} が最初に収まれば採用する`, () => {
      assert.ok(sizes.every((size, j) => j === 0 || sizes[j - 1] > size));
      const result = selectYoutubeDescription({ entries, totalSec: 120, summary: { chapters: { labels }, maxBytes: sizes[i], maxChars: 0 } });
      assert.deepEqual([result.description.chapters, result.description.sources], expected);
      assert.equal(result.description.bytes, sizes[i]);
      assert.equal(result.description.chars, result.youtube.length);
      assert.equal(result.warnings.length, i === 0 ? 0 : 1);
      if (i % 2) {
        assert.ok(result.youtube.includes('◆出典\n元配信へのリンク（場面ごとの時刻付き）は固定コメントにまとめています。'));
      }
    });
  }
  it('すべて超過なら④を使い、writeSummary の超過警告と meta を残す', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-fallback-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const videoOutPath = path.join(root, 'test.mp4');
    const result = writeSummary({ entries, totalSec: 120, videoOutPath, config: { summary: { maxBytes: 1, maxChars: 1 } } });
    const meta = JSON.parse(fs.readFileSync(summaryPathsFor(videoOutPath).meta));
    assert.equal(meta.description.chapters, 'quarter');
    assert.equal(meta.description.sources, 'comment');
    assert.deepEqual(meta.chapters, result.chapters);
    assert.deepEqual(meta.sources, sources);
    assert.ok(result.warnings.some((w) => w.includes('バイトで上限')));
    assert.ok(result.warnings.some((w) => w.includes('文字で上限')));
  });
  it('文字とバイトの両方の上限を満たす候補を選ぶ', () => {
    const result = selectYoutubeDescription({ entries, totalSec: 120,
      summary: { chapters: { labels }, maxBytes: sizes[1], maxChars: textFor('quarter', true).length } });
    assert.equal(result.description.chapters, 'quarter');
    assert.equal(result.description.sources, 'comment');
  });
  it('fallback:none / sourcesOverflow:keep で対応する候補を作らない', () => {
    const choose = (summary) => selectYoutubeDescription({ entries, totalSec: 120, summary: { maxBytes: 1, ...summary } }).description;
    assert.equal(choose({ chapters: { fallback: 'none' } }).chapters, 'clip');
    assert.equal(choose({ sourcesOverflow: 'keep' }).sources, 'description');
    assert.deepEqual([choose({ chapters: { fallback: 'none' }, sourcesOverflow: 'keep' }).chapters,
      choose({ chapters: { fallback: 'none' }, sourcesOverflow: 'keep' }).sources], ['clip', 'description']);
  });
  it('by:quarter は最初から四半期、案内文を上書きできる', () => {
    const result = selectYoutubeDescription({ entries, totalSec: 120,
      summary: { chapters: { by: 'quarter' }, maxBytes: 1, sourcesCommentNote: '固定コメントをご覧ください。' } });
    assert.equal(result.description.chapters, 'quarter');
    assert.ok(result.youtube.includes('◆出典\n固定コメントをご覧ください。'));
    assert.ok(!result.warnings[0].includes('3 か月'));
  });
  it('stream の出典は四半期へ切り替わっても配信一覧を使う', () => {
    const result = selectYoutubeDescription({ entries, totalSec: 120,
      summary: { chapters: { by: 'stream' }, maxBytes: 1, sourcesOverflow: 'keep' } });
    assert.equal(result.description.chapters, 'quarter');
    assert.ok(result.youtube.includes('◆出典（配信一覧）'));
  });
});

describe('進行番号のチャプター', () => {
  it('新しい設定を検証し、不正な区切り幅・見出し・一覧設定・許可設定を拒否する', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-config-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const file = path.join(root, 'config.json');
    const load = (value) => {
      fs.writeFileSync(file, JSON.stringify(value));
      return loadConfig(['--config', file, '--videoId', 'abc123']);
    };
    assert.doesNotThrow(() => load({
      summary: { chapters: { by: 'progress' }, commentClips: 'serif' }, qc: { allowEmptySerif: true },
    }));
    for (const progressStep of [0, -1, 1.5, '50']) {
      assert.throws(() => load({ summary: { chapters: { progressStep } } }), /progressStep/u);
    }
    assert.throws(() => load({ summary: { chapters: { progressLabel: 1 } } }), /progressLabel/u);
    assert.throws(() => load({ summary: { commentClips: 'invalid' } }), /commentClips/u);
    assert.throws(() => load({ qc: { allowEmptySerif: 'true' } }), /allowEmptySerif/u);
  });

  const numbered = (atSec, progress) => buildSummaryEntry({
    base: `clip-${atSec}`, videoId: 'v', meta: { title: '配信', uploadDate: '20260101' },
    data: { serif: '声', progress },
  }, atSec);

  it('50 ごとに区切り、番号なしを直前へ、先頭の番号なしを最初の区間へ含める', () => {
    const entries = [numbered(3, false), numbered(5, { index: 1, total: 433 }),
      numbered(8, { index: 50 }), numbered(12, false), numbered(20, { index: 51 }),
      numbered(25, { index: 100 }), numbered(40, { index: 101 }), numbered(45, { index: 133 })];
    const { chapters } = buildChapters(entries, 60, { by: 'progress', progressLabel: 'やられ {from}〜{to} 回目' });
    assert.deepEqual(chapters.map((c) => [c.time, c.label]), [
      ['0:00', 'やられ 1〜50 回目'], ['0:20', 'やられ 51〜100 回目'], ['0:40', 'やられ 101〜133 回目'],
    ]);
    assert.deepEqual(chapters[0].bases, entries.slice(0, 4).map((e) => e.base));
    assert.deepEqual(chapters[0].urls, entries.slice(0, 4).map((e) => e.clipUrl));
    assert.equal(buildChapters(entries, 60, { by: 'progress', labels: { 'clip-3': 'はじめ' } }).chapters[0].label, 'はじめ');
    const meta = buildMeta({ entries, chapters, sources: [], summary: {}, totalSec: 60, videoOutPath: 'test.mp4' });
    assert.deepEqual(meta.chapters[0].bases, chapters[0].bases);
  });

  it('番号指定がなければ並びの index+1 を使い、指定の区切り幅と既定の見出しで切る', () => {
    const entries = Array.from({ length: 6 }, (_, i) => numbered(i * 10));
    assert.deepEqual(buildChapters(entries, 60, { by: 'progress', progressStep: 2 }).chapters.map((c) => c.label),
      ['1〜2', '3〜4', '5〜6']);
  });

  it('短い途中は後ろへまとめ、短い末尾は直前へ寄せて見出しの最小・最大も更新する', () => {
    const entries = [0, 4, 20, 40, 60].map((sec, i) => numbered(sec, { index: i + 1 }));
    const { chapters } = buildChapters(entries, 64, { by: 'progress', progressStep: 1 });
    assert.deepEqual(chapters.map((c) => [c.sec, c.label]), [[0, '1〜2'], [20, '3〜3'], [40, '4〜5']]);
    assert.deepEqual(chapters[2].bases, ['clip-40', 'clip-60']);
  });

  it('番号の最小・最大で見出しを作り、番号が全く無ければチャプターを省く', () => {
    const entries = [50, 1, 51, 101].map((index, i) => numbered(i * 20, { index }));
    assert.equal(buildChapters(entries, 80, { by: 'progress' }).chapters[0].label, '1〜50');
    assert.deepEqual(buildChapters([numbered(0, false), numbered(20, false)], 40, { by: 'progress' }).chapters, []);
  });

  it('progress も概要欄の四つの候補と clip と同じ出典を使う', () => {
    const entries = Array.from({ length: 6 }, (_, i) => ({
      ...numbered(i * 20, { index: i + 1 }), serif: 'あ'.repeat(100),
      uploadDate: ['20240101', '20240101', '20240401', '20240401', '20240701', '20240701'][i],
    }));
    const options = { by: 'progress', progressStep: 1,
      labels: Object.fromEntries(entries.map((e) => [e.base, '章'.repeat(200)])) };
    for (const [mode, sourceMode] of [['progress', 'description'], ['progress', 'comment'], ['quarter', 'description'], ['quarter', 'comment']]) {
      const text = renderYoutubeDescription({ chapters: buildChapters(entries, 120, { ...options, by: mode }).chapters,
        sources: buildSources(entries), clipSources: buildClipSources(entries), sourcesInComment: sourceMode === 'comment', summary: {} });
      const selected = selectYoutubeDescription({ entries, totalSec: 120,
        summary: { chapters: options, maxBytes: Buffer.byteLength(text), maxChars: 0 } });
      assert.equal(selected.youtube, text);
      assert.deepEqual([selected.description.chapters, selected.description.sources], [mode, sourceMode]);
    }
  });
});

describe('セリフのあるクリップだけの固定コメント', () => {
  it('強調記法を除いて空のセリフを外し、直前に載せた配信のタイトルで省略する', () => {
    const entries = [entry(0, 'a', '配信A', '声1'), entry(10, 'b', '配信B', '{  |FF0000}'),
      entry(20, 'a', '配信A', '声2'), entry(30, 'b', '配信B', '声3')];
    const [text] = renderCommentList(entries, 5000, 'serif');
    assert.equal((text.match(/配信A/gu) || []).length, 1);
    assert.equal((text.match(/配信B/gu) || []).length, 1);
    assert.ok(!text.includes('0:10'));
    assert.ok(text.includes('0:20 声2\nhttps://'));
    const chunks = renderCommentList(entries, 70, 'serif');
    assert.equal(chunks.length, 3);
    assert.ok(chunks[1].includes('配信A'));
    assert.ok(renderCommentList(entries, 5000)[0].includes('0:10'));
  });

  it('再生成で古い分割一覧を除き、概要欄・チャプター・meta は全件を保つ', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-serif-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const videoOutPath = path.join(root, 'test.mp4');
    const entries = [entry(0, 'a', '配信A', '声1'), entry(20, 'b', '配信B', '  '), entry(40, 'a', '配信A', '声2')];
    fs.writeFileSync(path.join(root, 'test.comment-6.txt'), '古い一覧');
    fs.writeFileSync(path.join(root, 'other.comment-6.txt'), '別の動画');
    const config = { summary: { commentClips: 'serif' } };
    const result = writeSummary({ entries, totalSec: 60, videoOutPath, config });
    assert.equal(result.chapters.length, 3);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'test.meta.json'))).clipCount, 3);
    assert.ok(fs.readFileSync(path.join(root, 'test.youtube.txt'), 'utf8').includes('watch?v=b'));
    assert.ok(!fs.readFileSync(path.join(root, 'test.comment.txt'), 'utf8').includes('0:20'));
    assert.ok(!fs.existsSync(path.join(root, 'test.comment-6.txt')));
    assert.ok(fs.existsSync(path.join(root, 'other.comment-6.txt')));
    const empty = writeSummary({ entries: [entries[1]], totalSec: 20, videoOutPath, config });
    assert.ok(!fs.existsSync(path.join(root, 'test.comment.txt')));
    assert.ok(!empty.warnings.some((warning) => warning.includes('分割')));
  });
});
