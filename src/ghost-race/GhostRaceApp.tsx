import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Basis, Data, Ghost, Job, Mark, Round, State, Stream } from './api'
import { fileUrl, getJob, getState, loadParts, partsGlobal, saveData, startRender } from './api'
import { Preview } from './Preview'

// もねち算の検証動画のデータ入力ページ。ラウンドごとに、もねちの配信・進み（とダイジェストの時刻）・
// 他のライバーのクリア時間を入力し、右でゴースト対決をその場で確かめ、保存・書き出しをする。

const BASIS_LABEL: Record<Basis, string> = { ts: 'タイムスタンプ', wiki: 'wiki', archive: '推定（配信の長さ）' }

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function ytUrl(videoId: string, sec: number) {
  return `https://www.youtube.com/watch?v=${videoId}${Number.isFinite(sec) ? `&t=${Math.floor(sec)}s` : ''}`
}

function median(xs: number[]) {
  const a = [...xs].sort((p, q) => p - q)
  const m = a.length >> 1
  return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : NaN
}

export function GhostRaceApp() {
  const [state, setState] = useState<State | null>(null)
  const [data, setData] = useState<Data | null>(null)
  const [dirty, setDirty] = useState(false)
  const [index, setIndex] = useState(() => Number(new URLSearchParams(location.search).get('round') || 0))
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState<string>('')
  const [job, setJob] = useState<Job | null>(null)
  const [digest, setDigest] = useState(true)
  const [ghostSort, setGhostSort] = useState(false)

  useEffect(() => {
    getState().then((s) => { setState(s); setData(clone(s.data)) }).catch((e: Error) => setMessage(e.message))
    loadParts().then(() => setReady(true)).catch((e: Error) => setMessage(e.message))
  }, [])

  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault() }
    window.addEventListener('beforeunload', onBefore)
    return () => window.removeEventListener('beforeunload', onBefore)
  }, [dirty])

  // 書き出しのジョブを見張る
  const jobTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.state)) return
    jobTimer.current = window.setTimeout(async () => {
      try {
        const next = await getJob(job.id)
        setJob(next)
        if (!['queued', 'running'].includes(next.state)) {
          const s = await getState()
          setState(s)
          setMessage(next.state === 'done' || next.exitCode === 0 ? '書き出しが終わりました' : `書き出しに失敗しました（${next.error || next.state}）`)
        }
      } catch (e) {
        setMessage((e as Error).message)
      }
    }, 2000)
    return () => { if (jobTimer.current) window.clearTimeout(jobTimer.current) }
  }, [job])

  const round = data?.rounds[index]
  const update = useCallback((fn: (r: Round) => void) => {
    setData((d) => {
      if (!d) return d
      const next = clone(d)
      fn(next.rounds[index])
      return next
    })
    setDirty(true)
  }, [index])

  const C = ready ? partsGlobal.GhostRaceConvert : undefined
  const problems = useMemo(() => (C && round ? C.problems(round) : []), [C, round])
  const partRound = useMemo(() => (C && round && !problems.length ? C.toRound(round) : null), [C, round, problems])
  const offsets = useMemo(() => (C && round ? C.streamOffsets(round.streams) : []), [C, round])

  const stats = useMemo(() => {
    if (!C || !round || !partRound) return null
    const secs = round.ghosts.filter((g) => g.use !== false).map((g) => C.sec(g.time)).filter((s) => s > 0)
    const med = median(secs)
    const total = partRound.mone.total
    return { n: secs.length, med, total, ratio: total / med, rank: secs.filter((s) => s < total).length + 1, sure: round.ghosts.filter((g) => g.use !== false && g.basis !== 'archive').length }
  }, [C, round, partRound])

  async function onSave() {
    if (!data) return
    try {
      const s = await saveData(data)
      setState(s)
      setData(clone(s.data))
      setDirty(false)
      setMessage('保存しました')
    } catch (e) {
      setMessage(`保存できません: ${(e as Error).message}`)
    }
  }

  async function onRender(opts: { round?: string; concat?: boolean }) {
    if (dirty) { setMessage('先に保存してください'); return }
    try {
      const { job: j } = await startRender({ ...opts, digest })
      setJob(j)
      setMessage('書き出し中…（ダイジェストの素材を初めて取るときは数分かかります）')
    } catch (e) {
      setMessage(`書き出せません: ${(e as Error).message}`)
    }
  }

  if (!data || !state) return <div className="gr-page"><p>{message || '読み込み中…'}</p></div>
  if (!round) return <div className="gr-page"><p>ラウンドがありません</p></div>

  const render = state.renders.find((r) => r.name.endsWith(`-${round.key}.mp4`))
  const allRender = state.renders.find((r) => r.name === 'all-rounds.mp4')
  const busy = !!job && ['queued', 'running'].includes(job.state)

  const setStream = (i: number, patch: Partial<Stream>) => update((r) => { Object.assign(r.streams[i], patch) })
  const setMark = (i: number, patch: Partial<Mark>) => update((r) => { Object.assign(r.marks[i], patch) })
  const setGhost = (i: number, patch: Partial<Ghost>) => update((r) => { Object.assign(r.ghosts[i], patch) })
  const ghostOrder = round.ghosts.map((_, i) => i)
  if (ghostSort && C) ghostOrder.sort((a, b) => (C.sec(round.ghosts[a].time) || 1e9) - (C.sec(round.ghosts[b].time) || 1e9))

  return (
    <div className="gr-page">
      <header className="gr-head">
        <h1>もねち算 データ入力</h1>
        <nav className="gr-tabs">
          {data.rounds.map((r, i) => {
            const n = C ? C.problems(r).length : 0
            return (
              <button key={r.key} className={i === index ? 'on' : ''} onClick={() => { setIndex(i); history.replaceState(null, '', `?round=${i}`) }}>
                {r.round} {r.title}{n ? <span className="gr-warn"> ⚠{n}</span> : null}{r.use === false ? '（外す）' : ''}
              </button>
            )
          })}
        </nav>
        <div className="gr-actions">
          <button className="gr-primary" disabled={!dirty} onClick={onSave}>{dirty ? '保存' : '保存済み'}</button>
          <label><input type="checkbox" checked={digest} onChange={(e) => setDigest(e.target.checked)} /> ダイジェスト入り</label>
          <button disabled={busy} onClick={() => onRender({ round: round.key })}>このラウンドを書き出す</button>
          <button disabled={busy} onClick={() => onRender({ concat: true })}>全部書き出してつなぐ</button>
          <span className="gr-msg">{busy ? `⏳ ${job?.state}` : ''} {message}</span>
        </div>
      </header>

      <div className="gr-body">
        <main className="gr-form">
          <section>
            <h2>基本</h2>
            <div className="gr-grid">
              <label>ラウンド<input value={round.round} onChange={(e) => update((r) => { r.round = e.target.value })} /></label>
              <label className="wide">ゲーム名<input value={round.title} onChange={(e) => update((r) => { r.title = e.target.value })} /></label>
              <label>動画に入れる<input type="checkbox" checked={round.use !== false} onChange={(e) => update((r) => { r.use = e.target.checked })} /></label>
              <label>予想の見出し<input value={round.guess.label} onChange={(e) => update((r) => { r.guess.label = e.target.value })} /></label>
              <label className="wide">予想の言葉<input value={round.guess.text} onChange={(e) => update((r) => { r.guess.text = e.target.value })} /></label>
              <label>出どころ<input value={round.guess.from} onChange={(e) => update((r) => { r.guess.from = e.target.value })} /></label>
              <label>予想の場面の配信
                <select value={round.guess.stream} onChange={(e) => update((r) => { r.guess.stream = Number(e.target.value) })}>
                  {round.streams.map((s, i) => <option key={i} value={i}>{s.label || `配信 ${i + 1}`}</option>)}
                </select>
              </label>
              <label>予想の場面の時刻<input placeholder="h:mm:ss（空ならゲーム開始の 3 分前）" value={round.guess.at} onChange={(e) => update((r) => { r.guess.at = e.target.value })} /></label>
              <label className="full">出典の一言<input placeholder="空なら「各ライバーの配信アーカイブ…」" value={round.source || ''} onChange={(e) => update((r) => { if (e.target.value) r.source = e.target.value; else delete r.source })} /></label>
            </div>
          </section>

          <section>
            <h2>もねちの配信</h2>
            <p className="gr-note">ゲーム開始〜やめた所を枠ごとに足したものが、ゲーム内の経過時間になります（最後の枠の「やめた所」は使いません）。</p>
            <table className="gr-table">
              <thead><tr><th>名前</th><th>videoId</th><th>ゲーム開始</th><th>やめた所</th><th /></tr></thead>
              <tbody>
                {round.streams.map((s, i) => (
                  <tr key={i}>
                    <td><input value={s.label} onChange={(e) => setStream(i, { label: e.target.value })} /></td>
                    <td><input className="mono" value={s.videoId} onChange={(e) => setStream(i, { videoId: e.target.value.trim() })} /> <a href={ytUrl(s.videoId, C ? C.sec(s.start) : NaN)} target="_blank" rel="noreferrer">▶</a></td>
                    <td><input className="time" value={s.start} onChange={(e) => setStream(i, { start: e.target.value })} /></td>
                    <td><input className="time" value={s.end} onChange={(e) => setStream(i, { end: e.target.value })} /></td>
                    <td><button onClick={() => update((r) => { r.streams.splice(i, 1) })}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button onClick={() => update((r) => { r.streams.push({ label: `${r.streams.length + 1}枠目`, videoId: '', start: '0:05:00', end: '' }) })}>＋ 配信を足す</button>
          </section>

          <section>
            <h2>もねちの進みとダイジェスト</h2>
            <p className="gr-note">時刻は配信の中の h:mm:ss。進みは 0〜1（レーンの位置）。できごとの文字は吹き出しに出て、そこからダイジェストに配信のその時刻（「ダイジェスト」が空なら時刻と同じ）が流れます。最後の行がクリア（進み 1）。</p>
            <table className="gr-table">
              <thead><tr><th>配信</th><th>時刻</th><th>経過</th><th>進み</th><th>できごと（吹き出し）</th><th>ダイジェスト</th><th /></tr></thead>
              <tbody>
                {round.marks.map((m, i) => {
                  const st = round.streams[m.stream]
                  const g = C && st ? offsets[m.stream] + C.sec(m.at) - C.sec(st.start) : NaN
                  const clipSec = C ? C.sec(m.clip || m.at) : NaN
                  return (
                    <tr key={i} className={m.text ? '' : 'gr-quiet'}>
                      <td>
                        <select value={m.stream} onChange={(e) => setMark(i, { stream: Number(e.target.value) })}>
                          {round.streams.map((s, k) => <option key={k} value={k}>{s.label || k + 1}</option>)}
                        </select>
                      </td>
                      <td><input className="time" value={m.at} onChange={(e) => setMark(i, { at: e.target.value })} /></td>
                      <td className="mono dim">{C && Number.isFinite(g) ? C.fmt(g) : '—'}</td>
                      <td><input className="num" type="number" min={0} max={1} step={0.01} value={m.progress} onChange={(e) => setMark(i, { progress: Number(e.target.value) })} /></td>
                      <td><input className="text" value={m.text} onChange={(e) => setMark(i, { text: e.target.value })} /></td>
                      <td>
                        <input className="time" placeholder={m.at} value={m.clip || ''} onChange={(e) => setMark(i, { clip: e.target.value || undefined })} />
                        {st ? <a href={ytUrl(st.videoId, clipSec)} target="_blank" rel="noreferrer" title="YouTube でその時刻を開く">▶</a> : null}
                      </td>
                      <td className="gr-row-btns">
                        <button title="下に行を足す" onClick={() => update((r) => { r.marks.splice(i + 1, 0, { ...r.marks[i], text: '', clip: undefined }) })}>＋</button>
                        <button onClick={() => update((r) => { r.marks.splice(i, 1) })}>×</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <button onClick={() => update((r) => { const last = r.marks[r.marks.length - 1]; r.marks.push({ stream: last?.stream ?? 0, at: last?.at ?? '0:05:00', progress: 1, text: '' }) })}>＋ 末尾に足す</button>
          </section>

          <section>
            <h2>ゴースト（他のライバーのクリア時間）</h2>
            <p className="gr-note">名前・URL・メモは動画には出ません（このページと data.json だけ）。「推定」は薄いゴーストになります。チェックを外すと数えません。</p>
            <label className="gr-inline"><input type="checkbox" checked={ghostSort} onChange={(e) => setGhostSort(e.target.checked)} /> クリア時間の順に並べる</label>
            <table className="gr-table">
              <thead><tr><th>使う</th><th>名前</th><th>クリア時間</th><th>根拠</th><th>URL</th><th>メモ</th><th /></tr></thead>
              <tbody>
                {ghostOrder.map((i) => {
                  const g = round.ghosts[i]
                  return (
                    <tr key={i} className={g.use === false ? 'gr-off' : g.basis === 'archive' ? 'gr-est' : ''}>
                      <td><input type="checkbox" checked={g.use !== false} onChange={(e) => setGhost(i, { use: e.target.checked })} /></td>
                      <td><input value={g.name} onChange={(e) => setGhost(i, { name: e.target.value })} /></td>
                      <td><input className="time" value={g.time} onChange={(e) => setGhost(i, { time: e.target.value })} /></td>
                      <td>
                        <select value={g.basis} onChange={(e) => setGhost(i, { basis: e.target.value as Basis })}>
                          {(Object.keys(BASIS_LABEL) as Basis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
                        </select>
                      </td>
                      <td><input className="url" value={g.url} onChange={(e) => setGhost(i, { url: e.target.value })} />{g.url ? <a href={g.url} target="_blank" rel="noreferrer">▶</a> : null}</td>
                      <td><input className="text" value={g.note} onChange={(e) => setGhost(i, { note: e.target.value })} /></td>
                      <td><button onClick={() => update((r) => { r.ghosts.splice(i, 1) })}>×</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <button onClick={() => update((r) => { r.ghosts.push({ name: '', time: '', basis: 'ts', use: true, url: '', note: '' }) })}>＋ ゴーストを足す</button>
          </section>
        </main>

        <aside className="gr-side">
          {problems.length ? (
            <div className="gr-problems">
              <b>入力の誤り（直すまでプレビュー・書き出しから外れます）</b>
              <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          ) : null}
          {stats && C ? (
            <table className="gr-stats">
              <tbody>
                <tr><th>ゴースト</th><td>{stats.n} 人（うち確認 {stats.sure} 人）</td></tr>
                <tr><th>中央値</th><td>{C.fmt(stats.med)}</td></tr>
                <tr><th>もねち</th><td>{C.fmt(stats.total)}</td></tr>
                <tr><th>倍率</th><td>{stats.ratio.toFixed(2)} 倍（{Math.abs(stats.ratio - 2) <= 0.35 ? '的中' : '大外れ'}）</td></tr>
                <tr><th>順位</th><td>{stats.n + 1} 人中 {stats.rank} 位</td></tr>
              </tbody>
            </table>
          ) : null}
          {ready && partRound ? <Preview round={partRound} /> : <div className="gr-preview-empty">{ready ? 'プレビューなし' : 'パーツを読み込み中…'}</div>}
          {render ? (
            <div className="gr-render">
              <b>書き出した動画</b> <span className="dim">{new Date(render.mtime).toLocaleString()}</span>
              <video key={render.mtime} src={fileUrl(render.name, render.mtime)} controls preload="metadata" />
            </div>
          ) : null}
          {allRender ? <p><a href={fileUrl(allRender.name, allRender.mtime)} target="_blank" rel="noreferrer">全ラウンドをつないだ動画</a></p> : null}
          <p className="dim">データ: {state.dataPath}</p>
        </aside>
      </div>
    </div>
  )
}
