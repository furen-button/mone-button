import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { CommentLayer, Style, TextLayer, TextLook } from '../../scripts/create-video/thumbnail.js'

// 文字スタイルの一覧。押すと選んでいる文字の層（とコメント）に当てる。
// look を渡すと、その見た目を名前を付けて保存できる（同じ名前は上書き）。
function lookOf(l: TextLayer | CommentLayer): TextLook {
  const look: TextLook = {
    font: l.font,
    weight: l.weight,
    color: l.color,
    emphasisColor: l.emphasisColor,
    outlines: l.outlines,
    letterSpacing: l.letterSpacing,
  }
  if (l.gradient) look.gradient = l.gradient
  if (l.skewX) look.skewX = l.skewX
  if (l.scaleX !== undefined && l.scaleX !== 1) look.scaleX = l.scaleX
  return look
}

// 見本の文字の CSS。小さい見本で外側の太い縁を描くと塗りが隠れるので、内側の縁の色で細く縁取るだけにする。
function sampleStyle(look: TextLook): CSSProperties {
  const total = look.outlines.reduce((sum, o) => sum + o.width, 0)
  const outer = look.outlines[0]
  return {
    fontFamily: `"${look.font}"`,
    fontWeight: look.weight,
    color: look.gradient ? 'transparent' : look.color,
    backgroundImage: look.gradient
      ? `linear-gradient(${180 - look.gradient.angle}deg, ${look.gradient.from}, ${look.gradient.to})`
      : undefined,
    WebkitBackgroundClip: look.gradient ? 'text' : undefined,
    backgroundClip: look.gradient ? 'text' : undefined,
    // text-stroke はグラデーションの塗り（background-clip: text）を覆うので、影を 4 方向に重ねて縁にする。
    filter:
      outer && total
        ? [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]
            .map(([x, y]) => `drop-shadow(${x * 1.5}px ${y * 1.5}px 0 ${outer.color})`)
            .join(' ')
        : undefined,
    transform: `skewX(${-(look.skewX ?? 0)}deg) scaleX(${look.scaleX ?? 1})`,
  }
}

export function StylePicker({
  styles,
  look,
  disabled,
  onApply,
  onChange,
}: {
  styles: Style[]
  look?: TextLayer | CommentLayer
  disabled?: boolean
  onApply: (style: TextLook) => void
  onChange: (styles: Style[]) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const trimmed = name.trim()
  const exists = styles.some((s) => s.name === trimmed)
  async function save() {
    if (!look || !trimmed) {
      return
    }
    setBusy(true)
    try {
      const item = { name: trimmed, style: lookOf(look) }
      await onChange(exists ? styles.map((s) => (s.name === trimmed ? item : s)) : [...styles, item])
      setName('')
    } finally {
      setBusy(false)
    }
  }
  async function remove(target: string) {
    if (!window.confirm(`スタイル「${target}」を消しますか？`)) {
      return
    }
    setBusy(true)
    try {
      await onChange(styles.filter((s) => s.name !== target))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="th-styles">
      <div className="th-styleGrid" role="group" aria-label="文字スタイル">
        {styles.map((s) => (
          <div className="th-style" key={s.name}>
            <button
              type="button"
              className="th-styleApply"
              title={`「${s.name}」を当てる（大きさ・本文はそのまま）`}
              disabled={disabled || busy}
              onClick={() => onApply(s.style)}
            >
              <span className="th-styleSample" style={sampleStyle(s.style)}>
                あア
              </span>
              <small>{s.name}</small>
            </button>
            <button
              type="button"
              className="th-icon th-styleRemove"
              title={`「${s.name}」を消す`}
              aria-label={`${s.name}を消す`}
              disabled={busy}
              onClick={() => void remove(s.name)}
            >
              ✕
            </button>
          </div>
        ))}
        {!styles.length && <p className="th-hint">スタイルはまだありません。</p>}
      </div>
      {look && (
        <div className="th-styleSave">
          <input
            aria-label="スタイルの名前"
            placeholder="今の見た目に名前を付ける"
            maxLength={30}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void save()
              }
            }}
          />
          <button type="button" disabled={!trimmed || busy} onClick={() => void save()}>
            {exists ? '上書き' : '保存'}
          </button>
        </div>
      )}
    </div>
  )
}
