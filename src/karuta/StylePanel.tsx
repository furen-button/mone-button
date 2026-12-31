import { useState } from 'react'
import { saveStyle } from './api'
import type { KarutaState } from './api'

type Props = {
  project: string
  state: KarutaState
  onSaved: (s: KarutaState) => void
  onError: (msg: string | null) => void
}

// 全部の札に効く設定: フォントと話者の色。保存すると全部の札が「要再生成」になる。
export function StylePanel({ project, state, onSaved, onError }: Props) {
  const [fonts, setFonts] = useState({ brush: state.fonts.brush, pop: state.fonts.pop })
  const [speakers, setSpeakers] = useState(() => Object.entries(state.speakers))
  const setSpeaker = (i: number, name: string, color: string) => setSpeakers((s) => s.map((x, j) => (j === i ? [name, color] : x)))

  const save = async () => {
    try {
      onError(null)
      onSaved(await saveStyle(project, { fonts, speakers: Object.fromEntries(speakers) }))
    } catch (e) {
      onError((e as Error).message)
    }
  }
  const fontSelect = (key: 'brush' | 'pop', label: string) => (
    <label className="kr-inline">{label}
      <select value={fonts[key]} onChange={(e) => setFonts({ ...fonts, [key]: e.target.value })}>
        {state.fonts.list.map((f) => <option key={f} value={f}>{f.replace(/\.\w+$/u, '')}</option>)}
      </select>
    </label>
  )

  return (
    <details className="kr-style">
      <summary>全部の札の設定（フォント・話者の色）</summary>
      <div className="kr-row">
        {fontSelect('brush', '札の字')}
        {fontSelect('pop', '字幕・切り替え画面')}
      </div>
      <div className="kr-row">
        話者
        {speakers.map(([name, color], i) => (
          <span key={i} className="kr-speaker">
            <input aria-label="話者の名前" value={name} onChange={(e) => setSpeaker(i, e.target.value, color)} />
            <input aria-label="話者の色" type="color" value={color} onChange={(e) => setSpeaker(i, name, e.target.value)} />
            <button type="button" title="消す" onClick={() => setSpeakers(speakers.filter((_, j) => j !== i))}>✕</button>
          </span>
        ))}
        <button type="button" onClick={() => setSpeakers([...speakers, ['', '#2f6fd0']])}>＋ 話者を足す</button>
        <button type="button" className="kr-primary" onClick={save}>設定を保存</button>
      </div>
    </details>
  )
}
