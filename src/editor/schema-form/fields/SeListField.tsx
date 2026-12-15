import { useFieldSetter, useFieldValue } from './fieldUtils'

type SeListFieldProps = {
  path: string[]
}

type Se = {
  file: string
  at: number
  volume: number
}

// SE の一覧（開演の OP など）。1 行が 1 つの SE で、ファイル・鳴らす秒・音量を持つ。配列ごと書き換える。
export function SeListField({ path }: SeListFieldProps) {
  const value = useFieldValue(path)
  const setValue = useFieldSetter(path)
  const items = toSeList(value)

  const update = (index: number, patch: Partial<Se>) => {
    setValue(items.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }
  const numberInput = (index: number, key: 'at' | 'volume', unit: string, step: string) => (
    <label className="cv-unitInput">
      <input
        className="cv-input"
        type="number"
        min={0}
        step={step}
        value={items[index][key]}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next) && next >= 0) {
            update(index, { [key]: next })
          }
        }}
      />
      <span>{unit}</span>
    </label>
  )

  return (
    <div className="cv-outlinesControl">
      {items.map((item, index) => (
        <div className="cv-outlineRow" key={index}>
          <input
            className="cv-input"
            type="text"
            value={item.file}
            placeholder="assets/create-video/se/….mp3"
            onChange={(event) => update(index, { file: event.target.value })}
          />
          {numberInput(index, 'at', '秒から', '0.05')}
          {numberInput(index, 'volume', '倍', '0.05')}
          <button
            type="button"
            className="cv-iconButton"
            aria-label="この SE を外す"
            onClick={() => setValue(items.filter((_, i) => i !== index))}
          >
            ×
          </button>
        </div>
      ))}
      <button type="button" className="cv-button" onClick={() => setValue([...items, { file: '', at: 0, volume: 1 }])}>
        ＋ SE を足す
      </button>
    </div>
  )
}

function toSeList(value: unknown): Se[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.map((item) => {
    const record = item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    return {
      file: typeof record.file === 'string' ? record.file : '',
      at: typeof record.at === 'number' ? record.at : 0,
      volume: typeof record.volume === 'number' ? record.volume : 1,
    }
  })
}
