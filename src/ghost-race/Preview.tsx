import { useEffect, useMemo, useRef, useState } from 'react'
import type { PartRound } from './api'
import { partsGlobal } from './api'

// 入力中のラウンドのゴースト対決をその場で描く（ダイジェストの枠は仮の黒）。場面の頭へ飛ぶボタン付き。
export function Preview({ round }: { round: PartRound }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const part = partsGlobal.Parts?.['ghost-race']
  const plan = useMemo(() => (part ? part.plan(round) : null), [part, round])
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx && part) part.draw(ctx, t, round, Math.round(t * 30))
  }, [part, round, t])

  useEffect(() => {
    if (!playing || !plan) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      setT((v) => {
        const next = v + (now - last) / 1000
        if (next >= plan.end) { setPlaying(false); return plan.end }
        return next
      })
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, plan])

  if (!plan) return null
  const jumps: [string, number][] = [['お題', 0], ['予想', plan.tGuess], ['もねち算', plan.tPredict], ['対決', plan.tRace], ['判定', plan.end - 8]]
  return (
    <div className="gr-preview">
      <canvas ref={canvas} width={1920} height={1080} />
      <div className="gr-preview-bar">
        <button onClick={() => { if (t >= plan.end) setT(0); setPlaying((p) => !p) }}>{playing ? '⏸' : '▶'}</button>
        <input type="range" min={0} max={plan.end} step={1 / 30} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)) }} />
        <span className="mono">{t.toFixed(1)} / {plan.end.toFixed(1)} 秒</span>
      </div>
      <div className="gr-preview-jumps">
        {jumps.map(([label, at]) => <button key={label} onClick={() => { setPlaying(false); setT(Math.max(0, at)) }}>{label}</button>)}
      </div>
    </div>
  )
}
