import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { Layer, Project } from '../../scripts/create-video/thumbnail.js'
import {
  gapsAround,
  marqueeHits,
  moveRect,
  normalizeRect,
  rotatedBounds,
  snapRect,
  unionRects,
} from '../../scripts/create-video/thumbnail-geometry.js'
import type { Gap, Guide, Rect } from '../../scripts/create-video/thumbnail-geometry.js'
import { layerBox, prepareProject, renderProject } from './render'
import type { Box, Images } from './render'
import { expandUnits, unitOf } from './groups'
import { clampScale, fitScale } from './view'
import type { View } from './view'
export type Phase = 'start' | 'move' | 'end'
export type Edit = (id: string, patch: Partial<Layer>, phase?: Phase) => void
// 複数の層を 1 回の操作で変える（履歴は 1 件）。
export type EditMany = (patches: Record<string, Partial<Layer>>, phase?: Phase) => void
export type Bounds = Record<string, Rect>
// 吸着の幅（画面上の px）。
const SNAP_PX = 6
function local(point: { x: number; y: number }, l: Layer) {
  const rad = (-l.rotation * Math.PI) / 180
  const dx = point.x - l.x
  const dy = point.y - l.y
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) }
}
type Drag =
  | {
      kind: 'move'
      id: number
      point: { x: number; y: number }
      start: Record<string, { x: number; y: number }>
      startBounds: Rect
      others: Rect[]
      // 複数選んでいる中の 1 つ（グループならその全部）を押して動かさずに離したら、それだけを選ぶ（画像編集ソフトと同じ）。
      only: string[] | null
      moved: boolean
    }
  | {
      kind: 'resize' | 'rotate'
      id: number
      layer: Layer
      point: { x: number; y: number }
      distance: number
      angle: number
    }
  | { kind: 'marquee'; id: number; from: { x: number; y: number }; base: string[] }
export function Stage({
  project,
  selection,
  onSelect,
  onEdit,
  onEditMany,
  onDuplicate,
  onBounds,
  safeArea,
  ready,
  onError,
  view,
  onView,
  onScale,
  onRendered,
}: {
  project: Project
  selection: string[]
  onSelect: (ids: string[]) => void
  onEdit: Edit
  onEditMany: EditMany
  // その場に複製して、元の ID → 複製の ID を返す（Alt＋ドラッグ）。
  onDuplicate?: (ids: string[]) => Record<string, string>
  onBounds?: (bounds: Bounds) => void
  safeArea: boolean
  ready: boolean
  onError: (message: string) => void
  view: View
  onView: (view: View) => void
  onScale?: (scale: number) => void
  // 描き終えるたびに、描いたキャンバスを渡す（小さい表示に使う）。
  onRendered?: (canvas: HTMLCanvasElement) => void
}) {
  const areaRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const imagesRef = useRef<Images>(new Map())
  // 層の中の矩形（回転前）と、回転を含めたキャンバス上の外接矩形。
  const [boxes, setBoxes] = useState<Record<string, Box>>({})
  const [bounds, setBounds] = useState<Bounds>({})
  const [area, setArea] = useState({ w: 1280, h: 720 })
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const [guides, setGuides] = useState<Guide[]>([])
  const [gaps, setGaps] = useState<Gap[]>([])
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const pan = useRef<{ id: number; x: number; y: number; view: View } | null>(null)
  const drag = useRef<Drag | null>(null)
  // 直前に押した時刻と位置（ダブルクリックを見分ける。pointerdown の既定の動きを止めるので dblclick は来ない）。
  const lastDown = useRef({ at: 0, x: 0, y: 0 })
  // キャンバスの上で文言を直している層（before は Esc で戻す値）。
  const [editing, setEditing] = useState<{ id: string; before: string } | null>(null)
  const selectedLayers = project.layers.filter((l) => selection.includes(l.id))
  // 拡大・回転のつまみは 1 つだけ選んでいるときに出す。
  const single = selectedLayers.length === 1 ? selectedLayers[0] : undefined
  const scale = view.fit ? fitScale(area) : view.scale
  const offset = view.fit ? { x: 0, y: 0 } : { x: view.x, y: view.y }
  const width = 1280 * scale
  const height = 720 * scale
  const left = (area.w - width) / 2 + offset.x
  const top = (area.h - height) / 2 + offset.y
  useEffect(() => {
    onScale?.(scale)
  }, [scale, onScale])
  // 操作のつまみは画面上で同じ大きさにする（キャンバスの座標では倍率で割る）。
  const u = 1 / scale
  useLayoutEffect(() => {
    const el = areaRef.current!
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let active = true
    document.body.dataset.ready = '0'
    void prepareProject(project)
      .then((images) => {
        if (!active || !canvasRef.current) {
          return
        }
        imagesRef.current = images
        const ctx = canvasRef.current.getContext('2d')!
        renderProject(ctx, project, images)
        const nextBoxes: Record<string, Box> = {}
        const nextBounds: Bounds = {}
        for (const l of project.layers) {
          const b = layerBox(ctx, l, images)
          nextBoxes[l.id] = b
          nextBounds[l.id] = rotatedBounds(l, b)
        }
        setBoxes(nextBoxes)
        setBounds(nextBounds)
        onBounds?.(nextBounds)
        onRendered?.(canvasRef.current)
        document.body.dataset.ready = ready ? '1' : '0'
      })
      .catch((error: unknown) => {
        if (active) {
          onError(error instanceof Error ? error.message : String(error))
        }
      })
    return () => {
      active = false
    }
  }, [project, ready, onError, onBounds, onRendered])
  // 文字の層とコメントの文言を、キャンバスの上の入力欄で直し始める（履歴は直し終えたときに 1 件）。
  function startEditing(l: Layer) {
    if ((l.type !== 'text' && l.type !== 'comment') || l.locked || l.hidden) {
      return
    }
    onEdit(l.id, {}, 'start')
    setEditing({ id: l.id, before: l.text })
  }
  function finishEditing(cancel = false) {
    if (!editing) {
      return
    }
    if (cancel) {
      onEdit(editing.id, { text: editing.before }, 'move')
    }
    onEdit(editing.id, {}, 'end')
    setEditing(null)
    svgRef.current?.focus()
  }
  const latest = useRef({ single, onEdit, onView, view, scale, area, left, top, startEditing, editing })
  useEffect(() => {
    latest.current = { single, onEdit, onView, view, scale, area, left, top, startEditing, editing }
  })
  // Space を押している間はドラッグで表示を動かす（入力欄では奪わない）。
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !typing(e.target)) {
        e.preventDefault()
        setSpace(true)
      }
      // Enter で、選んでいる文字の層の文言を直す（ボタンなどにフォーカスがあるときは奪わない）。
      const a = latest.current
      if (
        e.key === 'Enter' &&
        (e.target === document.body || e.target === svgRef.current) &&
        !e.isComposing &&
        a.single &&
        !a.editing
      ) {
        e.preventDefault()
        a.startEditing(a.single)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpace(false)
      }
    }
    const blur = () => setSpace(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])
  // ホイール: Ctrl（⌘）で表示の拡大縮小（カーソルの位置を中心に）、Alt で選んだ層の拡大、それ以外は表示を動かす。
  useEffect(() => {
    const el = areaRef.current!
    const wheel = (e: WheelEvent) => {
      const a = latest.current
      e.preventDefault()
      if (e.altKey) {
        if (a.single && !a.single.locked) {
          a.onEdit(a.single.id, scaled(a.single, Math.exp(-e.deltaY * 0.0008)))
        }
        return
      }
      const current = { x: a.view.fit ? 0 : a.view.x, y: a.view.fit ? 0 : a.view.y }
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect()
        const next = clampScale(a.scale * Math.exp(-e.deltaY * 0.0015))
        // カーソルの下のキャンバス上の点が動かないように、表示の位置をずらす。
        const cx = e.clientX - rect.left
        const cy = e.clientY - rect.top
        const px = (cx - a.left) / a.scale
        const py = (cy - a.top) / a.scale
        a.onView({
          fit: false,
          scale: next,
          x: cx - px * next - (a.area.w - 1280 * next) / 2,
          y: cy - py * next - (a.area.h - 720 * next) / 2,
        })
        return
      }
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY
      a.onView({ fit: false, scale: a.scale, x: current.x - dx, y: current.y - dy })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  function startPan(e: ReactPointerEvent<HTMLDivElement>) {
    if (!(space || e.button === 1)) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view: { fit: false, scale, x: offset.x, y: offset.y } }
    setPanning(true)
  }
  function movePan(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pan.current
    if (!p || p.id !== e.pointerId) {
      return
    }
    onView({ ...p.view, x: p.view.x + e.clientX - p.x, y: p.view.y + e.clientY - p.y })
  }
  function endPan(e: ReactPointerEvent<HTMLDivElement>) {
    if (pan.current?.id === e.pointerId) {
      pan.current = null
      setPanning(false)
    }
  }
  function point(e: { clientX: number; clientY: number }) {
    const rect = svgRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - rect.left) * 1280) / rect.width, y: ((e.clientY - rect.top) * 720) / rect.height }
  }
  function hitTest(p: { x: number; y: number }) {
    return [...project.layers].reverse().find((l) => {
      const b = boxes[l.id]
      if (l.hidden || l.locked || !b) {
        return false
      }
      const q = local(p, l)
      return q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h
    })
  }
  function startMove(
    pointerId: number,
    p: { x: number; y: number },
    ids: string[],
    only: string[] | null,
    copy = false,
  ) {
    const moving = project.layers.filter((l) => ids.includes(l.id) && !l.locked)
    const startBounds = unionRects(moving.map((l) => bounds[l.id]).filter(Boolean))
    if (!moving.length || !startBounds) {
      return
    }
    onEditMany({}, 'start')
    // Alt＋ドラッグ: その場に複製して、複製の方を動かす（元は吸着の相手に残る）。複製と移動で履歴は 1 件。
    const map = copy && onDuplicate ? onDuplicate(moving.map((l) => l.id)) : null
    drag.current = {
      kind: 'move',
      id: pointerId,
      point: p,
      start: Object.fromEntries(moving.map((l) => [map ? map[l.id] : l.id, { x: l.x, y: l.y }])),
      startBounds,
      // 吸着の相手: 選んでいない、見えている層（鍵の掛かった背景なども含む）。
      others: project.layers
        .filter((l) => (map || !ids.includes(l.id)) && !l.hidden && bounds[l.id])
        .map((l) => bounds[l.id]),
      only,
      moved: false,
    }
  }
  function down(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) {
      return
    }
    const p = point(e)
    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    const copy = e.altKey
    const mode = (e.target as Element).getAttribute('data-mode') as 'resize' | 'rotate' | null
    e.preventDefault()
    e.currentTarget.focus()
    const last = lastDown.current
    const double = e.timeStamp - last.at < 400 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6
    lastDown.current = { at: double ? 0 : e.timeStamp, x: e.clientX, y: e.clientY }
    if (double && !mode && !additive) {
      doubleClick(p)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (mode && single && !single.locked) {
      onEdit(single.id, {}, 'start')
      drag.current = {
        kind: mode,
        id: e.pointerId,
        layer: single,
        point: p,
        distance: Math.max(1, Math.hypot(p.x - single.x, p.y - single.y)),
        angle: Math.atan2(p.y - single.y, p.x - single.x),
      }
      return
    }
    const hit = hitTest(p)
    if (!hit) {
      // 何も無い所からのドラッグは範囲選択。Shift などを押していれば今の選択に足す。
      const base = additive ? selection : []
      onSelect(base)
      drag.current = { kind: 'marquee', id: e.pointerId, from: p, base }
      return
    }
    // グループの層を押したら、グループの全部を選ぶ（中の 1 つはダブルクリックで選ぶ）。
    const unit = unitOf(project, hit.id)
    if (copy && !additive) {
      startMove(e.pointerId, p, selection.includes(hit.id) ? selection : unit, null, true)
      return
    }
    if (additive) {
      const has = selection.includes(hit.id)
      const next = has
        ? selection.filter((id) => !unit.includes(id))
        : [...selection, ...unit.filter((id) => !selection.includes(id))]
      onSelect(next)
      if (!has) {
        startMove(e.pointerId, p, next, null)
      }
      return
    }
    if (selection.includes(hit.id)) {
      startMove(e.pointerId, p, selection, selection.length > unit.length ? unit : null)
      return
    }
    onSelect(unit)
    startMove(e.pointerId, p, unit, null)
  }
  function move(e: ReactPointerEvent<Element>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) {
      return
    }
    const p = point(e)
    if (d.kind === 'marquee') {
      const rect = normalizeRect(d.from.x, d.from.y, p.x, p.y)
      setMarquee(rect)
      const hits = project.layers
        .filter((l) => !l.hidden && !l.locked && bounds[l.id] && marqueeHits(rect, bounds[l.id]))
        .map((l) => l.id)
      onSelect(expandUnits(project, [...d.base, ...hits.filter((id) => !d.base.includes(id))]))
      return
    }
    if (d.kind === 'move') {
      let dx = p.x - d.point.x
      let dy = p.y - d.point.y
      if (!d.moved && Math.hypot(dx, dy) < 2 * u) {
        return
      }
      d.moved = true
      // ⌘ / Ctrl を押している間は吸着しない（Alt はドラッグの始めの複製に使う）。
      if (!(e.metaKey || e.ctrlKey)) {
        const snap = snapRect(moveRect(d.startBounds, dx, dy), d.others, SNAP_PX * u)
        dx += snap.dx
        dy += snap.dy
        setGuides(snap.guides)
      } else {
        setGuides([])
      }
      setGaps(gapsAround(moveRect(d.startBounds, dx, dy), d.others))
      onEditMany(
        Object.fromEntries(Object.entries(d.start).map(([id, s]) => [id, { x: s.x + dx, y: s.y + dy }])),
        'move',
      )
      return
    }
    const l = d.layer
    if (d.kind === 'rotate') {
      let rotation = l.rotation + ((Math.atan2(p.y - l.y, p.x - l.x) - d.angle) * 180) / Math.PI
      // Shift で 15 度ずつ。
      if (e.shiftKey) {
        rotation = Math.round(rotation / 15) * 15
      }
      onEdit(l.id, { rotation }, 'move')
    } else {
      onEdit(l.id, scaled(l, Math.hypot(p.x - l.x, p.y - l.y) / d.distance), 'move')
    }
  }
  function up(e: ReactPointerEvent<Element>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) {
      return
    }
    drag.current = null
    setGuides([])
    setGaps([])
    setMarquee(null)
    if (d.kind === 'move') {
      onEditMany({}, 'end')
      if (!d.moved && d.only) {
        onSelect(d.only)
      }
    } else if (d.kind !== 'marquee') {
      onEdit(d.layer.id, {}, 'end')
    }
  }
  // ダブルクリック: グループを選んでいれば中の 1 つを選ぶ。文字の層とコメントなら、その場で文言を直す。
  function doubleClick(p: { x: number; y: number }) {
    const hit = hitTest(p)
    if (!hit) {
      return
    }
    if (hit.group && selection.length > 1 && selection.includes(hit.id)) {
      onSelect([hit.id])
      return
    }
    startEditing(hit)
  }
  const editingLayer = editing ? project.layers.find((l) => l.id === editing.id) : undefined
  const editingBounds = editingLayer ? bounds[editingLayer.id] : undefined
  const group = selectedLayers.length > 1 ? unionRects(selectedLayers.map((l) => bounds[l.id]).filter(Boolean)) : null
  const singleBox = single && !single.hidden ? boxes[single.id] : undefined
  return (
    <div
      ref={areaRef}
      className={`th-viewport${space ? ' th-pan' : ''}${panning ? ' th-panning' : ''}`}
      onPointerDownCapture={startPan}
      onPointerMove={(e) => {
        movePan(e)
        if (e.target === e.currentTarget) {
          move(e)
        }
      }}
      onPointerUp={(e) => {
        endPan(e)
        if (e.target === e.currentTarget) {
          up(e)
        }
      }}
      onPointerCancel={endPan}
      onPointerDown={(e) => {
        // キャンバスの外から押したら選択を外し、そのままドラッグすれば範囲選択（層で埋まったテンプレートでも使える）。
        if (e.target !== e.currentTarget || e.button !== 0) {
          return
        }
        const additive = e.shiftKey || e.metaKey || e.ctrlKey
        const base = additive ? selection : []
        onSelect(base)
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { kind: 'marquee', id: e.pointerId, from: point(e), base }
      }}
    >
      <div className="th-stage" style={{ width, height, left, top }}>
        <canvas ref={canvasRef} width={1280} height={720} aria-label="サムネイル" />
        <svg
          ref={svgRef}
          tabIndex={0}
          viewBox="0 0 1280 720"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          aria-label="レイヤー操作"
        >
          {safeArea && (
            <g pointerEvents="none">
              <rect x={1090} y={650} width={175} height={55} rx={6} fill="#0008" />
              <text x={1110} y={686} fill="#fff" fontSize={22}>
                再生時間
              </text>
            </g>
          )}
          {selectedLayers.length > 1 &&
            selectedLayers.map((l) =>
              boxes[l.id] && !l.hidden ? (
                <g key={l.id} transform={`translate(${l.x} ${l.y}) rotate(${l.rotation})`} pointerEvents="none">
                  <rect
                    x={boxes[l.id].x}
                    y={boxes[l.id].y}
                    width={boxes[l.id].w}
                    height={boxes[l.id].h}
                    fill="none"
                    stroke="#71ecff"
                    strokeWidth={1 * u}
                  />
                </g>
              ) : null,
            )}
          {group && (
            <rect
              className="th-group"
              x={group.l}
              y={group.t}
              width={group.r - group.l}
              height={group.b - group.t}
              fill="none"
              stroke="#71ecff"
              strokeWidth={1.5 * u}
              strokeDasharray={`${6 * u} ${4 * u}`}
              pointerEvents="none"
            />
          )}
          {single && singleBox && (
            <g transform={`translate(${single.x} ${single.y}) rotate(${single.rotation})`} className="th-selection">
              <rect
                x={singleBox.x}
                y={singleBox.y}
                width={singleBox.w}
                height={singleBox.h}
                fill="none"
                stroke="#71ecff"
                strokeWidth={1.5 * u}
                pointerEvents="none"
              />
              {!single.locked && (
                <>
                  <line
                    x1={singleBox.x + singleBox.w / 2}
                    y1={singleBox.y}
                    x2={singleBox.x + singleBox.w / 2}
                    y2={singleBox.y - 24 * u}
                    stroke="#71ecff"
                    strokeWidth={1.5 * u}
                  />
                  <circle
                    data-mode="rotate"
                    cx={singleBox.x + singleBox.w / 2}
                    cy={singleBox.y - 24 * u}
                    r={6 * u}
                    fill="#fff"
                    stroke="#71ecff"
                    strokeWidth={1.5 * u}
                  />
                  {[
                    [singleBox.x, singleBox.y],
                    [singleBox.x + singleBox.w, singleBox.y],
                    [singleBox.x, singleBox.y + singleBox.h],
                    [singleBox.x + singleBox.w, singleBox.y + singleBox.h],
                  ].map(([x, y], i) => (
                    <rect
                      key={i}
                      data-mode="resize"
                      x={x - 5 * u}
                      y={y - 5 * u}
                      width={10 * u}
                      height={10 * u}
                      fill="#fff"
                      stroke="#71ecff"
                      strokeWidth={1.5 * u}
                    />
                  ))}
                </>
              )}
            </g>
          )}
          <g pointerEvents="none" className="th-guides">
            {guides.map((g, i) =>
              g.axis === 'x' ? (
                <line key={i} x1={g.at} y1={0} x2={g.at} y2={720} stroke="#ff3ea5" strokeWidth={1 * u} />
              ) : (
                <line key={i} x1={0} y1={g.at} x2={1280} y2={g.at} stroke="#ff3ea5" strokeWidth={1 * u} />
              ),
            )}
            {gaps.map((g, i) => {
              const mid = (g.from + g.to) / 2
              const [x1, y1, x2, y2] = g.axis === 'x' ? [g.from, g.at, g.to, g.at] : [g.at, g.from, g.at, g.to]
              const [tx, ty] = g.axis === 'x' ? [mid, g.at - 8 * u] : [g.at + 8 * u, mid]
              return (
                <g key={`gap${i}`}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#ff3ea5" strokeWidth={1 * u} />
                  <text
                    x={tx}
                    y={ty}
                    fill="#fff"
                    stroke="#ff3ea5"
                    strokeWidth={3 * u}
                    paintOrder="stroke"
                    fontSize={11 * u}
                    fontWeight={700}
                    textAnchor={g.axis === 'x' ? 'middle' : 'start'}
                    dominantBaseline={g.axis === 'x' ? 'auto' : 'middle'}
                  >
                    {g.gap}
                  </text>
                </g>
              )
            })}
          </g>
          {marquee && (
            <rect
              x={marquee.l}
              y={marquee.t}
              width={marquee.r - marquee.l}
              height={marquee.b - marquee.t}
              fill="#71ecff22"
              stroke="#71ecff"
              strokeWidth={1 * u}
              pointerEvents="none"
            />
          )}
        </svg>
        {editingLayer && (editingLayer.type === 'text' || editingLayer.type === 'comment') && (
          <textarea
            className="th-inlineText"
            aria-label="文言"
            autoFocus
            value={editingLayer.text}
            maxLength={editingLayer.type === 'comment' ? 200 : 2000}
            rows={Math.max(1, editingLayer.text.split('\n').length)}
            style={{
              left: Math.max(0, (editingBounds?.l ?? editingLayer.x) * scale),
              top: Math.max(0, (editingBounds?.t ?? editingLayer.y) * scale),
              minWidth: Math.max(160, ((editingBounds?.r ?? 0) - (editingBounds?.l ?? 0)) * scale),
              fontFamily: `'${editingLayer.font}', sans-serif`,
              fontWeight: editingLayer.weight,
            }}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onEdit(editingLayer.id, { text: e.target.value }, 'move')}
            onBlur={() => finishEditing()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape') {
                e.preventDefault()
                finishEditing(true)
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                // Enter で確定、Shift＋Enter で改行。
                e.preventDefault()
                finishEditing()
              }
            }}
          />
        )}
      </div>
    </div>
  )
}
function scaled(l: Layer, factor: number): Partial<Layer> {
  if (l.type === 'image') {
    return { scale: Math.min(20, Math.max(0.01, l.scale * factor)) }
  }
  if (l.type === 'text') {
    return { size: Math.min(600, Math.max(1, l.size * factor)) }
  }
  if (l.type === 'comment') {
    // 箱と文字を一緒に大きくする。
    const k = Math.min(factor, 300 / l.size, 600 / l.h, 2000 / l.w)
    return {
      w: Math.max(40, l.w * k),
      h: Math.max(20, l.h * k),
      size: Math.max(1, l.size * k),
      radius: Math.min(300, l.radius * k),
    }
  }
  const max = l.type === 'shape' ? 4000 : 10000
  return { w: Math.min(max, Math.max(1, l.w * factor)), h: Math.min(max, Math.max(1, l.h * factor)) }
}
