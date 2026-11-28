import { t, useLocale } from '../i18n'
import type { VoiceClip } from '../voiceData'
import type { Question } from './game.js'

export type BattleAnswer = { side: 'a' | 'b'; correct: boolean; points: number }
export function CardOutcome({ clip, newer, selected }: { clip: VoiceClip; newer: boolean; selected: boolean }) {
  const locale = useLocale()
  const date = clip.videoFile.metadata.uploadDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1/$2/$3')
  return <div className="battle-card-outcome">
    <time dateTime={date.replaceAll('/', '-')}>{date}</time>
    <div className="battle-badges">
      {newer && <span className="battle-badge is-newer">{t('battle.newerBadge', {}, locale)}</span>}
      {selected && <span className="battle-badge is-selected">{t('battle.yourAnswer', {}, locale)}</span>}
    </div>
  </div>
}

export function AnswerReview({ question, answer }: { question: Question<VoiceClip>; answer: BattleAnswer }) {
  const locale = useLocale()
  return <div className="battle-review" role="status">
    <h3>{t(answer.correct ? 'battle.correct' : 'battle.incorrect', {}, locale)} · {t('battle.points', { points: answer.points }, locale)}</h3>
    <p>{t('battle.newer', { side: question.newer.toUpperCase(), days: question.gap }, locale)}</p>
    <div className="battle-cards">{(['a', 'b'] as const).map((side) => {
      const clip = question[side]
      return <div key={side} className={`battle-source ${question.newer === side ? 'is-newer' : ''}`}>
        <p>{t(`battle.card.${side}`, {}, locale)}</p>
        <CardOutcome clip={clip} newer={question.newer === side} selected={answer.side === side} />
        <p>{clip.videoFile.metadata.title}</p>
        <a target="_blank" rel="noopener noreferrer" href={`https://www.youtube.com/watch?v=${encodeURIComponent(clip.videoId)}&t=${Math.floor(clip.trimming.startTime)}s`}>{t('battle.source', {}, locale)}</a>
      </div>
    })}</div>
  </div>
}

export function BattleResults({ questions, answers, total, best, onRestart }: {
  questions: Question<VoiceClip>[]; answers: BattleAnswer[]; total: number; best: number; onRestart: () => void
}) {
  const locale = useLocale()
  return <section className="battle-panel">
    <p className="battle-eyebrow">{t('battle.result', {}, locale)}</p>
    <h2 className="battle-score">{t('battle.total', { points: total }, locale)}</h2>
    <p>{t('battle.best', { points: best }, locale)}</p>
    <button className="battle-primary" onClick={onRestart}>{t('battle.again', {}, locale)}</button>
    <h3>{t('battle.review', {}, locale)}</h3>
    <ol className="battle-results">{questions.map((question, index) => <li key={index}>
      <p>{t('battle.question', { number: index + 1 }, locale)}</p>
      <AnswerReview question={question} answer={answers[index]} />
    </li>)}</ol>
  </section>
}
