// もねちかるたの確認・編集ページの API（scripts/dev-server/handlers/karuta.js）。
const API = '/__cv'

// 字幕の行の設定。kind: comment = コメント欄風の吹き出し、speaker = 話者の名前（speakers）か #RRGGBB、
// icon = 話者の顔を上に出す、x / y = この行だけの位置（出力の座標。無ければ字幕の帯）
export type SubtitleOptions = { kind?: 'comment'; speaker?: string; icon?: true; x?: number; y?: number }
export type Subtitle = [number, number | null, string, SubtitleOptions?]
export type Side = 'left' | 'center' | 'right'

export type CardSpec = {
  $comment?: string
  phrase: string
  yomi?: string
  kana?: string
  clip?: string
  source?: { videoId: string; start: number; end: number; title?: string; uploadDate?: string }
  at?: number
  side?: Side
  textSize?: number
  boost?: [number, number, number][] // 区間ごとの声の上げ下げ [開始, 終わり, dB]
  zoom?: { from: number; x: number; y: number; scale: number } // 途中から寄る（x, y は中央に置く点）
  // 別の場面のコマを枠付きで重ねる（設定は JSON で書く）
  picture?: { videoId: string; at: number; crop: { x: number; y: number; w: number; h: number }; x: number; y: number; w: number; from?: number; to?: number }
  // 途中から朗読動画の見た目にする（左に本人の切り出し、右に縦書きの台本）
  reading?: { from: number; title?: string; avatar: { x: number; y: number; w: number; h: number } }
  card?: { x?: number; y?: number; scale?: number }
  sub?: { x?: number; y?: number }
  subtitles?: Subtitle[]
}

export type Layout = {
  card: { x: number; y: number; w: number; h: number; scale: number }
  sub: { x: number; y: number; before: number; commentY: number }
}

export type Rendered = {
  mp4: string | null
  png: string | null
  src: string
  dur: number
  stale: boolean
  renderedAt: string
  pngs: { read: string; subs: { start: number; end: number; text: string; png: string; comment?: boolean }[] }
}

export type CardState = {
  index: number
  kana: string
  name: string
  spec: CardSpec
  layout: Layout | null
  scene: { kind: 'clip' | 'source'; base: string; videoId: string; start: number; end: number; title: string; uploadDate: string; cache: string | null; cacheStart: number | null } | null
  rendered: Rendered | null
}

export type Pending = { kana: string; phrases: string[]; note?: string }

export type KarutaState = {
  name: string
  cards: CardState[]
  pending: Pending[]
  planError: string | null
  speakers: Record<string, string>
  speakerIcons: Record<string, string>
  fonts: { list: string[]; brush: string; pop: string }
  full: { mp4: string; mtime: number } | null
  constants: { W: number; H: number; CARD_W: number; CARD_H: number; CARD_MARGIN: number; SUB_W: number; SUB_H: number; SUB_Y: number; FACE_W: number; FACE_H: number; KANA_SEC: number; FADE_SEC: number }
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
export const saveStyle = (project: string, style: { fonts?: { brush: string; pop: string }; speakers?: Record<string, string> }) =>
  call<KarutaState>(`${projectApi(project)}/style`, post(style))
export type RangeWindow = { path: string; start: number }
export const loadWindow = (project: string, range: { videoId: string; start: number; end: number }) =>
  call<RangeWindow>(`${projectApi(project)}/window`, post(range))
export const startRender = (project: string, only?: string[]) => call<{ job: Job }>(`${projectApi(project)}/render`, post(only ? { only } : {}))
export const getJob = (id: string) => call<Job>(`${API}/jobs/${encodeURIComponent(id)}`)
export const fileUrl = (project: string, rel: string, v?: string | number) =>
  `${projectApi(project)}/file?path=${encodeURIComponent(rel)}${v ? `&v=${encodeURIComponent(String(v))}` : ''}`

// 札の案（scripts/karuta-video/candidates/<project>.json）
export type Round = '第1回' | '第2回' | '第3回' | '予備'
export type Choice = '' | '採用' | '検討' | '見送り'
export type Candidate = {
  id: string
  kana: string
  round: Round
  phrase: string
  rating: '◎' | '○' | '△'
  status: string
  note?: string
  videoId: string
  at: number
  title: string
  uploadDate: string
  clip?: string
  choice?: Choice
  memo?: string
  range?: [number | null, number | null]
  card?: CardSpec // 前に作った札の設定の控え
  preview: { path: string | null; start: number } | null
}
export type CandidatePatch = Partial<Pick<Candidate, 'phrase' | 'round' | 'choice' | 'memo'>> & { range?: Candidate['range'] | null }

export const listCandidates = (project: string) => call<{ candidates: Candidate[] }>(`${projectApi(project)}/candidates`)
export const saveCandidate = (project: string, id: string, patch: CandidatePatch) =>
  call<Candidate>(`${projectApi(project)}/candidates/${encodeURIComponent(id)}`, post(patch))
