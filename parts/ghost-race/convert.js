// もねち算の検証動画のデータ（output/monechi-zan/data.json。入力ページ ghost-race.html で編集する）を、
// ゴースト対決のパーツ（draw.js）に渡すラウンドの設定へ直す。他のライバーの名前・URL・メモはここで落とす（動画には出さない）。
//
// data.json:
//   { rounds: [{
//       key, round, title, use,
//       guess: { label, text, from, stream, at },        … at = 意気込みの所に流す配信の時刻（stream 番目の枠の h:mm:ss）
//       source,                                          … 右下の出典（無ければパーツの既定）
//       streams: [{ label, videoId, start, end }],      … もねちの配信。start = ゲーム開始、end = その枠でやめた所（h:mm:ss）
//       marks: [{ stream, at, progress, text, clip }],  … もねちの進み（0〜1）とできごと。clip = ダイジェストに流す時刻（無ければ at）
//       ghosts: [{ name, time, basis, use, url, note }] … basis: ts（タイムスタンプで確認）/ wiki / archive（配信の長さから推定）
//   }] }
// 最後の mark がクリアの時刻（progress 1）。ゲーム内の秒は枠ごとに start〜end を足し合わせる。
(function (root) {
  function sec(v) {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string' || !v.trim()) return NaN;
    const p = v.trim().split(':').map(Number);
    if (p.some((x) => !Number.isFinite(x))) return NaN;
    return p.reduce((a, x) => a * 60 + x, 0);
  }

  function fmt(s) {
    s = Math.max(0, Math.round(s));
    return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  // 枠ごとのゲーム内の秒の起点
  function streamOffsets(streams) {
    const off = [0];
    for (let i = 0; i < streams.length - 1; i += 1) off.push(off[i] + sec(streams[i].end) - sec(streams[i].start));
    return off;
  }

  // 入力の誤りを文字で返す（保存前の検査と画面の表示で共有する）
  function problems(r) {
    const out = [];
    if (!r.title) out.push('ゲーム名が空');
    if (!r.streams || !r.streams.length) out.push('もねちの配信が無い');
    (r.streams || []).forEach((s, i) => {
      if (!/^[\w-]{11}$/.test(s.videoId || '')) out.push(`配信 ${i + 1}: videoId が不正`);
      if (!Number.isFinite(sec(s.start))) out.push(`配信 ${i + 1}: ゲーム開始の時刻が読めない`);
      if (i < r.streams.length - 1 && !(sec(s.end) > sec(s.start))) out.push(`配信 ${i + 1}: やめた時刻が無いかゲーム開始より前`);
    });
    const marks = r.marks || [];
    if (marks.length < 2) out.push('もねちの進みは 2 つ以上（最初とクリア）');
    let lastG = -1;
    const off = streamOffsets(r.streams || []);
    marks.forEach((m, i) => {
      const st = (r.streams || [])[m.stream];
      if (!st) { out.push(`進み ${i + 1}: 配信の番号が無い`); return; }
      const g = off[m.stream] + sec(m.at) - sec(st.start);
      if (!Number.isFinite(g)) out.push(`進み ${i + 1}: 時刻が読めない`);
      else if (g < lastG) out.push(`進み ${i + 1}: 前の進みより早い時刻`);
      else lastG = g;
      if (!(m.progress >= 0 && m.progress <= 1)) out.push(`進み ${i + 1}: 進みは 0〜1`);
      if (m.clip && !Number.isFinite(sec(m.clip))) out.push(`進み ${i + 1}: ダイジェストの時刻が読めない`);
    });
    if (marks.length && marks[marks.length - 1].progress !== 1) out.push('最後の進み（クリア）は 1 にする');
    const used = (r.ghosts || []).filter((g) => g.use !== false);
    if (!used.length) out.push('使うゴーストが 0 人');
    (r.ghosts || []).forEach((g, i) => {
      if (g.use !== false && !(sec(g.time) > 0)) out.push(`ゴースト ${i + 1}（${g.name || '名前なし'}）: クリア時間が読めない`);
    });
    return out;
  }

  function toRound(r) {
    const streams = r.streams || [];
    const off = streamOffsets(streams);
    const gameOf = (m) => off[m.stream] + sec(m.at) - sec(streams[m.stream].start);
    const keyframes = [];
    const events = [];
    const clips = [];
    for (const m of r.marks || []) {
      const g = gameOf(m);
      if (keyframes.length && keyframes[keyframes.length - 1][0] === g) keyframes[keyframes.length - 1][1] = m.progress;
      else keyframes.push([g, m.progress]);
      if (m.text) events.push([g, m.text]);
      clips.push({ g, videoId: streams[m.stream].videoId, from: sec(m.clip || m.at), label: streams[m.stream].label, text: m.text || '' });
    }
    const total = keyframes.length ? keyframes[keyframes.length - 1][0] : 0;
    const gs = r.guess || {};
    const gStream = streams[gs.stream || 0] || streams[0];
    const out = {
      key: r.key,
      round: r.round,
      title: r.title,
      guess: { label: gs.label || '本人の予想', text: gs.text || '', from: gs.from || '' },
      ghosts: (r.ghosts || []).filter((g) => g.use !== false && sec(g.time) > 0).map((g) => [sec(g.time), g.basis === 'archive' ? 0 : 1]),
      mone: {
        total,
        keyframes,
        events,
        streams: streams.map((s, i) => ({ label: s.label, game: off[i], stream: sec(s.start), videoId: s.videoId })),
        clips,
        guessClip: gStream ? { videoId: gStream.videoId, from: Number.isFinite(sec(gs.at)) ? sec(gs.at) : Math.max(0, sec(gStream.start) - 180) } : null,
      },
    };
    if (r.source) out.source = r.source;
    return out;
  }

  function convert(data) {
    return (data.rounds || []).filter((r) => r.use !== false && !problems(r).length).map(toRound);
  }

  root.GhostRaceConvert = { sec, fmt, problems, toRound, convert, streamOffsets };
})(globalThis);
