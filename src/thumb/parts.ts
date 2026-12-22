import type { CommentLayer, Layer, ShapeLayer } from '../../scripts/create-video/thumbnail.js'

// 上の帯の「＋部品」で足す層。値はコメント欄型のテンプレート（kirinuki-comment）に合わせる。
type Part = { label: string; layer: Omit<CommentLayer, 'id'> | Omit<ShapeLayer, 'id'> }
const common = { rotation: 0, opacity: 1, hidden: false, locked: false }
const commentLook = {
  font: 'Noto Sans JP',
  weight: 900,
  emphasisColor: '#FF2A2A',
  letterSpacing: -2,
  boxColor: '#FFFFFF',
  edgeColor: '#1A1A1A',
  edgeWidth: 5,
}
export const PARTS = {
  comment: {
    label: 'コメント',
    layer: {
      ...common,
      ...commentLook,
      type: 'comment',
      x: 40,
      y: 250,
      w: 620,
      h: 96,
      radius: 26,
      icon: '#1E8FE8',
      text: 'コメント',
      size: 60,
      color: '#FFE21A',
      outlines: [{ width: 7, color: '#000000' }],
    },
  },
  reply: {
    label: '返し（アイコン無し）',
    layer: {
      ...common,
      ...commentLook,
      type: 'comment',
      x: 40,
      y: 520,
      w: 770,
      h: 140,
      radius: 30,
      text: '返し!!',
      size: 82,
      color: '#FF3B1A',
      gradient: { type: 'linear', from: '#FFB21A', to: '#FF2A1A', angle: 0, scope: 'line' },
      outlines: [
        { width: 6, color: '#FFE21A' },
        { width: 6, color: '#000000' },
      ],
    },
  },
  spike: {
    label: 'トゲの吹き出し',
    layer: {
      ...common,
      type: 'shape',
      shape: 'spike',
      x: 440,
      y: 210,
      w: 400,
      h: 300,
      fill: '#FFFFFF',
      stroke: '#000000',
      strokeWidth: 6,
    },
  },
  arrow: {
    label: '矢印',
    layer: {
      ...common,
      type: 'shape',
      shape: 'arrow',
      x: 500,
      y: 320,
      w: 280,
      h: 120,
      fill: '#FF2A2A',
      stroke: '#FFFFFF',
      strokeWidth: 6,
    },
  },
  burst: {
    label: '！の線',
    layer: {
      ...common,
      type: 'shape',
      shape: 'burst',
      x: 560,
      y: 200,
      w: 160,
      h: 140,
      fill: '#FF2A2A',
      stroke: '#FFFFFF',
      strokeWidth: 4,
    },
  },
} satisfies Record<string, Part>
export type PartKind = keyof typeof PARTS

// 層を写す。新しい ID を振り、offset だけ右下にずらす。名前は残す。
// グループは新しい ID に振り直す（同じグループの層は、写しでも同じグループになる）。
export function cloneLayers(layers: Layer[], offset: number): Layer[] {
  const groups = new Map<string, string>()
  return layers.map((l) => {
    const copy = { ...structuredClone(l), id: crypto.randomUUID(), x: l.x + offset, y: l.y + offset }
    if (l.group) {
      if (!groups.has(l.group)) {
        groups.set(l.group, `g-${crypto.randomUUID().slice(0, 8)}`)
      }
      copy.group = groups.get(l.group)
    }
    return copy
  })
}
