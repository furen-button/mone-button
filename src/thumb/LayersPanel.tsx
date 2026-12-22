import { useEffect, useState } from 'react'
import type { Layer, Project } from '../../scripts/create-video/thumbnail.js'
import { assetUrl } from './api'
import type { Edit, EditMany } from './Stage'
import { groupLabel } from './groups'
import { layerLabel } from './layerLabel'
function fillCss(fill: string | { from: string; to: string; angle: number }) {
  return typeof fill === 'string' ? fill : `linear-gradient(${180 - fill.angle}deg, ${fill.from}, ${fill.to})`
}

// 種類ごとの小さい見本。図形は塗り、文字は色の付いた「T」、画像は縮小した絵。
function LayerThumb({ l }: { l: Layer }) {
  if (l.type === 'rect') {
    return (
      <span className="th-thumb th-thumbChecker">
        <span style={{ background: fillCss(l.fill), borderRadius: l.radius ? 4 : 0 }} />
      </span>
    )
  }
  if (l.type === 'text') {
    const color = l.gradient ? l.gradient.to : l.color
    const edge = l.outlines[0]?.color || 'transparent'
    return (
      <span className="th-thumb th-thumbText" style={{ color, WebkitTextStroke: `1px ${edge}` }}>
        T
      </span>
    )
  }
  if (l.type === 'comment') {
    return (
      <span className="th-thumb th-thumbComment" style={{ borderColor: l.edgeColor, background: l.boxColor }}>
        {l.icon && <i style={{ background: l.icon }} />}
      </span>
    )
  }
  if (l.type === 'shape') {
    return (
      <span className="th-thumb th-thumbText" style={{ color: l.fill, WebkitTextStroke: `1px ${l.stroke}` }}>
        {{ spike: '✹', arrow: '➜', burst: '‼' }[l.shape]}
      </span>
    )
  }
  return (
    <span className="th-thumb th-thumbChecker">
      {l.src ? <img src={assetUrl(l.src)} alt="" loading="lazy" /> : <span className="th-thumbEmpty">🖼</span>}
    </span>
  )
}

type Row = { kind: 'group'; id: string; members: Layer[] } | { kind: 'layer'; layer: Layer; member: boolean }
type Dragging = { ids: string[]; group: string | null }

export function LayersPanel({
  project,
  selection,
  onSelect,
  onEdit,
  onEditMany,
  onChange,
  onDuplicate,
}: {
  project: Project
  selection: string[]
  onSelect: (ids: string[]) => void
  onEdit: Edit
  onEditMany: EditMany
  onChange: (project: Project) => void
  onDuplicate: (ids: string[]) => void
}) {
  const selected = selection.at(-1) ?? null
  const order = [...project.layers].reverse()
  // クリックで 1 つ、⌘ / Ctrl で足し引き、Shift で最後に選んだものから一覧の上下の範囲。ids はグループなら中の全部。
  function pick(ids: string[], e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) {
    if (e.metaKey || e.ctrlKey) {
      const has = ids.every((id) => selection.includes(id))
      onSelect(
        has
          ? selection.filter((s) => !ids.includes(s))
          : [...selection, ...ids.filter((id) => !selection.includes(id))],
      )
      return
    }
    if (e.shiftKey && selected) {
      const list = order.map((l) => l.id)
      const at = list.indexOf(selected)
      const span = ids.map((id) => list.indexOf(id))
      const [a, b] = [Math.min(at, ...span), Math.max(at, ...span)]
      const range = list.slice(a, b + 1)
      onSelect([...selection.filter((s) => !range.includes(s)), ...range.filter((s) => s !== selected), selected])
      return
    }
    onSelect(ids)
  }
  // 閉じているグループ（一覧の上だけの状態。保存しない）。
  const [closed, setClosed] = useState<string[]>([])
  // 名前を直している層かグループ（グループは g: を前に付ける）。
  const [renaming, setRenaming] = useState<string | null>(null)
  // F2 で選んでいる層の名前を直す（キャンバスで選んだときも効く。入力中は奪わない）。
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      const t = e.target
      const typing =
        t instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)
      if (e.key === 'F2' && selected && !typing) {
        e.preventDefault()
        setRenaming(selected)
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [selected])
  const [dragging, setDragging] = useState<Dragging | null>(null)
  // 落とす位置。行のキー（層の ID か g:グループ）の上（before）か下（after）か。
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null)
  const rows: Row[] = []
  for (const l of order) {
    if (l.group && !rows.some((r) => r.kind === 'group' && r.id === l.group)) {
      rows.push({ kind: 'group', id: l.group, members: order.filter((m) => m.group === l.group) })
    }
    if (!l.group || !closed.includes(l.group)) {
      rows.push({ kind: 'layer', layer: l, member: Boolean(l.group) })
    }
  }
  const rowKey = (r: Row) => (r.kind === 'group' ? `g:${r.id}` : r.layer.id)
  // 並べ替え。一覧は上が手前（配列の末尾）。1 つの層を落とした所が、あるグループの層の間ならそのグループに入る。
  // グループの見出しを動かすときは、グループの全部をまとめて動かす（ほかのグループの中には入れない）。
  function moveTo(d: Dragging, target: Row, after: boolean) {
    const rest = project.layers.filter((l) => !d.ids.includes(l.id))
    const moving = project.layers.filter((l) => d.ids.includes(l.id))
    const range = (group: string) => {
      const idx = rest.flatMap((l, i) => (l.group === group ? [i] : []))
      return { lo: idx[0], hi: idx.at(-1)! }
    }
    let at: number
    let join: string | undefined
    if (target.kind === 'group' || (d.group && target.layer.group && target.layer.group !== d.group)) {
      const group = target.kind === 'group' ? target.id : target.layer.group!
      if (group === d.group) {
        return
      }
      const { lo, hi } = range(group)
      if (lo === undefined) {
        return
      }
      if (!d.group && target.kind === 'group' && after && !closed.includes(group)) {
        // 見出しのすぐ下: グループのいちばん手前に入る。
        at = hi + 1
        join = group
      } else {
        at = after ? lo : hi + 1
      }
    } else {
      if (d.ids.includes(target.layer.id)) {
        return
      }
      const index = rest.findIndex((l) => l.id === target.layer.id)
      at = after ? index : index + 1
      join = target.layer.group
    }
    const placed = d.group
      ? moving
      : moving.map((l) => {
          const { group: _group, ...plain } = l
          void _group
          return (join ? { ...plain, group: join } : plain) as Layer
        })
    rest.splice(at, 0, ...placed)
    onChange({ ...project, layers: rest })
  }
  function rename(l: Layer, value: string) {
    setRenaming(null)
    const name = value.trim().slice(0, 60)
    if (name === (l.name || '')) {
      return
    }
    // 自動の名前と同じなら名前を付けない（本文を直したら一覧も変わるように）。
    const { name: _old, ...rest } = l
    void _old
    const auto = layerLabel(rest as Layer)
    onChange({
      ...project,
      layers: project.layers.map((layer) =>
        layer.id === l.id ? ({ ...rest, ...(name && name !== auto ? { name } : {}) } as Layer) : layer,
      ),
    })
  }
  function renameGroup(id: string, value: string) {
    setRenaming(null)
    const name = value.trim().slice(0, 60)
    const groups = (project.groups ?? []).map((g) => (g.id === id ? (name ? { id, name } : { id }) : g))
    onChange({ ...project, groups })
  }
  function nameInput(defaultValue: string, commit: (value: string) => void) {
    return (
      <input
        className="th-layerInput"
        autoFocus
        defaultValue={defaultValue}
        maxLength={60}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            commit(e.currentTarget.value)
          } else if (e.key === 'Escape') {
            setRenaming(null)
          }
        }}
      />
    )
  }
  return (
    <section className="th-layers">
      <h2>
        レイヤー <small>上が手前・ドラッグで並べ替え・ダブルクリックで名前・⌘G でグループ</small>
      </h2>
      <div className="th-layerList" onDragLeave={(e) => e.currentTarget === e.target && setDrop(null)}>
        {rows.map((r) => {
          const key = rowKey(r)
          const ids = r.kind === 'group' ? r.members.map((m) => m.id) : [r.layer.id]
          const all = r.kind === 'group' ? r.members : [r.layer]
          const hidden = all.every((m) => m.hidden)
          const locked = all.every((m) => m.locked)
          const isSelected = ids.every((id) => selection.includes(id))
          const label = r.kind === 'group' ? groupLabel(project, r.id) : layerLabel(r.layer)
          return (
            <div
              key={key}
              className={[
                'th-layer',
                r.kind === 'group' ? 'groupRow' : '',
                r.kind === 'layer' && r.member ? 'member' : '',
                isSelected ? 'selected' : '',
                r.kind === 'layer' && selected === r.layer.id && selection.length === 1 ? 'primary' : '',
                hidden ? 'hidden' : '',
                dragging && ids.every((id) => dragging.ids.includes(id)) ? 'dragging' : '',
                drop?.key === key ? (drop.after ? 'dropAfter' : 'dropBefore') : '',
              ].join(' ')}
              draggable={renaming !== (r.kind === 'group' ? key : r.layer.id)}
              onDragStart={(e) => {
                setDragging({ ids, group: r.kind === 'group' ? r.id : null })
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', key)
              }}
              onDragOver={(e) => {
                if (!dragging) {
                  return
                }
                e.preventDefault()
                const rect = e.currentTarget.getBoundingClientRect()
                setDrop({ key, after: e.clientY > rect.top + rect.height / 2 })
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragging && drop) {
                  const target = rows.find((row) => rowKey(row) === drop.key)
                  if (target) {
                    moveTo(dragging, target, drop.after)
                  }
                }
                setDragging(null)
                setDrop(null)
              }}
              onDragEnd={() => {
                setDragging(null)
                setDrop(null)
              }}
              onClick={(e) => pick(ids, e)}
              onDoubleClick={() => setRenaming(r.kind === 'group' ? key : r.layer.id)}
            >
              {r.kind === 'group' && (
                <button
                  className="th-icon th-twisty"
                  title={closed.includes(r.id) ? '開く' : '閉じる'}
                  aria-expanded={!closed.includes(r.id)}
                  onClick={(e) => {
                    e.stopPropagation()
                    setClosed(closed.includes(r.id) ? closed.filter((c) => c !== r.id) : [...closed, r.id])
                  }}
                >
                  {closed.includes(r.id) ? '▸' : '▾'}
                </button>
              )}
              <button
                className="th-icon"
                title={hidden ? '表示する' : '隠す'}
                aria-pressed={!hidden}
                onClick={(e) => {
                  e.stopPropagation()
                  if (r.kind === 'group') {
                    onEditMany(Object.fromEntries(ids.map((id) => [id, { hidden: !hidden }])))
                  } else {
                    onEdit(r.layer.id, { hidden: !hidden })
                  }
                }}
              >
                {hidden ? '◌' : '👁'}
              </button>
              {r.kind === 'group' ? <span className="th-thumb th-thumbGroup">▣</span> : <LayerThumb l={r.layer} />}
              {renaming === (r.kind === 'group' ? key : r.layer.id) ? (
                r.kind === 'group' ? (
                  nameInput(project.groups?.find((g) => g.id === r.id)?.name || '', (v) => renameGroup(r.id, v))
                ) : (
                  nameInput(layerLabel(r.layer), (v) => rename(r.layer, v))
                )
              ) : (
                <span
                  className={`th-layerName${r.kind === 'group' || r.layer.name ? ' named' : ''}`}
                  title={`${label}（ダブルクリックで名前を変える）`}
                >
                  {label}
                </span>
              )}
              <button
                className="th-icon th-hover"
                title="複製"
                onClick={(e) => {
                  e.stopPropagation()
                  onDuplicate(ids)
                }}
              >
                ⧉
              </button>
              <button
                className={`th-icon${locked ? '' : ' th-hover'}`}
                title={locked ? 'ロックを外す' : 'ロック'}
                aria-pressed={locked}
                onClick={(e) => {
                  e.stopPropagation()
                  if (r.kind === 'group') {
                    onEditMany(Object.fromEntries(ids.map((id) => [id, { locked: !locked }])))
                  } else {
                    onEdit(r.layer.id, { locked: !locked })
                  }
                }}
              >
                {locked ? '🔒' : '🔓'}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
