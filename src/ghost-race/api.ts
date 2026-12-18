// もねち算のデータ入力ページの API（scripts/dev-server/handlers/ghost-race.js）と、
// ブラウザで読み込むパーツ（parts/_canvas/util.js・parts/ghost-race/convert.js・draw.js）の型。
const API = '/__cv'

export type Basis = 'ts' | 'wiki' | 'archive'
export type Ghost = { name: string; time: string; basis: Basis; use: boolean; url: string; note: string }
export type Stream = { label: string; videoId: string; start: string; end: string }
export type Mark = { stream: number; at: string; progress: number; text: string; clip?: string }
export type Round = {
  key: string
  round: string
  title: string
  use: boolean
  guess: { label: string; text: string; from: string; stream: number; at: string }
  source?: string
  streams: Stream[]
  marks: Mark[]
  ghosts: Ghost[]
}
export type Data = { rounds: Round[] }
export type Render = { name: string; mtime: number }
export type State = { data: Data; problems: Record<string, string[]>; renders: Render[]; dataPath: string }
export type Job = { id: string; state: string; exitCode: number | null; error: string | null }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error || res.statusText)
  return body as T
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const getState = () => call<State>(`${API}/ghost-race/data`)
export const saveData = (data: Data) => call<State>(`${API}/ghost-race/data`, post({ data }))
export const startRender = (opts: { round?: string; digest?: boolean; concat?: boolean }) => call<{ job: Job }>(`${API}/ghost-race/render`, post(opts))
export const getJob = (id: string) => call<Job>(`${API}/jobs/${id}`)
export const fileUrl = (name: string, v: number) => `${API}/ghost-race/file?name=${encodeURIComponent(name)}&v=${v}`

// ---- パーツ（globalThis に載る） ----
export type PartRound = { key: string; mone: { total: number } } & Record<string, unknown>
export type Part = {
  draw: (ctx: CanvasRenderingContext2D, t: number, opts: unknown, frame: number) => void
  duration: (opts: unknown) => number
  plan: (opts: unknown) => { tGuess: number; tPredict: number; tRace: number; end: number }
}
export type Convert = {
  sec: (v: string | number) => number
  fmt: (s: number) => string
  problems: (r: Round) => string[]
  toRound: (r: Round) => PartRound
  streamOffsets: (s: Stream[]) => number[]
}
type PartsGlobal = { Parts?: Record<string, Part>; GhostRaceConvert?: Convert; PartsAssets?: Record<string, unknown> }
export const partsGlobal = globalThis as unknown as PartsGlobal

const BASE = import.meta.env.BASE_URL
function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.onload = () => resolve()
    el.onerror = () => reject(new Error(`読み込めません: ${src}`))
    document.head.appendChild(el)
  })
}

let partsPromise: Promise<void> | null = null
// パーツのスクリプト・フォント・顔の画像を読み込む（一度だけ）
export function loadParts() {
  if (!partsPromise) {
    partsPromise = (async () => {
      const css = document.createElement('style')
      css.textContent = `@font-face{font-family:'Dela';src:url('${BASE}assets/create-video/fonts/DelaGothicOne-Regular.ttf')}
@font-face{font-family:'RocknRoll';src:url('${BASE}assets/create-video/fonts/RocknRollOne-Regular.ttf')}`
      document.head.appendChild(css)
      for (const f of ['parts/_canvas/util.js', 'parts/ghost-race/convert.js', 'parts/ghost-race/draw.js']) await loadScript(`${BASE}${f}`)
      const face = new Image()
      face.src = `${BASE}assets/face-focus/mone/crop/0002_f00279546_r5_crop.png`
      partsGlobal.PartsAssets = { moneFace: face }
      await Promise.all([
        document.fonts.load("40px 'Dela'", 'あ'),
        document.fonts.load("40px 'RocknRoll'", 'あ'),
        new Promise((r) => { face.onload = r; face.onerror = r }),
      ])
    })()
  }
  return partsPromise
}
