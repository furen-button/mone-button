// 流れるコメント: from 秒から、配信のコメントのような文字が右から左へ流れる（to 秒の前 fade 秒で消える）。
// video-parts-project（ugoku）の「流れるコメント」を、1 件ずつ出る時刻を持つ形に直したもの
// （ugoku は行ごとに一定の帯が回り続ける。こちらはオチの後にだけ一斉に湧かせたいので、出る時刻をずらして足していく）。
// 行は top〜bottom の間に rows 本。どの行・どの時刻・どの文言かは rnd で決まるので、同じ設定なら同じ絵になる。
// opts: { from, to, w, h, top, bottom, rows, count, spawnSec, speed, fontSize, texts, color, accent, accentEvery, font, fade }
(function (root) {
  const { rnd, clamp } = root.PartsUtil;
  const defaults = {
    from: 0.2, to: 3.2, w: 1920, h: 1080, top: 120, bottom: 960, rows: 7, count: 14, spawnSec: 1.4,
    speed: 620, fontSize: 64, texts: ['ガハハ', 'ガハハｗ', 'ガハハ！', 'ガハハハ'],
    color: '#ffffff', accent: '#ffe066', accentEvery: 4, font: '"Hiragino Sans", "Noto Sans JP", sans-serif', fade: 0.2,
  };

  function draw(ctx, t, s) {
    if (t < s.from || t > s.to) {
      return;
    }
    const alpha = clamp((s.to - t) / s.fade);
    if (alpha <= 0) {
      return;
    }
    const rowH = (s.bottom - s.top) / s.rows;
    const size = Math.min(s.fontSize, rowH * 0.9);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${size}px ${s.font}`;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, size * 0.12);
    ctx.strokeStyle = 'rgba(20,16,30,0.85)';
    // 行ごとに直前のコメントが右端を抜けるまで次を出さない（追い越し・重なりを避ける）
    const rowFree = new Array(s.rows).fill(-Infinity);
    for (let k = 0; k < s.count; k += 1) {
      const text = s.texts[Math.floor(rnd(k, 11) * s.texts.length)];
      const width = ctx.measureText(text).width;
      const speed = s.speed * (0.85 + 0.3 * rnd(k, 12));
      let spawn = s.from + (s.spawnSec * (k + rnd(k, 13) * 0.8)) / s.count;
      // 空いている行を、乱数で決めた行から順に探す
      const start = Math.floor(rnd(k, 14) * s.rows);
      let row = start;
      let best = Infinity;
      for (let j = 0; j < s.rows; j += 1) {
        const r = (start + j) % s.rows;
        if (rowFree[r] <= spawn) {
          row = r;
          best = spawn;
          break;
        }
        if (rowFree[r] < best) {
          best = rowFree[r];
          row = r;
        }
      }
      spawn = Math.max(spawn, best);
      rowFree[row] = spawn + (width + size * 0.6) / speed;
      const x = s.w - (t - spawn) * speed;
      if (t < spawn || x + width < 0) {
        continue;
      }
      const y = s.top + (row + 0.5) * rowH;
      ctx.fillStyle = s.accentEvery > 0 && k % s.accentEvery === s.accentEvery - 1 ? s.accent : s.color;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
    ctx.restore();
  }

  root.Parts['chat-comments'] = {
    title: '流れるコメント',
    defaults,
    preview: {
      duration: 3.6, from: 0,
      fields: [['rows', 'range', 1, 12, 1], ['count', 'range', 1, 40, 1], ['spawnSec', 'range', 0.2, 4, 0.1],
        ['speed', 'range', 200, 1500, 10], ['fontSize', 'range', 20, 140, 1]],
    },
    draw,
  };
})(globalThis);
