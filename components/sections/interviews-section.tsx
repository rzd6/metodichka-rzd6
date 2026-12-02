"use client"

import { contentData } from "@/data/content"
import { Copy, Check, Briefcase, ChevronDown } from "lucide-react"
import { useState, useEffect } from "react"
import { useTheme } from "@/contexts/theme-context"
import { getThemeColor } from "@/lib/theme-utils"
import { clipboardCopy } from "@/lib/clipboard"
import { formatReportText } from "@/lib/report-text"
import type { UserGender } from "@/data/roles"
import { getBuiltinOverrides } from "@/data/custom-sections"

function getUserReportPrefs(): { gender: UserGender } {
  try {
    const u = JSON.parse(localStorage.getItem("currentUser") || "null")
    return { gender: u?.gender === "female" ? "female" : "male" }
  } catch {
    return { gender: "male" }
  }
}

export function InterviewsSection() {
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null)
  const [collapsedInterviewIds, setCollapsedInterviewIds] = useState<Set<string>>(
    () => new Set(contentData.interviews.map((interview) => interview.id)),
  )
  const [contentOverride, setContentOverride] = useState<any>(null)
  const { theme } = useTheme()

  useEffect(() => {
    const load = () => getBuiltinOverrides().then((ov) => {
      setContentOverride(ov["interviews"]?.content_override ?? null)
    })
    load()
    window.addEventListener("builtinOverridesUpdated", load)
    return () => window.removeEventListener("builtinOverridesUpdated", load)
  }, [])

  const getTieColor = () => getThemeColor(theme.colorTheme)
  const notesByInterviewId: Record<string, string> = {
    interview2: "У игрока должен быть минимум 2 уровень, для помощника машиниста — 4.",
    interview3: "У игрока не должно быть активного ОЧС, а также он не должен находиться в отпуске.",
    interview4: "У игрока должны быть лицензии B и C.",
    interview5: "Диплом нужен только для RP-отыгровки; его наличие и содержание не проверяются.",
  }

  const renderNote = (text: string) => (
    <p
      role="note"
      className={`mt-2 rounded-lg border-l-4 px-3 py-2 text-sm ${theme.mode === "dark" ? "bg-white/5 text-white/75" : "bg-gray-50 text-gray-700"}`}
      style={{ borderLeftColor: getTieColor() }}
    >
      {text}
    </p>
  )

  const formatLine = (text: string) => formatReportText(text, getUserReportPrefs())

  const copyToClipboard = (text: string, id: string) => {
    clipboardCopy(formatLine(text))
    setCopiedIndex(id)
  }

  const renderContent = (content: string[], interviewId: string) => {
    const lastCopiedIndex =
      copiedIndex !== null && copiedIndex.startsWith(interviewId + "-")
        ? parseInt(copiedIndex.replace(interviewId + "-", ""), 10)
        : -1

    return content.map((line, index) => {
      const lineId = `${interviewId}-${index}`
      const isCopied = copiedIndex === lineId
      const isNext = lastCopiedIndex >= 0 && index === lastCopiedIndex + 1

      return (
        <button
          key={index}
          onClick={() => copyToClipboard(line, lineId)}
          className={`w-full p-4 rounded-xl border-2 text-left transition-all duration-200 group mb-3 ${isCopied
              ? theme.mode === "dark"
                ? "bg-gradient-to-r from-green-900/40 to-green-900/20 border-green-500/60"
                : "bg-gradient-to-r from-green-50 to-green-50/60 border-green-400"
              : isNext
                ? theme.mode === "dark"
                  ? "bg-gradient-to-r from-[#0f1419]/80 to-[#0f1419]/60 border-white/40 shadow-md"
                  : "bg-gradient-to-r from-white to-gray-50/60 border-gray-400 shadow-md"
                : theme.mode === "dark"
                  ? "bg-gradient-to-r from-[#0f1419]/80 to-[#0f1419]/60 border-white/10 hover:border-white/30"
                  : "bg-gradient-to-r from-white/80 to-gray-50/60 border-gray-200 hover:border-gray-300"
            }`}
          style={{
            borderLeftWidth: "4px",
            borderLeftColor: isCopied ? "#22c55e" : getTieColor(),
            boxShadow: isNext ? `0 0 0 2px ${getTieColor()}40` : undefined,
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <p
              className={`text-sm flex-1 ${isCopied
                  ? "text-green-500"
                  : isNext
                    ? theme.mode === "dark"
                      ? "text-white font-medium"
                      : "text-gray-900 font-medium"
                    : theme.mode === "dark"
                      ? "text-white/90"
                      : "text-gray-900"
                }`}
            >
              {formatLine(line)}
            </p>
            <div
              className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center transition-all duration-200"
              style={{ backgroundColor: isCopied ? "#22c55e20" : getTieColor() + "20" }}
            >
              {isCopied ? (
                <Check className="w-4 h-4 text-green-500" />
              ) : (
                <Copy
                  className="w-4 h-4 opacity-60 group-hover:opacity-100 transition-opacity"
                  style={{ color: getTieColor() }}
                />
              )}
            </div>
          </div>
        </button>
      )
    })
  }

  return (
    <div className="space-y-6 opacity-95">
      <div className="flex items-center gap-3 pb-4 border-b" style={{ borderColor: getTieColor() + "40" }}>
        <div
          className="p-3 rounded-xl"
          style={{
            background: `linear-gradient(135deg, ${getTieColor()}20, ${getTieColor()}10)`,
          }}
        >
          <Briefcase className="w-6 h-6" style={{ color: getTieColor() }} />
        </div>
        <div className="flex-1">
          <h2 className="text-3xl font-bold" style={{ color: getTieColor() }}>
            Собеседования
          </h2>
          <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
            Этапы проведения собеседования
          </p>
        </div>
            </div>

      <section
        aria-label="Этапы собеседования"
        className={`overflow-hidden rounded-2xl border-2 ${theme.mode === "dark" ? "border-white/10 bg-[#0f1419]/50" : "border-gray-200 bg-white"}`}
      >
        {(contentOverride?.main ?? contentData.interviews).map((interview: any, index: number) => (
          <article
            key={interview.id}
            className={`px-4 py-5 sm:px-6 ${index > 0 ? "border-t" : ""}`}
            style={index > 0 ? { borderColor: theme.mode === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)" } : undefined}
          >
            <h3 className={`mb-4 flex items-center gap-3 font-bold ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
              <Briefcase className="size-5 shrink-0" style={{ color: getTieColor() }} aria-hidden="true" />
              <span>{interview.number ?? index + 1}. {interview.title}</span>
              <button
                type="button"
                aria-expanded={!collapsedInterviewIds.has(interview.id)}
                aria-label={`${collapsedInterviewIds.has(interview.id) ? "Развернуть" : "Свернуть"} этап ${interview.number ?? index + 1}`}
                className="ml-auto rounded-md p-2 text-current/70 transition hover:bg-black/5 hover:text-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                onClick={() => setCollapsedInterviewIds((current) => {
                  const next = new Set(current)
                  if (next.has(interview.id)) next.delete(interview.id)
                  else next.add(interview.id)
                  return next
                })}
              >
                <ChevronDown className={`size-4 transition-transform ${collapsedInterviewIds.has(interview.id) ? "-rotate-90" : ""}`} aria-hidden="true" />
              </button>
            </h3>
            {!collapsedInterviewIds.has(interview.id) && (
              <>
                {interview.id === "interview5" && renderNote(notesByInterviewId[interview.id] ?? "")}
                <div>{renderContent(interview.content, interview.id)}</div>
                {interview.id !== "interview5" && notesByInterviewId[interview.id] && renderNote(notesByInterviewId[interview.id] ?? "")}
              </>
            )}
          </article>
        ))}
      </section>
    </div>
  )
}
