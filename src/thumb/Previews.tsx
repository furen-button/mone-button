import { useEffect, useRef, useState } from 'react'

// YouTube で並ぶときの大きさ。おすすめの横（PC の関連動画）と、検索結果。
const SIZES = [
  { key: 'side', label: 'おすすめの横', w: 168, h: 94 },
  { key: 'search', label: '検索結果', w: 360, h: 202 },
] as const

// 右下に、一覧で小さく出たときの見え方を 1 つずつ出す（キャンバスを広く隠さないように）。
// 大きさの切り替え・暗い背景と明るい背景・畳むを持ち、選んだものは次に開いたときも使う。
export function Previews({ source, tick, title }: { source: HTMLCanvasElement | null; tick: number; title: string }) {
  const [dark, setDark] = useState(() => localStorage.getItem('thumb.previewDark') !== '0')
  const [which, setWhich] = useState(() => (localStorage.getItem('thumb.previewSize') === 'search' ? 'search' : 'side'))
  const [folded, setFolded] = useState(() => localStorage.getItem('thumb.previewFolded') === '1')
  const shown = SIZES.filter((size) => size.key === which && !folded)
  const refs = useRef<Record<string, HTMLCanvasElement | null>>({})
  useEffect(() => {
    if (!source) {
      return
    }
    for (const size of shown) {
      const canvas = refs.current[size.key]
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) {
        continue
      }
      // 画面の画素の細かさに合わせて縮小する（ブラウザの縮小と同じく、なめらかに）。
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(size.w * ratio)
      canvas.height = Math.round(size.h * ratio)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    }
    // shown は which と folded から決まる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, tick, which, folded])
  return (
    <section className={`th-previews${dark ? ' dark' : ''}`} aria-label="小さい表示">
      <header>
        <span>一覧での見え方</span>
        {SIZES.map((size) => (
          <button
            key={size.key}
            className="th-previewTab"
            aria-pressed={which === size.key}
            title={`${size.label}（${size.w}×${size.h}）`}
            onClick={() => {
              setWhich(size.key)
              setFolded(false)
              localStorage.setItem('thumb.previewSize', size.key)
              localStorage.setItem('thumb.previewFolded', '0')
            }}
          >
            {size.label}
          </button>
        ))}
        <button
          className="th-icon"
          title={dark ? '明るい背景にする' : '暗い背景にする'}
          aria-pressed={dark}
          onClick={() => {
            setDark(!dark)
            localStorage.setItem('thumb.previewDark', dark ? '0' : '1')
          }}
        >
          {dark ? '☾' : '☀'}
        </button>
        <button
          className="th-icon"
          title={folded ? '開く' : '畳む'}
          aria-expanded={!folded}
          onClick={() => {
            setFolded(!folded)
            localStorage.setItem('thumb.previewFolded', folded ? '0' : '1')
          }}
        >
          {folded ? '▴' : '▾'}
        </button>
      </header>
      <div className="th-previewRow">
        {shown.map((size) => (
          <figure key={size.key} className={`th-preview th-preview-${size.key}`}>
            <div className="th-previewThumb" style={{ width: size.w, height: size.h }}>
              <canvas
                ref={(el) => {
                  refs.current[size.key] = el
                }}
                style={{ width: size.w, height: size.h }}
              />
              <span className="th-previewTime">12:34</span>
            </div>
            <figcaption>
              <b>{title || '動画のタイトル'}</b>
              <small>
                {size.label}（{size.w}×{size.h}）
              </small>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}
