"use client"

import { useState, useCallback } from "react"
import { useTheme } from "@/contexts/theme-context"
import { getThemeColor } from "@/lib/theme-utils"
import { SectionEditorCanvas } from "./section-editor-canvas"
import { SectionEditorHeader } from "./section-editor-header"
import { CustomSectionView } from "@/components/sections/custom-section-view"
import type { CustomSection } from "@/data/custom-sections"

interface Actor {
  nickname: string
  role: string
}

interface SectionEditorPageProps {
  section: CustomSection | null  // null = создание нового
  actor: Actor
  onSave: (section: CustomSection) => Promise<string | null>  // null = success, string = error message
  onCancel: () => void
}

export function SectionEditorPage({
  section,
  actor,
  onSave,
  onCancel,
}: SectionEditorPageProps) {
  const { theme } = useTheme()
  const tieColor = getThemeColor(theme.colorTheme)
  const isDark = theme.mode === "dark"

  const [draft, setDraft] = useState<CustomSection>(() => {
    if (section) return { ...section, content: [...section.content] }
    return {
      id: `custom-${Date.now()}`,
      title: "Новый раздел",
      icon: "FileText",
      content: [],
      hidden_from_roles: [],
      is_hidden: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      created_by: actor.nickname,
      updated_by: actor.nickname,
      section_order: 0,
    }
  })

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const handleSave = useCallback(async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const err = await onSave(draft)
      if (err) setSaveError(err)
    } finally {
      setSaving(false)
    }
  }, [draft, onSave])

  return (
    <div className="space-y-0">
      {/* Sticky header bar inside the content area — no extra sidebar */}
      <div
        className={`sticky top-0 z-40 border-b rounded-t-2xl ${isDark ? "border-white/10" : "border-black/10"}`}
        style={{ backgroundColor: isDark ? "rgba(10,10,10,0.95)" : "rgba(255,255,255,0.97)" }}
      >
        <SectionEditorHeader
          draft={draft}
          onDraftChange={setDraft}
          onSave={handleSave}
          onCancel={onCancel}
          saving={saving}
          isNew={!section}
          tieColor={tieColor}
          isDark={isDark}
        />
      </div>

      <div className={`mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${isDark ? "border-white/10 bg-white/[0.03] text-white/65" : "border-black/10 bg-black/[0.02] text-black/60"}`}>
        <span className="font-medium">Структура раздела</span>
        <span aria-live="polite">Блоков: {draft.content.length}</span>
      </div>

      {saveError && (
        <div role="alert" className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-red-500/40 px-4 py-2.5 text-xs text-red-400" style={{ backgroundColor: "rgba(239,68,68,0.08)" }}>
          <span className="flex-1">{saveError}</span>
          <button type="button" aria-label="Скрыть сообщение об ошибке" onClick={() => setSaveError(null)} className="text-red-400 hover:text-red-300">Закрыть</button>
        </div>
      )}

      <div className="grid items-start gap-5 px-4 pt-4 pb-8 lg:grid-cols-2">
        <section aria-label="Редактирование блоков раздела" className="min-w-0">
          <div className={`mb-3 flex items-center justify-between rounded-xl border px-4 py-3 ${isDark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]"}`}>
            <div>
              <h2 className="text-sm font-semibold">Редактор блоков</h2>
              <p className={`mt-1 text-xs ${isDark ? "text-white/50" : "text-black/45"}`}>Добавляйте и переставляйте элементы</p>
            </div>
            <span className="rounded-full px-2.5 py-1 text-xs font-medium" style={{ backgroundColor: `${tieColor}20`, color: tieColor }}>{draft.content.length} блоков</span>
          </div>
          <SectionEditorCanvas
            blocks={draft.content}
            onChange={(content) => setDraft((d) => ({ ...d, content }))}
            tieColor={tieColor}
            isDark={isDark}
          />
        </section>
        <aside aria-label="Предпросмотр раздела" className={`min-w-0 rounded-2xl border p-4 lg:sticky lg:top-24 ${isDark ? "border-white/10 bg-white/[0.025]" : "border-black/10 bg-white/65"}`}>
          <div className={`mb-4 flex items-center justify-between border-b pb-3 ${isDark ? "border-white/10" : "border-black/10"}`}>
            <div>
              <h2 className="text-sm font-semibold">Предпросмотр</h2>
              <p className={`mt-1 text-xs ${isDark ? "text-white/50" : "text-black/45"}`}>Так раздел увидят пользователи</p>
            </div>
            <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: tieColor }} />
          </div>
          <CustomSectionView section={draft} />
        </aside>
      </div>
    </div>
  )
}
