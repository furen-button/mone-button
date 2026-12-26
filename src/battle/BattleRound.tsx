import { useCallback, useRef, useState } from 'react'
import { t, useLocale } from '../i18n'
import { VOLUME_STORAGE_KEY, type VoiceClip } from '../voiceData'
import { countCorrect, type Round } from './game.js'

const LABELS = ['A', 'B', 'C', 'D']

function readVolume() {
  try {
    const saved = localStorage.getItem(VOLUME_STORAGE_KEY)
    const value = saved === null ? 0.7 : Number(saved)
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.7
  } catch { return 0.7 }
}

export function BattleRound({ round, onRestart }: { round: Round<VoiceClip>; onRestart: () => void }) {
  const locale = useLocale()
  const videos = useRef<(HTMLVideoElement | null)[]>([])
  const [playing, setPlaying] = useState<number | null>(null)
  const [error, setError] = useState(false)
  // 古い順の置き場所。値は cards の添字、空きは null。
  const [order, setOrder] = useState<(number | null)[]>(() => round.cards.map(() => null))
  const [checked, setChecked] = useState(false)
  const nextSlot = order.indexOf(null)

  const toggle = useCallback((card: number) => {
    const video = videos.current[card]
    if (!video) return
    if (!video.paused) { video.pause(); return }
    videos.current.forEach((other) => { if (other !== video) other?.pause() })
    setError(false)
    video.volume = readVolume()
    video.currentTime = 0
    // 読み込み中に別のカードを押すと AbortError になる。これは失敗として扱わない。
    video.play().catch((reason: unknown) => {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) setError(true)
    })
  }, [])

  const togglePlace = useCallback((card: number) => setOrder((previous) => {
    const target = previous.includes(card) ? previous.indexOf(card) : previous.indexOf(null)
    return previous.map((value, slot) => slot === target ? (value === card ? null : card) : value)
  }), [])

  const check = useCallback(() => {
    videos.current.forEach((video) => video?.pause())
    setChecked(true)
  }, [])

  return <section className="battle-panel">
    <h2>{t('battle.prompt', {}, locale)}</h2>
    <p className="battle-hint">{t('battle.hint', {}, locale)}</p>
    {error && <p role="alert">{t('battle.playError', {}, locale)}</p>}
    <div className="battle-cards">
      {round.cards.map((clip, card) => {
        const slot = order.indexOf(card)
        const isPlaying = playing === card
        return <article key={clip.fileBaseName} className={`battle-card ${isPlaying ? 'is-playing' : ''}`}>
          <button className="battle-play" onClick={() => toggle(card)} aria-label={t(isPlaying ? 'battle.stop' : 'battle.play', { card: LABELS[card] }, locale)}>
            <video
              ref={(element) => { videos.current[card] = element }}
              src={`${clip.videoPath}#t=${Math.min(0.5, clip.trimming.duration / 2)}`}
              playsInline preload="auto" tabIndex={-1}
              onPlay={() => setPlaying(card)}
              onPause={() => setPlaying((current) => current === card ? null : current)}
            />
            <strong className="battle-card-label">{LABELS[card]}</strong>
            <span className="battle-play-icon" aria-hidden="true">{isPlaying ? '■' : '▶'}</span>
          </button>
          {!checked && <button className={`battle-place ${slot >= 0 ? 'is-placed' : 'battle-primary'}`} onClick={() => togglePlace(card)}>
            {t(slot >= 0 ? 'battle.unplace' : 'battle.place', { number: (slot >= 0 ? slot : nextSlot) + 1 }, locale)}
          </button>}
        </article>
      })}
    </div>
    {checked ? <BattleAnswer round={round} order={order} onRestart={onRestart} /> : <>
      <div className="battle-order">
        <span>{t('battle.oldest', {}, locale)}</span>
        <ol className="battle-slots">{order.map((card, slot) => <li key={slot}>
          <button className="battle-slot" disabled={card === null} onClick={() => { if (card !== null) togglePlace(card) }}
            aria-label={card === null ? t('battle.emptySlot', { number: slot + 1 }, locale) : t('battle.slot', { number: slot + 1, card: LABELS[card] }, locale)}>
            {card === null ? slot + 1 : LABELS[card]}
          </button>
        </li>)}</ol>
        <span>{t('battle.newest', {}, locale)}</span>
      </div>
      <button className="battle-primary" disabled={nextSlot >= 0} onClick={check}>{t('battle.check', {}, locale)}</button>
    </>}
  </section>
}

function BattleAnswer({ round, order, onRestart }: { round: Round<VoiceClip>; order: (number | null)[]; onRestart: () => void }) {
  const locale = useLocale()
  const count = countCorrect(order, round.answer)
  const verdict = count === round.answer.length ? 'battle.perfect' : count === 0 ? 'battle.none' : 'battle.partial'
  return <div>
    <h2 className="battle-verdict" role="status">{t(verdict, { count }, locale)}</h2>
    <h3>{t('battle.answer', {}, locale)}</h3>
    <ol className="battle-answer">{round.answer.map((card, position) => {
      const clip = round.cards[card]
      const date = clip.videoFile.metadata.uploadDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3')
      const placed = order.indexOf(card)
      return <li key={card} className={placed === position ? 'is-correct' : ''}>
        <strong className="battle-answer-label">{LABELS[card]}</strong>
        <div>
          <p><time dateTime={date.replaceAll('/', '-')}>{date}</time> <span className="battle-answer-position">{placed === position ? '✓' : '✗'} {t('battle.yourPosition', { number: placed + 1 }, locale)}</span></p>
          <p>{clip.videoFile.metadata.title}</p>
          <a target="_blank" rel="noopener noreferrer" href={`https://www.youtube.com/watch?v=${encodeURIComponent(clip.videoId)}&t=${Math.floor(clip.trimming.startTime)}s`}>{t('battle.source', {}, locale)}</a>
        </div>
      </li>
    })}</ol>
    <button className="battle-primary" onClick={onRestart}>{t('battle.again', {}, locale)}</button>
  </div>
}
