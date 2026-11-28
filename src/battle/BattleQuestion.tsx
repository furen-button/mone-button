import { useCallback, useEffect, useRef } from 'react'
import { t, useLocale } from '../i18n'
import type { VoiceClip } from '../voiceData'
import { calculateScore, type Question } from './game.js'
import { useBattlePlayback } from './useBattlePlayback'
import { AnswerReview, CardOutcome, type BattleAnswer } from './BattleReview'

type Props = {
  question: Question<VoiceClip>
  index: number
  answer?: BattleAnswer
  onAnswer: (answer: BattleAnswer) => void
  onNext: () => void
}

export function BattleQuestion({ question, index, answer, onAnswer, onNext }: Props) {
  const locale = useLocale()
  const bStartedAt = useRef<number | null>(null)
  const bEndedAt = useRef<number | null>(null)
  const answered = useRef(false)
  const recordBStart = useCallback(() => { bStartedAt.current = performance.now() }, [])
  const recordBEnd = useCallback(() => {
    if (bEndedAt.current === null) bEndedAt.current = performance.now()
  }, [])
  const { videoRef, side: activeSide, playing, bothPlayed, error, started, canAnswer, begin, stop, replay, retry, finish, onPlaying, onTimeUpdate, onError } = useBattlePlayback(question, recordBStart, recordBEnd)
  const choose = useCallback((side: 'a' | 'b') => {
    if (bStartedAt.current === null || answered.current) return
    answered.current = true
    stop()
    const correct = side === question.newer
    const elapsedSinceBEnded = bEndedAt.current === null ? 0 : (performance.now() - bEndedAt.current) / 1000
    onAnswer({ side, correct, points: calculateScore(correct, elapsedSinceBEnded, index === 7) })
  }, [index, onAnswer, question.newer, stop])
  const chooseA = useCallback(() => choose('a'), [choose])
  const chooseB = useCallback(() => choose('b'), [choose])
  const replayA = useCallback(() => replay('a'), [replay])
  const replayB = useCallback(() => replay('b'), [replay])

  useEffect(() => {
    answered.current = false
    bStartedAt.current = null
    bEndedAt.current = null
    if (index > 0) begin()
  }, [index, begin])

  // Keep the media element mounted when advancing to preserve playback permission.
  return <section className="battle-panel">
    <p className="battle-eyebrow">{t('battle.question', { number: index + 1 }, locale)}</p>
    <h2>{t('battle.prompt', {}, locale)}</h2>
    {index === 7 && <p className="battle-accent">{t('battle.double', {}, locale)}</p>}
    {!started && <button className="battle-primary" onClick={begin}>{t(index === 0 ? 'battle.start' : 'battle.playQuestion', {}, locale)}</button>}
    {error && !answer && <div role="alert"><p>{t('battle.playError', {}, locale)}</p><button onClick={retry}>{t('battle.retry', {}, locale)}</button></div>}
    <div className="battle-cards battle-media-grid">
      <div className={`battle-player is-${activeSide} ${playing ? 'is-playing' : ''}`}>
        <video ref={videoRef} playsInline preload="auto" onEnded={finish} onPlaying={onPlaying} onTimeUpdate={onTimeUpdate} onError={onError} aria-label={t('battle.video', { side: activeSide.toUpperCase() }, locale)} />
      </div>
      {(['a', 'b'] as const).map((side) => <article key={side} className={`battle-card card-${side} ${activeSide === side && playing ? 'is-playing' : ''} ${answer && question.newer === side ? 'is-newer' : ''}`}>
        <button className="battle-replay" disabled={!bothPlayed || !!answer} onClick={side === 'a' ? replayA : replayB}>
          <strong className="battle-card-label">{t(`battle.card.${side}`, {}, locale)}</strong>
          <video
            className="battle-still"
            src={`${question[side].videoPath}#t=${Math.min(0.5, question[side].trimming.duration / 2)}`}
            muted playsInline preload="metadata" aria-hidden="true" tabIndex={-1}
          />
          <span>{t('battle.replay', {}, locale)}</span>
        </button>
        {answer && <CardOutcome clip={question[side]} newer={question.newer === side} selected={answer.side === side} />}
        <button className="battle-primary" disabled={!canAnswer || !!answer} onClick={side === 'a' ? chooseA : chooseB}>{t('battle.choose', { side: side.toUpperCase() }, locale)}</button>
      </article>)}
    </div>
    {started && <p aria-live="polite">{t(playing ? 'battle.playing' : 'battle.playerLabel', { side: activeSide.toUpperCase() }, locale)}</p>}
    {!answer && <p className="battle-hint">{t(bothPlayed ? 'battle.replayHint' : 'battle.listenHint', {}, locale)}</p>}
    {answer && <><AnswerReview question={question} answer={answer} /><button className="battle-primary" onClick={onNext}>{t(index === 7 ? 'battle.showResult' : 'battle.next', {}, locale)}</button></>}
  </section>
}

export function NextPreload({ question }: { question?: Question<VoiceClip> }) {
  useEffect(() => {
    if (!question) return
    const videos = [question.a, question.b].map((clip) => {
      const video = document.createElement('video')
      video.preload = 'auto'
      video.src = clip.videoPath
      video.load()
      return video
    })
    return () => videos.forEach((video) => { video.removeAttribute('src'); video.load() })
  }, [question])
  return null
}
