import type { AlignKind } from '../../scripts/create-video/thumbnail-geometry.js'

// 整列と等間隔のボタン。1 つだけ選んでいるときはキャンバスに、2 つ以上ならそれらの外接矩形に揃える。
// 等間隔は 3 つ以上のとき。
function Icon({ kind }: { kind: AlignKind | 'dx' | 'dy' }) {
  // 16×16 の線画。線は基準、四角は揃える物。
  const shapes: Record<string, string> = {
    left: 'M2 1v14 M4 4h9v3H4z M4 9h6v3H4z',
    hcenter: 'M8 1v14 M3 4h10v3H3z M5 9h6v3H5z',
    right: 'M14 1v14 M3 4h9v3H3z M6 9h6v3H6z',
    top: 'M1 2h14 M4 4h3v9H4z M9 4h3v6H9z',
    vcenter: 'M1 8h14 M4 3h3v10H4z M9 5h3v6H9z',
    bottom: 'M1 14h14 M4 3h3v9H4z M9 6h3v6H9z',
    dx: 'M1 2v12 M15 2v12 M5 4h2v8H5z M9 4h2v8H9z',
    dy: 'M2 1h12 M2 15h12 M4 5h8v2H4z M4 9h8v2H4z',
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={shapes[kind]} fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

const ALIGN: { kind: AlignKind; label: string }[] = [
  { kind: 'left', label: '左揃え' },
  { kind: 'hcenter', label: '左右中央' },
  { kind: 'right', label: '右揃え' },
  { kind: 'top', label: '上揃え' },
  { kind: 'vcenter', label: '上下中央' },
  { kind: 'bottom', label: '下揃え' },
]

export function AlignBar({
  count,
  onAlign,
  onDistribute,
}: {
  count: number
  onAlign: (kind: AlignKind) => void
  onDistribute: (axis: 'x' | 'y') => void
}) {
  const base = count > 1 ? '選んだ範囲' : 'キャンバス'
  return (
    <div className="th-alignBar" role="toolbar" aria-label="整列">
      {ALIGN.map((a) => (
        <button
          key={a.kind}
          className="th-icon"
          title={`${a.label}（${base}に）`}
          aria-label={a.label}
          disabled={count === 0}
          onClick={() => onAlign(a.kind)}
        >
          <Icon kind={a.kind} />
        </button>
      ))}
      <span className="th-sep" />
      <button
        className="th-icon"
        title="横に等間隔（3 つ以上）"
        aria-label="横に等間隔"
        disabled={count < 3}
        onClick={() => onDistribute('x')}
      >
        <Icon kind="dx" />
      </button>
      <button
        className="th-icon"
        title="縦に等間隔（3 つ以上）"
        aria-label="縦に等間隔"
        disabled={count < 3}
        onClick={() => onDistribute('y')}
      >
        <Icon kind="dy" />
      </button>
    </div>
  )
}
