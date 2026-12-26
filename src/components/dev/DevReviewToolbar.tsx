import { useEffect, useState } from 'react'
import {
  ISSUE_ICONS,
  ISSUE_KINDS,
  ISSUE_LABELS,
} from '../../../scripts/dev-server/lib/clip-review.js'
import type { ClipIssueKind, ReviewSummary } from '../../../scripts/dev-server/lib/clip-review.js'

// dev 限定。並び替えの下に、要対応のクリップ数と種類ごとの件数を出し、種類で一覧を絞り込む。
// 件数はカテゴリで絞る前の全クリップで数える。絞り込み中はカテゴリの選択を無視して、その種類の
// 要対応をすべて見せる（カテゴリで隠れて数が合わないのを避ける）。
// 文言はローカル開発専用のため i18n を通さず素の日本語で書く。

const KIND_TITLES: Record<ClipIssueKind, string> = {
  video: 'public/videos に mp4 が無い（npm run download で取得）',
  generated: 'ツールが自動で作ったクリップ。人が確かめて直し、編集モーダルで「確認した」→保存',
  auto: 'AI が自動で直したクリップ。動画と serif を確認して編集モーダルで承認',
  trim: 'trimming.original が無く、取り込み時の 30 秒の窓のまま',
  ruby: 'ruby にひらがな・長音・数字・英字以外の文字がある、または空',
  serif: 'serif に半角スペース無しで 15 字を超える区間がある',
}

// dev 専用のページ。URL を覚えていなくても開けるよう、別タブで開くリンクを置く。
const DEV_PAGES = [
  { href: `${import.meta.env.BASE_URL}thumb.html`, icon: '🎨', label: 'サムネイル', title: 'まとめ動画のサムネイルを作る（thumb.html）' },
  { href: `${import.meta.env.BASE_URL}crop.html`, icon: '🖼️', label: '切り出しツール', title: '動画をドロップして枠とキーフレームで切り出す（crop.html）' },
  { href: `${import.meta.env.BASE_URL}karuta.html`, icon: '🀄', label: 'もねちかるた', title: 'かるた動画の札を句ごとに確認・編集・作成する（karuta.html）' },
  { href: `${import.meta.env.BASE_URL}ghost-race.html`, icon: '👻', label: 'もねち算', title: 'もねち算の検証動画のデータを入力し、ゴースト対決を確かめて書き出す（ghost-race.html）' },
  { href: `${import.meta.env.BASE_URL}editor.html`, icon: '🎬', label: '設定エディタ', title: 'createVideo のプリセットを編集・プレビュー・ビルドする（editor.html）' },
]

// やられ集（yarare）の確認ページ。プロジェクトは dev サーバに聞く（設定と選択のあるもの）。
// same-spot（3 画面同時のやられ集）も同じ形で返す。
function useProjects(kind: 'yarare' | 'same-spot'): string[] {
  const [projects, setProjects] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    fetch(`/__cv/${kind}/projects`)
      .then((res) => (res.ok ? res.json() : { projects: [] }))
      .then((data: { projects?: unknown }) => {
        if (alive && Array.isArray(data.projects)) {
          setProjects(data.projects.filter((name): name is string => typeof name === 'string'))
        }
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [kind])
  return projects
}

// 確認ページのあるプリセットだけを dev サーバから取得する（punch = オチの演出、edits = クリップごとの編集）。
function useReviewPresets(kind: 'punch' | 'edits'): string[] {
  const [presets, setPresets] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(`/__cv/${kind}/presets`)
      .then((res) => res.ok ? res.json() : { presets: [] })
      .then((data: { presets?: unknown }) => {
        if (alive && Array.isArray(data.presets)) {
          setPresets(data.presets.filter((name): name is string => typeof name === 'string'));
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [kind]);
  return presets;
}

type DevReviewToolbarProps = {
  summary: ReviewSummary
  totalClips: number
  videosLoaded: boolean
  filter: ReadonlySet<ClipIssueKind> | null
  onToggleKind: (kind: ClipIssueKind) => void
  onToggleAll: () => void
}

export function DevReviewToolbar({ summary, totalClips, videosLoaded, filter, onToggleKind, onToggleAll }: DevReviewToolbarProps) {
  const yarareProjects = useProjects('yarare')
  const sameSpotProjects = useProjects('same-spot')
  const punchPresets = useReviewPresets('punch');
  const editPresets = useReviewPresets('edits');
  const pages = [
    ...DEV_PAGES,
    ...yarareProjects.map((name) => ({
      href: `/__cv/yarare/${encodeURIComponent(name)}/review`,
      icon: '💀',
      label: `やられ確認: ${name}`,
      title: `やられ集 ${name} の確認ページ（範囲・セリフ・出る時刻を直して保存）`,
    })),
    ...sameSpotProjects.map((name) => ({
      href: `/__cv/same-spot/${encodeURIComponent(name)}/review`,
      icon: '🎞️',
      label: `3 画面やられ集: ${name}`,
      title: `${name} の止め絵・字幕・使う範囲・寄りを直して保存・書き出し`,
    })),
    ...punchPresets.map((name) => ({
      href: `/__cv/punch/${encodeURIComponent(name)}/review`,
      icon: '💥',
      label: `オチの調整: ${name}`,
      title: `オチの時刻を調整して ${name} に保存`,
    })),
    ...editPresets.map((name) => ({
      href: `/__cv/edits/${encodeURIComponent(name)}/review`,
      icon: '🎬',
      label: `編集の確認: ${name}`,
      title: `${name} のテロップ・演出・映像の加工・効果音をクリップごとに選んで保存`,
    })),
  ]
  const allActive = filter !== null && ISSUE_KINDS.every((kind) => filter.has(kind))

  let note = 'バッジの付いたカードが要対応です。種類を押すとその種類だけに絞り込みます。'
  if (filter) {
    note = '絞り込み中はカテゴリの選択を無視して、その種類の要対応をすべて表示します。'
  } else if (!videosLoaded) {
    note = '動画の有無を確認しています…'
  }

  return (
    <section className="dev-review-toolbar" aria-label="要対応クリップ（DEV）">
      <span className="dev-review-label">
        <span className="clip-edit-badge">DEV</span>
        要対応 {summary.total} / {totalClips} 件
      </span>
      <div className="dev-review-chips" role="group" aria-label="要対応の種類で絞り込む">
        <button
          type="button"
          className={`dev-review-chip is-all ${allActive ? 'is-active' : ''}`}
          aria-pressed={allActive}
          onClick={onToggleAll}
        >
          要対応のみ
        </button>
        {ISSUE_KINDS.map((kind) => {
          const active = filter?.has(kind) ?? false
          return (
            <button
              type="button"
              className={`dev-review-chip is-${kind} ${active ? 'is-active' : ''}`}
              key={kind}
              aria-pressed={active}
              title={KIND_TITLES[kind]}
              onClick={() => onToggleKind(kind)}
            >
              <span aria-hidden="true">{ISSUE_ICONS[kind]}</span> {ISSUE_LABELS[kind]}
              <span className="dev-review-count">{kind === 'video' && !videosLoaded ? '…' : summary.counts[kind]}</span>
            </button>
          )
        })}
      </div>
      <nav className="dev-review-links" aria-label="dev 専用のページ">
        {pages.map((page) => (
          <a
            key={page.href}
            className="dev-review-chip dev-review-link"
            href={page.href}
            target="_blank"
            rel="noopener"
            title={page.title}
          >
            <span aria-hidden="true">{page.icon}</span> {page.label}
          </a>
        ))}
      </nav>
      <p className="dev-review-note">{note}</p>
    </section>
  )
}
