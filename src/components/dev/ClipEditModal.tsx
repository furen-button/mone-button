import { useEffect, useRef, useState } from 'react'
import { generateRuby, saveClipData, transcribeClip } from '../../lib/devDataEditor'
import type { KeyboardEvent } from 'react'
import { normalizeSerifForDisplay } from '../../voiceData'
import type { ClipReview, VoiceClip, VoiceData } from '../../voiceData'
import { normalizeAutoEdit, reviewClip, toFullwidthPunctuation } from '../../../scripts/dev-server/lib/clip-review.js'
import type { AcknowledgeableIssueKind } from '../../../scripts/dev-server/lib/clip-review.js'
import { ClipReviewPanel } from './ClipReviewPanel'
import { SerifSpacingPreview } from './SerifSpacingPreview'
import { SerifTimingEditor } from './SerifTimingEditor'
import { TrimEditor } from './TrimEditor'

// dev 限定のクリップ編集モーダル。本番ビルドには含めない（App 側で import.meta.env.DEV でガード）。
// 文言はローカル開発専用のため i18n を通さず素の日本語で書く。

type ClipEditModalProps = {
  clip: VoiceClip
  categorySuggestions: string[]
  // public/videos に mp4 があるか。undefined は未確認（動画の有無は判定しない）。
  hasVideo?: boolean
  // json と mp4 を trash/ へ退避する。成功したら呼び出し側がモーダルを閉じる。失敗時は例外を投げる。
  onDelete?: (clip: VoiceClip) => Promise<void>
  onClose: () => void
  onSaved: (fileBaseName: string, updated: VoiceData, options?: { cacheBustVideo?: boolean }) => void
}

type SaveStatus = 'idle' | 'saving' | 'error'

// 元動画を今のトリム位置（秒は切り捨て）から開く URL。clipUrl は取り込み時の窓の先頭なので、トリム後はずれる。
function sourceVideoUrl(clip: VoiceClip): string {
  const videoId = encodeURIComponent(clip.videoId)
  return `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(clip.trimming.startTime)}s`
}

// 1:02:03 / 4:05 の形にする（YouTube の表示と同じ）。
function formatSourceTime(seconds: number): string {
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${s}`
  }
  return `${m}:${s}`
}

export function ClipEditModal({ clip, categorySuggestions, hasVideo, onDelete, onClose, onSaved }: ClipEditModalProps) {
  // 表示用に改行・強調記法を落とした serif ではなく JSON の値から始める。そのまま保存しても、
  // まとめ動画のテロップ用の改行と強調記法が消えないように。
  const [serif, setSerif] = useState(clip.rawSerif)
  const [timingDraft, setTimingDraft] = useState<VoiceData['serifTiming'] | null | undefined>(undefined)
  const [timingClip, setTimingClip] = useState(clip)
  // トリム後はサーバがずらした時刻を正本にする。本文の入力は保持する。
  if (timingClip !== clip) {
    setTimingClip(clip)
    setTimingDraft(undefined)
  }
  const [ruby, setRuby] = useState(clip.ruby)
  const [memo, setMemo] = useState(clip.memo)
  const [categories, setCategories] = useState<string[]>(clip.categories)
  // 「このままで良い」の記録。保存するまで JSON には書かない。
  const [review, setReview] = useState<ClipReview>(clip.review ?? {})
  // AI 修正の承認も保存までは保持するだけ。review ではなく autoEdit の削除として送る。
  const [autoEditApproved, setAutoEditApproved] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [generation, setGeneration] = useState<'transcribe' | 'ruby' | null>(null)
  const [generationMessage, setGenerationMessage] = useState('')
  const [generationError, setGenerationError] = useState(false)
  const generationRequest = useRef<AbortController | null>(null)
  // 削除は 2 回押し。1 回目で「もう一度押すと削除」に変わり、4 秒押さなければ戻る。
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => () => {
    generationRequest.current?.abort()
  }, [clip.fileBaseName])

  useEffect(() => {
    if (!deleteArmed) {
      return
    }
    const timer = window.setTimeout(() => setDeleteArmed(false), 4000)
    return () => window.clearTimeout(timer)
  }, [deleteArmed])

  const handleClose = () => {
    generationRequest.current?.abort()
    onClose()
  }

  const handleGenerate = async (kind: 'transcribe' | 'ruby') => {
    if (generationRequest.current) {
      return
    }
    const controller = new AbortController()
    generationRequest.current = controller
    setGeneration(kind)
    setGenerationMessage('')
    setGenerationError(false)
    setStatus('idle')
    try {
      if (kind === 'transcribe') {
        const result = await transcribeClip(clip.fileBaseName, controller.signal)
        if (controller.signal.aborted) {
          return
        }
        setSerif(result.serif)
        setRuby(result.ruby)
        setGenerationMessage('文字起こし結果を入れました（未保存）')
      } else {
        // 読みは表示上の文字から作る（改行で割った語や強調記法の記号を読みに混ぜない）。
        const result = await generateRuby(normalizeSerifForDisplay(serif), controller.signal)
        if (controller.signal.aborted) {
          return
        }
        setRuby(result.ruby)
        setGenerationMessage('serif から読みを作りました（未保存）')
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return
      }
      setGenerationError(true)
      setGenerationMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (generationRequest.current === controller) {
        generationRequest.current = null
        if (!controller.signal.aborted) {
          setGeneration(null)
        }
      }
    }
  }

  const generating = generation !== null
  // 保存・生成・削除のどれかが走っている間は、ほかの書き込み操作を止める。
  const busy = generating || status === 'saving' || deleting

  const handleDelete = async () => {
    if (!onDelete) {
      return
    }
    if (!deleteArmed) {
      setDeleteArmed(true)
      return
    }
    setDeleteArmed(false)
    setDeleting(true)
    setDeleteError('')
    try {
      // 成功すると呼び出し側がモーダルを閉じる（このコンポーネントはアンマウントされる）。
      await onDelete(clip)
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error))
      setDeleting(false)
    }
  }

  // 入力中の値で要対応を判定する（JSON と同じ形にして渡す）。trim の判定は clip の trimming から。
  const reviewResult = reviewClip({ ...clip, serif, ruby, review }, { hasVideo })

  const acknowledge = (kind: AcknowledgeableIssueKind) => {
    setReview((current) => {
      if (kind === 'trim') {
        return { ...current, trim: true }
      }
      if (kind === 'ruby') {
        return { ...current, ruby }
      }
      return { ...current, serif }
    })
  }

  const revoke = (kind: AcknowledgeableIssueKind) => {
    setReview((current) => {
      const next = { ...current }
      delete next[kind]
      return next
    })
  }

  const addCategory = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed || categories.includes(trimmed)) {
      setNewCategory('')
      return
    }
    setCategories((current) => [...current, trimmed])
    setNewCategory('')
  }

  const removeCategory = (value: string) => {
    setCategories((current) => current.filter((entry) => entry !== value))
  }

  const handleNewCategoryKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      addCategory(newCategory)
    }
  }

  const remainingSuggestions = categorySuggestions.filter((option) => !categories.includes(option))

  const handleSave = async () => {
    setGenerationMessage('')
    setStatus('saving')
    setErrorMessage('')

    try {
      const updated = await saveClipData(clip.fileBaseName, {
        serif, ruby, memo, categories, review,
        ...(autoEditApproved ? { autoEdit: null } : {}),
        ...(timingDraft !== undefined ? { serifTiming: timingDraft } : {}),
      })
      onSaved(clip.fileBaseName, updated)
      // 保存できたら閉じる。失敗したときは入力を残したまま開いておく。
      handleClose()
    } catch (error) {
      setStatus('error')
      setErrorMessage(error instanceof Error ? error.message : String(error))
    }
  }

  // 波形の下までスクロールしなくても操作できるよう、削除・閉じる・保存は上部と下部の両方に置く。
  // 削除の 2 回押しは状態を共有するので、上で 1 回押せば下も「もう一度押すと削除」になる。
  const deleteButton = onDelete ? (
    <button
      type="button"
      className={deleteArmed ? 'clip-edit-delete is-armed' : 'clip-edit-delete'}
      onClick={() => void handleDelete()}
      disabled={busy}
      title="json と mp4 を trash/ へ退避します（2 回押し）"
    >
      {deleting ? '削除中…' : deleteArmed ? 'もう一度押すと削除' : '🗑 削除'}
    </button>
  ) : null

  const closeButton = (
    <button type="button" className="clip-edit-cancel" onClick={handleClose}>
      閉じる
    </button>
  )

  const saveButton = (
    <button
      type="button"
      className="clip-edit-save"
      onClick={() => void handleSave()}
      disabled={busy}
    >
      {status === 'saving' ? '保存中…' : '保存'}
    </button>
  )

  return (
    // 外側を押しても閉じない。入力中の誤クリックや、波形のハンドルを外までドラッグして離したときの
    // click（押した要素と離した要素の共通の親 = 背景に飛ぶ）で編集が消えないようにする。
    <div className="clip-edit-backdrop" role="presentation">
      <section
        className="clip-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-label="クリップ編集"
      >
        <header className="clip-edit-header">
          <div className="clip-edit-header-text">
            <h2 className="clip-edit-title">クリップ編集 <span className="clip-edit-badge">DEV</span></h2>
            <p className="clip-edit-filename">{clip.fileBaseName}.json</p>
            <div className="clip-edit-links">
              <a
                className="clip-edit-link"
                href={sourceVideoUrl(clip)}
                target="_blank"
                rel="noreferrer"
                title={`${clip.videoFile.metadata.title}（今のトリム位置から再生）`}
              >
                ▶️ 元動画を開く（{formatSourceTime(clip.trimming.startTime)} から）
              </a>
              <a
                className="clip-edit-link"
                href={`${import.meta.env.BASE_URL}crop.html?clip=${encodeURIComponent(clip.fileBaseName)}`}
                target="_blank"
                rel="noopener"
                title="このクリップのキーフレーム切り出し（effects.camera）を別タブで編集する"
              >
                🖼️ 切り出しツールで開く
              </a>
            </div>
          </div>
          <div className="clip-edit-header-actions">
            {status === 'error' ? <span className="clip-edit-header-status is-error">⚠ 保存に失敗しました</span> : null}
            {deleteError ? <span className="clip-edit-header-status is-error">⚠ 削除に失敗しました</span> : null}
            {deleteButton}
            {closeButton}
            {saveButton}
          </div>
        </header>

        <ClipReviewPanel
          result={reviewResult}
          review={review}
          savedReview={clip.review}
          autoEdit={normalizeAutoEdit(clip.autoEdit)}
          current={{ serif, ruby, categories, trimming: clip.trimming }}
          autoEditApproved={autoEditApproved}
          onAutoEditApprovalChange={setAutoEditApproved}
          disabled={busy}
          onAcknowledge={acknowledge}
          onRevoke={revoke}
        />

        <TrimEditor clip={clip} hasVideo={hasVideo} onSaved={onSaved} />

        <div className="clip-edit-field">
          <div className="clip-edit-label-row">
            <label className="clip-edit-label" htmlFor="clip-edit-serif">serif（セリフ）</label>
            <button
              type="button"
              className="clip-edit-generate"
              disabled={busy || hasVideo === false}
              title={hasVideo === false ? '動画が未ダウンロードのため文字起こしできません' : undefined}
              onClick={() => void handleGenerate('transcribe')}
            >
              {generation === 'transcribe' ? '文字起こし中…' : '🎤 文字起こし'}
            </button>
          </div>
          <textarea
            id="clip-edit-serif"
            className="clip-edit-textarea"
            disabled={generating}
            rows={3}
            value={serif}
            onChange={(event) => setSerif(event.target.value)}
          />
          <SerifSpacingPreview
            serif={serif}
            disabled={busy}
            onFullwidthPunctuation={() => setSerif((current) => toFullwidthPunctuation(current))}
          />
        </div>

        <SerifTimingEditor
          key={`${clip.fileBaseName}:${clip.videoPath}:${JSON.stringify(clip.serifTiming)}`}
          clip={clip}
          serif={serif}
          timing={timingDraft === undefined ? clip.serifTiming : timingDraft ?? undefined}
          dirty={timingDraft !== undefined}
          hasVideo={hasVideo}
          disabled={busy}
          onChange={setTimingDraft}
        />

        <div className="clip-edit-field">
          <div className="clip-edit-label-row">
            <label className="clip-edit-label" htmlFor="clip-edit-ruby">ruby（読み・並び替えキー）</label>
            <button type="button" className="clip-edit-generate" disabled={busy} onClick={() => void handleGenerate('ruby')}>
              {generation === 'ruby' ? '読みを生成中…' : 'serif から読みを作る'}
            </button>
          </div>
          <input
            className="clip-edit-input"
            type="text"
            id="clip-edit-ruby"
            disabled={generating}
            value={ruby}
            onChange={(event) => setRuby(event.target.value)}
          />
        </div>

        {generationMessage ? <p className={`clip-edit-status ${generationError ? 'is-error' : 'is-saved'}`} role={generationError ? 'alert' : 'status'}>{generationMessage}</p> : null}

        <label className="clip-edit-field">
          <span className="clip-edit-label">memo（メモ）</span>
          <input
            className="clip-edit-input"
            type="text"
            value={memo}
            onChange={(event) => setMemo(event.target.value)}
          />
        </label>

        <div className="clip-edit-field">
          <span className="clip-edit-label">categories（カテゴリ）</span>
          <div className="clip-edit-chips">
            {categories.length > 0 ? (
              categories.map((category) => (
                <span className="clip-edit-chip" key={category}>
                  {category}
                  <button
                    type="button"
                    className="clip-edit-chip-remove"
                    aria-label={`${category} を削除`}
                    onClick={() => removeCategory(category)}
                  >
                    ×
                  </button>
                </span>
              ))
            ) : (
              <span className="clip-edit-chips-empty">カテゴリなし</span>
            )}
          </div>
          <div className="clip-edit-category-add">
            <input
              className="clip-edit-input"
              type="text"
              value={newCategory}
              placeholder="カテゴリを追加して Enter"
              onChange={(event) => setNewCategory(event.target.value)}
              onKeyDown={handleNewCategoryKeyDown}
            />
            <button type="button" className="clip-edit-add-button" onClick={() => addCategory(newCategory)}>
              追加
            </button>
          </div>
          {remainingSuggestions.length > 0 ? (
            <div className="clip-edit-suggestions">
              <span className="clip-edit-suggestions-label">既存:</span>
              {remainingSuggestions.map((option) => (
                <button
                  type="button"
                  className="clip-edit-suggestion"
                  key={option}
                  onClick={() => addCategory(option)}
                >
                  ＋{option}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {status === 'error' ? <p className="clip-edit-status is-error">⚠ {errorMessage}</p> : null}
        {deleteError ? <p className="clip-edit-status is-error">⚠ 削除に失敗しました: {deleteError}</p> : null}

        <div className="clip-edit-actions">
          {deleteButton}
          {closeButton}
          {saveButton}
        </div>
      </section>
    </div>
  )
}
