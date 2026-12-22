import { parseEmphasis } from '../../scripts/create-video/emphasis.js'
import type {
  CommentLayer,
  ImageLayer,
  Layer,
  Project,
  ShapeLayer,
  TextLayer,
} from '../../scripts/create-video/thumbnail.js'
import { assetUrl } from './api'
import { loadFonts } from './fonts'
export type Images = Map<string, HTMLImageElement>
export type Box = { x: number; y: number; w: number; h: number }
const imageCache = new Map<string, Promise<HTMLImageElement>>()
export async function prepareProject(project: Project): Promise<Images> {
  await loadFonts(project)
  const images: Images = new Map()
  await Promise.all(
    project.layers.map(async (l) => {
      if (l.type !== 'image' || !l.src || l.hidden) {
        return
      }
      const src = l.src
      let promise = imageCache.get(src)
      if (!promise) {
        promise = new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => {
            imageCache.delete(src)
            reject(new Error(`画像を読み込めません: ${src}`))
          }
          img.src = assetUrl(src)
        })
        imageCache.set(src, promise)
      }
      images.set(src, await promise)
    }),
  )
  return images
}
function setupText(ctx: CanvasRenderingContext2D, l: TextLayer) {
  ctx.font = `${l.weight} ${l.size}px "${l.font}"`
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.textAlign = 'left'
}
function textWidth(ctx: CanvasRenderingContext2D, l: TextLayer, text: string) {
  const chars = [...text]
  return (
    chars.reduce((sum, char) => sum + ctx.measureText(char).width, 0) + Math.max(0, chars.length - 1) * l.letterSpacing
  )
}
// 斜体と横幅の変形（文字の原点のまわり）。正の skewX で上が右に倒れる。
function lookMatrix(l: { skewX?: number; scaleX?: number }) {
  return { a: l.scaleX ?? 1, c: -Math.tan(((l.skewX ?? 0) * Math.PI) / 180) }
}
function transformBox(box: Box, m: { a: number; c: number }): Box {
  if (m.a === 1 && m.c === 0) {
    return box
  }
  const xs = [box.y, box.y + box.h].flatMap((y) => [box.x, box.x + box.w].map((x) => m.a * x + m.c * y))
  const x = Math.min(...xs)
  return { x, y: box.y, w: Math.max(...xs) - x, h: box.h }
}
// コメントの部品の中の寸法。テンプレートの箱（高さ 96・アイコン 68）の比をそのまま大きさに合わせる。
function commentParts(l: CommentLayer) {
  const pad = l.h * (16 / 96)
  const d = l.h * (68 / 96)
  const textX = l.icon ? pad * 2 + d : l.h * (30 / 140)
  return { pad, d, textX }
}
function commentText(l: CommentLayer): TextLayer {
  return { ...l, type: 'text', x: 0, y: 0, lineHeight: 1.1, align: 'left' }
}
export function layerBox(ctx: CanvasRenderingContext2D, l: Layer, images: Images): Box {
  if (l.type === 'rect' || l.type === 'shape') {
    return { x: 0, y: 0, w: l.w, h: l.h }
  }
  if (l.type === 'comment') {
    const e = l.edgeWidth
    return { x: -e, y: -e, w: l.w + e * 2, h: l.h + e * 2 }
  }
  if (l.type === 'image') {
    const img = l.src ? images.get(l.src) : undefined
    const factor = l.fit === 'cover' && img ? Math.max(1280 / img.width, 720 / img.height) : 1
    const w = (img?.width || 1280) * l.scale * factor
    const h = (img?.height || 720) * l.scale * factor
    return { x: -w / 2, y: -h / 2, w, h }
  }
  setupText(ctx, l)
  const lines = parseEmphasis(l.text).plain.split('\n')
  const w = Math.max(1, ...lines.map((line) => textWidth(ctx, l, line)))
  const h = lines.length * l.size * l.lineHeight
  return transformBox({ x: l.align === 'left' ? 0 : l.align === 'right' ? -w : -w / 2, y: -h / 2, w, h }, lookMatrix(l))
}
// 変形前の矩形（塗りのグラデーションの範囲に使う）。
function plainTextBox(ctx: CanvasRenderingContext2D, l: TextLayer): Box {
  return layerBox(ctx, { ...l, skewX: undefined, scaleX: undefined }, new Map())
}
function drawText(ctx: CanvasRenderingContext2D, l: TextLayer) {
  setupText(ctx, l)
  const { plain, spans } = parseEmphasis(l.text)
  const lines = plain.split('\n')
  let index = 0
  const widths: number[] = []
  let accumulated = 0
  for (const outline of l.outlines) {
    accumulated += outline.width
    widths.push(accumulated * 2)
  }
  function textGradient(box: Box) {
    const g = l.gradient!
    const rad = (g.angle * Math.PI) / 180
    const dx = (Math.sin(rad) * box.w) / 2
    const dy = (Math.cos(rad) * box.h) / 2
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    const gradient = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
    gradient.addColorStop(0, g.from)
    gradient.addColorStop(1, g.to)
    return gradient
  }
  // layerBox の高さには行送りの余白がある。塗りは middle 基準の文字サイズの範囲を使う。
  const blockBox = plainTextBox(ctx, l)
  setupText(ctx, l)
  const m = lookMatrix(l)
  ctx.transform(m.a, 0, m.c, 1, 0, 0)
  const blockHeight = (lines.length - 1) * l.size * l.lineHeight + l.size
  const blockGradient = l.gradient?.scope === 'block'
    ? textGradient({ ...blockBox, y: -blockHeight / 2, h: blockHeight })
    : undefined
  const glyphs: { char: string; x: number; y: number; color: string | CanvasGradient }[] = []
  lines.forEach((line, row) => {
    const width = textWidth(ctx, l, line)
    let x = l.align === 'left' ? 0 : l.align === 'right' ? -width : -width / 2
    const y = (row - (lines.length - 1) / 2) * l.size * l.lineHeight
    const gradient = blockGradient ?? (l.gradient
      ? textGradient({ x, y: y - l.size / 2, w: Math.max(1, width), h: l.size })
      : undefined)
    for (const char of line) {
      const span = spans.find((s) => index >= s.start && index < s.end)
      glyphs.push({
        char,
        x,
        y,
        color: span ? (span.color ? `#${span.color}` : l.emphasisColor) : gradient ?? l.color,
      })
      x += ctx.measureText(char).width + l.letterSpacing
      index++
    }
    index++
  })
  for (let i = l.outlines.length - 1; i >= 0; i--) {
    ctx.lineWidth = widths[i]
    ctx.strokeStyle = l.outlines[i].color
    // 縁のぼかし（白い縁をにじませて浮かせる）。
    ctx.filter = l.outlines[i].blur ? `blur(${l.outlines[i].blur}px)` : 'none'
    if (widths[i] > 0) {
      for (const g of glyphs) {
        ctx.strokeText(g.char, g.x, g.y)
      }
    }
  }
  ctx.filter = 'none'
  for (const g of glyphs) {
    ctx.fillStyle = g.color
    ctx.fillText(g.char, g.x, g.y)
  }
}
function drawComment(ctx: CanvasRenderingContext2D, l: CommentLayer) {
  const { pad, d, textX } = commentParts(l)
  const e = l.edgeWidth
  const r = Math.min(l.radius, l.w / 2, l.h / 2)
  if (e > 0) {
    ctx.fillStyle = l.edgeColor
    ctx.beginPath()
    ctx.roundRect(-e, -e, l.w + e * 2, l.h + e * 2, r + e)
    ctx.fill()
  }
  ctx.fillStyle = l.boxColor
  ctx.beginPath()
  ctx.roundRect(0, 0, l.w, l.h, r)
  ctx.fill()
  if (l.icon) {
    const ax = pad
    const ay = (l.h - d) / 2
    ctx.fillStyle = l.icon
    ctx.beginPath()
    ctx.arc(ax + d / 2, ay + d / 2, d / 2, 0, Math.PI * 2)
    ctx.fill()
    // 人の形（頭と体）。
    ctx.fillStyle = '#FFFFFF'
    ctx.beginPath()
    ctx.arc(ax + d * (34 / 68), ay + d * (22 / 68), d * (12 / 68), 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.roundRect(ax + d * (13 / 68), ay + d * (38 / 68), d * (42 / 68), d * (22 / 68), d * (11 / 68))
    ctx.fill()
  }
  ctx.save()
  ctx.translate(textX, l.h / 2)
  drawText(ctx, commentText(l))
  ctx.restore()
}
// 決まった形の部品の輪郭。(0, 0)〜(w, h) の中に描く。
function shapePath(l: ShapeLayer) {
  const path = new Path2D()
  const { w, h } = l
  if (l.shape === 'spike') {
    // トゲの吹き出し。外の点の長さを少しずつ変えて、手で描いたような不揃いにする。
    const points = 18
    const lengths = [1, 0.9, 0.97, 0.86, 1, 0.93]
    for (let i = 0; i < points * 2; i++) {
      const angle = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2
      const k = i % 2 === 0 ? lengths[(i / 2) % lengths.length] : 0.74
      const x = w / 2 + Math.cos(angle) * (w / 2) * k
      const y = h / 2 + Math.sin(angle) * (h / 2) * k
      if (i === 0) {
        path.moveTo(x, y)
      } else {
        path.lineTo(x, y)
      }
    }
    path.closePath()
  } else if (l.shape === 'arrow') {
    // 右向きの太い矢印。回転で向きを変える。
    const head = Math.min(w * 0.45, h * 1.1)
    path.moveTo(0, h * 0.3)
    path.lineTo(w - head, h * 0.3)
    path.lineTo(w - head, 0)
    path.lineTo(w, h / 2)
    path.lineTo(w - head, h)
    path.lineTo(w - head, h * 0.7)
    path.lineTo(0, h * 0.7)
    path.closePath()
  } else {
    // ！の線（驚きの 3 本線）。下の中央から上へ扇に広がる、先の太い楔。
    for (const angle of [-35, 0, 35]) {
      const rad = (angle * Math.PI) / 180
      const at = (r: number, side: number) => {
        const u = 0.5 + Math.sin(rad) * r * 0.84 + Math.cos(rad) * side
        const v = 1 - Math.cos(rad) * r + Math.sin(rad) * side * (w / h)
        return [u * w, v * h] as const
      }
      path.moveTo(...at(0.3, 0))
      path.lineTo(...at(1, -0.07))
      path.lineTo(...at(1, 0.07))
      path.closePath()
    }
  }
  return path
}
function drawShape(ctx: CanvasRenderingContext2D, l: ShapeLayer) {
  const path = shapePath(l)
  ctx.lineJoin = 'round'
  if (l.strokeWidth > 0) {
    // 縁は外側にも出すため、太さの 2 倍で描いてから塗りを重ねる。
    ctx.lineWidth = l.strokeWidth * 2
    ctx.strokeStyle = l.stroke
    ctx.stroke(path)
  }
  ctx.fillStyle = l.fill
  ctx.fill(path)
}
const stickers = new Map<string, HTMLCanvasElement>()
function silhouette(img: HTMLImageElement, color: string) {
  const key = `${img.src}:${color}`
  let result = stickers.get(key)
  if (!result) {
    result = document.createElement('canvas')
    result.width = img.width
    result.height = img.height
    const ctx = result.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, img.width, img.height)
    stickers.set(key, result)
  }
  return result
}
function drawImage(ctx: CanvasRenderingContext2D, l: ImageLayer, images: Images) {
  const img = l.src ? images.get(l.src) : undefined
  if (!img) {
    return
  }
  const box = layerBox(ctx, l, images)
  ctx.scale(l.flipX ? -1 : 1, 1)
  ctx.filter = `blur(${l.filter.blur}px) brightness(${l.filter.brightness})`
  if (l.shadow) {
    ctx.shadowBlur = l.shadow.blur
    ctx.shadowOffsetX = l.shadow.x
    ctx.shadowOffsetY = l.shadow.y
    ctx.shadowColor = l.shadow.color
  }
  if (l.outline?.width) {
    const mask = silhouette(img, l.outline.color)
    // 切り抜き（face-focus）は正方形で切られていて、画像の端に接した部分まで縁取ると切り口に白い線が出る。
    // 縁取りは画像の矩形の内側だけに描く（端から縁取りの太さより内側にある輪郭だけが縁取られる）。
    ctx.save()
    ctx.beginPath()
    ctx.rect(box.x, box.y, box.w, box.h)
    ctx.clip()
    for (let i = 0; i < 24; i++) {
      const angle = (i * Math.PI) / 12
      ctx.drawImage(
        mask,
        box.x + Math.cos(angle) * l.outline.width,
        box.y + Math.sin(angle) * l.outline.width,
        box.w,
        box.h,
      )
      // 影を24回重ねない。
      ctx.shadowColor = 'transparent'
    }
    ctx.restore()
    // restore で影の設定が戻るので、本体には影を付けない（影は縁取りの 1 回目だけ）。
    ctx.shadowColor = 'transparent'
  }
  ctx.drawImage(img, box.x, box.y, box.w, box.h)
}
// 表示と保存は同じ論理サイズ・描画経路を使う。操作の枠は別の SVG に描く。
export function renderProject(ctx: CanvasRenderingContext2D, project: Project, images: Images) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, 1280, 720)
  ctx.fillStyle = '#2A1446'
  ctx.fillRect(0, 0, 1280, 720)
  for (const l of project.layers) {
    if (l.hidden) {
      continue
    }
    ctx.save()
    ctx.translate(l.x, l.y)
    ctx.rotate((l.rotation * Math.PI) / 180)
    ctx.globalAlpha = l.opacity
    if (l.type === 'text') {
      drawText(ctx, l)
    } else if (l.type === 'comment') {
      drawComment(ctx, l)
    } else if (l.type === 'shape') {
      drawShape(ctx, l)
    } else if (l.type === 'image') {
      drawImage(ctx, l, images)
    } else {
      if (typeof l.fill === 'string') {
        ctx.fillStyle = l.fill
      } else {
        const rad = (l.fill.angle * Math.PI) / 180
        const dx = (Math.sin(rad) * l.w) / 2
        const dy = (Math.cos(rad) * l.h) / 2
        const gradient = ctx.createLinearGradient(l.w / 2 - dx, l.h / 2 - dy, l.w / 2 + dx, l.h / 2 + dy)
        gradient.addColorStop(0, l.fill.from)
        gradient.addColorStop(1, l.fill.to)
        ctx.fillStyle = gradient
      }
      ctx.beginPath()
      ctx.roundRect(0, 0, l.w, l.h, Math.min(l.radius, l.w / 2, l.h / 2))
      ctx.fill()
    }
    ctx.restore()
  }
}
export async function exportProject(project: Project, format: 'jpg' | 'png') {
  const images = await prepareProject(project)
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  renderProject(canvas.getContext('2d')!, project, images)
  let quality = 0.92
  for (;;) {
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error('画像を書き出せません。'))),
        format === 'jpg' ? 'image/jpeg' : 'image/png',
        quality,
      ),
    )
    if (blob.size <= 2 * 1024 ** 2) {
      return blob
    }
    if (format === 'png' || quality <= 0.32) {
      throw new Error('画像が2MBを超えています。JPEG または単純な配置で保存してください。')
    }
    quality -= 0.1
  }
}
