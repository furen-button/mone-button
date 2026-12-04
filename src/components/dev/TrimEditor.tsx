import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import type { VoiceClip, VoiceData } from '../../voiceData'
import { excerptClipData, extendClipData, trimClipData } from '../../lib/devDataEditor'
import { withVideoCacheBust } from '../../lib/videoPath'
import { buildWaveformPeaks } from '../../lib/waveform'
import type { WaveformPeaks } from '../../lib/waveform'

type TrimEditorProps = {
  clip: VoiceClip
  // public/videos に mp4 があるか。false なら読み込まずに未ダウンロードの案内を出す。undefined は未確認。
  hasVideo?: boolean
  onSaved: (fileBaseName: string, updated: VoiceData, options?: { cacheBustVideo?: boolean }) => void
}

type LoadStatus = 'loading' | 'ready' | 'error'
type TrimStatus = 'idle' | 'trimming' | 'trimmed' | 'excerpting' | 'excerpted' | 'extending' | 'extended' | 'error'
type DragHandle = 'start' | 'end'

type AudioWindow = Window & typeof globalThis & {
  webkitAudioContext?: typeof AudioContext
}

const MIN_SELECTION_SECONDS = 0.3
const NUDGE_SECONDS = 0.05
const FINE_NUDGE_SECONDS = 0.01
// 末尾の無音判定。最も大きい窓から -30dB を下回ったら無音とみなす（BGM や環境音が乗るクリップ向けに相対にする）。
const TAIL_RELATIVE_DB = -30
const TAIL_FLOOR_DB = -50
const WAVEFORM_HEIGHT = 128
// 範囲を広げるボタン 1 回分。手元の mp4 には切った範囲しか無いので、押すたびに YouTube から取り直す。
const EXTEND_SECONDS = 20
const EDGE_EPSILON_SECONDS = 0.01
// シーク帯の矢印キー 1 回分（Shift で 1 秒）。
const SEEK_STEP_SECONDS = 0.1
const SEEK_FAST_STEP_SECONDS = 1

export function TrimEditor({ clip, hasVideo, onSaved }: TrimEditorProps) {
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null)
  const [loadStatus, setLoadStatus] = useState<LoadStatus>('loading')
  const [loadError, setLoadError] = useState('')
  const [trimStatus, setTrimStatus] = useState<TrimStatus>('idle')
  const [trimError, setTrimError] = useState('')
  const [excerptBaseName, setExcerptBaseName] = useState('')
  const [extendedMessage, setExtendedMessage] = useState('')
  const [audioReloadKey, setAudioReloadKey] = useState(() => Date.now())
  const [canvasWidth, setCanvasWidth] = useState(1)
  const [keepStart, setKeepStart] = useState(0)
  const [keepEnd, setKeepEnd] = useState(Math.max(clip.trimming.duration, MIN_SELECTION_SECONDS))
  const [draggingHandle, setDraggingHandle] = useState<DragHandle | null>(null)
  const [playheadTime, setPlayheadTime] = useState<number | null>(null)
  // 止めているときの再生位置。一時停止した所・シーク帯で選んだ所・再生が終わった所を残す。
  const [cursorTime, setCursorTime] = useState(0)
  const [statusClip, setStatusClip] = useState(clip.fileBaseName)

  // 切り直し・拡張の後も mp4 が変わって波形を読み直すので、結果の表示はクリップが替わったときだけ消す。
  if (statusClip !== clip.fileBaseName) {
    setStatusClip(clip.fileBaseName)
    setTrimStatus('idle')
    setTrimError('')
  }

  const waveformWrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<AudioBufferSourceNode | null>(null)
  const rafRef = useRef<number | null>(null)
  const playbackRef = useRef<{ startedAt: number, start: number, end: number } | null>(null)
  const keepStartRef = useRef(keepStart)
  const keepEndRef = useRef(keepEnd)
  const durationRef = useRef(keepEnd)
  const dragHandleRef = useRef<DragHandle | null>(null)
  const seekRef = useRef<HTMLDivElement | null>(null)
  // シーク帯をドラッグしている間は止め、離したときに再生中だったら続きから流す。
  const seekDragRef = useRef<{ wasPlaying: boolean } | null>(null)

  const duration = audioBuffer?.duration ?? Math.max(clip.trimming.duration, MIN_SELECTION_SECONDS)
  const selectionDuration = Math.max(0, keepEnd - keepStart)
  const tailCut = Math.max(0, duration - keepEnd)
  const startPercent = duration > 0 ? clamp(keepStart / duration * 100, 0, 100) : 0
  const endPercent = duration > 0 ? clamp(keepEnd / duration * 100, 0, 100) : 100
  const hasMeaningfulTrim = keepStart >= 0.01 || duration - keepEnd >= 0.01
  const isPlaying = playheadTime !== null
  const shownTime = clamp(playheadTime ?? cursorTime, 0, duration)
  const isBusy = trimStatus === 'trimming' || trimStatus === 'excerpting' || trimStatus === 'extending'
  const canTrim = loadStatus === 'ready'
    && !isBusy
    && selectionDuration >= MIN_SELECTION_SECONDS
    && hasMeaningfulTrim
  // 配信の先頭・末尾まで来ていたら、それ以上は広げられない。
  const sourceDuration = clip.videoFile.metadata.duration
  const canExtendStart = loadStatus === 'ready' && !isBusy && clip.trimming.startTime >= EDGE_EPSILON_SECONDS
  const canExtendEnd = loadStatus === 'ready'
    && !isBusy
    && !(sourceDuration > 0 && clip.trimming.endTime >= sourceDuration - EDGE_EPSILON_SECONDS)

  useEffect(() => {
    keepStartRef.current = keepStart
  }, [keepStart])

  useEffect(() => {
    keepEndRef.current = keepEnd
  }, [keepEnd])

  useEffect(() => {
    durationRef.current = duration
  }, [duration])

  const getAudioContext = useCallback(() => {
    if (!audioContextRef.current) {
      const audioWindow = window as AudioWindow
      const AudioContextClass = window.AudioContext ?? audioWindow.webkitAudioContext
      if (!AudioContextClass) {
        throw new Error('AudioContext が使えません')
      }
      audioContextRef.current = new AudioContextClass()
    }
    return audioContextRef.current
  }, [])

  const stopPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    if (sourceRef.current) {
      try {
        sourceRef.current.stop()
      } catch {
        // すでに終了済みの場合は何もしない。
      }
      sourceRef.current.disconnect()
      sourceRef.current = null
    }

    playbackRef.current = null
    setPlayheadTime(null)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    async function loadAudio() {
      stopPlayback()
      setAudioBuffer(null)
      setLoadStatus('loading')
      setLoadError('')

      const missingMessage = `動画が未ダウンロードです（public/videos/${clip.fileBaseName}.mp4 がありません）。npm run download で取得してから開き直してください。`
      if (hasVideo === false) {
        setLoadStatus('error')
        setLoadError(missingMessage)
        return
      }

      try {
        const response = await fetch(withVideoCacheBust(clip.videoPath, audioReloadKey), {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (response.status === 404) {
          throw new Error(missingMessage)
        }
        if (!response.ok) {
          throw new Error(`動画の読み込みに失敗しました (${response.status})`)
        }

        const arrayBuffer = await response.arrayBuffer()
        const decoded = await getAudioContext().decodeAudioData(arrayBuffer.slice(0))
        if (cancelled) {
          return
        }

        setAudioBuffer(decoded)
        setKeepStart(0)
        setKeepEnd(decoded.duration)
        setCursorTime(0)
        setLoadStatus('ready')
      } catch (error) {
        if (controller.signal.aborted) {
          return
        }
        setLoadStatus('error')
        setLoadError(error instanceof Error ? error.message : String(error))
      }
    }

    void loadAudio()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [audioReloadKey, clip.fileBaseName, clip.videoPath, getAudioContext, hasVideo, stopPlayback])

  useEffect(() => {
    const element = waveformWrapRef.current
    if (!element) {
      return
    }

    const updateWidth = () => {
      setCanvasWidth(Math.max(1, Math.round(element.clientWidth)))
    }

    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      stopPlayback()
      void audioContextRef.current?.close()
      audioContextRef.current = null
    }
  }, [stopPlayback])

  const waveform = useMemo(() => {
    if (!audioBuffer || canvasWidth <= 0) {
      return null
    }
    return buildWaveformPeaks(audioBuffer, canvasWidth)
  }, [audioBuffer, canvasWidth])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !waveform) {
      return
    }

    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(waveform.width * dpr))
    canvas.height = Math.round(WAVEFORM_HEIGHT * dpr)
    canvas.style.height = `${WAVEFORM_HEIGHT}px`

    const context = canvas.getContext('2d')
    if (!context) {
      return
    }

    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawWaveform({
      context,
      waveform,
      duration,
      keepStart,
      keepEnd,
      playheadTime: playheadTime ?? cursorTime,
    })
  }, [cursorTime, duration, keepEnd, keepStart, playheadTime, waveform])

  const timeFromClientX = useCallback((clientX: number) => {
    const element = waveformWrapRef.current
    const currentDuration = durationRef.current
    if (!element || currentDuration <= 0) {
      return 0
    }

    const rect = element.getBoundingClientRect()
    const ratio = clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1)
    return ratio * currentDuration
  }, [])

  const setHandleTime = useCallback((handle: DragHandle, time: number) => {
    const currentStart = keepStartRef.current
    const currentEnd = keepEndRef.current
    const currentDuration = durationRef.current

    // 連打で古い値を読まないよう、state の反映を待たずに ref も更新する。
    if (handle === 'start') {
      const next = clamp(time, 0, Math.max(0, currentEnd - MIN_SELECTION_SECONDS))
      keepStartRef.current = next
      setKeepStart(next)
      return
    }

    const next = clamp(time, Math.min(currentDuration, currentStart + MIN_SELECTION_SECONDS), currentDuration)
    keepEndRef.current = next
    setKeepEnd(next)
  }, [])

  const beginDrag = useCallback((handle: DragHandle, event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    dragHandleRef.current = handle
    setDraggingHandle(handle)
    setHandleTime(handle, timeFromClientX(event.clientX))
  }, [setHandleTime, timeFromClientX])

  const handleWaveformPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (loadStatus !== 'ready') {
      return
    }

    const time = timeFromClientX(event.clientX)
    const handle = Math.abs(time - keepStartRef.current) <= Math.abs(time - keepEndRef.current)
      ? 'start'
      : 'end'
    beginDrag(handle, event)
  }, [beginDrag, loadStatus, timeFromClientX])

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const handle = dragHandleRef.current
      if (!handle) {
        return
      }
      event.preventDefault()
      setHandleTime(handle, timeFromClientX(event.clientX))
    }

    const handlePointerUp = () => {
      dragHandleRef.current = null
      setDraggingHandle(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [setHandleTime, timeFromClientX])

  const nudgeHandle = useCallback((handle: DragHandle, direction: -1 | 1, event: ReactMouseEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? FINE_NUDGE_SECONDS : NUDGE_SECONDS
    const baseTime = handle === 'start' ? keepStartRef.current : keepEndRef.current
    setHandleTime(handle, baseTime + direction * step)
  }, [setHandleTime])

  const applyTailSuggestion = useCallback(() => {
    if (!audioBuffer) {
      return
    }

    const suggestedEnd = findTailSuggestion(audioBuffer)
    setHandleTime('end', suggestedEnd)
  }, [audioBuffer, setHandleTime])

  const startPlayback = useCallback(async (start: number, end: number) => {
    if (!audioBuffer || end <= start) {
      return
    }

    const context = getAudioContext()
    await context.resume()
    stopPlayback()

    const source = context.createBufferSource()
    source.buffer = audioBuffer
    source.connect(context.destination)
    sourceRef.current = source

    const playback = { startedAt: context.currentTime, start, end }
    playbackRef.current = playback
    setPlayheadTime(start)

    const tick = () => {
      if (playbackRef.current !== playback) {
        return
      }

      const current = playback.start + (context.currentTime - playback.startedAt)
      if (current < playback.end) {
        setPlayheadTime(current)
        rafRef.current = window.requestAnimationFrame(tick)
        return
      }

      setPlayheadTime(null)
      setCursorTime(playback.end)
      rafRef.current = null
      playbackRef.current = null
    }

    source.onended = () => {
      if (sourceRef.current === source) {
        sourceRef.current = null
        playbackRef.current = null
        setPlayheadTime(null)
        setCursorTime(playback.end)
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current)
          rafRef.current = null
        }
      }
    }

    source.start(0, start, Math.max(0.01, end - start))
    rafRef.current = window.requestAnimationFrame(tick)
  }, [audioBuffer, getAudioContext, stopPlayback])

  // 再生中なら今の位置（秒）、止まっていれば null。
  const currentPlaybackTime = useCallback(() => {
    const playback = playbackRef.current
    const context = audioContextRef.current
    if (!playback || !context) {
      return null
    }
    return clamp(playback.start + (context.currentTime - playback.startedAt), playback.start, playback.end)
  }, [])

  const pausePlayback = useCallback(() => {
    const current = currentPlaybackTime()
    stopPlayback()
    if (current !== null) {
      setCursorTime(current)
    }
  }, [currentPlaybackTime, stopPlayback])

  // タブで隠される（display: none で幅が 0 になる）と、見えない所で鳴り続けないよう一時停止する。
  useEffect(() => {
    const element = waveformWrapRef.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === 0) {
        pausePlayback()
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [pausePlayback])

  // 再生位置から残す範囲の終わりまで流す。再生位置が残す範囲の外（終わりまで流し終えた所も含む）なら、残す範囲の頭から。
  const playFrom = useCallback((time: number) => {
    const from = time >= keepStartRef.current && time < keepEndRef.current - EDGE_EPSILON_SECONDS
      ? time
      : keepStartRef.current
    setCursorTime(from)
    void startPlayback(from, keepEndRef.current)
  }, [startPlayback])

  const togglePlayback = useCallback(() => {
    if (playbackRef.current) {
      pausePlayback()
      return
    }
    playFrom(cursorTime)
  }, [cursorTime, pausePlayback, playFrom])

  const seekTimeFromClientX = useCallback((clientX: number) => {
    const element = seekRef.current
    const currentDuration = durationRef.current
    if (!element || currentDuration <= 0) {
      return 0
    }
    const rect = element.getBoundingClientRect()
    return clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1) * currentDuration
  }, [])

  const handleSeekPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (loadStatus !== 'ready') {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus()
    const wasPlaying = playbackRef.current !== null
    stopPlayback()
    seekDragRef.current = { wasPlaying }
    setCursorTime(seekTimeFromClientX(event.clientX))
  }, [loadStatus, seekTimeFromClientX, stopPlayback])

  const handleSeekPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (seekDragRef.current) {
      setCursorTime(seekTimeFromClientX(event.clientX))
    }
  }, [seekTimeFromClientX])

  const handleSeekPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = seekDragRef.current
    seekDragRef.current = null
    if (!drag) {
      return
    }
    const time = seekTimeFromClientX(event.clientX)
    setCursorTime(time)
    // 再生中にシークしたら、残す範囲の中ならそこから流し続ける（外なら止めたままにする）。
    if (drag.wasPlaying && time >= keepStartRef.current && time < keepEndRef.current - EDGE_EPSILON_SECONDS) {
      playFrom(time)
    }
  }, [playFrom, seekTimeFromClientX])

  const handleSeekKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (loadStatus !== 'ready') {
      return
    }
    const step = event.shiftKey ? SEEK_FAST_STEP_SECONDS : SEEK_STEP_SECONDS
    const keys: Record<string, number> = { ArrowLeft: -step, ArrowRight: step }
    if (event.key === ' ') {
      event.preventDefault()
      togglePlayback()
      return
    }
    if (!(event.key in keys)) {
      return
    }
    event.preventDefault()
    const wasPlaying = playbackRef.current !== null
    const base = currentPlaybackTime() ?? cursorTime
    const time = clamp(base + keys[event.key], 0, durationRef.current)
    stopPlayback()
    setCursorTime(time)
    if (wasPlaying && time >= keepStartRef.current && time < keepEndRef.current - EDGE_EPSILON_SECONDS) {
      playFrom(time)
    }
  }, [currentPlaybackTime, cursorTime, loadStatus, playFrom, stopPlayback, togglePlayback])

  const handleTrim = useCallback(async () => {
    setTrimStatus('trimming')
    setTrimError('')
    stopPlayback()

    try {
      const updated = await trimClipData(clip.fileBaseName, keepStart, keepEnd)
      onSaved(clip.fileBaseName, updated, { cacheBustVideo: true })
      setTrimStatus('trimmed')
      setAudioReloadKey(Date.now())
    } catch (error) {
      setTrimStatus('error')
      setTrimError(error instanceof Error ? error.message : String(error))
    }
  }, [clip.fileBaseName, keepEnd, keepStart, onSaved, stopPlayback])

  const handleExcerpt = useCallback(async () => {
    setTrimStatus('excerpting')
    setTrimError('')
    stopPlayback()

    try {
      const result = await excerptClipData(clip.fileBaseName, keepStart, keepEnd)
      setExcerptBaseName(result.fileBaseName)
      setTrimStatus('excerpted')
    } catch (error) {
      setTrimStatus('error')
      setTrimError(error instanceof Error ? error.message : String(error))
    }
  }, [clip.fileBaseName, keepEnd, keepStart, stopPlayback])

  const handleExtend = useCallback(async (side: DragHandle) => {
    setTrimStatus('extending')
    setTrimError('')
    stopPlayback()

    try {
      const result = await extendClipData(
        clip.fileBaseName,
        side === 'start' ? EXTEND_SECONDS : 0,
        side === 'end' ? EXTEND_SECONDS : 0,
      )
      onSaved(clip.fileBaseName, result.updated, { cacheBustVideo: true })
      setExtendedMessage(side === 'start'
        ? `前を ${formatSeconds(result.addedStart)} 秒広げました。`
        : `後ろを ${formatSeconds(result.addedEnd)} 秒広げました。`)
      setTrimStatus('extended')
      setAudioReloadKey(Date.now())
    } catch (error) {
      setTrimStatus('error')
      setTrimError(error instanceof Error ? error.message : String(error))
    }
  }, [clip.fileBaseName, onSaved, stopPlayback])

  return (
    <section className="clip-trim" aria-label="波形トリム">
      <div className="clip-trim-header">
        <div>
          <h3 className="clip-trim-title">波形トリム</h3>
          <p className="clip-trim-range">
            残す範囲 {formatSeconds(keepStart)}–{formatSeconds(keepEnd)} / {formatSeconds(duration)} 秒
          </p>
        </div>
        <p className="clip-trim-tail">末尾 −{formatSeconds(tailCut)} 秒</p>
      </div>

      <div
        className="clip-trim-seek"
        ref={seekRef}
        role="slider"
        tabIndex={loadStatus === 'ready' ? 0 : -1}
        aria-label="再生位置（押す・ドラッグで移動、← → で 0.1 秒、Shift で 1 秒、Space で再生・一時停止）"
        aria-valuemin={0}
        aria-valuemax={Number(duration.toFixed(2))}
        aria-valuenow={Number(shownTime.toFixed(2))}
        aria-valuetext={`${formatSeconds(shownTime)} 秒`}
        aria-disabled={loadStatus !== 'ready'}
        onPointerDown={handleSeekPointerDown}
        onPointerMove={handleSeekPointerMove}
        onPointerUp={handleSeekPointerUp}
        onPointerCancel={() => { seekDragRef.current = null }}
        onKeyDown={handleSeekKeyDown}
      >
        <div
          className="clip-trim-seek-range"
          style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }}
        />
        {loadStatus === 'ready' ? (
          <div className="clip-trim-seek-thumb" style={{ left: `${duration > 0 ? shownTime / duration * 100 : 0}%` }} />
        ) : null}
      </div>

      <div
        className={`clip-trim-waveform ${draggingHandle ? 'is-dragging' : ''}`}
        ref={waveformWrapRef}
        onPointerDown={handleWaveformPointerDown}
      >
        <canvas
          ref={canvasRef}
          className="clip-trim-canvas"
          aria-hidden="true"
        />
        {loadStatus === 'ready' ? (
          <>
            <button
              type="button"
              className={`clip-trim-handle clip-trim-handle-start ${draggingHandle === 'start' ? 'is-active' : ''}`}
              style={{ left: `${startPercent}%` }}
              aria-label="開始位置"
              onPointerDown={(event) => beginDrag('start', event)}
            />
            <button
              type="button"
              className={`clip-trim-handle clip-trim-handle-end ${draggingHandle === 'end' ? 'is-active' : ''}`}
              style={{ left: `${endPercent}%` }}
              aria-label="終了位置"
              onPointerDown={(event) => beginDrag('end', event)}
            />
          </>
        ) : null}
      </div>

      <div className="clip-trim-transport">
        <button
          type="button"
          className="clip-trim-secondary clip-trim-play"
          onClick={togglePlayback}
          disabled={loadStatus !== 'ready'}
          aria-pressed={isPlaying}
        >
          {isPlaying ? '⏸ 一時停止' : '⏵ 再生'}
        </button>
        <span className="clip-trim-range">
          再生位置 {formatSeconds(shownTime)} / {formatSeconds(duration)} 秒
        </span>
      </div>

      {loadStatus === 'loading' ? <p className="clip-trim-status">波形を読み込み中…</p> : null}
      {loadStatus === 'error' ? <p className="clip-trim-status is-error">⚠ {loadError}</p> : null}

      <div className="clip-trim-controls">
        <div className="clip-trim-nudge">
          <span className="clip-trim-control-label">先頭</span>
          <button type="button" onClick={(event) => nudgeHandle('start', -1, event)} disabled={loadStatus !== 'ready'}>
            −
          </button>
          <button type="button" onClick={(event) => nudgeHandle('start', 1, event)} disabled={loadStatus !== 'ready'}>
            ＋
          </button>
        </div>
        <div className="clip-trim-nudge">
          <span className="clip-trim-control-label">末尾</span>
          <button type="button" onClick={(event) => nudgeHandle('end', -1, event)} disabled={loadStatus !== 'ready'}>
            −
          </button>
          <button type="button" onClick={(event) => nudgeHandle('end', 1, event)} disabled={loadStatus !== 'ready'}>
            ＋
          </button>
        </div>
        <button
          type="button"
          className="clip-trim-secondary"
          onClick={applyTailSuggestion}
          disabled={loadStatus !== 'ready'}
        >
          末尾を無音手前へ
        </button>
        <button
          type="button"
          className="clip-trim-secondary"
          onClick={() => void handleExtend('start')}
          disabled={!canExtendStart}
          title={`先頭を ${EXTEND_SECONDS} 秒広げて YouTube から取り直します`}
        >
          前 +{EXTEND_SECONDS} 秒
        </button>
        <button
          type="button"
          className="clip-trim-secondary"
          onClick={() => void handleExtend('end')}
          disabled={!canExtendEnd}
          title={`末尾を ${EXTEND_SECONDS} 秒広げて YouTube から取り直します`}
        >
          後ろ +{EXTEND_SECONDS} 秒
        </button>
      </div>

      <div className="clip-trim-actions">
        <button
          type="button"
          className="clip-trim-secondary"
          onClick={() => void startPlayback(keepStart, keepEnd)}
          disabled={loadStatus !== 'ready'}
        >
          選択範囲を再生
        </button>
        <button
          type="button"
          className="clip-trim-secondary"
          onClick={() => void startPlayback(Math.max(keepStart, keepEnd - 1), keepEnd)}
          disabled={loadStatus !== 'ready'}
        >
          末尾 1 秒だけ再生
        </button>
        <button
          type="button"
          className="clip-trim-save"
          onClick={() => void handleTrim()}
          disabled={!canTrim}
        >
          {trimStatus === 'trimming' ? '切り直し中…' : 'この範囲で切る'}
        </button>
        <button
          type="button"
          className="clip-trim-save is-outline"
          onClick={() => void handleExcerpt()}
          disabled={!canTrim}
        >
          {trimStatus === 'excerpting' ? '切り出し中…' : 'この範囲を別クリップに切り出す'}
        </button>
      </div>

      {trimStatus === 'trimmed' ? <p className="clip-trim-status is-saved">切り直しました。</p> : null}
      {trimStatus === 'excerpted' ? <p className="clip-trim-status is-saved">切り出しました: {excerptBaseName}.json</p> : null}
      {trimStatus === 'extending' ? <p className="clip-trim-status">YouTube から取り直し中…（数十秒かかります）</p> : null}
      {trimStatus === 'extended' ? <p className="clip-trim-status is-saved">{extendedMessage}</p> : null}
      {trimStatus === 'error' ? <p className="clip-trim-status is-error">⚠ {trimError}</p> : null}
    </section>
  )
}

function drawWaveform({
  context,
  waveform,
  duration,
  keepStart,
  keepEnd,
  playheadTime,
}: {
  context: CanvasRenderingContext2D
  waveform: WaveformPeaks
  duration: number
  keepStart: number
  keepEnd: number
  playheadTime: number | null
}) {
  const width = waveform.width
  const height = WAVEFORM_HEIGHT
  const middle = height / 2

  context.clearRect(0, 0, width, height)
  context.fillStyle = '#fff7ed'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#ead8c4'
  context.lineWidth = 1
  context.beginPath()
  context.moveTo(0, middle)
  context.lineTo(width, middle)
  context.stroke()

  context.strokeStyle = '#6a54b8'
  context.lineWidth = 1
  context.beginPath()
  for (let x = 0; x < width; x += 1) {
    const min = waveform.mins[x]
    const max = waveform.maxes[x]
    const y1 = middle + min / waveform.peak * (height * 0.45)
    const y2 = middle + max / waveform.peak * (height * 0.45)
    context.moveTo(x + 0.5, y1)
    context.lineTo(x + 0.5, y2)
  }
  context.stroke()

  const startX = duration > 0 ? keepStart / duration * width : 0
  const endX = duration > 0 ? keepEnd / duration * width : width
  context.fillStyle = 'rgba(45, 31, 24, 0.28)'
  context.fillRect(0, 0, Math.max(0, startX), height)
  context.fillRect(Math.min(width, endX), 0, Math.max(0, width - endX), height)

  context.fillStyle = 'rgba(255, 198, 226, 0.18)'
  context.fillRect(startX, 0, Math.max(0, endX - startX), height)

  if (playheadTime !== null && duration > 0) {
    const playheadX = clamp(playheadTime / duration * width, 0, width)
    context.strokeStyle = '#d33f49'
    context.lineWidth = 2
    context.beginPath()
    context.moveTo(playheadX, 0)
    context.lineTo(playheadX, height)
    context.stroke()
  }
}

function findTailSuggestion(buffer: AudioBuffer): number {
  const windowSize = Math.max(256, Math.floor(buffer.sampleRate * 0.03))
  const step = Math.max(128, Math.floor(buffer.sampleRate * 0.01))
  const channelData = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))

  // 窓の終端サンプル位置と RMS を末尾から並べる。
  const windows: Array<{ end: number, rms: number }> = []
  for (let end = buffer.length; end > 0; end -= step) {
    const start = Math.max(0, end - windowSize)
    let sum = 0

    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      let mixed = 0
      for (const channel of channelData) {
        mixed += channel[sampleIndex] ?? 0
      }
      mixed /= Math.max(channelData.length, 1)
      sum += mixed * mixed
    }

    windows.push({ end, rms: Math.sqrt(sum / Math.max(end - start, 1)) })
  }

  const loudest = windows.reduce((max, entry) => Math.max(max, entry.rms), 0)
  const threshold = Math.max(10 ** (TAIL_FLOOR_DB / 20), loudest * 10 ** (TAIL_RELATIVE_DB / 20))

  // windows は末尾から並んでいるので、最初に閾値を超えた窓が最後の有音区間。
  for (const entry of windows) {
    if (entry.rms > threshold) {
      return clamp(entry.end / buffer.sampleRate + 0.1, MIN_SELECTION_SECONDS, buffer.duration)
    }
  }

  return buffer.duration
}

function formatSeconds(value: number): string {
  return value.toFixed(2)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
