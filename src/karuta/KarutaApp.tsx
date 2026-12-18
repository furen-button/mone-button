import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { fileUrl, getJob, getState, listProjects, saveCard, startRender } from './api'
import type { CardSpec, CardState, Job, KarutaState, Subtitle } from './api'

// もねちかるた（karuta-video）の確認・編集ページ。dev 専用なので文言は素の日本語で書く。
// 左に五十音の札の一覧（作った・要再生成・場面不明）、右に選んだ札の「作った動画」と編集（元の映像の上で
// 読み札と字幕をドラッグ、句・時刻・字幕の表）。保存は scripts/karuta-video/projects/<name>.json に書き、
// 「保存して作る」は npm run karutaVideo -- --only <仮名> を dev サーバのジョブで走らせる。

const KANA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわん'
const STAGE_W = 960

type Constants = KarutaState['constants']

const round = (v: number, step = 0.01) => Math.round(v / step) * step
const fmt = (v: number | null | undefined) => (v == null ? '' : String(round(v)))

// scripts/karuta-video/cards.js と同じ既定の置き場所
function defaultLayout(c: Constants, side: 'left' | 'right') {
  const cardX = side === 'right' ? c.W - c.CARD_W - c.CARD_MARGIN : c.CARD_MARGIN
  const free = c.W - c.CARD_W - c.CARD_MARGIN
  const raw = side === 'right' ? (free - c.SUB_W) / 2 : c.CARD_MARGIN + c.CARD_W + (free - c.SUB_W) / 2
  const subX = Math.round(Math.min(Math.max(raw, 0), c.W - c.SUB_W))
  return { cardX, subX, subY: c.SUB_Y }
}

function layoutOf(c: Constants, spec: CardSpec) {
  const side = spec.side || 'left'
  const d = defaultLayout(c, side)
  const scale = spec.card?.scale ?? 1
  const w = Math.round((c.CARD_W * scale) / 2) * 2
  const h = Math.round((c.CARD_H * scale) / 2) * 2
  return {
    card: { x: spec.card?.x ?? d.cardX, y: spec.card?.y ?? Math.round((c.H - h) / 2), w, h, scale },
    sub: { x: spec.sub?.x ?? d.subX, y: spec.sub?.y ?? d.subY },
  }
}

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
    history.replaceState(null, '', url)
  }, [project, kana])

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

  return (
    <div className="kr-shell" data-ready={state ? '1' : undefined}>
      <header className="kr-top">
        <h1>もねちかるた</h1>
        <select value={project} onChange={(e) => setProject(e.target.value)}>
          {projects.map((p) => <option key={p}>{p}</option>)}
        </select>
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
      <div className="kr-main">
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
          {selected && state ? (
            <CardEditor
              key={`${selected.kana}-${selected.rendered?.renderedAt ?? ''}-${JSON.stringify(selected.spec)}`}
              project={project}
              card={selected}
              constants={state.constants}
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
      </div>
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
  busy: boolean
  onSaved: (s: KarutaState) => void
  onRender: () => void
  onError: (msg: string | null) => void
}

function CardEditor({ project, card, constants, busy, onSaved, onRender, onError }: EditorProps) {
  const [spec, setSpec] = useState<CardSpec>(() => structuredClone(card.spec))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [time, setTime] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  const update = (patch: Partial<CardSpec>) => {
    setSpec((s) => ({ ...s, ...patch }))
    setDirty(true)
  }
  const L = layoutOf(constants, spec)
  const k = STAGE_W / constants.W
  const subtitles: Subtitle[] = spec.subtitles || []
  const now = () => round(video.current?.currentTime ?? 0, 0.05)
  const at = spec.at ?? 0.3
  const cardShown = time >= at
  const r = card.rendered
  const v = r?.renderedAt
  const currentSub = r?.pngs.subs.find((s) => time >= s.start && time <= s.end) || r?.pngs.subs[0]
  const srcRel = card.scene?.cache || r?.src

  const save = async (andRender: boolean) => {
    setSaving(true)
    try {
      onError(null)
      const s = await saveCard(project, card.index, spec)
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
  const drag = (what: 'card' | 'sub') => (ev: ReactPointerEvent<HTMLDivElement>) => {
    ev.preventDefault()
    const el = ev.currentTarget
    el.setPointerCapture(ev.pointerId)
    const origin = what === 'card' ? { x: L.card.x, y: L.card.y } : { x: L.sub.x, y: L.sub.y }
    const move = (e: PointerEvent) => {
      const x = Math.round(origin.x + (e.clientX - ev.clientX) / k)
      const y = Math.round(origin.y + (e.clientY - ev.clientY) / k)
      if (what === 'card') update({ card: { ...spec.card, x, y } })
      else update({ sub: { ...spec.sub, x, y } })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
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
            {srcRel ? (
              <video ref={video} src={fileUrl(project, srcRel)} controls={false} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => { e.currentTarget.currentTime = at + 0.5 }} />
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
              {currentSub ? <img src={fileUrl(project, currentSub.png, v)} alt="" draggable={false} /> : <span>字幕</span>}
            </div>
          </div>
          <div className="kr-transport">
            <button type="button" onClick={() => { const el = video.current; if (el) { if (el.paused) void el.play(); else el.pause() } }}>▶ / ❚❚</button>
            <button type="button" onClick={() => { if (video.current) video.current.currentTime = Math.max(0, at - 0.5) }}>札の 0.5 秒前へ</button>
            <input type="range" min={0} max={card.rendered?.dur || (card.scene ? card.scene.end - card.scene.start : 10)} step={0.01} value={time}
              onChange={(e) => { if (video.current) video.current.currentTime = Number(e.target.value) }} />
          </div>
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
              <select value={spec.side || 'left'} onChange={(e) => update({ side: e.target.value as 'left' | 'right', card: undefined, sub: undefined })}>
                <option value="left">左</option><option value="right">右</option>
              </select>
            </label>
            <label>札の大きさ<input type="number" step={0.05} min={0.3} max={1.5} value={spec.card?.scale ?? 1} onChange={(e) => update({ card: { ...spec.card, scale: Number(e.target.value) } })} /></label>
          </div>
          {spec.source && (
            <div className="kr-row">
              <label>配信の開始秒<input type="number" step={0.1} value={spec.source.start} onChange={(e) => update({ source: { ...spec.source!, start: Number(e.target.value) } })} /></label>
              <label>終わり秒<input type="number" step={0.1} value={spec.source.end} onChange={(e) => update({ source: { ...spec.source!, end: Number(e.target.value) } })} /></label>
            </div>
          )}
          <h3>字幕（クリップ先頭からの秒。終わりが空なら最後まで）</h3>
          <table className="kr-subs">
            <tbody>
              {subtitles.map((row, i) => (
                <tr key={i} className={time >= row[0] && time <= (row[1] ?? Infinity) ? 'kr-now' : ''}>
                  <td><input type="number" step={0.05} value={row[0]} onChange={(e) => setRow(i, [Number(e.target.value), row[1], row[2]])} />
                    <button type="button" title="開始を今の秒に" onClick={() => setRow(i, [now(), row[1], row[2]])}>今</button></td>
                  <td><input type="number" step={0.05} value={row[1] ?? ''} onChange={(e) => setRow(i, [row[0], e.target.value === '' ? null : Number(e.target.value), row[2]])} />
                    <button type="button" title="終わりを今の秒に" onClick={() => setRow(i, [row[0], now(), row[2]])}>今</button></td>
                  <td className="kr-text"><input value={row[2]} onChange={(e) => setRow(i, [row[0], row[1], e.target.value])} /></td>
                  <td><button type="button" onClick={() => { if (video.current) video.current.currentTime = row[0] }}>▶</button>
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
