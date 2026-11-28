import { useCallback, useEffect, useRef, useState } from 'react'
import { VOLUME_STORAGE_KEY } from '../voiceData'
import type { VoiceClip } from '../voiceData'
import type { Question } from './game.js'

type Side = 'a' | 'b'

// Keep one media element alive across A/B and questions, including Safari's gesture permission.
export function useBattlePlayback(question: Question<VoiceClip>, onBStarted: () => void, onBEnded: () => void) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const sideRef = useRef<Side>('a')
  const automatic = useRef(true)
  const [side, setSide] = useState<Side>('a')
  const [playing, setPlaying] = useState(false)
  const [bothPlayed, setBothPlayed] = useState(false)
  const [error, setError] = useState(false)
  const [started, setStarted] = useState(false)
  const [canAnswer, setCanAnswer] = useState(false)
  const bStarted = useRef(false)
  const volume = useRef(0.7)

  const stop = useCallback(() => {
    generation.current++
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    videoRef.current?.pause()
    setPlaying(false)
  }, [])

  const play = useCallback((nextSide: Side) => {
    stop()
    const video = videoRef.current
    if (!video) return
    const token = generation.current
    sideRef.current = nextSide
    setSide(nextSide)
    setError(false)
    setStarted(true)
    video.src = question[nextSide].videoPath
    video.volume = volume.current
    video.currentTime = 0
    void video.play().then(() => {
      if (token !== generation.current) return
      setPlaying(true)
    }).catch(() => {
      if (token !== generation.current) return
      setError(true)
      setPlaying(false)
    })
  }, [question, stop])

  const begin = useCallback(() => {
    try {
      const saved = localStorage.getItem(VOLUME_STORAGE_KEY)
      const value = saved === null ? 0.7 : Number(saved)
      volume.current = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.7
    } catch { volume.current = 0.7 }
    automatic.current = true
    bStarted.current = false
    setBothPlayed(false)
    setCanAnswer(false)
    play('a')
  }, [play])

  const finish = useCallback(() => {
    stop()
    if (!automatic.current) return
    if (sideRef.current === 'a') {
      play('b')
    } else {
      automatic.current = false
      onBEnded()
      setBothPlayed(true)
    }
  }, [onBEnded, play, stop])

  const onPlaying = useCallback(() => {
    if (timer.current !== null) return
    setPlaying(true)
    if (sideRef.current === 'b' && !bStarted.current) {
      bStarted.current = true
      setCanAnswer(true)
      onBStarted()
    }
    timer.current = setTimeout(finish, 8000)
  }, [finish, onBStarted])

  const onTimeUpdate = useCallback(() => {
    if ((videoRef.current?.currentTime ?? 0) >= 8) finish()
  }, [finish])

  const replay = useCallback((nextSide: Side) => {
    if (!bothPlayed) return
    automatic.current = false
    play(nextSide)
  }, [bothPlayed, play])
  const retry = useCallback(() => play(sideRef.current), [play])
  const onError = useCallback(() => { stop(); setError(true) }, [stop])

  useEffect(() => () => {
    generation.current++
    if (timer.current !== null) clearTimeout(timer.current)
    videoRef.current?.pause()
  }, [])

  return { videoRef, side, playing, bothPlayed, error, started, canAnswer, begin, stop, replay, retry, finish, onPlaying, onTimeUpdate, onError }
}
