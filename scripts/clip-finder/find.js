// チャットの語の山と時刻付きコメントから、カテゴリに足せそうな場面を探す（ファイルや通信に触らない計算だけ）。
import { hms } from '../auto-kirinuki/report.js';

export const WINDOW_SEC = 30;      // この間に書いた人数を数える
export const MIN_GAP_SEC = 45;     // 同じカテゴリの候補どうしの間隔
export const CLIP_BEFORE_SEC = 20; // 取り込むときの範囲。既存の未カットクリップと同じ、最初のチャットの 20 秒前〜10 秒後
export const CLIP_AFTER_SEC = 10;
const COMMENT_CHAT_DELAY_SEC = 5;  // コメントの時刻は場面の頭なので、チャットの時刻に合わせて遅らせる

export const candidateId = ({ category, videoId, at }) => `${category}/${videoId}/${at}`;

export function parseId(id) {
  const m = /^([^/\s]+)\/([\w-]{11})\/(\d+)$/u.exec(id);
  if (!m) {
    throw new Error(`候補の id の形が違います: ${id}`);
  }
  return { category: m[1], videoId: m[2], at: Number(m[3]) };
}

/** 時刻順のメッセージから、WINDOW_SEC の間に書いた人数が多い順に、MIN_GAP_SEC 以上離して山を選ぶ。 */
export function findBursts(messages, minUsers) {
  const windows = [];
  for (let i = 0; i < messages.length; i++) {
    const inside = [];
    for (let j = i; j < messages.length && messages[j].t - messages[i].t <= WINDOW_SEC; j++) {
      inside.push(messages[j]);
    }
    const users = new Set(inside.map((m) => m.user)).size;
    if (users >= minUsers) {
      windows.push({ start: messages[i].t, end: inside.at(-1).t, users, messages: inside });
    }
  }
  windows.sort((a, b) => b.users - a.users || (a.end - a.start) - (b.end - b.start) || a.start - b.start);
  const picked = [];
  for (const w of windows) {
    if (picked.every((p) => w.start > p.end + MIN_GAP_SEC || w.end < p.start - MIN_GAP_SEC)) {
      picked.push(w);
    }
  }
  return picked.sort((a, b) => a.start - b.start);
}

/** コメントの 1 行の最初の時刻（秒）。 */
export function commentTime(text) {
  const m = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})/u.exec(text);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** カスタム絵文字（:_草:）を落とす。 */
export const plainText = (text) => text.replace(/:[^:\s]+:/gu, '').replace(/\s+/gu, ' ').trim();

/**
 * 候補がクリップ済みか。同じカテゴリなら元の 30 秒窓も含めて見る。違うカテゴリなら、今の範囲がその場面のクリップを返す
 * （カテゴリを足すだけで済む）。clips はその配信のもの（消したクリップは deleted: true）。
 */
export function matchClips({ category, at }, clips) {
  const covers = (r, before, after) => r && at >= r.startTime - before && at <= r.endTime + after;
  const same = clips.some((c) => (c.categories ?? []).includes(category)
    && (covers(c.trimming, 5, 20) || covers(c.trimming.original, 0, 0)));
  if (same) {
    return { done: true };
  }
  const other = clips.find((c) => !c.deleted && covers(c.trimming, 0, 12));
  return { done: false, clip: other?.name ?? null };
}

export function findCandidates({ rules, videos, chat, comments, clips, dismissed }) {
  const byVideo = (list) => Map.groupBy(list, (x) => x.videoId);
  const chatOf = byVideo(chat);
  const commentsOf = byVideo(comments);
  const clipsOf = byVideo(clips);
  const dismissedOf = byVideo(dismissed);
  const out = [];
  for (const video of videos) {
    for (const rule of rules) {
      const pattern = new RegExp(rule.pattern, 'u');
      const exclude = rule.exclude ? new RegExp(rule.exclude, 'u') : null;
      const hit = (m) => pattern.test(m.text) && !exclude?.test(m.text);
      const found = findBursts((chatOf.get(video.videoId) ?? []).filter(hit), rule.minUsers).map((b) => ({
        at: Math.floor(b.start), users: b.users, comments: [],
        chat: [...new Set(b.messages.map((m) => plainText(m.text)).filter(Boolean))].slice(0, 12),
      }));
      for (const c of (commentsOf.get(video.videoId) ?? []).filter(hit)) {
        const t = commentTime(c.text);
        if (t === null || (video.duration && t > video.duration)) {
          continue;
        }
        const near = found.find((f) => f.at >= t - 20 && f.at <= t + 40);
        if (near) {
          near.comments.push(c.text.slice(0, 120));
        } else {
          found.push({ at: t + COMMENT_CHAT_DELAY_SEC, users: 0, chat: [], comments: [c.text.slice(0, 120)] });
        }
      }
      for (const f of found) {
        const key = { category: rule.category, videoId: video.videoId, at: f.at };
        const { done, clip } = matchClips(key, clipsOf.get(video.videoId) ?? []);
        const dropped = (dismissedOf.get(video.videoId) ?? []).some((d) => d.category === key.category && Math.abs(d.at - f.at) <= WINDOW_SEC);
        if (!done && !dropped) {
          out.push({ id: candidateId(key), ...key, ...f, clip, title: video.title, uploadDate: video.uploadDate });
        }
      }
    }
  }
  return out.sort((a, b) => b.uploadDate.localeCompare(a.uploadDate) || a.videoId.localeCompare(b.videoId) || a.at - b.at);
}

/** 候補を public/data の未カットクリップにする。serif は仮（チャットの文）で、人か clip-auto-trim が直す。 */
export function buildClip({ candidate: c, video, ruby, serif, now }) {
  const startTime = Math.max(0, c.at - CLIP_BEFORE_SEC);
  const endTime = Math.min(video.duration ?? Infinity, c.at + CLIP_AFTER_SEC);
  const evidence = [
    c.chat.length ? `ライブチャット${c.chat.map((t) => `「${t}」`).join('')}（${c.users}人）` : '',
    c.comments.length ? `コメント${c.comments.map((t) => `「${t}」`).join('')}` : '',
  ].filter(Boolean).join(' ');
  const d = video.uploadDate;
  const pad = (n) => String(Math.floor(n)).padStart(6, '0');
  return {
    name: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}-${video.videoId}-${pad(startTime)}-${pad(endTime)}`,
    data: {
      videoId: video.videoId,
      serif,
      ruby,
      categories: [c.category],
      clipUrl: `https://youtube.com/watch?v=${video.videoId}&t=${startTime}s`,
      memo: `yt-comment-archiver: ${evidence} @${hms(c.at)}`,
      autoGenerated: { by: 'clip-finder', at: now, source: c.id, note: 'チャット・コメントの語から見つけた候補。範囲は未カット、serif は仮' },
      ...(c.chat.length ? { liveChat: { message: c.chat[0], at: c.at, streamStartedAt: video.streamStartedAt } } : {}),
      trimming: { startTime, endTime, duration: endTime - startTime },
      videoFile: {
        metadata: {
          videoId: video.videoId, title: video.title, duration: video.duration,
          thumbnail: `https://i.ytimg.com/vi/${video.videoId}/maxresdefault.jpg`,
          uploader: video.uploader, uploadDate: d, viewCount: video.viewCount,
          url: `https://www.youtube.com/watch?v=${video.videoId}`,
        },
      },
    },
  };
}
