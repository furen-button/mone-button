import { useCallback, useEffect, useMemo, useState } from 'react'
import { loadLocale, LocaleProvider, localeOptions, t, type Locale } from '../i18n'
import { voiceClips } from '../voiceData'
import { createQuestions } from './game.js'
import { BattleQuestion, NextPreload } from './BattleQuestion'
import { BattleResults, type BattleAnswer } from './BattleReview'

const BEST_KEY = 'mone-button-battle-best'
function readBest() {
  try {
    const value = Number(localStorage.getItem(BEST_KEY))
    return Number.isInteger(value) && value >= 0 && value <= 1350 ? value : 0
  } catch { return 0 }
}
function newSeed() {
  const parameter = new URLSearchParams(location.search).get('seed')
  if (parameter !== null && /^[-+]?\d+$/.test(parameter) && Number.isSafeInteger(Number(parameter))) return Number(parameter) >>> 0
  return crypto.getRandomValues(new Uint32Array(1))[0]
}

export function BattleApp() {
  const [locale, setLocale] = useState<Locale>(() => {
    try { return localStorage.getItem('mone-button-locale') === 'en' ? 'en' : 'ja' } catch { return 'ja' }
  })
  const [ready, setReady] = useState(false)
  const [localeError, setLocaleError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [seed, setSeed] = useState(newSeed)
  const [run, setRun] = useState(0)
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<BattleAnswer[]>([])
  const [best, setBest] = useState(readBest)
  const [finished, setFinished] = useState(false)
  const questions = useMemo(() => {
    try { return createQuestions(voiceClips, seed) } catch { return [] }
  }, [seed])
  const total = useMemo(() => answers.reduce((sum, answer) => sum + answer.points, 0), [answers])
  useEffect(() => {
    let active = true
    void loadLocale('ja').then(() => loadLocale(locale)).then(() => {
      if (active) { setReady(true); setLocaleError(false) }
    }).catch(() => { if (active) setLocaleError(true) })
    return () => { active = false }
  }, [locale, loadAttempt])
  useEffect(() => {
    if (!ready) return
    document.documentElement.lang = locale
    document.title = t('battle.title', {}, locale)
    try { localStorage.setItem('mone-button-locale', locale) } catch { /* Optional persistence. */ }
  }, [locale, ready])
  const changeLocale = useCallback(async (next: Locale) => {
    try { await loadLocale(next); setLocale(next) } catch { setLocaleError(true) }
  }, [])
  const retryLocale = useCallback(() => setLoadAttempt((value) => value + 1), [])
  const recordAnswer = useCallback((answer: BattleAnswer) => setAnswers((previous) => [...previous, answer]), [])
  const next = useCallback(() => {
    if (index < 7) { setIndex(index + 1); return }
    const nextBest = Math.max(readBest(), best, total)
    setBest(nextBest)
    try { localStorage.setItem(BEST_KEY, String(nextBest)) } catch { /* Play without storage. */ }
    setFinished(true)
  }, [best, index, total])
  const restart = useCallback(() => {
    setSeed(newSeed()); setRun((value) => value + 1); setIndex(0); setAnswers([]); setFinished(false)
  }, [])

  // The dictionaries normally load before the page is shown, as on the main page.
  if (!ready) return localeError ? <button onClick={retryLocale} aria-label={t('battle.retryLocale', {}, locale)}>↻</button> : null
  return <LocaleProvider value={locale}><main className="battle-shell">
    <header className="battle-header">
      <a href={import.meta.env.BASE_URL}>{t('battle.back', {}, locale)}</a>
      <div className="language-switch" role="group" aria-label={t('app.language.label', {}, locale)}>
        {localeOptions.map((option) => <button key={option} className={`language-chip ${locale === option ? 'is-active' : ''}`} onClick={() => void changeLocale(option)} aria-pressed={locale === option}>{t(`app.language.${option}`, {}, locale)}</button>)}
      </div>
    </header>
    <p className="battle-eyebrow">{t('battle.solo', {}, locale)}</p>
    <h1>{t('battle.title', {}, locale)}</h1>
    <p className="battle-intro">{t('battle.intro', {}, locale)}</p>
    <p className="battle-hint">{t('battle.rules', {}, locale)}</p>
    {localeError && <p role="alert">{t('battle.localeError', {}, locale)}</p>}
    {!questions.length ? <p role="alert">{t('battle.poolError', {}, locale)}</p> : finished ?
      <BattleResults questions={questions} answers={answers} total={total} best={best} onRestart={restart} /> : <>
        <p className="battle-total">{t('battle.currentScore', { points: total }, locale)}</p>
        <BattleQuestion key={run} question={questions[index]} index={index} answer={answers[index]} onAnswer={recordAnswer} onNext={next} />
        <NextPreload question={questions[index + 1]} />
      </>}
    <p className="battle-seed">{t('battle.seed', { seed }, locale)}</p>
  </main></LocaleProvider>
}
