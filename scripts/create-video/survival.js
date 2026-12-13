import { fontSize, makeTextElement } from './ass.js';

// 秒は切り捨て、分は桁数を制限しない。
export function survivalTime(sec) {
  const seconds = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function survivalData(clips) {
  return clips.findLast((clip) => clip.data?.survival)?.data.survival || null;
}

// 最初の n 回に満たない区間では、そこまでの全挑戦を平均する。
export function survivalAverages(history, n) {
  let sum = 0;
  return history.map((sec, i) => {
    sum += sec;
    if (i >= n) {
      sum -= history[i - n];
    }
    return sum / Math.min(i + 1, n);
  });
}

const coord = (value) => Math.round(value * 100) / 100;
const rectangle = (x, y, w, h) => `m ${coord(x)} ${coord(y)} l ${coord(x + w)} ${coord(y)} l ${coord(x + w)} ${coord(y + h)} l ${coord(x)} ${coord(y + h)}`;

// 同色の棒をひとつの ASS 描画にまとめる。横の縮尺は常に total を使う。
export function survivalBars(data, rect, colors, { pastOpacity = 1, highlight = true } = {}) {
  const step = rect.w / data.total;
  const groups = new Map();
  for (const [i, sec] of data.history.slice(0, data.index).entries()) {
    const current = i + 1 === data.index;
    const color = current && data.clear ? colors.clear : current && highlight ? colors.current : colors.past;
    const opacity = current && (highlight || data.clear) ? 1 : pastOpacity;
    const h = Math.min(1, Math.max(0, sec / data.maxSec)) * rect.h;
    const key = `${color}:${opacity}`;
    const group = groups.get(key) || { color, opacity, path: '' };
    group.path += `${rectangle(rect.x + i * step + step * 0.12, rect.y + rect.h - h, step * 0.76, h)} `;
    groups.set(key, group);
  }
  return [...groups.values()];
}

function drawing(name, rect, drawings, duration) {
  return { name, text: '', drawingRect: rect, drawings, duration, size: 0 };
}

function label(name, text, style, size, duration, x, y) {
  return makeTextElement({ name, text, style: { ...style, enabled: true, align: 'top-left' },
    width: size.width, height: size.height, duration,
    overrides: { marginH: x, marginL: x, marginV: y, outline: 0, shadow: 0 } });
}

export function buildSurvivalElements({ clip, config, size, duration }) {
  const spec = config.telops.survival;
  const data = clip.data?.survival;
  if (!spec?.enabled || !data) {
    return [];
  }
  const { width, height } = size;
  const g = spec.graph;
  const rect = { x: g.x * width, y: g.y * height, w: g.w * width, h: g.h * height };
  const drawings = [];
  if (spec.panelOpacity > 0) {
    drawings.push({ color: spec.colors.panel, opacity: spec.panelOpacity, path: rectangle(rect.x, rect.y, rect.w, rect.h) });
  }
  drawings.push(...survivalBars(data, rect, spec.colors, spec));
  return [label('survival-text', (data.clear ? spec.clearFormat : spec.format).replaceAll('{time}', survivalTime(data.sec)),
    spec, size, duration, rect.x, rect.y - fontSize(spec.size, height) * 1.4),
  drawing('survival-graph', rect, drawings, duration)];
}

export function buildSurvivalCardElements({ clips, config, size, duration }) {
  const data = survivalData(clips);
  if (!data) {
    return [];
  }
  const spec = config.endcaps.survival;
  const colors = config.telops.survival.colors;
  const { width, height } = size;
  const rect = { x: width * 0.12, y: height * 0.31, w: width * 0.82, h: height * 0.53 };
  const style = { ...spec, color: 'FFFFFF' };
  const small = { ...style, size: fontSize(spec.size, height) * 0.52 };
  const subtitle = (data.clear ? spec.subtitle : 'やられ {deaths} 回')
    .replaceAll('{deaths}', String(data.history.length - (data.clear ? 1 : 0)))
    .replaceAll('{total}', String(data.total)).replaceAll('{clearTime}', survivalTime(data.sec));
  const elements = [
    label('survival-title', spec.title, style, size, duration, width * 0.12, height * 0.07),
    label('survival-subtitle', subtitle, small, size, duration, width * 0.12, height * 0.18),
  ];
  const drawings = [{ color: colors.panel, opacity: 0.65, path: rectangle(rect.x, rect.y, rect.w, rect.h) }];
  for (let sec = 0; sec <= data.maxSec; sec += 60) {
    const y = rect.y + rect.h * (1 - sec / data.maxSec);
    drawings.push({ color: colors.past, opacity: 0.25, path: rectangle(rect.x, y - 1, rect.w, 1) });
    elements.push(label(`survival-y-${sec}`, survivalTime(sec), small, size, duration, width * 0.025, y - fontSize(small.size, height) / 2));
  }
  const ticks = new Set([1, ...Array.from({ length: Math.floor(data.total / 50) }, (_, i) => (i + 1) * 50), data.total]);
  for (const tick of ticks) {
    // 終端に近い 50 刻みのラベルは省き、total との重なりを防ぐ。
    if (tick !== data.total && tick !== 1 && data.total - tick < 10) {
      continue;
    }
    elements.push(label(`survival-x-${tick}`, String(tick), small, size, duration,
      rect.x + (tick - 1) * rect.w / data.total, height * 0.87));
  }
  drawings.push(...survivalBars(data, rect, colors, { highlight: false }));
  const n = spec.movingAverage;
  if (n > 0) {
    const points = survivalAverages(data.history.slice(0, data.index), n)
      .map((average, i) => ({
        x: rect.x + (i + 0.5) * rect.w / data.total,
        y: rect.y + rect.h * (1 - Math.min(1, average / data.maxSec)),
      }));
    const thickness = height * 0.003;
    const path = points.slice(1).map((p, i) => {
      const a = points[i];
      return `m ${coord(a.x)} ${coord(a.y - thickness)} l ${coord(p.x)} ${coord(p.y - thickness)} l ${coord(p.x)} ${coord(p.y + thickness)} l ${coord(a.x)} ${coord(a.y + thickness)}`;
    }).join(' ');
    drawings.push({ color: colors.current, opacity: 1, path });
  }
  elements.push(drawing('survival-chart', rect, drawings, duration));
  return elements.filter(Boolean);
}
