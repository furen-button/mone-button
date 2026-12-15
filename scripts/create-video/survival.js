import { fontSize, makeTextElement } from './ass.js';
import fs from 'fs';
import path from 'path';
import { buildSurvivalDeluxeElements } from './survival-deluxe.js';
import { renderChartSvg } from '../../parts/survival-chart/render.js';

// 秒は切り捨て、分は桁数を制限しない。
export function survivalTime(sec) {
  const seconds = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// 時間がかかった集計用（1 時間を超えたら h:mm:ss）。
export function survivalClock(sec) {
  const seconds = Math.max(0, Math.floor(Number(sec) || 0));
  if (seconds < 3600) {
    return survivalTime(seconds);
  }
  const m = Math.floor((seconds % 3600) / 60);
  return `${Math.floor(seconds / 3600)}:${String(m).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

// 集計画面の文言の差し込み。{deaths} やられの回数 / {total} 挑戦の回数 / {clearTime} クリアした回の生存時間 /
// {elapsed} 最初の挑戦からクリアまで（寄り道・休憩を含む） / {playTime} 全挑戦の生存時間の合計 / {average} その平均。
export function survivalFill(text, data) {
  const history = data.history.slice(0, data.index);
  const play = history.reduce((sum, sec) => sum + sec, 0);
  return String(text ?? '')
    .replaceAll('{deaths}', String(data.history.length - (data.clear ? 1 : 0)))
    .replaceAll('{total}', String(data.total))
    .replaceAll('{clearTime}', survivalTime(data.sec))
    .replaceAll('{elapsed}', survivalClock(data.elapsedSec ?? play))
    .replaceAll('{playTime}', survivalClock(play))
    .replaceAll('{average}', survivalTime(history.length ? play / history.length : 0));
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
  if (spec.layout === 'deluxe') {
    // 飾った見た目（survival-deluxe.js）。見出し・副題の差し込みと移動平均はここと同じ。
    return buildSurvivalDeluxeElements({ data, spec, size, duration, formatTime: survivalTime,
      texts: { title: survivalFill(spec.title, data), subtitle: survivalFill(data.clear ? spec.subtitle : 'やられ {deaths} 回', data) },
      averages: spec.movingAverage > 0 ? survivalAverages(data.history.slice(0, data.index), spec.movingAverage) : null });
  }
  const colors = config.telops.survival.colors;
  const { width, height } = size;
  const rect = { x: width * 0.12, y: height * 0.31, w: width * 0.82, h: height * 0.53 };
  const style = { ...spec, color: 'FFFFFF' };
  // 目盛りの文字。見出し・副題の大きさ（titleSize / subtitleSize）を変えても、目盛りは size の 0.52 倍のまま。
  // axisFont で目盛りだけ別のフォントにできる（見出しは飾りの太字、目盛りは普通のゴシックなど）。
  const small = { ...style, size: fontSize(spec.size, height) * 0.52, ...(spec.axisFont ? { font: spec.axisFont } : {}) };
  const titleStyle = { ...style, size: spec.titleSize ?? spec.size };
  const subStyle = { ...style, size: spec.subtitleSize ?? fontSize(spec.size, height) * 0.52 };
  const subtitle = survivalFill(data.clear ? spec.subtitle : 'やられ {deaths} 回', data);
  // 見出し・副題・集計は上から行の高さ（文字の 1.3 倍）ずつ下へ並べる。見出しにも {total} などを書ける。
  const lineHeight = (s) => fontSize(s.size, height) * 1.3;
  const titleY = height * 0.07;
  const subY = titleY + lineHeight(titleStyle);
  const elements = [
    label('survival-title', survivalFill(spec.title, data), titleStyle, size, duration, width * 0.12, titleY),
    subtitle ? label('survival-subtitle', subtitle, subStyle, size, duration, width * 0.12, subY) : null,
    // 2 行目の集計（かかった時間など）。未指定なら出さない。
    spec.stats ? label('survival-stats', survivalFill(spec.stats, data), subStyle, size, duration, width * 0.12, subY + lineHeight(subStyle)) : null,
  ];
  if (survivalChartEnabled(config)) {
    // グラフはパーツ（parts/survival-chart）が描いて重ねるので、ASS は見出しだけ。
    return elements.filter(Boolean);
  }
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

// グラフをパーツ（parts/survival-chart の render.js）で描くか（endcaps.survival.chart.enabled）。
export function survivalChartEnabled(config) {
  return Boolean(config.endcaps.survival?.chart?.enabled);
}

// パーツのグラフのパネルの位置（1920×1080 基準）。deluxe は見出しとプレートの下、default は元のサイトと同じ。
export function survivalChartPanel(spec) {
  if (spec.chart?.panel) return spec.chart.panel;
  return spec.layout === 'deluxe' ? { x: 110, y: 430, w: 1700, h: 620 } : { x: 110, y: 290, w: 1700, h: 720 };
}

// パーツのグラフを 1 フレーム 2 枚の SVG（本体 main-0001.svg・光の形 glow-0001.svg 〜）に書く。
// 棒が左から伸びるアニメーションは chart.delaySec 秒後から chart.animSec 秒かけて進み、紙吹雪と王冠の光は時間で動き続ける。
// still（stillAt）はその時刻の 1 枚だけを書く。
export function writeSurvivalChartFrames({ dir, clips, config, size, duration, stillAt = null }) {
  const data = survivalData(clips);
  const spec = config.endcaps.survival;
  const chart = spec.chart || {};
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const count = stillAt === null ? Math.max(1, Math.ceil(duration * size.fps)) : 1;
  const values = data ? data.history.slice(0, data.index) : [];
  const options = {
    theme: chart.theme, panel: survivalChartPanel(spec), movingAverage: spec.movingAverage > 0 ? spec.movingAverage : 1,
    yAxisLabel: spec.yAxisLabel ?? '生存時間', xAxisLabel: chart.xAxisLabel, confetti: chart.confetti,
  };
  for (let i = 0; i < count; i++) {
    const t = stillAt === null ? i / size.fps : stillAt;
    const progress = Math.max(0, Math.min(1, (t - (chart.delaySec ?? 0)) / Math.max(0.01, chart.animSec ?? 2.5)));
    const args = { values, clear: Boolean(data?.clear), yMax: data?.maxSec, clearLabel: data ? String(data.total) : undefined,
      progress, timeSec: t, size, options };
    const n = String(i + 1).padStart(4, '0');
    fs.writeFileSync(path.join(dir, `main-${n}.svg`), renderChartSvg({ ...args, layer: 'main' }));
    fs.writeFileSync(path.join(dir, `glow-${n}.svg`), renderChartSvg({ ...args, layer: 'glow' }));
  }
  return { dir, count };
}
