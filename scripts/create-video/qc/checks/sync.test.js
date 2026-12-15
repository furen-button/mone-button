import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { afterAnnounce, afterTransitionIn, audioSyncSkip } from './sync.js';

describe('同期検査の開始位置', () => {
  it('入りのトランジションが無ければ先頭から、あれば区間の後から測る', () => {
    assert.equal(audioSyncSkip({ transition: null }), 0);
    assert.equal(audioSyncSkip({ transition: { in: null, out: { start: 4, end: 4.25 } } }), 0);
    assert.equal(audioSyncSkip({ transition: { in: { start: 0, end: 0.25 }, se: null } }), 0.3);
    assert.equal(afterTransitionIn({ transition: { in: { start: 0, end: 0.25 } } }, 0.2), 0.3);
  });

  it('入りに SE を重ねたら、SE が鳴り終わるまで送る（長さが測れなければ 1 秒とみなす）', () => {
    const segment = { transition: { in: { start: 0, end: 0.25 }, se: { file: '/nonexistent/se.mp3', volume: 0.5 } } };
    assert.equal(audioSyncSkip(segment, { ffprobe: 'ffprobe' }), 1.05);
  });

  it('中央の予告が出ている間は pHash で比べない', () => {
    assert.equal(afterAnnounce({ telops: [{ name: 'serif', end: 9 }] }, 0.3), 0.3);
    assert.equal(afterAnnounce({ telops: [{ name: 'announce', start: 0, end: 2.2 }] }, 0.3), 2.25);
  });
});
