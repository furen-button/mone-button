// ゴースト対決（もねち算の検証動画の 1 ラウンド）: 左上にダイジェストの枠、右に時計とゴールした数、
// 下にゴーストの群れともねちのレーンを置き、「お題 → 本人の予想 → もねち算の予想 → ゴースト対決 → 判定」を通しで描く。
// 他のライバーのクリア時間は名前の無いゴーストにする。ゴーストは自分のクリア時間ちょうどにゴールして右の欄へ積まれ、
// もねちは配信のタイムスタンプに合わせた進み方で走る。
//
// opts:
//   round, title, unit      … ラウンド名・ゲーム名・ゴーストの説明（「にじさんじのライバー」）
//   ghosts                  … [クリア秒, ...]（名前は持たない）
//   source                  … データの出典の一言（右下に小さく出す）
//   guess                   … 本人の予想として出す言葉（配信タイトルなど）と、その出どころ
//   multiplier              … もねち算の倍率（既定 2）
//   phases                  … { topic, guess, predict }: 各場面の長さ（秒）。この後にゴースト対決が始まる
//   mone.total              … もねちのクリア秒
//   mone.keyframes          … [[ゲーム内の秒, 進み 0〜1], ...]
//   mone.events             … [[ゲーム内の秒, 吹き出しの文字], ...]
//   mone.streams            … [{ label, game, stream }]: ゲーム内の秒 game の所が、その枠の配信の stream 秒（ダイジェストの目安）
//   timeline                … [[対決が始まってからの秒, ゲーム内の秒], ...]。同じ秒が続く所は時計が止まる
//   digestHole              … true ならダイジェストの枠を透明に抜く（下に映像を敷く用）。false なら仮の枠を描く
//
// 座標は 1920x1080。顔の画像は PartsAssets.moneFace（読み込み済みの Image）があれば使い、無ければ丸に「も」。
(function (root) {
  const { W, H, clamp, smooth, keyframes, rnd, rgba, star } = root.PartsUtil;

  const HEAD = "'Dela', 'Dela Gothic One', 'Noto Sans JP', sans-serif";
  const BODY = "'RocknRoll', 'RocknRoll One', 'Noto Sans JP', sans-serif";
  const PINK = '#ff5fa8';
  const GOLD = '#ffd23f';
  const CYAN = '#7fe0ff';
  const GHOST = '#dfe6ff';
  const INK = '#0b0c22';

  // 割り付け
  const DG = { x: 40, y: 140, w: 1216, h: 684 }; // ダイジェストの枠（16:9）
  const COL = { x0: 1296, x1: 1880 }; // 右の列
  const PILE = { x0: 1300, x1: 1876, yBottom: 640, cols: 10 };
  const RACE = { x0: 110, goal: 1740, y0: 860, y1: 935 };
  const LANE_Y = 1000;

  const defaults = {
    roundKey: 'goblin', // rounds.js（GhostRaceRounds）のどのラウンドか。round / title / ghosts / mone などを直接書けばそちらが勝つ
    unit: 'にじさんじのライバー',
    source: '出典: 各ライバーの配信アーカイブ（タイムスタンプのコメントで確認、無ければ配信の長さから推定）',
    multiplier: 2,
    digestHole: false,
    phases: { topic: 3.5, guess: 4.5, predict: 6.5 },
  };

  // ラウンドの設定を解決する: defaults ← rounds.js のラウンド ← opts
  function resolve(opts) {
    const rounds = root.GhostRaceRounds || [];
    const base = rounds.find((r) => r.key === (opts.roundKey || defaults.roundKey)) || {};
    const o = { ...defaults, ...base, ...opts };
    o.ghostSecs = o.ghosts.map((g) => (Array.isArray(g) ? g[0] : g));
    o.ghostSure = o.ghosts.map((g) => (Array.isArray(g) ? g[1] !== 0 : true));
    o.med = median(o.ghostSecs);
    o.pred = o.med * (o.multiplier || 2);
    if (!o.timeline) o.timeline = buildTimeline(o);
    o.plan = planOf(o);
    return o;
  }

  // ダイジェストの枠に流す配信の区間（動画の秒 t0〜t1 に、配信 videoId の from 秒から）。
  // 意気込みの場面は配信の冒頭、対決はできごとが出た所から次のできごとまで、クリアはその 1 秒前から最後まで。
  function planOf(o) {
    const P = o.phases;
    const tGuess = P.topic;
    const tPredict = tGuess + P.guess;
    const tRace = tPredict + P.predict;
    const end = tRace + o.timeline[o.timeline.length - 1][0];
    const M = o.mone;
    const segments = [];
    const nameOf = (videoId) => {
      const st = (M.streams || []).find((s) => s.videoId === videoId);
      return st && M.streams.length > 1 ? `${st.label} 配信` : '配信';
    };
    if (M.guessClip) segments.push({ t0: tGuess, t1: tPredict, videoId: M.guessClip.videoId, from: M.guessClip.from, label: nameOf(M.guessClip.videoId) });
    const clips = M.clips || [];
    const picks = clips.filter((c, i) => i === 0 || c.text || i === clips.length - 1);
    let cur = null;
    picks.forEach((c, i) => {
      const last = i === picks.length - 1;
      const t0 = tRace + raceTimeAt(o.timeline, c.g) - (last ? 1 : 0);
      const seg = { t0, t1: end, videoId: c.videoId, from: c.from - (last ? 1 : 0), label: nameOf(c.videoId) };
      if (cur) {
        if (t0 - cur.t0 < 0.7 && !last) return; // 前のできごとから近すぎるものは飛ばす（ちらつくので）
        cur.t1 = Math.max(cur.t0 + 0.1, t0);
      }
      segments.push(seg);
      cur = seg;
    });
    return { tGuess, tPredict, tRace, end, segments: segments.filter((s) => s.t1 - s.t0 >= 0.1) };
  }

  // 対決の時間割: 中央値・予想・最後のゴースト・もねちのゴールで止め、間は距離に応じて走る。もねちのゴールで終わる
  function buildTimeline(o) {
    const total = o.mone.total;
    const last = Math.max(...o.ghostSecs);
    const stops = [[o.med, 2.5], [o.pred, 2.0], [last, 1.4]].filter(([g]) => g < total);
    stops.push([total, 8.5]);
    stops.sort((p, q) => p[0] - q[0]);
    const tl = [[0, 0]];
    let t = 0;
    let g0 = 0;
    for (const [g, hold] of stops) {
      t += 2.5 + 5.5 * Math.sqrt((g - g0) / total);
      tl.push([t, g]);
      t += hold;
      tl.push([t, g]);
      g0 = g;
    }
    return tl;
  }

  function duration(opts) {
    const o = resolve(opts || {});
    const P = o.phases;
    return P.topic + P.guess + P.predict + o.timeline[o.timeline.length - 1][0];
  }

  const fmt = (s) => {
    s = Math.max(0, Math.floor(s));
    return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const fmtShort = (s) => fmt(s).slice(0, -3);

  function median(xs) {
    const a = [...xs].sort((p, q) => p - q);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // ゲーム内の秒 g に初めて届く、対決の中の秒（timeline は単調に増える前提）
  function raceTimeAt(timeline, g) {
    if (g <= timeline[0][1]) return timeline[0][0];
    for (let i = 1; i < timeline.length; i += 1) {
      const [t1, g1] = timeline[i];
      const [t0, g0] = timeline[i - 1];
      if (g <= g1) return g1 === g0 ? t0 : t0 + ((g - g0) / (g1 - g0)) * (t1 - t0);
    }
    return Infinity;
  }

  function ghostShape(ctx, x, y, s, fill, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, -s * 0.15, s * 0.5, Math.PI, 0);
    ctx.lineTo(s * 0.5, s * 0.45);
    for (let k = 0; k < 4; k += 1) {
      const x1 = s * 0.5 - (k + 0.5) * (s / 4);
      const x2 = s * 0.5 - (k + 1) * (s / 4);
      ctx.quadraticCurveTo(x1, s * (k % 2 ? 0.55 : 0.3), x2, s * 0.45);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1b1d3a';
    ctx.beginPath();
    ctx.arc(-s * 0.17, -s * 0.18, s * 0.08, 0, Math.PI * 2);
    ctx.arc(s * 0.17, -s * 0.18, s * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function text(ctx, str, x, y, { font, size, color = '#fff', align = 'left', stroke, strokeW = 8, alpha = 1 }) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `${size}px ${font}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (stroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = stroke;
      ctx.strokeText(str, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function panel(ctx, x, y, w, h, alpha, border) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    roundRect(ctx, x, y, w, h, 28);
    ctx.fillStyle = rgba(INK, 0.9);
    ctx.fill();
    if (border) {
      ctx.lineWidth = 6;
      ctx.strokeStyle = border;
      ctx.stroke();
    }
    ctx.restore();
  }

  function moneFace(ctx, x, y, r) {
    const img = root.PartsAssets && root.PartsAssets.moneFace;
    ctx.save();
    ctx.fillStyle = PINK;
    ctx.shadowColor = rgba(PINK, 0.8);
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.arc(x, y, r + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#fff3f8';
    ctx.fill();
    if (img && img.complete && img.naturalWidth) {
      ctx.clip();
      const s = (r * 2) / Math.min(img.naturalWidth, img.naturalHeight);
      ctx.drawImage(img, x - (img.naturalWidth * s) / 2, y - (img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    } else {
      text(ctx, 'も', x, y + 2, { font: HEAD, size: r * 1.1, color: PINK, align: 'center' });
    }
    ctx.restore();
  }

  // ゲーム内の秒 → どの枠の配信の何秒か（ダイジェストの目安）
  function streamPos(streams, g) {
    const cur = [...streams].filter((s) => s.game <= g).pop() || streams[0];
    return `${cur.label} 配信 ${fmt(cur.stream + (g - cur.game))}`;
  }

  // ダイジェストの枠（仮）。digestHole なら透明に抜く
  function digest(ctx, o, label, sub, alpha = 1, tag = true, opaque = false) {
    if (o.digestHole && !opaque) {
      ctx.clearRect(DG.x, DG.y, DG.w, DG.h);
      return;
    }
    ctx.save();
    ctx.fillStyle = '#05061a';
    ctx.fillRect(DG.x, DG.y, DG.w, DG.h);
    ctx.setLineDash([16, 12]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(DG.x + 10, DG.y + 10, DG.w - 20, DG.h - 20);
    ctx.restore();
    if (tag) text(ctx, 'ダイジェスト（仮）', DG.x + 40, DG.y + 50, { font: BODY, size: 28, color: 'rgba(255,255,255,0.45)', alpha });
    if (label) text(ctx, label, DG.x + DG.w / 2, DG.y + DG.h / 2 - 20, { font: HEAD, size: 44, color: 'rgba(255,255,255,0.55)', align: 'center', alpha });
    if (sub) text(ctx, sub, DG.x + DG.w / 2, DG.y + DG.h / 2 + 50, { font: BODY, size: 32, color: 'rgba(255,255,255,0.45)', align: 'center', alpha });
  }

  function frameBorder(ctx) {
    ctx.save();
    ctx.lineWidth = 6;
    ctx.strokeStyle = PINK;
    ctx.strokeRect(DG.x - 3, DG.y - 3, DG.w + 6, DG.h + 6);
    ctx.restore();
  }

  function background(ctx) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#191a3d');
    bg.addColorStop(1, '#0e0f26');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 2;
    for (let x = 0; x < W; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  }

  function header(ctx, o, clock) {
    roundRect(ctx, 40, 40, 230, 70, 35);
    ctx.fillStyle = PINK;
    ctx.fill();
    text(ctx, o.round, 155, 77, { font: HEAD, size: 36, align: 'center' });
    text(ctx, o.title, 296, 77, { font: HEAD, size: 50, stroke: INK, strokeW: 10 });
    if (clock != null) {
      text(ctx, '経過', COL.x0, 80, { font: BODY, size: 30, color: '#b9bde6' });
      text(ctx, fmt(clock), COL.x1, 80, { font: HEAD, size: 66, align: 'right' });
    }
  }

  function bigBanner(ctx, main, sub, color, u, dur, cy = DG.y + DG.h / 2) {
    if (u < 0 || u > dur) return;
    const a = Math.min(smooth(u / 0.2), smooth((dur - u) / 0.3));
    const sc = 1 + 0.25 * (1 - smooth(u / 0.25));
    ctx.save();
    ctx.translate(DG.x + DG.w / 2, cy);
    ctx.scale(sc, sc);
    panel(ctx, -560, -105, 1120, 210, a * 0.92);
    text(ctx, main, 0, -28, { font: HEAD, size: 66, color, align: 'center', alpha: a, stroke: INK, strokeW: 12 });
    text(ctx, sub, 0, 52, { font: HEAD, size: 42, align: 'center', alpha: a });
    ctx.restore();
  }

  // ---- 場面 1: お題 ----
  function sceneTopic(ctx, o, u, n) {
    digest(ctx, o, '', '', 1, false, true);
    const a = smooth(u / 0.4);
    const sc = 1 + 0.15 * (1 - smooth(u / 0.5));
    ctx.save();
    ctx.translate(DG.x + DG.w / 2, DG.y + DG.h / 2);
    ctx.scale(sc, sc);
    text(ctx, o.round, 0, -130, { font: HEAD, size: 60, color: PINK, align: 'center', alpha: a });
    text(ctx, o.title, 0, -20, { font: HEAD, size: 92, align: 'center', alpha: a, stroke: INK, strokeW: 14 });
    text(ctx, `${o.unit} ${n}人のクリア時間と勝負`, 0, 110, { font: BODY, size: 40, color: '#b9bde6', align: 'center', alpha: smooth((u - 0.6) / 0.4) });
    ctx.restore();
  }

  // ---- 場面 2: 本人の予想 ----
  function sceneGuess(ctx, o, u) {
    digest(ctx, o, '', '');
    const a = smooth(u / 0.3);
    panel(ctx, DG.x + 60, DG.y + DG.h - 250, DG.w - 120, 200, a, PINK);
    text(ctx, o.guess.label || '本人の予想', DG.x + 110, DG.y + DG.h - 205, { font: HEAD, size: 34, color: PINK, alpha: a });
    const gt = `「${o.guess.text}」`;
    ctx.save();
    ctx.font = `52px ${HEAD}`;
    const gs = Math.min(52, Math.floor((52 * (DG.w - 200)) / ctx.measureText(gt).width));
    ctx.restore();
    text(ctx, gt, DG.x + DG.w / 2, DG.y + DG.h - 130, { font: HEAD, size: gs, align: 'center', alpha: smooth((u - 0.3) / 0.3) });
    text(ctx, o.guess.from, DG.x + DG.w - 100, DG.y + DG.h - 75, { font: BODY, size: 26, color: '#b9bde6', align: 'right', alpha: a });
    if (!o.digestHole) text(ctx, '（ここに配信の冒頭のクリップ）', DG.x + DG.w / 2, DG.y + 260, { font: BODY, size: 32, color: 'rgba(255,255,255,0.45)', align: 'center' });
  }

  // ---- 場面 3: もねち算の予想（点を時間の軸に落として中央値 × 倍率） ----
  function scenePredict(ctx, o, u, list, med, pred) {
    digest(ctx, o, '', '', 1, false, true);
    const ax0 = DG.x + 90;
    const ax1 = DG.x + DG.w - 90;
    const ay = DG.y + DG.h - 150;
    const maxS = Math.ceil(Math.max(pred, ...list) / 3600 + 0.3) * 3600;
    const X = (s) => ax0 + (s / maxS) * (ax1 - ax0);
    text(ctx, `${o.unit} ${list.length}人のクリア時間`, DG.x + 60, DG.y + 60, { font: HEAD, size: 38, alpha: smooth(u / 0.3) });
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(ax0, ay, ax1 - ax0, 4);
    const step = Math.max(1, Math.ceil(maxS / 3600 / 7));
    for (let h = 0; h * 3600 <= maxS; h += step) {
      text(ctx, `${h}時間`, X(h * 3600), ay + 40, { font: BODY, size: 26, color: '#8d91bd', align: 'center' });
    }
    // 点を積む（同じ幅に入ったものは上へ）
    const bin = maxS / 60;
    const stack = new Map();
    const sorted = [...list].sort((a, b) => a - b);
    sorted.forEach((s, i) => {
      const b = Math.round(s / bin);
      const sure = o.ghostSure[o.ghostSecs.indexOf(s)];
      const k = stack.get(b) || 0;
      stack.set(b, k + 1);
      const drop = clamp((u - 0.3 - i * 0.025) / 0.35);
      if (drop <= 0) return;
      const yT = ay - 24 - k * 28;
      const y = yT - (1 - smooth(drop)) * 260;
      ghostShape(ctx, X(b * bin), y, 24, GHOST, smooth(drop) * (sure ? 0.95 : 0.5));
    });
    // 中央値
    const um = u - 2.4;
    if (um > 0) {
      const a = smooth(um / 0.3);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(X(med), DG.y + 130);
      ctx.lineTo(X(med), ay + 6);
      ctx.stroke();
      ctx.restore();
      text(ctx, `中央値 ${fmtShort(med)}`, X(med), DG.y + 110, { font: HEAD, size: 38, color: GOLD, align: 'center', alpha: a, stroke: INK, strokeW: 8 });
    }
    // × 倍率 → もねち算の予想
    const up = u - 3.6;
    if (up > 0) {
      const p = smooth(up / 0.8);
      const xe = X(med) + (X(pred) - X(med)) * p;
      ctx.save();
      ctx.strokeStyle = CYAN;
      ctx.lineWidth = 5;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.moveTo(X(med), DG.y + 200);
      ctx.lineTo(xe, DG.y + 200);
      ctx.stroke();
      ctx.restore();
      text(ctx, `× ${o.multiplier || 2}`, (X(med) + xe) / 2, DG.y + 172, { font: HEAD, size: 34, color: CYAN, align: 'center', alpha: p });
      if (p >= 1) {
        const a = smooth((up - 0.8) / 0.3);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.strokeStyle = CYAN;
        ctx.lineWidth = 5;
        ctx.setLineDash([14, 10]);
        ctx.beginPath();
        ctx.moveTo(X(pred), DG.y + 200);
        ctx.lineTo(X(pred), ay + 6);
        ctx.stroke();
        ctx.restore();
        panel(ctx, X(pred) - 230, DG.y + 230, 460, 120, a, CYAN);
        text(ctx, 'もねち算の予想', X(pred), DG.y + 265, { font: BODY, size: 30, color: CYAN, align: 'center', alpha: a });
        text(ctx, fmt(pred), X(pred), DG.y + 315, { font: HEAD, size: 50, align: 'center', alpha: a });
      }
    }
    text(ctx, o.source, DG.x + DG.w - 30, DG.y + DG.h - 30, { font: BODY, size: 20, color: '#8d91bd', align: 'right' });
  }

  // ---- 場面 4・5: ゴースト対決と判定 ----
  // ダイジェストの枠の左上に、流している配信の位置を出す（穴あきのときだけ。下に敷く映像の出典）
  function clipChip(ctx, o, t) {
    const seg = o.plan.segments.find((s) => t >= s.t0 && t < s.t1);
    if (!seg) return;
    const str = `${seg.label} ${fmt(seg.from + (t - seg.t0))}`;
    ctx.save();
    ctx.font = `24px ${BODY}`;
    const w = ctx.measureText(str).width + 32;
    ctx.restore();
    ctx.save();
    roundRect(ctx, DG.x + 16, DG.y + 16, w, 42, 21);
    ctx.fillStyle = 'rgba(11,12,34,0.7)';
    ctx.fill();
    ctx.restore();
    text(ctx, str, DG.x + 32, DG.y + 38, { font: BODY, size: 24, color: '#e6e8ff' });
  }

  function sceneRace(ctx, o, r, t, list, med, pred, pre = false) {
    const n = list.length;
    const last = Math.max(...list);
    const M = o.mone;
    const G = keyframes(o.timeline, r);
    const moneDone = G >= M.total;
    const ev = (M.events || []).filter(([g]) => g <= G).pop();
    digest(ctx, o, moneDone ? '' : (ev ? ev[1] : ''), moneDone ? '' : streamPos(M.streams, G));
    if (o.digestHole && !pre) clipChip(ctx, o, t);
    frameBorder(ctx);

    // 右の列: ゴールした数と積まれたゴースト
    const sorted = list.map((s, i) => ({ s, i })).sort((a, b) => a.s - b.s);
    const rankOf = new Map(sorted.map((g, k) => [g.i, k]));
    const cell = (PILE.x1 - PILE.x0) / PILE.cols;
    let finished = 0;
    // ゴールの線（市松）
    for (let y = RACE.y0 - 20; y < LANE_Y + 40; y += 16) {
      for (let k = 0; k < 2; k += 1) {
        ctx.fillStyle = (Math.floor(y / 16) + k) % 2 ? '#ffffff' : '#20223f';
        ctx.fillRect(RACE.goal + k * 12, y, 12, 16);
      }
    }
    text(ctx, 'GOAL', RACE.goal + 12, RACE.y0 - 40, { font: HEAD, size: 26, color: GOLD, align: 'center' });
    list.forEach((s, i) => {
      const k = rankOf.get(i);
      const isMed = k === Math.floor((n - 1) / 2);
      if (G < s) {
        const p = G / s;
        const x = RACE.x0 + 20 + rnd(i, 5) * 90 + p * (RACE.goal - 40 - RACE.x0 - 20 - rnd(i, 5) * 90);
        const y = RACE.y0 + rnd(i, 11) * (RACE.y1 - RACE.y0) + Math.sin(t * 6 + i) * 3;
        ghostShape(ctx, x, y, isMed ? 34 : 24, isMed ? GOLD : GHOST, o.ghostSure[i] ? 0.85 : 0.45);
      } else {
        finished += 1;
        const pop = clamp((r - raceTimeAt(o.timeline, s)) / 0.35);
        const x = PILE.x0 + (k % PILE.cols + 0.5) * cell;
        const y = PILE.yBottom - Math.floor(k / PILE.cols) * cell;
        const sc = 1 + 0.6 * Math.sin(pop * Math.PI);
        ghostShape(ctx, x, y, (isMed ? 40 : 32) * sc, isMed ? GOLD : GHOST, o.ghostSure[i] ? 0.95 : 0.45);
      }
    });
    text(ctx, 'ゴール', COL.x0, 170, { font: BODY, size: 30, color: '#b9bde6' });
    text(ctx, `${finished} / ${n}`, COL.x1, 170, { font: HEAD, size: 48, align: 'right' });
    const readout = (y, label, s, color) => {
      const a = G >= s ? smooth((r - raceTimeAt(o.timeline, s)) / 0.3) : moneDone ? smooth((r - raceTimeAt(o.timeline, M.total)) / 0.3) : 0;
      text(ctx, label, COL.x0, y, { font: BODY, size: 30, color, alpha: Math.max(a, 0.35) });
      text(ctx, a > 0 ? fmtShort(s) : '?:??', COL.x1, y, { font: HEAD, size: 44, color, align: 'right', alpha: Math.max(a, 0.35) });
    };
    readout(720, '中央値', med, GOLD);
    readout(780, 'もねち算の予想', pred, CYAN);

    // もねちのレーン
    const mp = M.keyframes ? keyframes(M.keyframes, G) : clamp(G / M.total);
    ctx.save();
    roundRect(ctx, RACE.x0 - 50, LANE_Y - 44, RACE.goal - RACE.x0 + 50, 88, 44);
    ctx.fillStyle = 'rgba(255,95,168,0.12)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = rgba(PINK, 0.6);
    ctx.stroke();
    ctx.restore();
    const mx = RACE.x0 + mp * (RACE.goal - RACE.x0);
    const trail = ctx.createLinearGradient(RACE.x0, 0, mx, 0);
    trail.addColorStop(0, rgba(PINK, 0));
    trail.addColorStop(1, rgba(PINK, 0.75));
    ctx.fillStyle = trail;
    ctx.fillRect(RACE.x0, LANE_Y - 6, Math.max(0, mx - RACE.x0), 12);
    const hop = moneDone ? 0 : Math.abs(Math.sin(t * 7)) * 6;
    moneFace(ctx, mx, LANE_Y - hop, 38);
    text(ctx, 'もねち', RACE.goal + 44, LANE_Y, { font: HEAD, size: 30, color: PINK });

    // 吹き出し（ダイジェストの枠の左下に、今のできごと）
    if (ev && !moneDone && !pre) {
      const a = smooth((r - raceTimeAt(o.timeline, ev[0])) / 0.25);
      ctx.save();
      ctx.font = `40px ${HEAD}`;
      const w = ctx.measureText(ev[1]).width + 60;
      ctx.restore();
      panel(ctx, DG.x + 30, DG.y + DG.h - 110, w, 80, a, PINK);
      text(ctx, ev[1], DG.x + 60, DG.y + DG.h - 70, { font: HEAD, size: 40, alpha: a });
    }

    // 見出し
    bigBanner(ctx, '中央値のゴースト ゴール！', fmt(med), GOLD, r - raceTimeAt(o.timeline, med), 2.4);
    bigBanner(ctx, 'もねち算の予想ライン', `中央値 × ${o.multiplier || 2} = ${fmt(pred)}`, CYAN, r - raceTimeAt(o.timeline, pred), 2.0);
    bigBanner(ctx, '最後のゴーストもゴール', 'もねち、まだ走ってます', GHOST, r - raceTimeAt(o.timeline, last), 1.4);

    // 判定
    if (moneDone) {
      const u = r - raceTimeAt(o.timeline, M.total);
      const rank = list.filter((s) => s < M.total).length + 1;
      const ratio = M.total / med;
      const hit = Math.abs(ratio - (o.multiplier || 2)) <= 0.35;
      for (let k = 0; k < 14; k += 1) {
        const p = clamp((u - k * 0.02) / 1.2);
        if (p <= 0 || p >= 1) continue;
        const ang = rnd(k, 3) * Math.PI * 2;
        const rr = 30 + 200 * Math.pow(p, 0.5);
        star(ctx, mx + Math.cos(ang) * rr, LANE_Y + Math.sin(ang) * rr * 0.5, 20 * (1 - p), rgba(GOLD, 1 - p));
      }
      const a = smooth((u - 0.6) / 0.35);
      const cx = DG.x + DG.w / 2;
      panel(ctx, DG.x + 70, DG.y + 90, DG.w - 140, DG.h - 180, a, PINK);
      text(ctx, 'もねち ゴール！', cx, DG.y + 170, { font: HEAD, size: 66, color: PINK, align: 'center', alpha: a });
      text(ctx, fmt(M.total), cx, DG.y + 275, { font: HEAD, size: 100, align: 'center', alpha: a });
      text(ctx, `${n + 1}人中 ${rank}位`, cx - 250, DG.y + 400, { font: HEAD, size: 50, align: 'center', alpha: a });
      text(ctx, `中央値の ${ratio.toFixed(2)}倍`, cx + 250, DG.y + 400, { font: HEAD, size: 50, color: GOLD, align: 'center', alpha: a });
      text(ctx, `もねち算の予想 ${fmt(pred)}`, cx, DG.y + 490, { font: BODY, size: 32, color: '#b9bde6', align: 'center', alpha: a });
      const s = clamp((u - 1.6) / 0.25);
      if (s > 0) {
        const sc = 0.8 * (1 + 1.4 * (1 - s));
        const col = hit ? '#3fd27a' : '#ff3b3b';
        ctx.save();
        ctx.translate(DG.x + DG.w - 215, DG.y + 165);
        ctx.rotate(-0.2);
        ctx.scale(sc, sc);
        ctx.globalAlpha = s;
        ctx.lineWidth = 10;
        ctx.strokeStyle = col;
        roundRect(ctx, -170, -70, 340, 140, 24);
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.translate(DG.x + DG.w - 215, DG.y + 165);
        ctx.rotate(-0.2);
        ctx.scale(sc, sc);
        text(ctx, hit ? '的中' : '大外れ', 0, 4, { font: HEAD, size: 80, color: col, align: 'center', alpha: s });
        ctx.restore();
      }
    }
    return G;
  }

  let cacheKey = null;
  let cache = null;
  function draw(ctx, t, opts) {
    if (t < 0) return; // ほかのパーツと同じく、始まる前は何も描かない
    if (opts !== cacheKey) { cacheKey = opts; cache = resolve(opts); }
    const o = cache;
    const list = o.ghostSecs;
    const med = o.med;
    const pred = o.pred;
    const P = o.phases;
    const tGuess = P.topic;
    const tPredict = tGuess + P.guess;
    const tRace = tPredict + P.predict;
    background(ctx);
    let clock = null;
    // 対決の前も、下のレーン（スタートに並んだゴーストともねち）と右の列は出しておく
    if (t < tRace) sceneRace(ctx, o, 0, t, list, med, pred, true);
    if (t < tGuess) sceneTopic(ctx, o, t, list.length);
    else if (t < tPredict) sceneGuess(ctx, o, t - tGuess);
    else if (t < tRace) scenePredict(ctx, o, t - tPredict, list, med, pred);
    else clock = sceneRace(ctx, o, t - tRace, t, list, med, pred);
    header(ctx, o, clock);
    if (t >= tRace) text(ctx, o.source, COL.x1, 1062, { font: BODY, size: 18, color: '#6f739e', align: 'right' });
  }

  root.Parts['ghost-race'] = {
    title: 'ゴースト対決',
    defaults,
    preview: { duration: 48, from: 0, fields: [['multiplier', 'range', 1, 4, 0.5]] },
    duration,
    plan: (opts) => resolve(opts || {}).plan,
    draw,
  };
})(globalThis);
