// もねちかるたの確認・編集ページの API（scripts/dev-server/handlers/karuta.js）。
const API = '/__cv'

export type Subtitle = [number, number | null, string]

export type CardSpec = {
  $comment?: string
  phrase: string
  yomi?: string
  kana?: string
  clip?: string
  source?: { videoId: string; start: number; end: number; title?: string; uploadDate?: string }
  at?: number
  side?: 'left' | 'right'
  card?: { x?: number; y?: number; scale?: number }
  sub?: { x?: number; y?: number }
  subtitles?: Subtitle[]
}

export type Layout = {
  card: { x: number; y: number; w: number; h: number; scale: number }
  sub: { x: number; y: number; before: number }
}

export type Rendered = {
  mp4: string | null
  png: string | null
  src: string
  dur: number
  stale: boolean
  renderedAt: string
  pngs: { read: string; subs: { start: number; end: number; text: string; png: string }[] }
}

export type CardState = {
  index: number
  kana: string
  name: string
  spec: CardSpec
  layout: Layout | null
  scene: { kind: 'clip' | 'source'; base: string; videoId: string; start: number; end: number; title: string; uploadDate: string; cache: string | null } | null
  rendered: Rendered | null
}

export type Pending = { kana: string; phrases: string[]; note?: string }

export type KarutaState = {
  name: string
  cards: CardState[]
  pending: Pending[]
  planError: string | null
  full: { mp4: string; mtime: number } | null
  constants: { W: number; H: number; CARD_W: number; CARD_H: number; CARD_MARGIN: number; SUB_W: number; SUB_H: number; SUB_Y: number; KANA_SEC: number; FADE_SEC: number }
}

export type Job = { id: string; state: string; exitCode: number | null; argv: string[]; error: string | null; logPath: string }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error((body as { error?: string }).error || res.statusText)
  }
  return body as T
}

const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// プロジェクト名はページの URL（?project=）から来るので、パスに入れる前にエスケープする。
const projectApi = (project: string) => `${API}/karuta/${encodeURIComponent(project)}`

export const listProjects = () => call<{ projects: string[] }>(`${API}/karuta/projects`)
export const getState = (project: string) => call<KarutaState>(`${projectApi(project)}`)
export const saveCard = (project: string, index: number, card: CardSpec) => call<KarutaState>(`${projectApi(project)}/cards/${index}`, post({ card }))
export const startRender = (project: string, only?: string[]) => call<{ job: Job }>(`${projectApi(project)}/render`, post(only ? { only } : {}))
export const getJob = (id: string) => call<Job>(`${API}/jobs/${encodeURIComponent(id)}`)
export const fileUrl = (project: string, rel: string, v?: string | number) =>
  `${projectApi(project)}/file?path=${encodeURIComponent(rel)}${v ? `&v=${encodeURIComponent(String(v))}` : ''}`
