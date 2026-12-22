import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type {
  CommentLayer,
  Layer,
  Outline,
  ShapeKind,
  Style,
  TextLayer,
  TextLook,
} from '../../scripts/create-video/thumbnail.js'
import { FONT_WEIGHTS, SHAPES } from '../../scripts/create-video/thumbnail.js'
import { SHAPE_LABELS } from './layerLabel'
import { StylePicker } from './StylePicker'
import { FontPicker } from './FontPicker'
import type { Edit, Phase } from './Stage'

type Change = (value: number, phase?: Phase) => void

// 数値の欄。ラベルを横にドラッグすると値が変わる（Shift で 10 倍、Alt で 1/10）。
// slider を渡すとスライダーも出す（範囲は使う所だけ。数字の欄は min〜max まで入る）。
// ドラッグの間は 1 回の操作として履歴を 1 件にまとめる。
function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  slider,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  slider?: [number, number]
  onChange: Change
}) {
  const scrub = useRef<{ id: number; x: number; start: number; moved: boolean } | null>(null)
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step))
  const shown = Math.round(value * 1000) / 1000
  function down(e: ReactPointerEvent<HTMLSpanElement>) {
    if (e.button !== 0) {
      return
    }
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    scrub.current = { id: e.pointerId, x: e.clientX, start: value, moved: false }
  }
  function move(e: ReactPointerEvent<HTMLSpanElement>) {
    const s = scrub.current
    if (!s || s.id !== e.pointerId) {
      return
    }
    const dx = e.clientX - s.x
    if (!s.moved) {
      if (Math.abs(dx) < 2) {
        return
      }
      s.moved = true
      onChange(value, 'start')
    }
    const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1
    onChange(clamp(s.start + dx * step * k), 'move')
  }
  function up(e: ReactPointerEvent<HTMLSpanElement>) {
    const s = scrub.current
    if (s?.id === e.pointerId) {
      scrub.current = null
      if (s.moved) {
        onChange(value, 'end')
      }
    }
  }
  return (
    <div className="th-field">
      <span
        className="th-scrub"
        title="左右にドラッグで変える（Shift で速く、Alt で細かく）"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {label}
      </span>
      {slider ? (
        <input
          type="range"
          aria-label={`${label}のスライダー`}
          min={slider[0]}
          max={slider[1]}
          step={step}
          value={Math.min(slider[1], Math.max(slider[0], value))}
          onPointerDown={() => onChange(value, 'start')}
          onPointerUp={() => onChange(value, 'end')}
          onChange={(e) => onChange(clamp(e.target.valueAsNumber), 'move')}
          onKeyUp={(e) => {
            // キーで動かしたときは 1 回ずつ履歴に残す。
            if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
              onChange(clamp((e.target as HTMLInputElement).valueAsNumber))
            }
          }}
        />
      ) : (
        <span className="th-grow" />
      )}
      <input
        type="number"
        aria-label={label}
        value={shown}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = e.target.valueAsNumber
          if (Number.isFinite(n) && n >= min && n <= max) {
            onChange(n)
          }
        }}
      />
    </div>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="th-field">
      <span>{label}</span>
      <input
        type="color"
        aria-label={`${label}を選ぶ`}
        value={value.slice(0, 7)}
        onChange={(e) => onChange(e.target.value + value.slice(7))}
      />
      <input
        className="th-hex"
        aria-label={label}
        defaultValue={value}
        key={value}
        maxLength={9}
        onChange={(e) => {
          if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/iu.test(e.target.value)) {
            onChange(e.target.value)
          }
        }}
      />
    </div>
  )
}

function SelectField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="th-field">
      <span>{label}</span>
      {children}
    </div>
  )
}

// 開け閉めできる節。開いているかは次に開いたときも同じにする。
function readOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem('thumb.sections') || '{}')
  } catch {
    return {}
  }
}
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => readOpen()[id] ?? true)
  return (
    <details
      className="th-section"
      open={open}
      onToggle={(e) => {
        const next = (e.currentTarget as HTMLDetailsElement).open
        setOpen(next)
        localStorage.setItem('thumb.sections', JSON.stringify({ ...readOpen(), [id]: next }))
      }}
    >
      <summary>{title}</summary>
      <div className="th-sectionBody">{children}</div>
    </details>
  )
}

export function PropertiesPanel({
  layer,
  count,
  styles,
  textCount,
  onEdit,
  onRemove,
  onApplyStyle,
  onStyles,
}: {
  layer?: Layer
  count: number
  styles: Style[]
  // 選んでいる中の、文字とコメントの数（複数選んだときにスタイルを当てる対象）。
  textCount: number
  onEdit: Edit
  onRemove: () => void
  onApplyStyle: (style: TextLook) => void
  onStyles: (styles: Style[]) => Promise<void>
}) {
  if (count > 1) {
    return (
      <section className="th-properties">
        <h2>プロパティ</h2>
        <p className="th-hint">
          {count} 個を選んでいます。上のボタンで整列・等間隔にできます。ドラッグや矢印キーで、まとめて動かせます。
        </p>
        {textCount > 0 && (
          <Section id="style" title={`スタイル（文字 ${textCount} 個に当てる）`}>
            <StylePicker styles={styles} onApply={onApplyStyle} onChange={onStyles} />
          </Section>
        )}
        <button className="th-danger" onClick={onRemove}>
          選んだ層を削除
        </button>
      </section>
    )
  }
  if (!layer) {
    return (
      <section className="th-properties">
        <h2>プロパティ</h2>
        <p className="th-hint">レイヤーを選んでください。Shift＋クリックや範囲選択で、いくつも選べます。</p>
      </section>
    )
  }
  const l = layer
  const set = (patch: Partial<Layer>, phase?: Phase) => onEdit(l.id, patch, phase)
  const num = (
    label: string,
    value: number,
    patch: (v: number) => Partial<Layer>,
    min: number,
    max: number,
    options: { step?: number; slider?: [number, number] } = {},
  ) => (
    <NumberField
      label={label}
      value={value}
      min={min}
      max={max}
      step={options.step}
      slider={options.slider}
      onChange={(v, phase) => set(patch(v), phase)}
    />
  )
  const color = (label: string, value: string, patch: (v: string) => Partial<Layer>) => (
    <ColorField label={label} value={value} onChange={(v) => set(patch(v))} />
  )
  const weightField = (t: TextLayer | CommentLayer) => (
    <SelectField label="太さ">
      <select value={t.weight} onChange={(e) => set({ weight: Number(e.target.value) })}>
        {FONT_WEIGHTS[t.font].map((weight) => (
          <option key={weight}>{weight}</option>
        ))}
      </select>
    </SelectField>
  )
  const stylePicker = (l.type === 'text' || l.type === 'comment') && (
    <Section id="style" title="スタイル">
      <StylePicker styles={styles} look={l} disabled={l.locked} onApply={onApplyStyle} onChange={onStyles} />
    </Section>
  )
  // 文字の見た目（塗り・縁取り・字組み）。文字の層とコメントで共有する。
  const lookSections = (t: TextLayer | CommentLayer) => (
    <>
      <Section id="fill" title="塗り">
        <label className="th-check">
          <input
            type="checkbox"
            checked={!!t.gradient}
            onChange={(e) => {
              // RGB の各成分が 240 以上なら白に近い色として、差が見える終了色にする。
              const nearWhite = [1, 3, 5].every((start) => parseInt(t.color.slice(start, start + 2), 16) >= 240)
              set({
                gradient: e.target.checked
                  ? { type: 'linear', from: '#FFFFFF', to: nearWhite ? '#FF4FA0' : t.color, angle: 0, scope: 'line' }
                  : undefined,
              })
            }}
          />
          グラデーション
        </label>
        {t.gradient
          ? (() => {
              const gradient = t.gradient
              return (
                <>
                  <div
                    className="th-gradientPreview"
                    style={{
                      background: `linear-gradient(${180 - gradient.angle}deg, ${gradient.from}, ${gradient.to})`,
                    }}
                  />
                  {color('開始色', gradient.from, (from) => ({ gradient: { ...gradient, from } }))}
                  {color('終了色', gradient.to, (to) => ({ gradient: { ...gradient, to } }))}
                  {num('角度', gradient.angle, (angle) => ({ gradient: { ...gradient, angle } }), -360, 360, {
                    slider: [-180, 180],
                  })}
                  <SelectField label="範囲">
                    <select
                      value={gradient.scope}
                      onChange={(e) => set({ gradient: { ...gradient, scope: e.target.value as 'line' | 'block' } })}
                    >
                      <option value="line">行ごと</option>
                      <option value="block">全体</option>
                    </select>
                  </SelectField>
                </>
              )
            })()
          : color('文字色', t.color, (value) => ({ color: value }))}
        {color('強調色', t.emphasisColor, (emphasisColor) => ({ emphasisColor }))}
      </Section>
      <Section id="outline" title="縁取り（内側→外側）">
        {t.outlines.map((o, i) => {
          const update = (patch: Partial<Outline>) => ({
            outlines: t.outlines.map((v, j) => (j === i ? { ...v, ...patch } : v)),
          })
          return (
            <div className="th-outline" key={i}>
              {num(`${i + 1} 幅`, o.width, (width) => update({ width }), 0, 100, { slider: [0, 40] })}
              {num('ぼかし', o.blur ?? 0, (blur) => update({ blur }), 0, 50, { slider: [0, 30] })}
              <div className="th-pairRow">
                {color('色', o.color, (value) => update({ color: value }))}
                <button
                  className="th-icon"
                  title="この縁取りを消す"
                  onClick={() => set({ outlines: t.outlines.filter((_, j) => i !== j) })}
                >
                  ✕
                </button>
              </div>
            </div>
          )
        })}
        <button
          disabled={t.outlines.length >= 8}
          onClick={() => set({ outlines: [...t.outlines, { width: 8, color: '#FFFFFF' }] })}
        >
          ＋ 縁取りを足す
        </button>
      </Section>
      <Section id="typeset" title="字組み">
        {t.type === 'text' &&
          num('行送り', t.lineHeight, (lineHeight) => ({ lineHeight }), 0.5, 3, { step: 0.05, slider: [0.5, 2] })}
        {num('字間', t.letterSpacing, (letterSpacing) => ({ letterSpacing }), -50, 100, { slider: [-30, 60] })}
        {num('斜体', t.skewX ?? 0, (skewX) => ({ skewX }), -45, 45, { slider: [-30, 30] })}
        {num('横幅', t.scaleX ?? 1, (scaleX) => ({ scaleX }), 0.3, 3, { step: 0.01, slider: [0.5, 1.5] })}
        {t.type === 'text' && (
          <SelectField label="揃え">
            <select value={t.align} onChange={(e) => set({ align: e.target.value as 'left' | 'center' | 'right' })}>
              <option value="left">左</option>
              <option value="center">中央</option>
              <option value="right">右</option>
            </select>
          </SelectField>
        )}
      </Section>
    </>
  )
  return (
    <section className="th-properties">
      <h2>
        プロパティ <small>{l.locked ? '🔒 鍵が掛かっています' : ''}</small>
      </h2>
      <fieldset disabled={l.locked}>
        <Section id="place" title="配置">
          <div className="th-pair">
            {num('X', l.x, (x) => ({ x }), -10000, 10000)}
            {num('Y', l.y, (y) => ({ y }), -10000, 10000)}
          </div>
          {num('回転', l.rotation, (rotation) => ({ rotation }), -3600, 3600, { slider: [-180, 180] })}
          {num('不透明度', l.opacity, (opacity) => ({ opacity }), 0, 1, { step: 0.01, slider: [0, 1] })}
        </Section>
        {l.type === 'text' && (
          <>
            {stylePicker}
            <Section id="text" title="文字">
              <label className="th-block">
                <span>
                  文字（改行・{'{強調}'}・{'{色|FF0000}'}）
                </span>
                <textarea maxLength={2000} value={l.text} onChange={(e) => set({ text: e.target.value })} />
              </label>
              <FontPicker key={l.id} layer={l} onEdit={onEdit} />
              {weightField(l)}
              {num('大きさ', l.size, (size) => ({ size }), 1, 600, { slider: [8, 300] })}
            </Section>
            {lookSections(l)}
          </>
        )}
        {l.type === 'comment' && (
          <>
            {stylePicker}
            <Section id="comment" title="コメント">
              <label className="th-block">
                <span>
                  文字（{'{強調}'}・{'{色|FF0000}'}）
                </span>
                <textarea maxLength={200} value={l.text} onChange={(e) => set({ text: e.target.value })} />
              </label>
              <FontPicker key={l.id} layer={l} onEdit={onEdit} />
              {weightField(l)}
              {num('大きさ', l.size, (size) => ({ size }), 1, 300, { slider: [12, 160] })}
              <label className="th-check">
                <input
                  type="checkbox"
                  checked={!!l.icon}
                  onChange={(e) => set({ icon: e.target.checked ? '#1E8FE8' : undefined })}
                />
                アイコン（切ると返しの吹き出し）
              </label>
              {l.icon && color('アイコンの色', l.icon, (icon) => ({ icon }))}
            </Section>
            <Section id="commentBox" title="箱">
              <div className="th-pair">
                {num('幅', l.w, (w) => ({ w }), 40, 2000)}
                {num('高さ', l.h, (h) => ({ h }), 20, 600)}
              </div>
              {num('角丸', l.radius, (radius) => ({ radius }), 0, 300, { slider: [0, 80] })}
              {color('箱の色', l.boxColor, (boxColor) => ({ boxColor }))}
              {num('縁の幅', l.edgeWidth, (edgeWidth) => ({ edgeWidth }), 0, 40, { slider: [0, 20] })}
              {color('縁の色', l.edgeColor, (edgeColor) => ({ edgeColor }))}
            </Section>
            {lookSections(l)}
          </>
        )}
        {l.type === 'shape' && (
          <Section id="shape" title="形">
            <SelectField label="形">
              <select value={l.shape} onChange={(e) => set({ shape: e.target.value as ShapeKind })}>
                {SHAPES.map((shape) => (
                  <option key={shape} value={shape}>
                    {SHAPE_LABELS[shape]}
                  </option>
                ))}
              </select>
            </SelectField>
            <div className="th-pair">
              {num('幅', l.w, (w) => ({ w }), 1, 4000)}
              {num('高さ', l.h, (h) => ({ h }), 1, 4000)}
            </div>
            {color('塗り', l.fill, (fill) => ({ fill }))}
            {num('縁の幅', l.strokeWidth, (strokeWidth) => ({ strokeWidth }), 0, 60, { slider: [0, 30] })}
            {color('縁の色', l.stroke, (stroke) => ({ stroke }))}
          </Section>
        )}
        {l.type === 'image' && (
          <>
            <Section id="image" title="画像">
              <p className="th-hint">素材パネルの画像を押すと、この画像を差し替えます。</p>
              {num('倍率', l.scale, (scale) => ({ scale }), 0.01, 20, { step: 0.01, slider: [0.05, 3] })}
              <SelectField label="配置">
                <select value={l.fit} onChange={(e) => set({ fit: e.target.value as 'free' | 'cover' })}>
                  <option value="free">自由配置</option>
                  <option value="cover">画面を覆う</option>
                </select>
              </SelectField>
              <label className="th-check">
                <input type="checkbox" checked={l.flipX} onChange={(e) => set({ flipX: e.target.checked })} />
                左右反転
              </label>
            </Section>
            <Section id="imageFilter" title="ぼかし・明るさ">
              {num('ぼかし', l.filter.blur, (blur) => ({ filter: { ...l.filter, blur } }), 0, 100, {
                slider: [0, 40],
              })}
              {num('明るさ', l.filter.brightness, (brightness) => ({ filter: { ...l.filter, brightness } }), 0, 3, {
                step: 0.05,
                slider: [0, 2],
              })}
            </Section>
            <Section id="imageEdge" title="フチ・影">
              {num(
                'フチの幅',
                l.outline?.width || 0,
                (width) => ({ outline: { width, color: l.outline?.color || '#FFFFFF' } }),
                0,
                100,
                { slider: [0, 40] },
              )}
              {color('フチの色', l.outline?.color || '#FFFFFF', (value) => ({
                outline: { width: l.outline?.width || 10, color: value },
              }))}
              {num(
                '影のぼかし',
                l.shadow?.blur || 0,
                (blur) => ({ shadow: { x: 0, y: 8, color: '#00000080', ...l.shadow, blur } }),
                0,
                100,
                { slider: [0, 60] },
              )}
              <div className="th-pair">
                {num(
                  '影 X',
                  l.shadow?.x || 0,
                  (x) => ({ shadow: { blur: 18, y: 8, color: '#00000080', ...l.shadow, x } }),
                  -100,
                  100,
                )}
                {num(
                  '影 Y',
                  l.shadow?.y || 0,
                  (y) => ({ shadow: { blur: 18, x: 0, color: '#00000080', ...l.shadow, y } }),
                  -100,
                  100,
                )}
              </div>
              {color('影の色', l.shadow?.color || '#00000080', (value) => ({
                shadow: { blur: 18, x: 0, y: 8, ...l.shadow, color: value },
              }))}
            </Section>
          </>
        )}
        {l.type === 'rect' && (
          <>
            <Section id="rectSize" title="大きさ">
              <div className="th-pair">
                {num('幅', l.w, (w) => ({ w }), 1, 10000)}
                {num('高さ', l.h, (h) => ({ h }), 1, 10000)}
              </div>
              {num('角丸', l.radius, (radius) => ({ radius }), 0, 1000, { slider: [0, 200] })}
            </Section>
            <Section id="rectFill" title="塗り">
              <label className="th-check">
                <input
                  type="checkbox"
                  checked={typeof l.fill !== 'string'}
                  onChange={(e) =>
                    set({
                      fill: e.target.checked
                        ? { type: 'linear', from: '#6B3FA0', to: '#FF4FA0', angle: 90 }
                        : '#6B3FA0',
                    })
                  }
                />
                グラデーション
              </label>
              {typeof l.fill === 'string'
                ? color('塗り', l.fill, (fill) => ({ fill }))
                : (() => {
                    const fill = l.fill
                    return (
                      <>
                        <div
                          className="th-gradientPreview"
                          style={{ background: `linear-gradient(${180 - fill.angle}deg, ${fill.from}, ${fill.to})` }}
                        />
                        {color('開始色', fill.from, (from) => ({ fill: { ...fill, from } }))}
                        {color('終了色', fill.to, (to) => ({ fill: { ...fill, to } }))}
                        {num('角度', fill.angle, (angle) => ({ fill: { ...fill, angle } }), -360, 360, {
                          slider: [-180, 180],
                        })}
                      </>
                    )
                  })()}
            </Section>
          </>
        )}
        <button className="th-danger" onClick={onRemove}>
          レイヤーを削除
        </button>
      </fieldset>
    </section>
  )
}
