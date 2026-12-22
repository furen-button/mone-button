import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { parseEmphasis } from '../../scripts/create-video/emphasis.js'
import type { CommentLayer, TextLayer } from '../../scripts/create-video/thumbnail.js'
import { FONTS } from './fonts'
import type { Edit } from './Stage'

type Selection = { font: string; weight: number }
type Preview = { id: string; original: Selection; edit: Edit }

const groups = [
  ...new Set(['ゴシック', '丸ゴシック', '太字・見出し', '手書き・筆', '明朝', ...FONTS.map((font) => font.group)]),
]

function nearestWeight(weights: number[], current: number) {
  return weights.reduce((best, weight) => {
    const distance = Math.abs(weight - current) - Math.abs(best - current)
    return distance < 0 || (distance === 0 && weight < best) ? weight : best
  })
}

export function FontPicker({ layer, onEdit }: { layer: TextLayer | CommentLayer; onEdit: Edit }) {
  const list = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  // 一覧は欄を押したときだけ浮かせて出す（パネルを長くしない）。
  const [open, setOpen] = useState(false)
  // 一覧はパネルのスクロールに切られないよう、画面に対して固定の位置に出す（下に余裕が無ければ上に）。
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number }>()
  function toggle(button: HTMLButtonElement) {
    if (open) {
      cancel()
      setOpen(false)
      return
    }
    const r = button.getBoundingClientRect()
    const below = innerHeight - r.bottom - 8
    const above = r.top - 8
    const width = Math.max(r.width, 260)
    const left = Math.max(8, Math.min(r.right - width, innerWidth - width - 8))
    setPlace(
      below >= 300 || below >= above
        ? { left, width, top: r.bottom + 2, max: Math.min(420, below) }
        : { left, width, bottom: innerHeight - r.top + 2, max: Math.min(420, above) },
    )
    setOpen(true)
  }
  const preview = useRef<Preview | null>(null)
  const [original, setOriginal] = useState<Selection | null>(null)
  const committed = original || { font: layer.font, weight: layer.weight }
  const plain = parseEmphasis(layer.text)
    .plain.replace(/[\r\n]+/g, ' ')
    .trim()
  const sample = [...plain].slice(0, 12).join('') || '梢桃音 ガハハ 204'

  useLayoutEffect(() => {
    const container = list.current
    const selected = container?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (open && container && selected) {
      // パネルやページ全体を動かさず、一覧の中だけをスクロールする。
      container.scrollTop = Math.max(0, selected.offsetTop - 30)
    }
  }, [open])
  // 一覧の外を押したら閉じる（見本は元に戻す）。
  useEffect(() => {
    if (!open) {
      return
    }
    const pointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        cancel()
        setOpen(false)
      }
    }
    // パネルが動いたら一覧の位置がずれるので閉じる（一覧の中のスクロールは別）。
    const scroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) {
        cancel()
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', scroll)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', scroll)
    }
  }, [open])

  useLayoutEffect(() => {
    return () => {
      const session = preview.current
      if (session) {
        preview.current = null
        session.edit(session.id, session.original, 'move')
        session.edit(session.id, {}, 'end')
        setOriginal(null)
      }
    }
  }, [layer.id, layer.locked])

  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
  })
  function cancel() {
    const session = preview.current
    if (!session) {
      return
    }
    preview.current = null
    session.edit(session.id, session.original, 'move')
    session.edit(session.id, {}, 'end')
    setOriginal(null)
  }

  // マウスで乗せただけのときはフォーカスが一覧に無いので、Esc はページ全体で受ける。
  // cancel は ref と state の setter しか使わないので、最初の描画のものを登録しておけばよい。
  useLayoutEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (preview.current || openRef.current)) {
        // 選択を外す Esc（ThumbApp）より先に受けて、一覧を閉じるだけにする。
        e.preventDefault()
        e.stopPropagation()
        cancel()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [])

  function choose(font: (typeof FONTS)[number], confirm = false) {
    if (layer.locked) {
      return
    }
    let session = preview.current
    if (!session) {
      session = { id: layer.id, original: { font: layer.font, weight: layer.weight }, edit: onEdit }
      preview.current = session
      setOriginal(session.original)
      session.edit(session.id, {}, 'start')
    }
    const selection = { font: font.family, weight: nearestWeight(font.weights, session.original.weight) }
    session.edit(session.id, selection, 'move')
    if (confirm) {
      preview.current = null
      session.edit(session.id, {}, 'end')
      setOriginal(null)
      setOpen(false)
    }
  }
  const current = FONTS.find((font) => font.family === committed.font)

  return (
    <div className="th-fontPicker th-field" ref={root}>
      <span>フォント</span>
      <button
        type="button"
        className="th-fontButton"
        aria-haspopup="true"
        aria-expanded={open}
        disabled={layer.locked}
        onClick={(e) => toggle(e.currentTarget)}
      >
        <span className="th-fontSample" style={{ fontFamily: `"${committed.font}"`, fontWeight: committed.weight }}>
          {sample}
        </span>
        <small>{current?.family ?? committed.font}</small>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          ref={list}
          className="th-fontList"
          style={{
            left: place?.left,
            width: place?.width,
            top: place?.top,
            bottom: place?.bottom,
            maxHeight: place?.max,
          }}
          role="group"
          aria-label="フォントの見本"
          onMouseLeave={cancel}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              cancel()
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              cancel()
            }
          }}
        >
          {groups.map((group) => (
            <div key={group}>
              <h4>{group}</h4>
              {FONTS.filter((font) => font.group === group).map((font) => (
                <button
                  key={font.family}
                  type="button"
                  disabled={layer.locked}
                  aria-pressed={committed.font === font.family}
                  onMouseEnter={() => choose(font)}
                  onFocus={() => choose(font)}
                  onClick={() => choose(font, true)}
                >
                  <span
                    className="th-fontSample"
                    style={{
                      fontFamily: `"${font.family}"`,
                      fontWeight: nearestWeight(font.weights, committed.weight),
                    }}
                  >
                    {sample}
                  </span>
                  <small>{font.family}</small>
                  {font.note && <small className="th-fontNote">{font.note}</small>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
