import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { CandidatesView } from './CandidatesView'
import { StylePanel } from './StylePanel'
import { WaveTrim } from './WaveTrim'
import { fileUrl, getJob, getState, listProjects, loadWindow, saveCard, startRender } from './api'
import type { CardSpec, CardState, Job, KarutaState, RangeWindow, Side, Subtitle, SubtitleOptions } from './api'

// もねちかるた（karuta-video）の確認・編集ページ。dev 専用なので文言は素の日本語で書く。
// 左に五十音の札の一覧（作った・要再生成・場面不明）、右に選んだ札の「作った動画」と編集（元の映像の上で
// 読み札と字幕をドラッグ、句・時刻・字幕の表）。保存は scripts/karuta-video/projects/<name>.json に書き、
// 「保存して作る」は npm run karutaVideo -- --only <仮名> を dev サーバのジョブで走らせる。

const KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわん'
const STAGE_W = 960

type Constants = KarutaState['constants']

const round = (v: number, step = 0.01) => Number((Math.round(v / step) * step).toFixed(3))
const fmt = (v: number | null | undefined) => (v == null ? '' : String(round(v)))

// scripts/karuta-video/cards.js・index.js と同じ既定の置き場所
const CENTER_SCALE = 0.8
const CENTER_Y = 16
const COMMENT_LIFT = 60

function layoutOf(c: Constants, spec: CardSpec) {
  const side = spec.side || 'left'
  const scale = spec.card?.scale ?? (side === 'center' ? CENTER_SCALE : 1)
  const w = Math.round((c.CARD_W * scale) / 2) * 2
  const h = Math.round((c.CARD_H * scale) / 2) * 2
  const free = c.W - c.CARD_W - c.CARD_MARGIN
  const cardX = { left: c.CARD_MARGIN, center: Math.round((c.W - w) / 2), right: free }[side]
  const rawSub = { left: c.CARD_MARGIN + c.CARD_W + (free - c.SUB_W) / 2, center: (c.W - c.SUB_W) / 2, right: (free - c.SUB_W) / 2 }[side]
  const subX = Math.round(Math.min(Math.max(rawSub, 0), c.W - c.SUB_W))
  const subY = spec.sub?.y ?? c.SUB_Y
  return {
    card: { x: spec.card?.x ?? cardX, y: spec.card?.y ?? (side === 'center' ? CENTER_Y : Math.round((c.H - h) / 2)), w, h, scale },
    sub: { x: spec.sub?.x ?? subX, y: subY, commentY: side === 'center' ? subY : subY - COMMENT_LIFT },
  }
}

// 個別の位置か顔アイコンのある字幕の箱（index.js の subtitlePlace と同じ）。帯に出す行は null
function boxOf(c: Constants, L: ReturnType<typeof layoutOf>, o: SubtitleOptions | undefined) {
  if (!o || (o.x === undefined && o.y === undefined && !o.icon)) return null
  const base = o.icon
    ? { x: L.sub.x + (c.SUB_W - c.FACE_W) / 2, y: L.sub.y + c.SUB_H - c.FACE_H, w: c.FACE_W, h: c.FACE_H }
    : { x: L.sub.x, y: o.kind === 'comment' ? L.sub.commentY : L.sub.y, w: c.SUB_W, h: c.SUB_H }
  return { ...base, x: Math.round(o.x ?? base.x), y: Math.round(o.y ?? base.y) }
}

// 切り抜く範囲の開始を動かしたとき、札の秒と字幕を同じ場面に保つ（delta = 新しい開始 − 前の開始）。
// 範囲の外に出た字幕も、戻したときに元どおりになるよう編集中は負の秒のまま残し、保存のときに落とす。
function shiftTimes(spec: CardSpec, delta: number): Partial<CardSpec> {
  const move = (v: number) => round(v - delta, 0.001)
  return {
    at: move(spec.at ?? 0.3),
    ...(spec.reading ? { reading: { ...spec.reading, from: move(spec.reading.from) } } : {}),
    ...(spec.boost ? { boost: spec.boost.map(([a, b, db]) => [move(a), move(b), db] as [number, number, number]) } : {}),
    subtitles: spec.subtitles?.map((s) => [move(s[0]), s[1] == null ? null : move(s[1]), ...s.slice(2)] as Subtitle),
  }
}

// 保存する形: 範囲の外の字幕を落とし、はみ出した秒を範囲の中に収める
function trimmedSpec(spec: CardSpec, length: number): CardSpec {
  const clamp = (v: number) => round(Math.min(Math.max(0, v), length), 0.001)
  return {
    ...spec,
    ...(spec.at === undefined ? {} : { at: clamp(spec.at) }),
    ...(spec.reading ? { reading: { ...spec.reading, from: clamp(spec.reading.from) } } : {}),
    ...(spec.boost ? { boost: spec.boost.filter(([a, b]) => b > 0 && a < length).map(([a, b, db]) => [clamp(a), clamp(b), db] as [number, number, number]) } : {}),
    ...(spec.subtitles ? {
      subtitles: spec.subtitles.filter((s) => s[0] < length && (s[1] == null || s[1] > 0))
        .map((s) => [clamp(s[0]), s[1] == null || s[1] >= length ? null : clamp(s[1]), ...s.slice(2)] as Subtitle),
    } : {}),
  }
}

const colorOf = (speaker: string | undefined, speakers: Record<string, string>) =>
  (speaker ? speakers[speaker] || speaker : '#ffc6e2')
// 途中から寄る札のプレビュー（作った動画では 0.45 秒かけて寄る）
const zoomStyle = (zoom: CardSpec['zoom'], time: number, c: { W: number; H: number }, k: number) => {
  if (!zoom || time < zoom.from) return undefined
  const left = Math.min(Math.max(zoom.x - c.W / zoom.scale / 2, 0), c.W - c.W / zoom.scale)
  const top = Math.min(Math.max(zoom.y - c.H / zoom.scale / 2, 0), c.H - c.H / zoom.scale)
  return { transformOrigin: '0 0', transform: `scale(${zoom.scale}) translate(${-left * k}px, ${-top * k}px)` }
}
// プレビューの字幕。本人の淡い色は濃い紫の縁、ほかの話者は白い縁（作った動画では縁がさらに重なる）
const telopStyle = (speaker: string | undefined, speakers: Record<string, string>) =>
  ({ color: colorOf(speaker, speakers), WebkitTextStrokeColor: speaker ? '#fff' : '#4a1f4f' })

function status(card: CardState | undefined): 'done' | 'stale' | 'new' {
  if (!card) return 'new'
  if (!card.rendered?.mp4) return 'new'
  return card.rendered.stale ? 'stale' : 'done'
}

const STATUS_LABEL = { done: '作成済み', stale: '設定を変えた（要再生成）', new: '未作成' }

export function KarutaApp() {
  const params = new URLSearchParams(location.search)
  const [projects, setProjects] = useState<string[]>([])
  const [project, setProject] = useState(params.get('project') || '')
  const [state, setState] = useState<KarutaState | null>(null)
  const [kana, setKana] = useState(params.get('kana') || '')
  const [view, setView] = useState<'cards' | 'candidates'>(params.get('view') === 'candidates' ? 'candidates' : 'cards')
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)

  useEffect(() => {
    listProjects().then(({ projects }) => {
      setProjects(projects)
      setProject((p) => p || projects[0] || '')
    }).catch((e: Error) => setError(e.message))
  }, [])

  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!project) return
    getState(project).then((s) => {
      setState(s)
      setError(s.planError)
    }).catch((e: Error) => setError(e.message))
  }, [project, tick])

  useEffect(() => {
    const url = new URL(location.href)
    if (project) url.searchParams.set('project', project)
    if (kana) url.searchParams.set('kana', kana)
    if (view === 'candidates') url.searchParams.set('view', view)
    else url.searchParams.delete('view')
    history.replaceState(null, '', url)
  }, [project, kana, view])

  // ジョブの終わりを待って一覧を読み直す
  useEffect(() => {
    if (!job || job.state !== 'running') return
    const timer = setInterval(() => {
      getJob(job.id).then((j) => {
        setJob(j)
        if (j.state !== 'running') setTick((t) => t + 1)
      }).catch(() => undefined)
    }, 1000)
    return () => clearInterval(timer)
  }, [job])

  const byKana = useMemo(() => new Map((state?.cards || []).map((c) => [c.kana, c])), [state])
  const pendingByKana = useMemo(() => new Map((state?.pending || []).map((p) => [p.kana, p])), [state])
  const selected = byKana.get(kana)
  const busy = job?.state === 'running'

  const render = async (only?: string[]) => {
    try {
      setError(null)
      const { job } = await startRender(project, only)
      setJob(job)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const counts = useMemo(() => {
    const n = { done: 0, stale: 0, new: 0 }
    for (const c of state?.cards || []) n[status(c)] += 1
    return n
  }, [state])

  // ページだけ新しく dev サーバが古いと、必要な項目が届かない。落とさずに再起動を案内する
  const serverOld = !!state && (!state.speakerIcons || !state.constants.FACE_W)

  return (
    <div className="kr-shell" data-ready={state ? '1' : undefined}>
      <header className="kr-top">
        <h1>もねちかるた</h1>
        <select value={project} onChange={(e) => setProject(e.target.value)}>
          {projects.map((p) => <option key={p}>{p}</option>)}
        </select>
        <div className="kr-tabs">
          <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>札</button>
          <button type="button" aria-pressed={view === 'candidates'} onClick={() => setView('candidates')}>案を選ぶ</button>
        </div>
        <span className="kr-counts">
          札 {state?.cards.length ?? 0}（作成済み {counts.done}・要再生成 {counts.stale}・未作成 {counts.new}）／ 場面不明 {state?.pending.length ?? 0}
        </span>
        <span className="kr-grow" />
        <button type="button" disabled={busy || !counts.stale && !counts.new} onClick={() => render((state?.cards || []).filter((c) => status(c) !== 'done').map((c) => c.kana))}>
          未作成・要再生成をまとめて作る
        </button>
        <button type="button" disabled={busy} onClick={() => render()}>全体をつなぐ</button>
        {state?.full && <a href={fileUrl(project, state.full.mp4, state.full.mtime)} target="_blank" rel="noreferrer">全体の動画</a>}
      </header>
      {job && (
        <div className={`kr-job kr-job-${job.state}`}>
          {job.state === 'running' ? '⏳ 作成中' : job.exitCode === 0 ? '✅ 完了' : '❌ 失敗'}：npm run karutaVideo -- {job.argv.join(' ')}
          {job.state !== 'running' && job.exitCode !== 0 && <>（ログ: {job.logPath}）</>}
        </div>
      )}
      {error && <div className="kr-error">{error}</div>}
      {serverOld && <div className="kr-error">dev サーバが古いコードのまま動いています。サーバを再起動してから、ページを読み込み直してください。</div>}
      {state && view === 'cards' && (
        <StylePanel key={JSON.stringify([project, state.fonts, state.speakers])} project={project} state={state} onSaved={setState} onError={setError} />
      )}
      {view === 'candidates' ? (
        state && <CandidatesView key={project} project={project} cards={state.cards} onError={setError} />
      ) : <div className="kr-main">
        <nav className="kr-grid">
          {[...KANA].map((k) => {
            const card = byKana.get(k)
            const pending = pendingByKana.get(k)
            const cls = card ? status(card) : pending ? 'pending' : 'none'
            const title = card ? `${card.spec.phrase}（${STATUS_LABEL[status(card)]}）` : pending ? `場面不明: ${pending.phrases.join(' / ')}` : '句なし'
            return (
              <button key={k} type="button" className={`kr-kana kr-${cls}${k === kana ? ' kr-sel' : ''}`} title={title} onClick={() => setKana(k)}>
                {k}
              </button>
            )
          })}
          <p className="kr-legend"><i className="kr-done" />作成済み <i className="kr-stale" />要再生成 <i className="kr-new" />未作成 <i className="kr-pending" />場面不明</p>
        </nav>
        <section className="kr-detail">
          {selected && state && !serverOld ? (
            <CardEditor
              key={`${selected.kana}-${selected.rendered?.renderedAt ?? ''}-${JSON.stringify(selected.spec)}`}
              project={project}
              card={selected}
              constants={state.constants}
              speakers={state.speakers}
              speakerIcons={state.speakerIcons}
              busy={busy}
              onSaved={(s) => setState(s)}
              onRender={() => render([selected.kana])}
              onError={setError}
            />
          ) : pendingByKana.get(kana) ? (
            <PendingView pending={pendingByKana.get(kana)!} />
          ) : (
            <p className="kr-hint">左の仮名を選ぶ。</p>
          )}
        </section>
      </div>}
    </div>
  )
}

function PendingView({ pending }: { pending: KarutaState['pending'][number] }) {
  return (
    <div className="kr-pending-view">
      <h2>{pending.kana}：場面がまだ分からない</h2>
      <ul>{pending.phrases.map((p) => <li key={p}>{p}</li>)}</ul>
      {pending.note && <p>{pending.note}</p>}
      <p className="kr-hint">スプレッドシート（もねち2025）に配信と時刻を書けば、プロジェクトに足して作れる。</p>
    </div>
  )
}

type EditorProps = {
  project: string
  card: CardState
  constants: Constants
  speakers: Record<string, string>
  speakerIcons: Record<string, string>
  busy: boolean
  onSaved: (s: KarutaState) => void
  onRender: () => void
  onError: (msg: string | null) => void
}

function CardEditor({ project, card, constants, speakers, speakerIcons, busy, onSaved, onRender, onError }: EditorProps) {
  const [spec, setSpec] = useState<CardSpec>(() => structuredClone(card.spec))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [clock, setClock] = useState(0) // 再生位置（元の映像のファイルの秒）
  const [length, setLength] = useState(0)
  const [wide, setWide] = useState<RangeWindow | null>(null) // 範囲を直すための前後の映像
  const [loadingWide, setLoadingWide] = useState(false)
  const [follow, setFollow] = useState(true)
  const stopAt = useRef<number | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const update = (patch: Partial<CardSpec>) => {
    setSpec((s) => ({ ...s, ...patch }))
    setDirty(true)
  }
  const L = layoutOf(constants, spec)
  const k = STAGE_W / constants.W
  const subtitles: Subtitle[] = spec.subtitles || []
  const at = spec.at ?? 0.3
  const r = card.rendered
  const v = r?.renderedAt
  // 切り抜く範囲（配信の秒）と、いま流している映像。時刻は time = 切り抜きの先頭からの秒でそろえる
  const range = { start: spec.source?.start ?? card.scene?.start ?? 0, end: spec.source?.end ?? card.scene?.end ?? 0 }
  const media = wide || (card.scene?.cache ? { path: card.scene.cache, start: card.scene.cacheStart ?? card.scene.start } : null)
  const offset = (media?.start ?? range.start) - range.start
  const time = clock + offset
  const mediaEnd = (media?.start ?? range.start) + (length || range.end - range.start)
  const now = () => Math.max(0, round((video.current?.currentTime ?? 0) + offset, 0.05))
  const nowInStream = () => round((video.current?.currentTime ?? 0) + (media?.start ?? 0), 0.05)
  const seek = (t: number) => {
    stopAt.current = null
    if (video.current) video.current.currentTime = Math.max(0, t - offset)
  }
  const cardShown = time >= at
  const activeSubs = subtitles.map((row, i) => ({ row, i })).filter(({ row }) => time >= row[0] && time <= (row[1] ?? Infinity))
  const outside = time < 0 || time > range.end - range.start

  // 範囲を変える。public/data のクリップの札は、配信の区間（source）の札に直す
  const setRange = (next: { start?: number; end?: number }) => {
    if (!card.scene) return
    const base = spec.source || { videoId: card.scene.videoId, start: card.scene.start, end: card.scene.end, title: card.scene.title, uploadDate: card.scene.uploadDate }
    const source = { ...base, ...next }
    const delta = source.start - base.start
    update({ clip: undefined, source, ...(follow && delta ? shiftTimes(spec, delta) : {}) })
  }
  const openWide = async () => {
    if (!card.scene) return
    setLoadingWide(true)
    try {
      onError(null)
      setWide(await loadWindow(project, { videoId: card.scene.videoId, start: range.start, end: range.end }))
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setLoadingWide(false)
    }
  }
  // 範囲の中の from 秒から to 秒までを流す
  const playPart = (from: number, to: number) => {
    seek(from)
    stopAt.current = range.start + to
    void video.current?.play()
  }
  const rangeLength = range.end - range.start

  const save = async (andRender: boolean) => {
    setSaving(true)
    try {
      onError(null)
      const s = await saveCard(project, card.index, range.end > range.start ? trimmedSpec(spec, range.end - range.start) : spec)
      setDirty(false)
      onSaved(s)
      if (andRender) onRender()
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // 札・字幕のドラッグ（出力の座標で書く）
  const pct = (sec: number) => `${Math.min(100, Math.max(0, ((sec - (media?.start ?? range.start)) / Math.max(0.1, mediaEnd - (media?.start ?? range.start))) * 100))}%`
  const drag = (what: 'card' | 'sub' | number) => (ev: ReactPointerEvent<HTMLDivElement>) => {
    ev.preventDefault()
    const el = ev.currentTarget
    el.setPointerCapture(ev.pointerId)
    const origin = what === 'card' ? L.card : what === 'sub' ? L.sub : boxOf(constants, L, subtitles[what][3])!
    const move = (e: PointerEvent) => {
      const x = Math.round(origin.x + (e.clientX - ev.clientX) / k)
      const y = Math.round(origin.y + (e.clientY - ev.clientY) / k)
      if (what === 'card') update({ card: { ...spec.card, x, y } })
      else if (what === 'sub') update({ sub: { ...spec.sub, x, y } })
      else setOptions(what, { x, y })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const patchRow = (i: number, field: 0 | 1 | 2, value: number | string | null) =>
    setRow(i, subtitles[i].map((x, j) => (j === field ? value : x)) as Subtitle)
  const setOptions = (i: number, patch: SubtitleOptions) => {
    const [a, b, text, old] = subtitles[i]
    const next = { ...old, ...patch }
    if (!next.kind) delete next.kind
    if (!next.speaker) delete next.speaker
    if (!next.icon || !next.speaker || !speakerIcons[next.speaker]) delete next.icon
    if (next.x === undefined) delete next.x
    if (next.y === undefined) delete next.y
    setRow(i, Object.keys(next).length ? [a, b, text, next] : [a, b, text])
  }
  const setRow = (i: number, row: Subtitle) => update({ subtitles: subtitles.map((s, j) => (j === i ? row : s)) })

  return (
    <div className="kr-editor">
      <div className="kr-head">
        <h2><span className="kr-big">{card.kana}</span>{spec.phrase}</h2>
        <span className={`kr-badge kr-${status(card)}`}>{STATUS_LABEL[status(card)]}</span>
        {dirty && <span className="kr-badge kr-stale">未保存</span>}
        <span className="kr-grow" />
        <button type="button" disabled={!dirty || saving} onClick={() => save(false)}>保存</button>
        <button type="button" className="kr-primary" disabled={saving || busy} onClick={() => (dirty ? save(true) : onRender())}>
          {dirty ? '保存してこの句を作る' : 'この句を作る'}
        </button>
      </div>
      {card.scene && (
        <p className="kr-scene">
          {card.scene.uploadDate.replace(/(\d{4})(\d\d)(\d\d)/u, '$1/$2/$3')} {card.scene.title}{' '}
          <a href={`https://www.youtube.com/watch?v=${card.scene.videoId}&t=${Math.floor(card.scene.start)}s`} target="_blank" rel="noreferrer">元配信 {Math.floor(card.scene.start)} 秒〜</a>
          {card.scene.kind === 'clip' ? `（public/data: ${card.scene.base}）` : '（配信の区間）'}
        </p>
      )}
      <div className="kr-columns">
        <div className="kr-col">
          <h3>作った動画</h3>
          {r?.mp4 ? (
            <video className="kr-result" src={fileUrl(project, r.mp4, v)} controls poster={r.png ? fileUrl(project, r.png, v) : undefined} />
          ) : (
            <p className="kr-hint">まだ作っていない。「この句を作る」で作る。</p>
          )}
          <h3>位置を直す（札と字幕をドラッグ。元の映像の {fmt(time)} 秒）</h3>
          <div className="kr-stage" style={{ width: STAGE_W, height: (STAGE_W * constants.H) / constants.W }}>
            {media ? (
              <video ref={video} src={fileUrl(project, media.path, media.start)} controls={false} style={zoomStyle(spec.zoom, time, constants, k)}
                onTimeUpdate={(e) => {
                  const el = e.currentTarget
                  setClock(el.currentTime)
                  if (stopAt.current != null && el.currentTime + media.start >= stopAt.current) {
                    el.pause()
                    stopAt.current = null
                  }
                }}
                onLoadedMetadata={(e) => {
                  setLength(e.currentTarget.duration)
                  e.currentTarget.currentTime = Math.max(0, (wide ? 0 : at + 0.5) - offset)
                }} />
            ) : <div className="kr-novideo">元の映像がまだ無い（作ると取得する）</div>}
            <div
              className={`kr-card${cardShown ? '' : ' kr-ghost'}`}
              style={{ left: L.card.x * k, top: L.card.y * k, width: L.card.w * k, height: L.card.h * k }}
              onPointerDown={drag('card')}
              title="読み札（ドラッグで移動）"
            >
              {r?.pngs.read ? <img src={fileUrl(project, r.pngs.read, v)} alt="" draggable={false} /> : <span>{spec.phrase}</span>}
            </div>
            <div
              className="kr-sub"
              style={{ left: L.sub.x * k, top: L.sub.y * k, width: constants.SUB_W * k, height: constants.SUB_H * k }}
              onPointerDown={drag('sub')}
              title="字幕（札が出ている間の位置。ドラッグで移動）"
            >
              {activeSubs.filter(({ row }) => !boxOf(constants, L, row[3])).map(({ row, i }) => (row[3]?.kind === 'comment' ? (
                <p key={i} className="kr-live kr-live-comment" style={{ top: (L.sub.commentY - L.sub.y) * k }}><b>{row[2]}</b></p>
              ) : (
                <p key={i} className="kr-live" style={telopStyle(row[3]?.speaker, speakers)}>{row[2]}</p>
              )))}
            </div>
            {activeSubs.map(({ row, i }) => {
              const box = boxOf(constants, L, row[3])
              const o = row[3]
              return box && (
                <div key={i} className="kr-sub" title="この行だけの位置（ドラッグで移動）" onPointerDown={drag(i)}
                  style={{ left: box.x * k, top: box.y * k, width: box.w * k, height: box.h * k }}>
                  {o?.icon ? (
                    <div className="kr-face" style={{ color: colorOf(o.speaker, speakers) }}>
                      <img src={fileUrl(project, speakerIcons[o.speaker || ''])} alt="" draggable={false} />
                      {row[2].split(' ').map((w, n) => <p key={n} className="kr-live">{w}</p>)}
                    </div>
                  ) : o?.kind === 'comment'
                    ? <p className="kr-live kr-live-comment" style={{ top: 0 }}><b>{row[2]}</b></p>
                    : <p className="kr-live" style={telopStyle(o?.speaker, speakers)}>{row[2]}</p>}
                </div>
              )
            })}
            {outside && <div className="kr-outside">切り抜く範囲の外</div>}
          </div>
          <div className="kr-transport">
            <button type="button" onClick={() => { const el = video.current; if (el) { if (el.paused) void el.play(); else el.pause() } }}>▶ / ❚❚</button>
            <button type="button" onClick={() => seek(at - 0.5)}>札の 0.5 秒前へ</button>
            <div className="kr-track">
              <i style={{ left: pct(range.start), right: `calc(100% - ${pct(range.end)})` }} />
              <input type="range" aria-label="再生位置" min={0} max={length || 1} step={0.01} value={clock}
                onChange={(e) => { stopAt.current = null; if (video.current) video.current.currentTime = Number(e.target.value) }} />
            </div>
          </div>
          <fieldset className="kr-range">
            <legend>切り抜く範囲（配信の秒・緑の帯）</legend>
            {media && (
              <WaveTrim url={fileUrl(project, media.path, media.start)} video={video}
                start={range.start - media.start} end={range.end - media.start} at={range.start + at - media.start}
                onChange={({ start, end }) => {
                  if (start !== undefined) setRange({ start: round(start + media.start, 0.001) })
                  if (end !== undefined) setRange({ end: round(end + media.start, 0.001) })
                }}
                onSeek={(sec) => { stopAt.current = null; if (video.current) video.current.currentTime = sec }} />
            )}
            <div className="kr-row">
              <button type="button" disabled={loadingWide || !card.scene} onClick={openWide}>
                {loadingWide ? '読み込み中…（1 分ほど）' : wide ? '今の範囲の前後 30 秒を読み直す' : '前後 30 秒を読み込む'}
              </button>
              <button type="button" disabled={!media} onClick={() => playPart(0, rangeLength)}>範囲を通して再生</button>
              <button type="button" disabled={!media} onClick={() => playPart(0, Math.min(2, rangeLength))}>頭の 2 秒</button>
              <button type="button" disabled={!media} onClick={() => playPart(Math.max(0, rangeLength - 2), rangeLength)}>終わりの 2 秒</button>
              <label className="kr-inline"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />開始を動かしたら札の秒と字幕も合わせる</label>
            </div>
            <div className="kr-row">
              <label className="kr-inline">開始<input type="number" step={0.1} value={round(range.start, 0.001)} onChange={(e) => setRange({ start: Number(e.target.value) })} /></label>
              <button type="button" disabled={!media} onClick={() => setRange({ start: nowInStream() })}>今を開始に</button>
              <label className="kr-inline">終わり<input type="number" step={0.1} value={round(range.end, 0.001)} onChange={(e) => setRange({ end: Number(e.target.value) })} /></label>
              <button type="button" disabled={!media} onClick={() => setRange({ end: nowInStream() })}>今を終わりに</button>
              <span>長さ {fmt(range.end - range.start)} 秒</span>
            </div>
          </fieldset>
          <p className="kr-hint">札の位置 x {L.card.x} / y {L.card.y}・字幕 x {L.sub.x} / y {L.sub.y}（出力 {constants.W}×{constants.H} の座標）。
            <button type="button" className="kr-link" onClick={() => update({ card: undefined, sub: undefined })}>自動の位置に戻す</button></p>
        </div>
        <div className="kr-col kr-form">
          <label>句（半角空白で読み札の列を分ける）<input value={spec.phrase} onChange={(e) => update({ phrase: e.target.value })} /></label>
          <label>読み（句が漢字で始まるとき。仮名はこの 1 字目）<input value={spec.yomi || ''} onChange={(e) => update({ yomi: e.target.value || undefined })} /></label>
          <div className="kr-row">
            <label>札が出る秒（at）<input type="number" step={0.05} value={at} onChange={(e) => update({ at: Number(e.target.value) })} /></label>
            <button type="button" onClick={() => update({ at: now() })}>今の秒にする</button>
          </div>
          <div className="kr-row">
            <label>札の側
              <select value={spec.side || 'left'} onChange={(e) => update({ side: e.target.value as Side, card: undefined, sub: undefined })}>
                <option value="left">左</option><option value="center">中央</option><option value="right">右</option>
              </select>
            </label>
            <label>札の大きさ<input type="number" step={0.05} min={0.3} max={1.5} value={L.card.scale} onChange={(e) => update({ card: { ...spec.card, scale: Number(e.target.value) } })} /></label>
            <label>字の大きさ（空 = 自動）<input type="number" step={2} min={30} max={300} value={spec.textSize ?? ''} onChange={(e) => update({ textSize: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
          </div>
          {spec.reading && (
            <div className="kr-row">
              <label>朗読の表示にする秒<input type="number" step={0.05} value={spec.reading.from} onChange={(e) => update({ reading: { ...spec.reading!, from: Number(e.target.value) } })} /></label>
              <button type="button" onClick={() => update({ reading: { ...spec.reading!, from: now() } })}>今の秒にする</button>
              <button type="button" onClick={() => update({ reading: undefined })}>朗読の表示をやめる</button>
            </div>
          )}
          <h3>途中から寄る（秒・中央に置く点の x, y・倍率）</h3>
          {spec.zoom ? (
            <div className="kr-row">
              {(['from', 'x', 'y', 'scale'] as const).map((key) => (
                <input key={key} type="number" aria-label={{ from: '寄り始める秒', x: '中央の x', y: '中央の y', scale: '倍率' }[key]}
                  step={{ from: 0.05, x: 10, y: 10, scale: 0.1 }[key]} value={spec.zoom![key]}
                  onChange={(e) => update({ zoom: { ...spec.zoom!, [key]: Number(e.target.value) } })} />
              ))}
              <button type="button" title="寄り始めを今の秒に" onClick={() => update({ zoom: { ...spec.zoom!, from: now() } })}>今</button>
              <button type="button" title="寄りをやめる" onClick={() => update({ zoom: undefined })}>✕</button>
            </div>
          ) : (
            <button type="button" onClick={() => update({ zoom: { from: now(), x: 1440, y: 600, scale: 2 } })}>＋ 今の秒から寄る</button>
          )}
          <h3>声の大きさ（小さい所だけ上げる。秒・秒・dB）</h3>
          {(spec.boost || []).map((row, i) => (
            <div key={i} className="kr-row">
              {([0, 1, 2] as const).map((j) => (
                <input key={j} type="number" aria-label={['開始', '終わり', 'dB'][j]} step={j === 2 ? 1 : 0.05} value={row[j]}
                  onChange={(e) => update({ boost: spec.boost!.map((x, n) => (n === i ? x.map((y, m) => (m === j ? Number(e.target.value) : y)) as [number, number, number] : x)) })} />
              ))}
              <button type="button" title="消す" onClick={() => { const rest = spec.boost!.filter((_, n) => n !== i); update({ boost: rest.length ? rest : undefined }) }}>✕</button>
            </div>
          ))}
          <button type="button" onClick={() => update({ boost: [...(spec.boost || []), [now(), round(now() + 2), 6]] })}>＋ 今の秒から 2 秒を +6 dB</button>
          <h3>字幕（クリップ先頭からの秒。終わりが空なら最後まで）</h3>
          <table className="kr-subs">
            <tbody>
              {subtitles.map((row, i) => (
                <tr key={i} className={time >= row[0] && time <= (row[1] ?? Infinity) ? 'kr-now' : ''}>
                  <td><input type="number" step={0.05} value={row[0]} onChange={(e) => patchRow(i, 0, Number(e.target.value))} />
                    <button type="button" title="開始を今の秒に" onClick={() => patchRow(i, 0, now())}>今</button></td>
                  <td><input type="number" step={0.05} value={row[1] ?? ''} onChange={(e) => patchRow(i, 1, e.target.value === '' ? null : Number(e.target.value))} />
                    <button type="button" title="終わりを今の秒に" onClick={() => patchRow(i, 1, now())}>今</button></td>
                  <td className="kr-text"><input value={row[2]} onChange={(e) => patchRow(i, 2, e.target.value)} /></td>
                  <td>
                    <select aria-label="種類" value={row[3]?.kind || ''} onChange={(e) => setOptions(i, { kind: e.target.value ? 'comment' : undefined, speaker: undefined })}>
                      <option value="">セリフ</option><option value="comment">コメント</option>
                    </select>
                    {row[3]?.kind !== 'comment' && (
                      <select aria-label="話者" value={row[3]?.speaker || ''} style={{ color: row[3]?.speaker ? colorOf(row[3].speaker, speakers) : undefined }} onChange={(e) => setOptions(i, { speaker: e.target.value || undefined })}>
                        <option value="">梢桃音</option>
                        {Object.keys(speakers).map((n) => <option key={n}>{n}</option>)}
                      </select>
                    )}
                    {row[3]?.speaker && speakerIcons[row[3].speaker] && (
                      <label className="kr-inline"><input type="checkbox" checked={!!row[3].icon} onChange={(e) => setOptions(i, { icon: e.target.checked || undefined })} />顔</label>
                    )}
                    {row[3]?.x === undefined && row[3]?.y === undefined
                      ? <button type="button" title="この行だけ別の位置に置く（映像の上でドラッグ）" onClick={() => {
                        const box = boxOf(constants, L, row[3]) || { x: L.sub.x, y: row[3]?.kind === 'comment' ? L.sub.commentY : L.sub.y }
                        setOptions(i, { x: box.x, y: box.y })
                        seek(row[0] + 0.05)
                      }}>位置を分ける</button>
                      : <button type="button" title="字幕の帯の位置に戻す" onClick={() => setOptions(i, { x: undefined, y: undefined })}>帯に戻す</button>}
                  </td>
                  <td><button type="button" onClick={() => seek(row[0])}>▶</button>
                    <button type="button" onClick={() => update({ subtitles: subtitles.filter((_, j) => j !== i) })}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" onClick={() => update({ subtitles: [...subtitles, [now(), null, '']] })}>＋ 今の秒から字幕を足す</button>
        </div>
      </div>
    </div>
  )
}
