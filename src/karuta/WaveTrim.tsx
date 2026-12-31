import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { buildWaveformPeaks } from '../lib/waveform'

type Props = {
  url: string // 波形を作る映像（いま再生しているもの）
  video: RefObject<HTMLVideoElement | null>
  start: number // 切り抜く範囲（この映像のファイルの秒）
  end: number
  at: number // 札が出る秒（同じ時間軸）
  onChange: (next: { start?: number; end?: number }) => void
  onSeek: (sec: number) => void
}

const HEIGHT = 120
const MIN_LENGTH = 0.3
const ZOOMS = [1, 2, 4, 8]
// 小さい声の切れ目も見えるよう、小さい音ほど縦に伸ばす
const tall = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v))

// 音量の波形の上で、切り抜く範囲の開始と終わりをドラッグして決める。動かしている間は見た目だけを変え、
// 離したときに確定する。波形を押すとその位置へ移る。端は矢印キーでも動かせる（0.05 秒、Shift で 0.5 秒）。
export function WaveTrim({ url, video, start, end, at, onChange, onSeek }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLElement>(null)
  const [loaded, setLoaded] = useState<{ url: string; audio: AudioBuffer | null } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [draft, setDraft] = useState<{ edge: 'start' | 'end'; sec: number } | null>(null)
  const audio = loaded?.url === url ? loaded.audio : null
  const failed = loaded?.url === url && !loaded.audio
  const duration = audio?.duration ?? 0
  const s = draft?.edge === 'start' ? draft.sec : start
  const e = draft?.edge === 'end' ? draft.sec : end

  useEffect(() => {
    const abort = new AbortController()
    const load = async () => {
      try {
        const res = await fetch(url, { signal: abort.signal })
        if (!res.ok) throw new Error(res.statusText)
        // 形を見るだけなので、低いサンプリングレートに落として軽くする
        const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await res.arrayBuffer())
        if (!abort.signal.aborted) setLoaded({ url, audio: decoded })
      } catch {
        if (!abort.signal.aborted) setLoaded({ url, audio: null })
      }
    }
    void load()
    return () => abort.abort()
  }, [url])

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || !audio) return
    const width = 960 * zoom
    el.width = width
    el.height = HEIGHT
    const { mins, maxes, peak } = buildWaveformPeaks(audio, width)
    const mid = HEIGHT / 2
    ctx.fillStyle = '#7fb8ff'
    for (let x = 0; x < width; x += 1) {
      const top = tall(maxes[x] / peak) * (mid - 4)
      const bottom = tall(mins[x] / peak) * (mid - 4)
      ctx.fillRect(x, mid - top, 1, Math.max(1, top - bottom))
    }
    ctx.font = '11px sans-serif'
    const step = zoom >= 4 ? 1 : zoom === 2 ? 2 : 5
    for (let t = 0; t < audio.duration; t += step) {
      const x = (t / audio.duration) * width
      ctx.fillStyle = 'rgba(255,255,255,.18)'
      ctx.fillRect(x, 0, 1, HEIGHT)
      ctx.fillStyle = 'rgba(255,255,255,.65)'
      ctx.fillText(String(t), x + 3, 11)
    }
  }, [audio, zoom])

  // 拡大したら、範囲の頭が見える所へ送る
  const startRatio = duration ? start / duration : 0
  useEffect(() => {
    const el = scroller.current
    if (el && zoom > 1) el.scrollLeft = startRatio * el.scrollWidth - 80
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 端を動かすたびには送らない
  }, [zoom, audio])

  useEffect(() => {
    let id = 0
    const tick = () => {
      if (playhead.current && video.current && duration) playhead.current.style.left = `${(video.current.currentTime / duration) * 100}%`
      id = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(id)
  }, [duration, video])

  const clamp = (edge: 'start' | 'end', sec: number) => {
    const v = Math.round(sec * 100) / 100
    return edge === 'start' ? Math.min(Math.max(0, v), end - MIN_LENGTH) : Math.max(Math.min(duration, v), start + MIN_LENGTH)
  }
  const secAt = (clientX: number) => {
    const box = area.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * duration
  }
  const grab = (edge: 'start' | 'end') => (ev: ReactPointerEvent<HTMLButtonElement>) => {
    ev.preventDefault()
    ev.stopPropagation()
    ev.currentTarget.focus()
    ev.currentTarget.setPointerCapture(ev.pointerId)
    setDraft({ edge, sec: edge === 'start' ? start : end })
  }
  const handle = (edge: 'start' | 'end', sec: number, label: string) => (
    <button
      type="button"
      className={`kr-edge kr-edge-${edge}`}
      style={{ left: `${(sec / duration) * 100}%` }}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={sec}
      title={`${label}（ドラッグ、または矢印キー）`}
      onPointerDown={grab(edge)}
      onPointerMove={(ev) => { if (draft?.edge === edge) setDraft({ edge, sec: clamp(edge, secAt(ev.clientX)) }) }}
      onPointerUp={() => {
        if (draft?.edge !== edge) return
        if (draft.sec !== (edge === 'start' ? start : end)) onChange({ [edge]: draft.sec })
        setDraft(null)
      }}
      onPointerCancel={() => setDraft(null)}
      onKeyDown={(ev: KeyboardEvent) => {
        const dir = { ArrowLeft: -1, ArrowRight: 1 }[ev.key]
        if (!dir) return
        ev.preventDefault()
        onChange({ [edge]: clamp(edge, sec + dir * (ev.shiftKey ? 0.5 : 0.05)) })
      }}
    />
  )

  if (failed) return <p className="kr-hint">波形を作れない（音声を読めない）。</p>
  if (!audio) return <p className="kr-hint">波形を作っています…</p>
  const pct = (sec: number) => `${Math.min(100, Math.max(0, (sec / duration) * 100))}%`
  return (
    <div className="kr-wave">
      <div className="kr-row">
        <span>波形：緑の端をドラッグして切り取る（押すとその位置へ移る。赤い線は札が出る所）</span>
        <span className="kr-grow" />
        拡大
        {ZOOMS.map((z) => <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z}×</button>)}
      </div>
      <div className="kr-wave-scroll" ref={scroller}>
        <div className="kr-wave-area" ref={area} style={{ width: `${zoom * 100}%`, height: HEIGHT }} onPointerDown={(ev) => onSeek(secAt(ev.clientX))}>
          <canvas ref={canvas} />
          <i className="kr-wave-off" style={{ left: 0, width: pct(s) }} />
          <i className="kr-wave-off" style={{ left: pct(e), right: 0 }} />
          {at >= 0 && at <= duration && <i className="kr-wave-at" style={{ left: pct(at) }} />}
          <i className="kr-wave-now" ref={playhead} />
          {s >= 0 && s <= duration && handle('start', s, '開始')}
          {e >= 0 && e <= duration + 0.05 && handle('end', Math.min(e, duration), '終わり')}
        </div>
      </div>
      {draft && <span className="kr-hint">長さ {(e - s).toFixed(2)} 秒</span>}
    </div>
  )
}
