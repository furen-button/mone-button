import { useCallback, useEffect, useMemo, useState } from 'react'
import { loadLocale, LocaleProvider, localeOptions, t, type Locale } from '../i18n'
import { voiceClips } from '../voiceData'
import { createRound } from './game.js'
import { BattleRound } from './BattleRound'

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
  const round = useMemo(() => {
    try { return createRound(voiceClips, seed) } catch { return null }
  }, [seed])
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
  const restart = useCallback(() => { setSeed(newSeed()); setRun((value) => value + 1) }, [])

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
    {localeError && <p role="alert">{t('battle.localeError', {}, locale)}</p>}
    {round
      ? <BattleRound key={run} round={round} onRestart={restart} />
      : <p role="alert">{t('battle.poolError', {}, locale)}</p>}
    <p className="battle-seed">{t('battle.seed', { seed }, locale)}</p>
  </main></LocaleProvider>
}
