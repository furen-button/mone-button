import fs from 'fs';
import path from 'path';
import { formatDate, formatTimestamp, stripEmphasis } from './ass.js';
import { clipProgress } from './clip.js';

// 出力は 3 系統。用途ごとに文字数上限も分割方針も違うため 1 ファイルにまとめない。
//   <name>.comment.txt … 固定コメント用のクリップ単位一覧
//   <name>.youtube.txt … 概要欄にそのまま貼る本文（チャプター + 動画ごとの出典）
//   <name>.meta.json   … タイトル案 / タグ / チャプター配列。将来の Data API 自動化用

// YouTube のチャプターは先頭 0:00 必須 / 3 つ以上 / 各区間 10 秒以上。
const YOUTUBE_MIN_CHAPTERS = 3;

// 出力動画のパスから 3 系統の出力先を導く。
export function summaryPathsFor(videoOutPath) {
  const dir = path.dirname(videoOutPath);
  const base = path.basename(videoOutPath, path.extname(videoOutPath));
  return {
    base,
    comment: path.join(dir, `${base}.comment.txt`),
    youtube: path.join(dir, `${base}.youtube.txt`),
    meta: path.join(dir, `${base}.meta.json`),
  };
}

// クリップと動画内の開始秒から 1 エントリ分の情報を作る。
// チャプター境界の判定と出典一覧に videoId / sourceUrl が要るので併せて持つ。
// base は QC がチャプターの時刻を manifest のセグメントと突き合わせるのに使う。
export function buildSummaryEntry(clip, atSec) {
  const meta = clip.meta || {};
  // 強調記法（{語} / {語|RRGGBB}）はテロップ専用なので、概要欄・固定コメントでは記号を落とす。
  const serif = stripEmphasis(String(clip.data?.serif || '')).replace(/\s*\n\s*/g, ' ').trim();
  const startSec = Math.round(Number(clip.startTime) || 0);
  const clipUrl = clip.data?.clipUrl
    || (clip.videoId ? `https://youtube.com/watch?v=${clip.videoId}&t=${startSec}s` : '');
  return {
    atSec,
    base: clip.base || '',
    serif,
    progress: clip.data?.progress,
    videoId: clip.videoId || '',
    title: (meta.title || '').trim(),
    sourceUrl: meta.url || (clip.videoId ? `https://www.youtube.com/watch?v=${clip.videoId}` : ''),
    uploadDate: meta.uploadDate || '',
    clipUrl,
  };
}

// 【X】Y【…にじさんじ】 のような配信タイトルをチャプター向けに短くする。
// 例: 【初配信】これはきっと運命の出会い【梢桃音/にじさんじ】 → 初配信 - これはきっと運命の出会い
export function chapterLabelFor(title) {
  let text = String(title || '').trim();
  // 末尾の 【演者名/所属】 は全チャプターで共通なので落とす。配信によって 『』 表記もある。
  text = text.replace(/\s*(?:【[^】]*】|『[^』]*』)\s*$/, '').trim();
  // 括弧を落とした結果、末尾に区切り記号だけが残ることがある。
  text = text.replace(/[\s\-–—|／/｜]+$/, '').trim();
  const leading = text.match(/^【([^】]+)】\s*(.*)$/);
  if (leading) {
    const [, tag, rest] = leading;
    return rest ? `${tag} - ${rest}`.trim() : tag.trim();
  }
  return text;
}

// チャプターを切る。既定（by: clip）はセリフ（クリップ）ごと、by: stream は直前と videoId が
// 変わった位置、by: quarter は配信日の 3 か月ごとで切る。10 秒未満はまとめる。
export function buildChapters(entries, totalSec, options = {}) {
  const minSec = Number(options.minSec ?? 10);
  const labels = options.labels || {};
  if (entries.length === 0) {
    return { chapters: [], warnings: [] };
  }

  const chapters = options.by === 'stream'
    ? buildStreamChapters(entries, totalSec, minSec, labels)
    : options.by === 'quarter'
      ? buildQuarterChapters(entries, totalSec, minSec)
      : options.by === 'progress'
        ? buildProgressChapters(entries, totalSec, minSec, options)
        : buildClipChapters(entries, totalSec, minSec, labels);
  if (chapters.length < YOUTUBE_MIN_CHAPTERS) {
    const warnings = [
      `チャプターが ${chapters.length} 個しかないため概要欄から省きます`
      + `（YouTube は 3 つ以上・各 ${minSec} 秒以上を要求します）。`,
    ];
    return { chapters: [], warnings };
  }
  return { chapters, warnings: [] };
}

// セリフごとのチャプター。見出しはまとめたセリフを「 / 」でつなぎ、meta.json 用にクリップの URL を持つ。
// labels はチャプター先頭のクリップ名（base）で見出しを上書きする。
function buildClipChapters(entries, totalSec, minSec, labels) {
  return groupClipChapters(entries, totalSec, minSec).map((group, i) => {
    // 先頭は必ず 0:00 でなければならない。OP カードのぶんだけ最初のクリップは 0 秒に来ない。
    const sec = i === 0 ? 0 : Math.round(group.start);
    return {
      sec,
      time: formatTimestamp(sec),
      label: clipChapterLabel(group, labels),
      videoId: group.entries[0].videoId,
      bases: group.entries.map((entry) => entry.base),
      urls: group.entries.map((entry) => entry.clipUrl).filter(Boolean),
    };
  });
}

// クリップを前から順にまとめ、合計が minSec 以上になったら次のチャプターを始める。
// 末尾だけ短く残ったら直前へ寄せる。先頭のチャプターは 0:00 から始まるものとして長さを測る。
export function groupClipChapters(entries, totalSec, minSec = 10) {
  const groups = [];
  for (const [i, entry] of entries.entries()) {
    // 境界は出力と同じ整数秒で判定し、末尾だけは総尺までの実際の長さを使う。
    const start = i === 0 ? 0 : Math.round(entry.atSec);
    const end = i + 1 < entries.length ? Math.round(entries[i + 1].atSec) : totalSec;
    const last = groups.at(-1);
    if (last && last.end - last.start < minSec) {
      last.end = end;
      last.entries.push(entry);
      continue;
    }
    groups.push({ start, end, entries: [entry] });
  }
  const tail = groups.at(-1);
  if (groups.length > 1 && tail.end - tail.start < minSec) {
    groups.pop();
    groups.at(-1).end = tail.end;
    groups.at(-1).entries.push(...tail.entries);
  }
  return groups;
}

// uploadDate は yt-dlp の YYYYMMDD。日付未収録のクリップは base の YYYY-MM-DD を使う。
function quarterFor(entry) {
  const date = String(entry.uploadDate || entry.base.slice(0, 10)).replaceAll('-', '');
  const match = date.match(/^(\d{4})(\d{2})(\d{2})$/u);
  const month = Number(match?.[2]);
  if (!match || month < 1 || month > 12) {
    throw new Error(`配信日の四半期を判定できません: ${entry.base} (${date})`);
  }
  return { year: Number(match[1]), month: Math.floor((month - 1) / 3) * 3 + 1 };
}

export function buildQuarterChapters(entries, totalSec, minSec = 10) {
  const runs = [];
  for (const entry of entries) {
    const quarter = quarterFor(entry);
    const last = runs.at(-1);
    if (last && last.quarter.year === quarter.year && last.quarter.month === quarter.month) {
      last.entries.push(entry);
    } else {
      runs.push({ quarter, entries: [entry] });
    }
  }
  // 四半期を単位に、短いまとまりは後ろへ、短い末尾は直前へ寄せる。
  const groups = groupClipChapters(runs.map((run) => ({ atSec: run.entries[0].atSec, run })), totalSec, minSec);
  return groups.map((group, i) => {
    const groupedRuns = group.entries.map((entry) => entry.run);
    const first = groupedRuns[0].quarter;
    const last = groupedRuns.at(-1).quarter;
    const label = first.year === last.year
      ? `${first.year}年${first.month}〜${last.month + 2}月`
      : `${first.year}年${first.month}月〜${last.year}年${last.month + 2}月`;
    const members = groupedRuns.flatMap((run) => run.entries);
    const sec = i === 0 ? 0 : Math.round(group.start);
    return { sec, time: formatTimestamp(sec), label,
      bases: members.map((entry) => entry.base),
      urls: members.map((entry) => entry.clipUrl).filter(Boolean) };
  });
}

// 進行番号の区間を作り、番号の無いクリップは直前へ（先頭なら最初の区間へ）含める。
function buildProgressChapters(entries, totalSec, minSec, options) {
  const step = options.progressStep ?? 50;
  const template = options.progressLabel ?? '{from}〜{to}';
  const runs = [];
  for (const [index, entry] of entries.entries()) {
    const progress = clipProgress({ clip: { data: { progress: entry.progress } }, index, total: entries.length });
    const number = progress?.index;
    const bucket = number == null ? null : Math.floor((number - 1) / step);
    const last = runs.at(-1);
    if (last && (bucket === null || last.bucket === null || last.bucket === bucket)) {
      last.bucket ??= bucket;
      last.entries.push(entry);
      if (number != null) {
        last.numbers.push(number);
      }
    } else {
      runs.push({ bucket, entries: [entry], numbers: number == null ? [] : [number] });
    }
  }
  const groups = groupClipChapters(runs.map((run) => ({ atSec: run.entries[0].atSec, run })), totalSec, minSec);
  return groups.map((group, i) => {
    const groupedRuns = group.entries.map((entry) => entry.run);
    const members = groupedRuns.flatMap((run) => run.entries);
    const numbers = groupedRuns.flatMap((run) => run.numbers);
    const label = numbers.length > 0
      ? template.replaceAll('{from}', String(Math.min(...numbers))).replaceAll('{to}', String(Math.max(...numbers)))
      : serifLabel(members);
    const sec = i === 0 ? 0 : Math.round(group.start);
    return {
      sec,
      time: formatTimestamp(sec),
      label: options.labels?.[members[0].base] || label,
      videoId: members[0].videoId,
      bases: members.map((entry) => entry.base),
      urls: members.map((entry) => entry.clipUrl).filter(Boolean),
    };
  });
}

function clipChapterLabel(group, labels) {
  const override = labels[group.entries[0].base];
  if (override) {
    return override;
  }
  return serifLabel(group.entries);
}

// まとめたセリフを「 / 」でつなぐ。セリフが 1 つも無ければ配信タイトルから作る。
function serifLabel(entries) {
  const serifs = entries.map((entry) => entry.serif).filter(Boolean);
  return serifs.length > 0 ? serifs.join(' / ') : chapterLabelFor(entries[0].title);
}

// 概要欄の出典（by: clip）。動画ごとに 1 つにまとめて初登場の位置に置き、見出しはその動画のセリフを
// 「 / 」でつなぐ。URL は初登場のクリップのタイムスタンプ付き URL だけにする。離れた位置で
// 再登場したクリップも同じまとまりに入れる。チャプターとは切り方が違い、チャプターが 3 個未満で
// 省かれても出典は残す。
export function buildClipSources(entries) {
  const groups = new Map();
  for (const [i, entry] of entries.entries()) {
    // videoId の無いクリップは同じ動画か判断できないので 1 件ずつにする。
    const key = entry.videoId || `#${i}`;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(entry);
  }
  return [...groups.values()].map((group) => ({
    label: serifLabel(group),
    url: group.find((entry) => entry.clipUrl)?.clipUrl || '',
  }));
}

// 配信ごとのチャプター。見出しは配信タイトルを整形したもので、labels は videoId / "videoId#N" で上書きする。
function buildStreamChapters(entries, totalSec, minSec, labels) {
  const groups = [];
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last && last.videoId === entry.videoId) {
      continue;
    }
    groups.push({ videoId: entry.videoId, start: groups.length === 0 ? 0 : Math.round(entry.atSec), title: entry.title });
  }
  for (const [i, group] of groups.entries()) {
    // 末尾は総尺を丸めず、実際の残り時間で判定する。
    group.end = i + 1 < groups.length ? groups[i + 1].start : totalSec;
  }

  // 短い区間は直前へ吸収する。ラベルは既にそのチャプターが始まっている側を残す。
  const merged = [];
  for (const group of groups) {
    if (merged.length > 0 && group.end - group.start < minSec) {
      merged.at(-1).end = group.end;
      continue;
    }
    merged.push({ ...group });
  }
  // 先頭だけは吸収先が後ろになる。始点は 0 のまま、ラベルは長いほうの後続を採る。
  while (merged.length > 1 && merged[0].end - merged[0].start < minSec) {
    merged[1].start = merged[0].start;
    merged.shift();
  }

  // 同じ配信が離れた位置で再登場することがある（総集編の末尾に名場面を集めるなど）ので、
  // labels は videoId だけでなく "videoId#2" の形でも指定できるようにする。
  const seenCount = new Map();
  return merged.map((group, i) => {
    // 先頭は必ず 0:00 でなければならない。OP カードのぶんだけ最初のクリップは 0 秒に来ない。
    const sec = i === 0 ? 0 : Math.round(group.start);
    const occurrence = (seenCount.get(group.videoId) || 0) + 1;
    seenCount.set(group.videoId, occurrence);
    const label = labels[`${group.videoId}#${occurrence}`]
      ?? labels[group.videoId]
      ?? chapterLabelFor(group.title);
    return {
      sec,
      time: formatTimestamp(sec),
      label,
      videoId: group.videoId,
      occurrence,
    };
  });
}

// 配信単位の出典（by: stream の概要欄と meta.json）。同じ配信の再登場はまとめる。
export function buildSources(entries) {
  const seen = new Map();
  for (const entry of entries) {
    if (!entry.videoId || seen.has(entry.videoId)) {
      continue;
    }
    seen.set(entry.videoId, {
      videoId: entry.videoId,
      title: entry.title,
      url: entry.sourceUrl,
      uploadDate: entry.uploadDate,
    });
  }
  return [...seen.values()];
}

// 概要欄本文。導入文 → チャプター → 出典 → 公式チャンネル → サイト → 末尾の順。設定が空の節は見出しごと落とす。
// clipSources があれば動画ごとの出典（見出し + タイムスタンプ付き URL）、無ければ配信一覧を出す。
// 出典の見出しには時刻を付けない。行頭の時刻は YouTube がチャプターとして読み取ってしまうため。
export function renderYoutubeDescription({ chapters, sources, clipSources = [], sourcesInComment = false, summary }) {
  const blocks = [];
  const head = [summary.intro, summary.notice].filter(Boolean);
  if (head.length > 0) {
    blocks.push(head.join('\n'));
  }
  if (chapters.length > 0) {
    const lines = chapters.map((c) => `${c.time} ${c.label}`.trimEnd());
    blocks.push(['◆チャプター', ...lines].join('\n'));
  }
  if (sourcesInComment) {
    blocks.push(`◆出典\n${summary.sourcesCommentNote ?? '元配信へのリンク（場面ごとの時刻付き）は固定コメントにまとめています。'}`);
  } else if (clipSources.length > 0) {
    const groups = clipSources.map((s) => [s.label, s.url].filter(Boolean).join('\n'));
    blocks.push(`◆出典\n${groups.join('\n\n')}`);
  } else if (sources.length > 0) {
    const lines = sources.flatMap((s) => [s.title, s.url].filter(Boolean));
    blocks.push(['◆出典（配信一覧）', ...lines].join('\n'));
  }
  if (summary.officialChannelUrl) {
    blocks.push(`◆梢桃音さん 公式チャンネル\n${summary.officialChannelUrl}`);
  }
  if (summary.siteUrl) {
    blocks.push(`◆ボタンで遊べるサイト「もねボタン」\n${summary.siteUrl}`);
  }
  for (const extra of summary.footer || []) {
    blocks.push(extra);
  }
  return `${blocks.join('\n\n')}\n`;
}

// 固定コメント用のクリップ単位一覧。上限を超えたら空行の区切りで分割する。
export function renderCommentList(entries, maxChars, commentClips = 'all') {
  const items = [];
  let prevTitle = null;
  for (const entry of entries) {
    if (commentClips === 'serif' && !stripEmphasis(String(entry.serif || '')).trim()) {
      continue;
    }
    items.push({
      head: `${formatTimestamp(entry.atSec)} ${entry.serif}`.trimEnd(),
      title: entry.title || '',
      // 直前と同じ配信ならタイトルは省く。配信の変わり目が分かるようにするため。
      needsTitle: Boolean(entry.title) && entry.title !== prevTitle,
      url: entry.clipUrl || '',
    });
    if (entry.title) {
      prevTitle = entry.title;
    }
  }

  // 分割すると 2 つ目以降が出典不明で始まってしまうので、各塊の先頭では必ずタイトルを出す。
  const renderBlock = (item, atChunkStart) => {
    const lines = [item.head];
    if (item.title && (item.needsTitle || atChunkStart)) {
      lines.push(item.title);
    }
    if (item.url) {
      lines.push(item.url);
    }
    return lines.join('\n');
  };

  // 末尾の改行 1 文字ぶんを見込んで上限を 1 減らす。
  const limit = Number(maxChars) > 0 ? Number(maxChars) - 1 : Infinity;
  const chunks = [];
  let current = [];
  let length = 0;
  for (const item of items) {
    let block = renderBlock(item, current.length === 0);
    if (current.length > 0 && length + 2 + block.length > limit) {
      chunks.push(`${current.join('\n\n')}\n`);
      current = [];
      length = 0;
      block = renderBlock(item, true);
    }
    length += (current.length > 0 ? 2 : 0) + block.length;
    current.push(block);
  }
  if (current.length > 0) {
    chunks.push(`${current.join('\n\n')}\n`);
  }
  return chunks;
}

// 長さ調整は差し込み値だけに行い、ひな形の固定部分を保つ。
// {serifs} は全クリップのセリフを「 / 」でつなぐ（公開済みの Shorts のタイトルの付け方）。
// 100 文字を超えたら末尾のセリフから丸ごと外し、1 つでも収まらなければその末尾を「…」で詰める。
export function resolveUpload({ entries, config = {}, part = 1, parts = 1 }) {
  const upload = config.upload || {};
  const first = entries[0] || {};
  const plainSerif = (serif) => stripEmphasis(serif || '').replace(/\s*\n\s*/gu, ' ').trim();
  const serifs = entries.map((entry) => plainSerif(entry.serif)).filter(Boolean);
  const values = {
    category: (config.select?.categories || []).join('・'),
    title: chapterLabelFor(first.title),
    date: formatDate(first.uploadDate || '').replaceAll('-', '/'),
    serif: plainSerif(first.serif),
    serifs: serifs.join(' / '),
    n: entries.length, part, parts,
  };
  const template = upload.title || '';
  const render = () => template.replace(/\{(category|title|date|serifs|serif|n|part|parts)\}/gu, (_, key) => values[key]);
  if (template.includes('{serifs}')) {
    for (let count = serifs.length - 1; count >= 1 && [...render()].length > 100; count--) {
      values.serifs = serifs.slice(0, count).join(' / ');
    }
  }
  for (const key of ['serifs', 'serif', 'title']) {
    const original = [...values[key]];
    let keep = original.length - 1;
    while ([...render()].length > 100 && template.includes(`{${key}}`) && keep >= 0) {
      values[key] = `${original.slice(0, keep).join('')}…`;
      keep--;
    }
  }
  const title = render();
  const warnings = [];
  if ([...title].length > 100) {
    warnings.push('アップロード用タイトルが 100 文字を超えています。');
  }
  if (/[<>]/u.test(title)) {
    warnings.push('アップロード用タイトルに < > が含まれています。');
  }
  return { upload: { title, categoryId: upload.categoryId ?? '24', containsSyntheticMedia: upload.containsSyntheticMedia ?? false }, warnings };
}

export function buildMeta({ entries, chapters, sources, summary, totalSec, videoOutPath, upload, description }) {
  return {
    output: path.basename(videoOutPath),
    durationSec: Math.round(totalSec * 100) / 100,
    clipCount: entries.length,
    titleCandidates: summary.titleCandidates || [],
    tags: summary.tags || [],
    upload: upload || resolveUpload({ entries }).upload,
    // clip / quarter / progress は、QC が時刻を突き合わせるクリップ名と出典 URL も残す。
    chapters: chapters.map(({ sec, time, label, bases, urls }) => ({
      sec,
      time,
      label,
      ...(bases ? { bases, urls } : {}),
    })),
    sources,
    ...(description ? { description } : {}),
  };
}

// 候補は仕様の順序を保つ。制限を無効にした軸は採否に影響させない。
export function selectYoutubeDescription({ entries, totalSec, summary, sources = buildSources(entries) }) {
  const options = summary.chapters || {};
  const by = options.by || 'clip';
  const clipSources = by === 'stream' ? [] : buildClipSources(entries);
  const maxBytes = Number(summary.maxBytes ?? 5000);
  const maxChars = Number(summary.maxChars ?? 5000);
  const candidates = [];
  const chapterModes = [by];
  if (options.enabled !== false && by !== 'quarter' && options.fallback !== 'none') {
    chapterModes.push('quarter');
  }
  for (const mode of chapterModes) {
    const chapterResult = options.enabled === false ? { chapters: [], warnings: [] }
      : buildChapters(entries, totalSec, { ...options, by: mode });
    for (const sourceMode of summary.sourcesOverflow === 'keep' ? ['description'] : ['description', 'comment']) {
      const youtube = renderYoutubeDescription({ chapters: chapterResult.chapters, sources, clipSources,
        sourcesInComment: sourceMode === 'comment', summary });
      const description = { chapters: mode, sources: sourceMode, bytes: Buffer.byteLength(youtube), chars: youtube.length };
      const candidate = { youtube, chapterResult, description };
      candidates.push(candidate);
      if ((maxBytes <= 0 || description.bytes <= maxBytes) && (maxChars <= 0 || description.chars <= maxChars)) {
        return withWarning(candidate);
      }
    }
  }
  return withWarning(candidates.at(-1));

  function withWarning(candidate) {
    const changes = [];
    if (candidate.description.chapters !== by) {
      changes.push('チャプターを配信日の 3 か月ごとにしました');
    }
    if (candidate.description.sources === 'comment') {
      changes.push('出典を固定コメントへ回しました');
    }
    const limits = [maxBytes > 0 ? `${maxBytes} バイト` : '', maxChars > 0 ? `${maxChars} 文字` : ''].filter(Boolean).join('・');
    return { ...candidate, warnings: changes.length ? [`概要欄が ${limits}に収まらないため、${changes.join('。')}。`] : [] };
  }
}

// 3 系統をまとめて書き出す。戻り値は書いたパスと警告。
export function writeSummary({ videoOutPath, entries, totalSec, config, part = 1, parts = 1 }) {
  const summary = config?.summary || {};
  const paths = summaryPathsFor(videoOutPath);
  const warnings = [];
  const written = [];

  const sources = buildSources(entries);
  const selected = selectYoutubeDescription({ entries, totalSec, summary, sources });
  const { youtube, chapterResult, description } = selected;
  warnings.push(...selected.warnings, ...chapterResult.warnings);
  const maxChars = Number(summary.maxChars ?? 5000);
  fs.writeFileSync(paths.youtube, youtube);
  written.push(paths.youtube);
  if (maxChars > 0 && youtube.length > maxChars) {
    warnings.push(`概要欄が ${youtube.length} 文字で上限 ${maxChars} を超えています。`);
  }
  const maxBytes = Number(summary.maxBytes ?? 5000);
  const bytes = Buffer.byteLength(youtube);
  if (maxBytes > 0 && bytes > maxBytes) {
    warnings.push(`概要欄が ${bytes} バイトで上限 ${maxBytes} を超えています。`);
  }

  const chunks = renderCommentList(entries, maxChars, summary.commentClips);
  // 再生成で分割数が減ったときや対象が 0 本になったとき、古い一覧を残さない。
  const commentNames = new Set(chunks.map((_, i) => chunks.length === 1
    ? path.basename(paths.comment) : `${paths.base}.comment-${i + 1}.txt`));
  const commentPrefix = `${paths.base}.comment-`;
  for (const name of fs.readdirSync(path.dirname(paths.comment))) {
    const isComment = name === path.basename(paths.comment)
      || (name.startsWith(commentPrefix) && /^\d+\.txt$/u.test(name.slice(commentPrefix.length)));
    if (isComment && !commentNames.has(name)) {
      fs.unlinkSync(path.join(path.dirname(paths.comment), name));
    }
  }
  if (chunks.length === 1) {
    fs.writeFileSync(paths.comment, chunks[0]);
    written.push(paths.comment);
  } else {
    const dir = path.dirname(paths.comment);
    for (const [i, chunk] of chunks.entries()) {
      const target = path.join(dir, `${paths.base}.comment-${i + 1}.txt`);
      fs.writeFileSync(target, chunk);
      written.push(target);
    }
    if (chunks.length > 1) {
      warnings.push(`クリップ一覧が上限 ${maxChars} 文字を超えるため ${chunks.length} 分割しました。`);
    }
  }

  const resolved = resolveUpload({ entries, config, part, parts });
  warnings.push(...resolved.warnings);
  const meta = buildMeta({
    upload: resolved.upload,
    description,
    entries,
    chapters: chapterResult.chapters,
    sources,
    summary,
    totalSec,
    videoOutPath,
  });
  fs.writeFileSync(paths.meta, `${JSON.stringify(meta, null, 2)}\n`);
  written.push(paths.meta);

  return { written, warnings, chapters: chapterResult.chapters, sources };
}

// 動画の隣に置くサムネイルと編集プロジェクトの命名。
export function thumbnailPathsFor(videoOutPath) {
  const base = videoOutPath.replace(/\.mp4$/iu, '');
  return { jpg: `${base}.thumbnail.jpg`, png: `${base}.thumbnail.png`, json: `${base}.thumbnail.json` };
}
