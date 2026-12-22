import type { Layer } from '../../scripts/create-video/thumbnail.js'
const SLOT_LABELS: Record<string, string> = {
  frame: '背景のコマ',
  face: 'もね',
  title: 'タイトル',
  subtitle: 'サブタイトル',
}
const TYPE_LABELS: Record<Layer['type'], string> = {
  image: '画像',
  text: '文字',
  rect: '図形',
  comment: 'コメント',
  shape: '形',
}
export const SHAPE_LABELS: Record<string, string> = { spike: 'トゲの吹き出し', arrow: '矢印', burst: '！の線' }

// 一覧での名前。付けた名前 → 文字は本文の先頭 → テンプレートの役割（slot）→ 種類。
export function layerLabel(l: Layer): string {
  if (l.name) {
    return l.name
  }
  if (l.type === 'text' || l.type === 'comment') {
    return l.text.replace(/\n/g, ' ').slice(0, 20) || TYPE_LABELS[l.type]
  }
  if (l.type === 'shape') {
    return SHAPE_LABELS[l.shape]
  }
  return (l.slot && SLOT_LABELS[l.slot]) || TYPE_LABELS[l.type]
}
