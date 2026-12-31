import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fileUrl, listCandidates, saveCandidate } from './api'
import type { Candidate, CandidatePatch, CardState, Choice, Round } from './api'

// 札の案を、場面を再生しながら選ぶ画面（karuta.html の「案を選ぶ」）。
// 左に案の一覧（回ごと。第1回には作った札も並べる）、右に再生と選択。選ぶとその場で
// scripts/karuta-video/candidates/<project>.json に保存する。

const KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわん'
const ROUNDS: Round[] = ['第1回', '第2回', '第3回', '予備']
const CHOICES: Exclude<Choice, ''>[] = ['採用', '検討', '見送り']
type Tab = Round | 'すべて'
type Filter = 'all' | 'todo' | Exclude<Choice, ''>

// 確認用の動画で、言った秒のどれだけ前から流すか・どこまでで次へ進むか
const LEAD = 3
const TAIL = 9

type Row =
  | { key: string; kind: 'card'; kana: string; phrase: string; card: CardState }
  | { key: string; kind: 'candidate'; kana: string; phrase: string; cand: Candidate }

const hms = (sec: number) => {
  const s = Math.floor(sec)
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
const ymd = (d: string) => d.replace(/^(\d{4})(\d\d)(\d\d)$/u, '$1/$2/$3')

// 再生する動画と、流す範囲（動画の先頭からの秒。end が null なら最後まで）
function mediaOf(project: string, row: Row): { src: string | null; start: number; end: number | null; offset: number } {
  if (row.kind === 'card') {
    const r = row.card.rendered
    return { src: r?.mp4 ? fileUrl(project, r.mp4, r.renderedAt) : null, start: 0, end: null, offset: 0 }
  }
  const c = row.cand
  if (c.clip) return { src: `${import.meta.env.BASE_URL}videos/${encodeURIComponent(c.clip)}.mp4`, start: 0, end: null, offset: 0 }
  const offset = c.preview?.start ?? 0
  const from = c.range?.[0] ?? c.at - LEAD
  const to = c.range?.[1] ?? c.at + TAIL
  return { src: c.preview?.path ? fileUrl(project, c.preview.path) : null, start: Math.max(0, from - offset), end: to - offset, offset }
}

const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && el.matches('input:not([type=checkbox]), textarea, select')

export function CandidatesView({ project, cards, onError }: { project: string; cards: CardState[]; onError: (msg: string | null) => void }) {
  const params = new URLSearchParams(location.search)
  const [cands, setCands] = useState<Candidate[] | null>(null)
  const [tab, setTab] = useState<Tab>(() => ([...ROUNDS, 'すべて'] as Tab[]).find((t) => t === params.get('round')) || '第1回')
  const [filter, setFilter] = useState<Filter>('all')
  const [selKey, setSelKey] = useState(params.get('cand') || '')
  const [auto, setAuto] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listCandidates(project).then((r) => setCands(r.candidates)).catch((e: Error) => onError(e.message))
  }, [project, onError])

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const k of KANA) {
      if (tab === '第1回' || tab === 'すべて') {
        for (const card of cards) if (card.kana === k) out.push({ key: `card-${k}`, kind: 'card', kana: k, phrase: card.spec.phrase, card })
      }
      for (const round of ROUNDS) {
        if (tab !== 'すべて' && tab !== round) continue
        for (const cand of cands || []) if (cand.kana === k && cand.round === round) out.push({ key: cand.id, kind: 'candidate', kana: k, phrase: cand.phrase, cand })
      }
    }
    return out
  }, [cands, cards, tab])

  const shown = rows.filter((r) => {
    if (filter === 'all') return true
    if (r.kind === 'card') return false
    return filter === 'todo' ? !r.cand.choice : r.cand.choice === filter
  })
  // 選んだ案は、しぼり込みから外れても（選択を付けた直後など）右側に残す
  const selected = rows.find((r) => r.key === selKey) || shown[0]
  const media = selected ? mediaOf(project, selected) : null

  // 回ごとの埋まり具合（見送りは数えない）
  const fill = useMemo(() => {
    if (tab === 'すべて' || tab === '予備') return null
    const count = new Map<string, number>()
    for (const r of rows) if (r.kind === 'card' || r.cand.choice !== '見送り') count.set(r.kana, (count.get(r.kana) || 0) + 1)
    return { filled: count.size, missing: [...KANA].filter((k) => !count.has(k)), dup: [...count].filter(([, n]) => n > 1).map(([k]) => k) }
  }, [rows, tab])

  useEffect(() => {
    const url = new URL(location.href)
    url.searchParams.set('round', tab)
    if (selected) url.searchParams.set('cand', selected.key)
    history.replaceState(null, '', url)
  }, [tab, selected])
  useEffect(() => () => {
    const url = new URL(location.href)
    url.searchParams.delete('round')
    url.searchParams.delete('cand')
    history.replaceState(null, '', url)
  }, [])

  const select = useCallback((key: string) => {
    setSelKey(key)
    list.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [])

  // 並びの前後へ。今の案がしぼり込みから外れていたら、全体の並びで次に来る案へ進む
  const step = (dir: 1 | -1) => {
    if (!selected) return false
    const visible = new Set(shown.map((r) => r.key))
    for (let i = rows.indexOf(selected) + dir; i >= 0 && i < rows.length; i += dir) {
      if (visible.has(rows[i].key)) {
        select(rows[i].key)
        return true
      }
    }
    return false
  }

  const patch = async (id: string, change: CandidatePatch) => {
    // 回を移すと今の一覧から消えるので、先に次（無ければ前）の案へ進む
    const moves = change.round && tab !== 'すべて' && change.round !== tab
    try {
      onError(null)
      const next = await saveCandidate(project, id, change)
      if (moves && !step(1)) step(-1)
      setCands((all) => (all || []).map((c) => (c.id === id ? next : c)))
    } catch (e) {
      onError(`保存できなかった: ${(e as Error).message}`)
    }
  }
  const choose = (choice: Exclude<Choice, ''>) => {
    if (selected?.kind !== 'candidate') return
    void patch(selected.cand.id, { choice: selected.cand.choice === choice ? '' : choice })
  }

  const replay = () => {
    const el = video.current
    if (!el || !media) return
    el.currentTime = media.start
    void el.play().catch(() => undefined)
  }
  const toggle = () => {
    const el = video.current
    if (!el) return
    if (el.paused) void el.play().catch(() => undefined)
    else el.pause()
  }
  const goNext = () => {
    if (!step(1)) setAuto(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      const actions: Record<string, () => void> = {
        ArrowDown: () => step(1), ArrowUp: () => step(-1), ' ': toggle, r: replay,
        1: () => choose('採用'), 2: () => choose('検討'), 3: () => choose('見送り'),
      }
      const run = actions[e.key]
      if (!run) return
      e.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!cands) return <p className="kr-hint">案を読み込み中…</p>
  if (!cands.length) return <p className="kr-hint">このプロジェクトには案が無い（scripts/karuta-video/candidates/{project}.json）。</p>

  const chosen = cands.filter((c) => c.choice === '採用').length
  const todo = cands.filter((c) => !c.choice).length

  return (
    <div className="kr-cands" data-loaded="1">
      <div className="kr-cand-bar">
        <div className="kr-tabs">
          {([...ROUNDS, 'すべて'] as Tab[]).map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>
        <label>選択
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="all">すべて</option>
            <option value="todo">まだ選んでいない</option>
            {CHOICES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        {fill && (
          <span className="kr-counts">
            {fill.filled} / {KANA.length} 字
            {fill.missing.length > 0 && <> ・足りない: {fill.missing.join(' ')}</>}
            {fill.dup.length > 0 && <> ・重なり: {fill.dup.join(' ')}</>}
          </span>
        )}
        <span className="kr-grow" />
        <span className="kr-counts">案 {cands.length}（採用 {chosen}・まだ {todo}）</span>
      </div>
      <div className="kr-cand-main">
        <div className="kr-cand-list" ref={list}>
          {shown.map((r) => {
            const c = r.kind === 'candidate' ? r.cand : null
            return (
              <button key={r.key} type="button" data-key={r.key} className={`kr-cand${r.key === selected?.key ? ' is-sel' : ''}${c?.choice === '見送り' ? ' is-out' : ''}`} onClick={() => select(r.key)}>
                <span className="kr-cand-kana">{r.kana}</span>
                <span className="kr-cand-phrase">{r.phrase}</span>
                {tab === 'すべて' && <small>{c ? c.round : '第1回'}</small>}
                {c ? <span className="kr-cand-rating" title="おすすめ度（Claude の判断）">{c.rating}</span> : <small>作った札</small>}
                {c && !c.clip && !c.preview?.path && <small className="kr-cand-warn">動画なし</small>}
                {c?.choice && <span className={`kr-choice kr-choice-${CHOICES.indexOf(c.choice as Exclude<Choice, ''>)}`}>{c.choice}</span>}
              </button>
            )
          })}
          {!shown.length && <p className="kr-hint">当てはまる案が無い。</p>}
        </div>
        {selected && media && (
          <div className="kr-cand-detail">
            {media.src ? (
              <video
                key={`${selected.key}-${media.src}`}
                ref={video}
                src={media.src}
                controls
                autoPlay
                onLoadedMetadata={(e) => { e.currentTarget.currentTime = media.start }}
                onTimeUpdate={(e) => { if (auto && media.end !== null && e.currentTarget.currentTime >= media.end) goNext() }}
                onEnded={() => { if (auto) goNext() }}
              />
            ) : (
              <div className="kr-novideo">
                {selected.kind === 'card' ? '札の動画がまだ無い（「札」で作る）' : `確認用の動画がまだ無い。node scripts/karuta-video/candidates.js --project ${project} で取る`}
              </div>
            )}
            <div className="kr-row">
              <button type="button" onClick={() => step(-1)}>↑ 前</button>
              <button type="button" onClick={replay}>句の頭から（R）</button>
              <button type="button" onClick={() => step(1)}>↓ 次</button>
              <label><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); if (e.target.checked) replay() }} />続けて再生</label>
              <span className="kr-hint">Space 再生 / 停止</span>
            </div>
            <h2><span className="kr-big">{selected.kana}</span>{selected.phrase}</h2>
            {selected.kind === 'card' ? (
              <p className="kr-hint">第1回に入れる、すでに作った札。直すときは「札」の画面で。</p>
            ) : (
              <CandidateForm
                key={selected.cand.id}
                cand={selected.cand}
                onPatch={(change) => patch(selected.cand.id, change)}
                onChoose={choose}
                now={() => media.offset + (video.current?.currentTime ?? 0)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function CandidateForm({ cand, onPatch, onChoose, now }: { cand: Candidate; onPatch: (change: CandidatePatch) => void; onChoose: (c: Exclude<Choice, ''>) => void; now: () => number }) {
  const [phrase, setPhrase] = useState(cand.phrase)
  const [memo, setMemo] = useState(cand.memo || '')
  const [from, to] = cand.range || [null, null]
  const setRange = (a: number | null, b: number | null) => onPatch({ range: a === null && b === null ? null : [a, b] })
  const mark = () => Math.round(now() * 10) / 10
  return (
    <div className="kr-form">
      <div className="kr-row kr-choices">
        {CHOICES.map((c, i) => (
          <button key={c} type="button" className={`kr-choice-${i}`} aria-pressed={cand.choice === c} onClick={() => onChoose(c)}>{c}（{i + 1}）</button>
        ))}
        <label className="kr-inline">回
          <select value={cand.round} onChange={(e) => onPatch({ round: e.target.value as Round })}>{ROUNDS.map((r) => <option key={r}>{r}</option>)}</select>
        </label>
      </div>
      <p>
        <span className={`kr-badge kr-cand-status${cand.rating === '△' ? ' is-weak' : ''}`}>{cand.rating} {cand.status}</span> {cand.note}
      </p>
      <p className="kr-scene">
        {ymd(cand.uploadDate)} {cand.title}{' '}
        <a href={`https://www.youtube.com/watch?v=${cand.videoId}&t=${Math.max(0, cand.at - LEAD)}s`} target="_blank" rel="noreferrer">元配信 {hms(cand.at)}</a>
      </p>
      <label>句（空白は読み札の列の区切り）
        <input value={phrase} onChange={(e) => setPhrase(e.target.value)} onBlur={() => { if (phrase.trim() && phrase !== cand.phrase) onPatch({ phrase: phrase.trim() }) }} />
      </label>
      <label>メモ
        <textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} onBlur={() => { if (memo !== (cand.memo || '')) onPatch({ memo }) }} />
      </label>
      {!cand.clip && cand.preview?.path && (
        <div className="kr-row">
          <span>札に使う範囲</span>
          <button type="button" onClick={() => setRange(mark(), to)}>今を開始に</button>
          <button type="button" onClick={() => setRange(from, mark())}>今を終わりに</button>
          <span className="kr-counts">{from === null && to === null ? '未設定' : `${from === null ? '—' : hms(from)} 〜 ${to === null ? '—' : hms(to)}${from !== null && to !== null ? `（${(to - from).toFixed(1)} 秒）` : ''}`}</span>
          {(from !== null || to !== null) && <button type="button" className="kr-link" onClick={() => setRange(null, null)}>消す</button>}
        </div>
      )}
    </div>
  )
}
