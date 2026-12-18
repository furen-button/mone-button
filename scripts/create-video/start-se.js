import { optionalAsset } from './assets.js';

// 各パートで新しく作る。OP、区切りカード、クリップのうち最初に実際に出るものだけに渡す。
export function startSeForSegment(config, segmentCount = 0) {
  const spec = config.effects?.startSe;
  if (segmentCount > 0 || !spec) {
    return null;
  }
  const file = optionalAsset(spec.file, '動画の頭の SE');
  return file ? { volume: 1, at: 0, fadeOut: null, ...spec, file } : null;
}

// fadeOut は SE の先頭からこの秒数で消し切る。遅延はフェード・切り詰めの後に付ける。
export function seAudioFilters(se) {
  const filters = [
    'aresample=44100', 'aformat=sample_fmts=fltp:channel_layouts=stereo',
    `volume=${Number(se.volume ?? 1)}`,
  ];
  if (se.fadeOut > 0) {
    filters.push(`afade=t=out:st=0:d=${se.fadeOut}`, `atrim=duration=${se.fadeOut}`);
  }
  if (se.at > 0) {
    filters.push(`adelay=${Math.round(se.at * 1000)}:all=1`);
  }
  return filters.join(',');
}
