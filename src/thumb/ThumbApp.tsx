import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { applyStyle, applyTemplate, normalizeProject } from '../../scripts/create-video/thumbnail.js'
import type { Layer, Project, Style, Styles, TextLayer, TextLook } from '../../scripts/create-video/thumbnail.js'
import { api, upload } from './api'
import type { Assets, Clip, Context, Frame, Template } from './api'
import { exportProject } from './render'
import { Stage } from './Stage'
import type { Bounds, Edit, EditMany } from './Stage'
import { alignDeltas, distributeDeltas, unionRects } from '../../scripts/create-video/thumbnail-geometry.js'
import type { AlignKind } from '../../scripts/create-video/thumbnail-geometry.js'
import { AlignBar } from './AlignBar'
import { FIT_VIEW, clampScale } from './view'
import type { View } from './view'
import { AssetsPanel } from './AssetsPanel'
import { LayersPanel } from './LayersPanel'
import { layerLabel } from './layerLabel'
import { PropertiesPanel } from './PropertiesPanel'
import { PARTS, cloneLayers } from './parts'
import { changeLabel, groupLabel, selectedGroup, stripPartialGroups } from './groups'
import { Previews } from './Previews'
import type { PartKind } from './parts'
const EMPTY: Project = { version: 1, size: { width: 1280, height: 720 }, layers: [] }
type Output = { base: string; reviewed: boolean; thumbnail: boolean }
type Autosave = { at: number; project: Project }
// 自動保存の間隔と、localStorage のキー（出力ごと。出力が無ければ保存名ごと）。
const AUTOSAVE_MS = 10_000
const autosaveKey = (base: string, name: string) => `thumb.autosave:${base || `name:${name}`}`
function readAutosave(key: string): Autosave | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null') as Autosave | null
    return saved && typeof saved.at === 'number' ? { at: saved.at, project: normalizeProject(saved.project) } : null
  } catch {
    return null
  }
}
// 履歴の時刻を刻む（イベントの中からだけ呼ぶ）。
const now = () => Date.now()
const clock = (at: number) => new Date(at).toLocaleTimeString('ja-JP', { hour12: false })
function inputFocused(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
  )
}
async function restoreFrames(project: Project, notice: (message: string) => void) {
  const result = structuredClone(project)
  for (const l of result.layers) {
    if (l.type !== 'image' || !l.recipe) {
      continue
    }
    const frame = await api<Frame>('frame', l.recipe)
    l.src = frame.src
    if (frame.fallback) {
      notice(`Lanczos で描画: ${frame.reason}`)
    }
  }
  return result
}
export function ThumbApp() {
  const [project, setProject] = useState<Project>(EMPTY)
  const current = useRef(project)
  const history = useRef<{ past: Project[]; future: Project[] }>({ past: [], future: [] })
  const gesture = useRef<Project | null>(null)
  const generation = useRef(0)
  // 履歴の各状態ができた時刻（履歴の一覧に出す）。
  const stamps = useRef(new WeakMap<Project, number>())
  // 開いている履歴の一覧（古い順の状態・今の位置・時刻）。開いたときと、一覧で選んだときに作る。
  type Timeline = { labels: string[]; times: (number | null)[]; current: number }
  const [timeline, setTimeline] = useState<Timeline | null>(null)
  function readTimeline(): Timeline {
    const h = history.current
    const states = [...h.past, current.current, ...[...h.future].reverse()]
    return {
      labels: states.map((state, i) => (i === 0 ? '開いたとき' : changeLabel(states[i - 1], state))),
      times: states.map((state) => stamps.current.get(state) ?? null),
      current: h.past.length,
    }
  }
  // 自動保存: 最後に書いた中身（同じなら書かない）・時刻・開いたときに見つけた前の自動保存。
  const autosaved = useRef('')
  const [autosavedAt, setAutosavedAt] = useState<number | null>(null)
  const [restore, setRestore] = useState<(Autosave & { key: string }) | null>(null)
  // 小さい表示（一覧での見え方）。Stage が描くたびに tick を進める。
  const [previews, setPreviews] = useState(() => localStorage.getItem('thumb.previews') !== '0')
  const [rendered, setRendered] = useState<{ canvas: HTMLCanvasElement | null; tick: number }>({
    canvas: null,
    tick: 0,
  })
  const onRendered = useCallback((canvas: HTMLCanvasElement) => setRendered((r) => ({ canvas, tick: r.tick + 1 })), [])
  const [assets, setAssets] = useState<Assets>({ faces: [], images: [], templates: [] })
  const [outputs, setOutputs] = useState<Output[]>([])
  const [clips, setClips] = useState<Clip[]>([])
  const [base, setBase] = useState('')
  const [name, setName] = useState('もねのサムネイル')
  const [templateName, setTemplateName] = useState('kirinuki-left-title')
  const [saveTemplateName, setSaveTemplateName] = useState('my-thumbnail')
  // 選んでいる層（最後に選んだものが主。プロパティはその層を出す）。
  const [selection, setSelection] = useState<string[]>([])
  const [styles, setStyles] = useState<Style[]>([])
  // ⌘C で写した層（⌘V で貼る）。貼るたびに少しずつずらす。
  const clipboard = useRef<{ layers: Layer[]; pastes: number }>({ layers: [], pastes: 0 })
  const selected = selection.at(-1) ?? null
  const setSelected = (id: string | null) => setSelection(id ? [id] : [])
  // 層ごとの外接矩形（キャンバスの座標）。描くたびに Stage が測る。整列に使う。
  const boundsRef = useRef<Bounds>({})
  const onBounds = useCallback((b: Bounds) => {
    boundsRef.current = b
  }, [])
  const [safeArea, setSafeArea] = useState(true)
  const [format, setFormat] = useState<'jpg' | 'png'>('jpg')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [initialized, setInitialized] = useState(false)
  const [view, setView] = useState<View>(FIT_VIEW)
  // 左（素材）と右（プロパティ・レイヤー）のパネルを出すか。Tab で両方をまとめて切り替える（画像編集ソフトと同じ）。
  const [panels, setPanels] = useState<{ left: boolean; right: boolean }>(() => {
    try {
      return { left: true, right: true, ...JSON.parse(localStorage.getItem('thumb.panels') || '{}') }
    } catch {
      return { left: true, right: true }
    }
  })
  function showPanels(next: { left: boolean; right: boolean }) {
    setPanels(next)
    localStorage.setItem('thumb.panels', JSON.stringify(next))
  }
  // 表示中の倍率（Fit のときは Stage が測った値）。状態の帯と +/- の基準に使う。
  const [shownScale, setShownScale] = useState(1)
  // 右の列でプロパティが占める割合（残りがレイヤー）。境目のドラッグで変え、次に開いたときも使う。
  const [split, setSplit] = useState(() => {
    const saved = Number(localStorage.getItem('thumb.split'))
    return saved > 0.15 && saved < 0.85 ? saved : 0.55
  })
  const onError = useCallback((message: string) => setError(message), [setError])
  function assign(next: Project) {
    current.current = next
    setProject(next)
  }
  function change(next: Project) {
    const normalized = normalizeProject(next)
    if (JSON.stringify(normalized) === JSON.stringify(current.current)) {
      return
    }
    history.current.past = [...history.current.past, current.current].slice(-50)
    history.current.future = []
    stamps.current.set(normalized, now())
    assign(normalized)
  }
  function undo(redo = false) {
    const h = history.current
    const from = redo ? h.future : h.past
    const to = redo ? h.past : h.future
    const next = from.pop()
    if (next) {
      to.push(current.current)
      assign(next)
    }
  }
  // 履歴の一覧で選んだ所まで、まとめて戻す・やり直す（index は 古い順に並べた中の位置）。
  function jump(index: number) {
    const at = history.current.past.length
    for (let i = 0; i < Math.abs(index - at); i += 1) {
      undo(index > at)
    }
    setTimeline(readTimeline())
  }
  const editMany: EditMany = (patches, phase) => {
    if (phase === 'start') {
      gesture.current = current.current
      return
    }
    if (phase === 'end') {
      const previous = gesture.current
      gesture.current = null
      if (previous && JSON.stringify(previous) !== JSON.stringify(current.current)) {
        history.current.past = [...history.current.past, previous].slice(-50)
        history.current.future = []
        stamps.current.set(current.current, now())
      } else if (previous && previous !== current.current) {
        // 変わらなかった（Esc で戻したなど）: 同じ中身の写しではなく元の状態に戻す（履歴の時刻を保つ）。
        assign(previous)
      }
      return
    }
    const next = {
      ...current.current,
      layers: current.current.layers.map((l) => (patches[l.id] ? ({ ...l, ...patches[l.id] } as Layer) : l)),
    }
    if (phase === 'move') {
      assign(normalizeProject(next))
    } else {
      change(next)
    }
  }
  const edit: Edit = (id, patch, phase) => editMany({ [id]: patch }, phase)
  // 選んでいる層のうち、鍵の掛かっていないもの。
  function movable() {
    return current.current.layers.filter((l) => selection.includes(l.id) && !l.locked)
  }
  // 整列: 2 つ以上ならそれらの外接矩形に、1 つならキャンバスに揃える。
  function align(kind: AlignKind) {
    const items = movable()
      .filter((l) => boundsRef.current[l.id])
      .map((l) => ({ id: l.id, rect: boundsRef.current[l.id] }))
    if (!items.length) {
      return
    }
    const ref = items.length > 1 ? unionRects(items.map((i) => i.rect))! : { l: 0, t: 0, r: 1280, b: 720 }
    shift(alignDeltas(items, kind, ref))
  }
  function distribute(axis: 'x' | 'y') {
    const items = movable()
      .filter((l) => boundsRef.current[l.id])
      .map((l) => ({ id: l.id, rect: boundsRef.current[l.id] }))
    shift(distributeDeltas(items, axis))
  }
  function shift(deltas: Record<string, { dx: number; dy: number }>) {
    const patches: Record<string, Partial<Layer>> = {}
    for (const l of current.current.layers) {
      const d = deltas[l.id]
      if (d && (d.dx || d.dy)) {
        patches[l.id] = { x: l.x + d.dx, y: l.y + d.dy }
      }
    }
    if (Object.keys(patches).length) {
      editMany(patches)
    }
  }
  function remove() {
    change({
      ...current.current,
      layers: current.current.layers.filter((l) => !selection.includes(l.id) || l.locked),
    })
    setSelection([])
  }
  // 入力中は編集キーを奪わない。ポインタ操作は pointerup で履歴を1件にまとめる。
  // 選んだ層を一つ手前（delta 1）・奥（-1）へ。Shift で最前面・最背面へ。
  function arrange(delta: number, end = false) {
    const layers = [...current.current.layers]
    const picked = layers.filter((l) => selection.includes(l.id))
    if (!picked.length) {
      return
    }
    if (end) {
      // 選んだものの並びを保ったまま、最前面・最背面へ。
      const rest = layers.filter((l) => !selection.includes(l.id))
      change({ ...current.current, layers: delta > 0 ? [...rest, ...picked] : [...picked, ...rest] })
      return
    }
    // 1 つずつ動かす。手前へ動かすときは手前のものから（隣どうしで入れ替わらないように）。
    const order = layers.map((_, i) => i).filter((i) => selection.includes(layers[i].id))
    if (delta > 0) {
      order.reverse()
    }
    for (const i of order) {
      const j = i + delta
      if (j < 0 || j >= layers.length || selection.includes(layers[j].id)) {
        continue
      }
      ;[layers[i], layers[j]] = [layers[j], layers[i]]
    }
    change({ ...current.current, layers })
  }
  // 文字スタイルを、選んでいる文字の層とコメントに当てる（大きさ・本文・位置はそのまま。履歴 1 件）。
  function applyStyleToSelection(look: TextLook) {
    change({
      ...current.current,
      layers: current.current.layers.map((l) =>
        selection.includes(l.id) && !l.locked && (l.type === 'text' || l.type === 'comment') ? applyStyle(l, look) : l,
      ),
    })
  }
  async function saveStyles(list: Style[]) {
    try {
      const saved = await api<Styles>('styles', { version: 1, styles: list })
      setStyles(saved.styles)
      setNotice('スタイルを保存しました。')
    } catch (e) {
      setError(String(e))
      throw e
    }
  }
  function copy() {
    const all = current.current.layers
    const picked = stripPartialGroups(
      all.filter((l) => selection.includes(l.id)),
      all,
    )
    if (picked.length) {
      clipboard.current = { layers: structuredClone(picked), pastes: 0 }
      setNotice(`${picked.length} 個を写しました（⌘V で貼る）。`)
    }
  }
  function paste() {
    const c = clipboard.current
    if (!c.layers.length) {
      return
    }
    c.pastes += 1
    const copies = cloneLayers(c.layers, 20 * c.pastes)
    change({ ...current.current, layers: [...current.current.layers, ...copies] })
    setSelection(copies.map((l) => l.id))
  }
  // 選んだ層を複製する。複製は選んだ中でいちばん手前の層のすぐ手前にまとめて入れ、複製の方を選ぶ。
  // グループの全部を複製したら、複製も 1 つのグループになる（一部だけならグループから外す）。
  // offset 0 は Alt＋ドラッグ用（その場に複製して、ドラッグで動かす。履歴はドラッグと合わせて 1 件）。
  function duplicate(ids: string[], offset = 20) {
    const all = current.current.layers
    const picked = stripPartialGroups(
      all.filter((l) => ids.includes(l.id)),
      all,
    )
    if (!picked.length) {
      return {}
    }
    const copies = cloneLayers(picked, offset)
    const map = Object.fromEntries(picked.map((l, i) => [l.id, copies[i].id]))
    const layers = [...all]
    const top = Math.max(...picked.map((p) => all.findIndex((l) => l.id === p.id)))
    // 手前の層がグループの中なら、グループのいちばん手前の後ろに入れる（グループを割らない）。
    const topGroup = all[top].group
    const at =
      topGroup && !copies.some((c) => c.group === topGroup) ? all.findLastIndex((l) => l.group === topGroup) : top
    layers.splice(at + 1, 0, ...copies)
    const next = normalizeProject({ ...current.current, layers })
    if (offset) {
      change(next)
    } else {
      assign(next)
    }
    setSelection(Object.values(map))
    return map
  }
  // ⌘G: 選んだ層を 1 つのグループにする（前のグループからは外れる）。⌘⇧G: 選んだ層のグループを解く。
  function group() {
    const picked = current.current.layers.filter((l) => selection.includes(l.id))
    if (picked.length < 2) {
      setNotice('グループにするには 2 つ以上を選んでください。')
      return
    }
    const id = `g-${crypto.randomUUID().slice(0, 8)}`
    const used = new Set((current.current.groups ?? []).map((g) => g.name))
    let n = 1
    while (used.has(`グループ ${n}`)) {
      n += 1
    }
    change({
      ...current.current,
      groups: [...(current.current.groups ?? []), { id, name: `グループ ${n}` }],
      layers: current.current.layers.map((l) => (selection.includes(l.id) ? { ...l, group: id } : l)),
    })
  }
  function ungroup() {
    const groups = new Set(
      current.current.layers.filter((l) => selection.includes(l.id) && l.group).map((l) => l.group),
    )
    if (!groups.size) {
      return
    }
    change({
      ...current.current,
      layers: current.current.layers.map((l) => {
        if (!l.group || !groups.has(l.group)) {
          return l
        }
        const { group: _group, ...rest } = l
        void _group
        return rest as Layer
      }),
    })
  }
  function addPart(kind: PartKind) {
    const next = normalizeProject({
      ...current.current,
      layers: [...current.current.layers, { ...structuredClone(PARTS[kind].layer), id: crypto.randomUUID() }],
    })
    change(next)
    setSelected(next.layers.at(-1)!.id)
  }
  function zoom(next: View | 'in' | 'out' | 'fit' | number) {
    if (next === 'fit') {
      setView(FIT_VIEW)
    } else if (typeof next === 'object') {
      setView(next)
    } else {
      const scale = typeof next === 'number' ? next : clampScale(shownScale * (next === 'in' ? 1.25 : 0.8))
      // 中央を保ったまま倍率だけ変える。
      const keep = view.fit ? { x: 0, y: 0 } : { x: view.x, y: view.y }
      const ratio = scale / shownScale
      setView({ fit: false, scale, x: keep.x * ratio, y: keep.y * ratio })
    }
  }
  const keyActions = useRef({
    undo,
    remove,
    movable,
    editMany,
    arrange,
    zoom,
    panels,
    showPanels,
    copy,
    paste,
    duplicate,
    selection,
    group,
    ungroup,
  })
  useEffect(() => {
    keyActions.current = {
      undo,
      remove,
      movable,
      editMany,
      arrange,
      zoom,
      panels,
      showPanels,
      copy,
      paste,
      duplicate,
      selection,
      group,
      ungroup,
    }
  })
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (inputFocused(e.target)) {
        return
      }
      const a = keyActions.current
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        a.undo(e.shiftKey)
        return
      }
      const mod = e.metaKey || e.ctrlKey
      // 表示: ⌘0 / Shift+1 で Fit、⌘1 で 100%、⌘+ / ⌘- で拡大縮小。
      if ((mod && e.key === '0') || (e.shiftKey && e.code === 'Digit1')) {
        e.preventDefault()
        a.zoom('fit')
        return
      }
      if (mod && e.key === '1') {
        e.preventDefault()
        a.zoom(1)
        return
      }
      if (mod && (e.key === '+' || e.key === '=' || e.key === ';')) {
        e.preventDefault()
        a.zoom('in')
        return
      }
      if (mod && e.key === '-') {
        e.preventDefault()
        a.zoom('out')
        return
      }
      // 重なり順: ⌘] / ⌘[ で一つ、⌘Shift で端まで。
      if (mod && (e.key === ']' || e.key === '[' || e.key === '}' || e.key === '{')) {
        e.preventDefault()
        a.arrange(e.key === ']' || e.key === '}' ? 1 : -1, e.shiftKey)
        return
      }
      if (e.key === 'Tab' && !mod && !e.altKey) {
        e.preventDefault()
        const open = !(a.panels.left || a.panels.right)
        a.showPanels({ left: open, right: open })
        return
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setSelection([])
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        a.remove()
        return
      }
      // ⌘C / ⌘V / ⌘D で写す・貼る・複製。
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        a.copy()
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        a.paste()
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        if (a.selection.length) {
          a.duplicate(a.selection)
        }
        return
      }
      // ⌘G でグループにする、⌘⇧G でグループを解く。
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault()
        if (e.shiftKey) {
          a.ungroup()
        } else {
          a.group()
        }
        return
      }
      // ⌘A で、見えていて鍵の掛かっていない層をすべて選ぶ。
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelection(current.current.layers.filter((l) => !l.hidden && !l.locked).map((l) => l.id))
        return
      }
      const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      const targets = a.movable()
      if (direction && targets.length) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        a.editMany(
          Object.fromEntries(
            targets.map((l) => [l.id, { x: l.x + direction[0] * step, y: l.y + direction[1] * step }]),
          ),
        )
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])
  // offerRestore: 前の自動保存があれば復元するかを聞く（開いたとき・出力を選んだとき。テンプレートを選び直したときは聞かない）。
  async function openOutput(
    output: string,
    template: Template | undefined,
    available: Assets,
    forceTemplate = false,
    offerRestore = !forceTemplate,
  ) {
    const token = ++generation.current
    setBusy(true)
    setError('')
    setNotice('')
    setBase(output)
    try {
      const context = output
        ? await api<Context>(`context?name=${encodeURIComponent(output)}`)
        : { title: '', clips: [], project: null }
      let next =
        !forceTemplate && context.project
          ? context.project
          : template
            ? applyTemplate(template.template, {
                ...(context.title ? { title: context.title } : {}),
                subtitle: context.clips[0]?.serif || 'もねの名場面',
                face: available.faces[0]?.src,
              })
            : EMPTY
      next = await restoreFrames(next, setNotice)
      const first = context.clips.find((c) => c.source)
      if (first && next.layers.some((l) => l.type === 'image' && l.slot === 'frame' && !l.src)) {
        const frame = await api<Frame>('frame', {
          source: first.source,
          at: Math.max(0, first.duration / 2),
          upscale: 'anime4k',
        })
        next = {
          ...next,
          layers: next.layers.map((l) =>
            l.type === 'image' && l.slot === 'frame' && !l.src ? { ...l, src: frame.src, recipe: frame.recipe } : l,
          ),
        }
        if (frame.fallback) {
          setNotice(`Lanczos で描画: ${frame.reason}`)
        }
      }
      if (generation.current !== token) {
        return
      }
      setClips(context.clips)
      assign(next)
      history.current = { past: [], future: [] }
      setSelected(null)
      // 前の自動保存が今の中身と違えば、復元するかを聞く。
      const key = autosaveKey(output, name)
      autosaved.current = JSON.stringify(next)
      setAutosavedAt(null)
      const saved = offerRestore ? readAutosave(key) : null
      setRestore(saved && JSON.stringify(saved.project) !== autosaved.current ? { ...saved, key } : null)
    } catch (e) {
      if (generation.current === token) {
        setError(String(e))
      }
    } finally {
      if (generation.current === token) {
        setBusy(false)
        setInitialized(true)
      }
    }
  }
  // 初期の出力・素材を読み、URL の base / template を適用する。
  useEffect(() => {
    let active = true
    void Promise.all([api<Assets>('assets'), api<Output[]>('outputs')])
      .then(([available, list]) => {
        if (!active) {
          return
        }
        setAssets(available)
        setOutputs(list)
        // 文字スタイルは無くても画面は使えるので、失敗しても止めない。
        api<Styles>('styles')
          .then((saved) => active && setStyles(saved.styles))
          .catch((e: unknown) => setError(`文字スタイルを読めません: ${String(e)}`))
        const params = new URLSearchParams(location.search)
        const requested = params.get('template') || 'kirinuki-left-title'
        setTemplateName(requested)
        void openOutput(
          params.get('base') || '',
          available.templates.find((t) => t.name === requested),
          available,
          params.has('template'),
          true,
        )
      })
      .catch((e: unknown) => {
        if (active) {
          setError(String(e))
        }
      })
    return () => {
      active = false
    }
    // 初回だけ。以降は出力・テンプレートの選択イベントが読み直す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // 10 秒ごとに、変わっていれば localStorage に書く（保存のボタンで書いたら消す）。
  const autosaveState = useRef({ key: autosaveKey(base, name), ready: false })
  useEffect(() => {
    autosaveState.current = { key: autosaveKey(base, name), ready: initialized && !busy && !restore }
  })
  useEffect(() => {
    const timer = setInterval(() => {
      const { key, ready } = autosaveState.current
      const json = JSON.stringify(current.current)
      if (!ready || json === autosaved.current) {
        return
      }
      try {
        const at = Date.now()
        localStorage.setItem(key, JSON.stringify({ at, project: current.current }))
        autosaved.current = json
        setAutosavedAt(at)
      } catch (e) {
        setError(`自動保存できません: ${String(e)}`)
      }
    }, AUTOSAVE_MS)
    return () => clearInterval(timer)
  }, [])
  function applyRestore(use: boolean) {
    if (!restore) {
      return
    }
    if (use) {
      change(restore.project)
      setSelection([])
      setNotice(`${clock(restore.at)} の自動保存に戻しました（⌘Z で開いたときの中身に戻る）。`)
    } else {
      localStorage.removeItem(restore.key)
    }
    setRestore(null)
  }
  function image(src: string, frame?: Frame) {
    if (src.startsWith('image:') && !assets.images.some((i) => i.src === src)) {
      setAssets({ ...assets, images: [...assets.images, { src }] })
    }
    const selectedLayer = current.current.layers.find((l) => l.id === selected)
    const slot = src.startsWith('face:') ? 'face' : frame ? 'frame' : undefined
    const target =
      selectedLayer?.type === 'image' && !selectedLayer.locked && (!slot || selectedLayer.slot === slot)
        ? selectedLayer
        : slot
          ? current.current.layers.find((l) => l.type === 'image' && l.slot === slot && !l.locked)
          : undefined
    const patch = { src, recipe: frame?.recipe }
    if (target) {
      edit(target.id, patch)
      setSelected(target.id)
    } else {
      const next = normalizeProject({
        ...current.current,
        layers: [
          ...current.current.layers,
          {
            id: crypto.randomUUID(),
            type: 'image',
            x: 640,
            y: 360,
            scale: src.startsWith('face:') ? 0.5 : 1,
            fit: frame ? 'cover' : 'free',
            slot,
            ...patch,
          },
        ],
      })
      change(next)
      setSelected(next.layers.at(-1)!.id)
    }
  }
  function add(type: 'text' | 'rect') {
    const next = normalizeProject({
      ...current.current,
      layers: [
        ...current.current.layers,
        {
          id: crypto.randomUUID(),
          type,
          x: 300,
          y: 250,
          text: '文字を入力',
          outlines: [{ width: 10, color: '#FFFFFF' }],
        },
      ],
    })
    change(next)
    setSelected(next.layers.at(-1)!.id)
  }
  async function save() {
    setBusy(true)
    setError('')
    try {
      const snapshot = current.current
      const target = base || `name:${name}`
      const blob = await exportProject(snapshot, format)
      await api('project', { target, project: snapshot })
      await upload(`save?target=${encodeURIComponent(target)}&format=${format}`, blob)
      localStorage.removeItem(autosaveKey(base, name))
      autosaved.current = JSON.stringify(snapshot)
      setAutosavedAt(null)
      setNotice(`保存しました（1280×720 / ${Math.round(blob.size / 1024)}KB）`)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  async function saveTemplate() {
    try {
      const template = structuredClone(current.current)
      for (const l of template.layers) {
        if (l.type === 'image') {
          delete l.recipe
          if (l.slot || !l.src?.startsWith('face:')) {
            delete l.src
          }
        }
      }
      await api('template', { name: saveTemplateName, template })
      const templates = await api<Template[]>('templates')
      setAssets({ ...assets, templates })
      setNotice('テンプレートを保存しました。')
    } catch (e) {
      setError(String(e))
    }
  }
  const selectedLayer = project.layers.find((l) => l.id === selected)
  function startSplit(e: ReactPointerEvent<HTMLDivElement>) {
    const column = e.currentTarget.parentElement!.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const ratio = Math.min(0.85, Math.max(0.15, (ev.clientY - column.top) / column.height))
      setSplit(ratio)
      localStorage.setItem('thumb.split', String(ratio))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <main
      className="th-app"
      style={{ gridTemplateColumns: `${panels.left ? 248 : 0}px minmax(0, 1fr) ${panels.right ? 296 : 0}px` }}
    >
      <header className="th-top">
        <h1 title="DEV / 1280 × 720">サムネイル工房</h1>
        <select
          aria-label="動画の出力"
          title="動画の出力"
          className="th-output"
          disabled={busy}
          value={base}
          onChange={(e) =>
            void openOutput(
              e.target.value,
              assets.templates.find((t) => t.name === templateName),
              assets,
            )
          }
        >
          <option value="">出力を選ばない</option>
          {outputs.map((o) => (
            <option key={o.base} value={o.base}>
              {o.base}
              {o.reviewed ? '（レビュー済み）' : ''}
              {o.thumbnail ? ' ✓' : ''}
            </option>
          ))}
        </select>
        {!base && <input aria-label="保存名" title="保存名" value={name} onChange={(e) => setName(e.target.value)} />}
        <select
          aria-label="テンプレート"
          title="テンプレート（選ぶと配置を作り直す）"
          value={templateName}
          disabled={busy}
          onChange={(e) => {
            setTemplateName(e.target.value)
            void openOutput(
              base,
              assets.templates.find((t) => t.name === e.target.value),
              assets,
              true,
            )
          }}
        >
          {assets.templates.map((t) => (
            <option key={t.name}>{t.name}</option>
          ))}
        </select>
        <span className="th-sep" />
        <button className="th-tool" title="元に戻す（⌘Z）" onClick={() => undo()}>
          ↶
        </button>
        <button className="th-tool" title="やり直し（⌘⇧Z）" onClick={() => undo(true)}>
          ↷
        </button>
        <details
          className="th-menu th-history"
          onToggle={(e) => setTimeline((e.currentTarget as HTMLDetailsElement).open ? readTimeline() : null)}
        >
          <summary title="履歴の一覧（選んだ所まで戻す）">履歴</summary>
          {timeline && (
            <ol role="menu" aria-label="履歴">
              {timeline.labels
                .map((label, i) => (
                  <li key={i}>
                    <button
                      role="menuitem"
                      className={i === timeline.current ? 'current' : i > timeline.current ? 'future' : ''}
                      onClick={() => jump(i)}
                    >
                      <span>{label}</span>
                      <small>{timeline.times[i] ? clock(timeline.times[i]) : ''}</small>
                    </button>
                  </li>
                ))
                .reverse()}
            </ol>
          )}
        </details>
        <span className="th-sep" />
        <button title="文字を足す" onClick={() => add('text')}>
          ＋文字
        </button>
        <button title="図形を足す" onClick={() => add('rect')}>
          ＋図形
        </button>
        <details className="th-menu th-parts">
          <summary title="コメントの吹き出し・トゲ・矢印などの部品を足す">＋部品</summary>
          <div role="menu" aria-label="部品">
            {(Object.keys(PARTS) as PartKind[]).map((kind) => (
              <button
                key={kind}
                role="menuitem"
                onClick={(e) => {
                  addPart(kind)
                  e.currentTarget.closest('details')?.removeAttribute('open')
                }}
              >
                {PARTS[kind].label}
              </button>
            ))}
          </div>
        </details>
        <span className="th-sep" />
        <button className="th-tool" title="縮小（⌘-）" onClick={() => zoom('out')}>
          −
        </button>
        <select
          aria-label="表示の倍率"
          className="th-zoom"
          value={view.fit ? 'fit' : 'custom'}
          onChange={(e) => zoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}
        >
          <option value="fit">Fit</option>
          <option value="custom" hidden>
            {Math.round(shownScale * 100)}%
          </option>
          <option value="0.5">50%</option>
          <option value="1">100%</option>
          <option value="2">200%</option>
        </select>
        <button className="th-tool" title="拡大（⌘+）" onClick={() => zoom('in')}>
          ＋
        </button>
        <span className="th-sep" />
        <button
          className="th-tool"
          title="素材パネル（Tab で左右まとめて）"
          aria-pressed={panels.left}
          onClick={() => showPanels({ ...panels, left: !panels.left })}
        >
          ◧
        </button>
        <button
          className="th-tool"
          title="プロパティとレイヤー（Tab で左右まとめて）"
          aria-pressed={panels.right}
          onClick={() => showPanels({ ...panels, right: !panels.right })}
        >
          ◨
        </button>
        <label className="th-check" title="右下の再生時間が重なる所を表示する">
          <input type="checkbox" checked={safeArea} onChange={(e) => setSafeArea(e.target.checked)} />
          再生時間
        </label>
        <label className="th-check" title="YouTube の一覧で小さく出たときの見え方を、右下に出す">
          <input
            type="checkbox"
            checked={previews}
            onChange={(e) => {
              setPreviews(e.target.checked)
              localStorage.setItem('thumb.previews', e.target.checked ? '1' : '0')
            }}
          />
          小さい表示
        </label>
        <span className="th-grow" />
        <details className="th-menu">
          <summary title="今の配置をテンプレートとして保存する">テンプレ保存</summary>
          <div>
            <input
              aria-label="テンプレート保存名"
              value={saveTemplateName}
              onChange={(e) => setSaveTemplateName(e.target.value)}
            />
            <button onClick={() => void saveTemplate()}>保存</button>
          </div>
        </details>
        <select aria-label="保存形式" value={format} onChange={(e) => setFormat(e.target.value as 'jpg' | 'png')}>
          <option value="jpg">JPEG</option>
          <option value="png">PNG</option>
        </select>
        <button className="th-primary" disabled={busy} onClick={() => void save()}>
          保存
        </button>
        <a href="editor.html" title="設定エディタへ">
          設定↗
        </a>
      </header>
      <aside className="th-left" hidden={!panels.left}>
        <AssetsPanel key={base} assets={assets} clips={clips} onImage={image} onError={onError} onNotice={setNotice} />
      </aside>
      <div className="th-center">
        <Stage
          project={project}
          selection={selection}
          onSelect={setSelection}
          onEdit={edit}
          onEditMany={editMany}
          onDuplicate={(ids) => duplicate(ids, 0)}
          onBounds={onBounds}
          safeArea={safeArea}
          ready={initialized && !busy}
          onError={onError}
          view={view}
          onView={zoom}
          onScale={setShownScale}
          onRendered={onRendered}
        />
        {previews && (
          <Previews
            source={rendered.canvas}
            tick={rendered.tick}
            title={
              project.layers
                .find((l): l is TextLayer => l.type === 'text' && l.slot === 'title')
                ?.text.replace(/[{}]|\|[0-9A-Fa-f]{6}/gu, '') || ''
            }
          />
        )}
        <div className="th-toasts">
          {error && (
            <p className="th-error" role="alert">
              {error}
              <button className="th-icon" title="閉じる" onClick={() => setError('')}>
                ×
              </button>
            </p>
          )}
          {notice && (
            <p className="th-notice" role="status">
              {notice}
              <button className="th-icon" title="閉じる" onClick={() => setNotice('')}>
                ×
              </button>
            </p>
          )}
          {restore && (
            <p className="th-notice th-restore" role="status">
              {clock(restore.at)} に自動保存した、保存していない変更があります。
              <button onClick={() => applyRestore(true)}>復元する</button>
              <button onClick={() => applyRestore(false)}>捨てる</button>
            </p>
          )}
          {busy && <p role="status">準備しています…</p>}
        </div>
      </div>
      <aside className="th-right" hidden={!panels.right} style={{ gridTemplateRows: `${split}fr 6px ${1 - split}fr` }}>
        <div className="th-scroll">
          <AlignBar
            count={project.layers.filter((l) => selection.includes(l.id) && !l.locked).length}
            onAlign={align}
            onDistribute={distribute}
          />
          <PropertiesPanel
            layer={selectedLayer}
            count={selection.length}
            styles={styles}
            textCount={
              project.layers.filter(
                (l) => selection.includes(l.id) && !l.locked && (l.type === 'text' || l.type === 'comment'),
              ).length
            }
            onEdit={edit}
            onRemove={remove}
            onApplyStyle={applyStyleToSelection}
            onStyles={saveStyles}
          />
        </div>
        <div className="th-splitter" role="separator" aria-orientation="horizontal" onPointerDown={startSplit} />
        <div className="th-scroll">
          <LayersPanel
            project={project}
            selection={selection}
            onSelect={setSelection}
            onEdit={edit}
            onEditMany={editMany}
            onChange={change}
            onDuplicate={(ids) => duplicate(ids)}
          />
        </div>
      </aside>
      <footer className="th-status">
        <span>1280×720</span>
        <span>
          {Math.round(shownScale * 100)}%{view.fit ? '（Fit）' : ''}
        </span>
        <span>
          {selectedGroup(project, selection)
            ? `グループ: ${groupLabel(project, selectedGroup(project, selection)!)}`
            : selection.length > 1
              ? `${selection.length} 個を選択`
              : selectedLayer
                ? `選択: ${layerLabel(selectedLayer)}`
                : '選択なし'}
        </span>
        <span className="th-grow">
          ドラッグで移動（⌘ / Ctrl で吸着しない・Alt で複製）・ Shift＋クリックで複数・ 空いた所をドラッグで範囲選択 ・
          ダブルクリックでグループの中を選ぶ・文言を直す（Enter でも）・ ⌘G ⌘⇧G でグループ ・ 四隅で拡大 ・ 矢印で
          1px（Shift で 10px）・ ⌘ホイールで表示の拡大 ・ Space＋ドラッグで表示を動かす ・ Alt＋ホイールで層の拡大 ・ ⌘C
          ⌘V ⌘D で写す・貼る・複製 ・ ⌘] ⌘[ で重なり順 ・ ⌘0 で Fit ・ Tab でパネルを隠す ・ F2 で名前
        </span>
        {autosavedAt && <span title="10 秒ごとにこのブラウザに保存する">自動保存 {clock(autosavedAt)}</span>}
        <span>{project.layers.length} 層</span>
      </footer>
    </main>
  )
}
