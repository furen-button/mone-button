import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import type { VoiceClip } from '../../voiceData'
import type { SerifTiming } from '../../../scripts/create-video/serif-chunks.js'
import { splitSerifChunks, validateSerifTiming } from '../../../scripts/create-video/serif-chunks.js'
import { speechRegions, TIMING_DEFAULTS } from '../../../scripts/create-video/serif-align.js'
import {
  assignmentFromCues, cueGroups, defaultAssignment, isAssignmentOrdered, joinGroups, moveGroupEdge,
  splitGroup, timingFromAssignment,
} from '../../../scripts/create-video/serif-timing-edit.js'
import { buildWaveformPeaks } from '../../lib/waveform'
import { withVideoCacheBust } from '../../lib/videoPath'

type Props = {
  clip: VoiceClip
  serif: string
  timing?: SerifTiming
  dirty: boolean
  hasVideo?: boolean
  disabled: boolean
  onChange: (timing: SerifTiming | null | undefined) => void
}

const COLORS = ['#9667c9', '#4687b0', '#b86d83', '#648d54', '#b57c37']
const plainText = (text: string) => text.replace(/\{([^{}|]+)(?:\|[\da-fA-F]{6})?\}/gu, '$1')

export function SerifTimingEditor(props: Props) {
  const chunks = splitSerifChunks(props.serif)
  const message = chunks.length < 2 ? 'かたまりが 1 つなので使いません'
    : props.hasVideo === false
      ? '動画が未ダウンロードです。npm run download で取得してから開き直してください。'
      : null
  if (message) {
    return (
      <section className="clip-trim serif-timing" data-ready="true">
        <h3 className="clip-trim-title">⏱ セリフのタイミング</h3>
        <p>{message}</p>
      </section>
    )
  }
  return <TimingControls {...props} />
}

function TimingControls({ clip, serif, timing, dirty, disabled, onChange }: Omit<Props, 'hasVideo'>) {
  const [url] = useState(() => withVideoCacheBust(clip.videoPath, Date.now()))
  const [audio, setAudio] = useState<AudioBuffer | null>(null)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [time, setTime] = useState(0)
  const [selectedRegion, setSelectedRegion] = useState<number | null>(null)
  const [assignmentEdit, setAssignmentEdit] = useState<{
    serif: string
    regions: number[][]
  } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  // タブで隠される（display: none で幅が 0 になる）と、見えない所で鳴り続けないよう止める。
  useEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    const observer = new ResizeObserver(() => {
      if (video.clientWidth === 0) {
        video.pause()
      }
    })
    observer.observe(video)
    return () => observer.disconnect()
  }, [])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ group: number; edge: 'start' | 'end'; timing: SerifTiming } | null>(null)
  const duration = audio?.duration ?? clip.trimming.duration
  const chunks = splitSerifChunks(serif)
  const valid = !!timing && validateSerifTiming(serif, timing, duration)
  const groups = useMemo(() => valid && timing ? cueGroups(timing.cues) : [], [timing, valid])
  const regions = useMemo(() => {
    if (!audio) {
      return []
    }
    const samples = new Float32Array(audio.length)
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) {
        samples[i] += data[i] / audio.numberOfChannels
      }
    }
    return speechRegions(samples, audio.sampleRate)
  }, [audio])
  const assignment = assignmentEdit?.serif === serif ? assignmentEdit.regions
    : valid && timing ? assignmentFromCues(timing.cues, regions) : defaultAssignment(serif, regions)
  const active = groups.find((group, index) =>
    time >= (index === 0 && group.start < 0.1 ? 0 : group.start) && time < group.end,
  )

  useEffect(() => {
    const controller = new AbortController()
    const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext }
    const AudioContextClass = window.AudioContext ?? audioWindow.webkitAudioContext
    let context: AudioContext | undefined
    async function load() {
      try {
        if (!AudioContextClass) {
          throw new Error('AudioContext が使えません')
        }
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) {
          const message = response.status === 404
            ? '動画が未ダウンロードです。npm run download で取得してください。'
            : `動画の読み込みに失敗しました (${response.status})`
          throw new Error(message)
        }
        const bytes = await response.arrayBuffer()
        if (controller.signal.aborted) {
          return
        }
        context = new AudioContextClass()
        const decoded = await context.decodeAudioData(bytes)
        if (!controller.signal.aborted) {
          setAudio(decoded)
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setLoadError(cause instanceof Error ? cause.message : String(cause))
        }
      } finally {
        if (context && context.state !== 'closed') {
          await context.close()
        }
      }
    }
    void load()
    return () => {
      controller.abort()
    }
  }, [url])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!audio || !canvas) {
      return
    }
    const draw = () => {
      const width = Math.max(1, Math.round(canvas.getBoundingClientRect().width))
      canvas.width = width
      canvas.height = 90
      const context = canvas.getContext('2d')
      if (!context) {
        return
      }
      const peaks = buildWaveformPeaks(audio, width)
      context.clearRect(0, 0, width, 90)
      context.strokeStyle = '#6a54b8'
      context.beginPath()
      for (let x = 0; x < width; x++) {
        context.moveTo(x + 0.5, 45 + peaks.mins[x] / peaks.peak * 40)
        context.lineTo(x + 0.5, 45 + peaks.maxes[x] / peaks.peak * 40)
      }
      context.stroke()
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    draw()
    return () => observer.disconnect()
  }, [audio])

  // timeupdate の間も、動画と帯の再生位置・字幕を同じ時刻で更新する。
  useEffect(() => {
    let frame = 0
    const update = () => {
      if (videoRef.current) {
        setTime(videoRef.current.currentTime)
      }
      frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [])

  const position = (start: number, end: number): CSSProperties => ({
    left: `${start / duration * 100}%`,
    width: `${Math.max(0, Math.min(duration, end) - start) / duration * 100}%`,
  })
  const seek = (at: number, play = false) => {
    const video = videoRef.current
    if (video) {
      video.currentTime = Math.max(0, Math.min(duration, at))
      setTime(video.currentTime)
      if (play) {
        void video.play().catch((cause: Error) => setError(cause.message))
      }
    }
  }
  const pointerTime = (event: PointerEvent) => {
    const rect = timelineRef.current!.getBoundingClientRect()
    return (event.clientX - rect.left) / rect.width * duration
  }
  const move = (group: number, edge: 'start' | 'end', at: number, original = timing) => {
    if (original && Number.isFinite(at)) {
      const cues = moveGroupEdge(original.cues, group, edge, at, duration)
      if (cues.every((cue, index) =>
        cue.start === timing?.cues[index]?.start && cue.end === timing?.cues[index]?.end,
      )) {
        return cues[cueGroups(original.cues)[group].indices[0]][edge]
      }
      onChange({ source: 'manual', cues })
      setAssignmentEdit(null)
      return cues[cueGroups(original.cues)[group].indices[0]][edge]
    }
    return undefined
  }
  const rebuild = (useDefault = false) => {
    try {
      onChange(timingFromAssignment({
        serif, regions, duration,
        assignment: useDefault ? defaultAssignment(serif, regions) : assignment,
        options: !useDefault && valid ? { hints: timing?.cues } : {},
      }))
      setError('')
      setAssignmentEdit(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  // 選んだ区間をこの番号にしたときに、対応の並びが保てるか（作り直しと同じ規則で確かめる）。
  const canAssign = (indices: number[]) => {
    if (selectedRegion === null || !indices.length) {
      return true
    }
    const next = assignment.map((value, index) => index === selectedRegion ? indices : value)
    return isAssignmentOrdered(next, chunks.length)
  }
  const choose = (indices: number[]) => {
    if (selectedRegion !== null && canAssign(indices)) {
      setAssignmentEdit({
        serif,
        regions: assignment.map((value, index) => index === selectedRegion ? indices : value),
      })
    }
  }
  const stateLabel = !timing ? '未設定' : !valid ? '古い（serif のかたまり・時刻が変わった）'
    : timing.source === 'auto' ? `自動推定（${timing.method ?? '不明'}・${Math.round((timing.confidence ?? 0) * 100)}%）` : '手直し済み'

  return (
    <section
      className="clip-trim serif-timing"
      aria-label="セリフのタイミング"
      data-ready={audio || loadError ? 'true' : 'false'}
    >
      <div className="clip-trim-header">
        <h3 className="clip-trim-title">⏱ セリフのタイミング</h3>
        <span className="clip-trim-range">{stateLabel}{dirty ? ' ／ 未保存の変更あり' : ''}</span>
      </div>
      {loadError ? <p className="clip-trim-status is-error" role="alert">{loadError}</p> : null}
      {!audio && !loadError ? <p className="clip-trim-status">波形を読み込み中…</p> : null}
      {!loadError ? (
        <>
          <div className="serif-timing-video">
            <video
              ref={videoRef}
              src={url}
              controls
              preload="metadata"
              onError={() => setLoadError('動画を再生できません。public/videos の mp4 を確認してください。')}
            />
            <div className="serif-timing-subtitle" aria-live="off">
              {active?.indices.map((index) => plainText(chunks[index])).join('\n')}
            </div>
          </div>
          <p className="clip-trim-range">
            {time.toFixed(2)} / {duration.toFixed(2)} 秒 · 帯の左右の端をドラッグして調整
          </p>
          <div
            className="serif-timing-timeline"
            ref={timelineRef}
            onPointerDown={(event) => {
              if (!drag.current) {
                seek(pointerTime(event))
              }
            }}
            onPointerMove={(event) => {
              if (drag.current && !disabled) {
                const { group, edge, timing: original } = drag.current
                move(group, edge, pointerTime(event), original)
              }
            }}
            onPointerUp={() => { drag.current = null }}
            onPointerCancel={() => { drag.current = null }}
          >
            <div className="serif-timing-bands" aria-label="表示の帯">
              {groups.map((group, index) => (
                <div
                  key={index}
                  className="serif-timing-band"
                  style={{
                    ...position(group.start, group.end),
                    background: COLORS[group.indices[0] % COLORS.length],
                  }}
                >
                  <span>
                    {group.indices.map((i) => i + 1).join('+')} {plainText(chunks[group.indices[0]])}
                  </span>
                  {(['start', 'end'] as const).map((edge) => (
                    <button
                      key={edge}
                      type="button"
                      className={`serif-timing-edge is-${edge}`}
                      aria-label={`表示${index + 1}の${edge === 'start' ? '開始' : '終わり'}をドラッグ`}
                      disabled={disabled || !audio}
                      onPointerDown={(event) => {
                        event.stopPropagation()
                        event.preventDefault()
                        if (timing) {
                          drag.current = { group: index, edge, timing }
                          event.currentTarget.setPointerCapture(event.pointerId)
                        }
                      }}
                    />
                  ))}
                </div>
              ))}
            </div>
            <div className="serif-timing-regions" aria-label="発話区間">
              {regions.map((region, index) => {
                const assigned = assignment[index]
                const label = assigned.map((i) => i + 1).join('+')
                return (
                  <button
                    key={index}
                    type="button"
                    className={index === selectedRegion ? 'is-selected' : ''}
                    disabled={disabled}
                    title={`発話${index + 1} ${region.start.toFixed(2)}–${region.end.toFixed(2)}秒: ${label || '台本外'}`}
                    aria-label={`発話${index + 1}の対応を選ぶ`}
                    style={{
                      ...position(region.start, region.end),
                      background: assigned.length ? COLORS[assigned[0] % COLORS.length] : '#8b8990',
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => setSelectedRegion(index)}
                  >
                    {label || '外'}
                  </button>
                )
              })}
            </div>
            <canvas ref={canvasRef} className="serif-timing-waveform" aria-label="音声の波形" />
            <div className="serif-timing-playhead" style={{ left: `${time / duration * 100}%` }} />
          </div>
          {selectedRegion !== null && regions[selectedRegion] ? (
            <fieldset className="serif-timing-assignment" disabled={disabled}>
              <legend>発話 {selectedRegion + 1} の対応（連続した番号を選択）</legend>
              <button className="clip-trim-secondary" type="button" onClick={() => choose([])}>台本外</button>
              {chunks.map((chunk, index) => {
                const selected = assignment[selectedRegion].includes(index)
                const next = selected
                  ? assignment[selectedRegion].filter((i) => i !== index)
                  : [...assignment[selectedRegion], index].sort((a, b) => a - b)
                return (
                  <label key={index}>
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={!canAssign(next)}
                      onChange={() => choose(next)}
                    />
                    {index + 1}. {plainText(chunk)}
                  </label>
                )
              })}
              <button className="clip-trim-secondary" type="button" onClick={() => setSelectedRegion(null)}>対応欄を閉じる</button>
            </fieldset>
          ) : null}
          <div className="clip-trim-controls">
            {!valid ? (
              <button className="clip-trim-secondary"
                type="button"
                disabled={disabled || !audio || !regions.length}
                onClick={() => rebuild(true)}
              >
                発話区間から作る
              </button>
            ) : null}
            <button className="clip-trim-secondary"
              type="button"
              disabled={disabled || !audio || !regions.length}
              onClick={() => rebuild()}
            >
              対応から作り直す{assignmentEdit ? '（対応の変更あり）' : ''}
            </button>
            <button className="clip-trim-secondary"
              type="button"
              disabled={disabled || (!dirty && !assignmentEdit)}
              onClick={() => {
                onChange(undefined)
                setAssignmentEdit(null)
                setError('')
              }}
            >
              元に戻す
            </button>
          </div>
          {audio && !regions.length ? (
            <p>発話区間が見つかりません。保存済みの時刻は数値欄で調整できます。</p>
          ) : null}
          <div className="serif-timing-rows">
            {groups.map((group, index) => (
              <div className="serif-timing-row" key={group.indices.join(':')}>
                <span>
                  {group.indices.map((i) => i + 1).join('+')}.
                  {' '}{group.indices.map((i) => plainText(chunks[i])).join('\n')}
                </span>
                {(['start', 'end'] as const).map((edge) => (
                  <TimingNumberInput
                    key={edge}
                    value={group[edge]}
                    edge={edge}
                    groupIndex={index}
                    duration={duration}
                    disabled={disabled}
                    onCommit={(value) => move(index, edge, value)}
                  />
                ))}
                <button className="clip-trim-secondary"
                  type="button"
                  aria-label={`表示${index + 1}から再生`}
                  onClick={() => seek(group.start, true)}
                >
                  ▶
                </button>
                <div className="serif-timing-group-actions">
                  {group.end - group.start < TIMING_DEFAULTS.minShowSec - 1e-9 ? (
                    <span className="clip-trim-status is-error">0.7 秒未満</span>
                  ) : null}
                  {index > 0 ? (
                    <button className="clip-trim-secondary"
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        if (timing) {
                          onChange({ source: 'manual', cues: joinGroups(timing.cues, index) })
                          setAssignmentEdit(null)
                          setError('')
                        }
                      }}
                    >
                      ↑ 前と一緒に出す
                    </button>
                  ) : null}
                  {group.indices.slice(0, -1).map((boundary) => (
                    <button className="clip-trim-secondary"
                      type="button"
                      key={boundary}
                      disabled={disabled}
                      onClick={() => {
                        if (!timing) {
                          return
                        }
                        const cues = splitGroup(timing.cues, index, boundary, { serif, regions })
                        if (cues === timing.cues) {
                          setError('分けられません。分けた後の表示はそれぞれ0.1秒以上必要です。')
                          return
                        }
                        onChange({ source: 'manual', cues })
                        setAssignmentEdit(null)
                        setError('')
                      }}
                    >
                      分ける（{boundary + 1}｜{boundary + 2}）
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
      {error ? <p className="clip-trim-status is-error" role="alert">{error}</p> : null}
    </section>
  )
}

// 入力中の文字列を保持し、Enter・blur のときだけ共有関数で時刻を確定する。
function TimingNumberInput({ value, edge, groupIndex, duration, disabled, onCommit }: {
  value: number
  edge: 'start' | 'end'
  groupIndex: number
  duration: number
  disabled: boolean
  onCommit: (value: number) => number | undefined
}) {
  const [savedValue, setSavedValue] = useState(value)
  const [draft, setDraft] = useState(value.toFixed(2))
  // ドラッグや作り直しによる外部の変更も入力欄へ反映する。
  if (savedValue !== value) {
    setSavedValue(value)
    setDraft(value.toFixed(2))
  }
  const commit = () => {
    const number = draft.trim() ? Number(draft) : NaN
    const result = Number.isFinite(number) ? onCommit(number) : undefined
    setDraft((result ?? value).toFixed(2))
  }
  return (
    <label>
      {edge === 'start' ? '開始' : '終わり'}
      <input
        type="number"
        step="0.01"
        min="0"
        max={duration}
        aria-label={`表示${groupIndex + 1}の${edge === 'start' ? '開始' : '終わり'}秒`}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setDraft(value.toFixed(2))
          }
        }}
      />
    </label>
  )
}
