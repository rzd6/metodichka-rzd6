"use client"

import { useState } from "react"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Copy, Check, Radio } from "lucide-react"
import { useTheme } from "@/contexts/theme-context"
import { contentData } from "@/data/content"
import { getThemeColor } from "@/lib/theme-utils"
import { clipboardCopy } from "@/lib/clipboard"

export function GovWaveSection() {
  const { theme } = useTheme()
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null)

  const getTieColor = () => getThemeColor(theme.colorTheme)

  const copyToClipboard = (text: string, id: string) => {
    clipboardCopy(text)
    setCopiedIndex(id)
    setTimeout(() => setCopiedIndex(null), 2000)
  }

  const waveCategories = [
    { id: "beginning", title: "Ожидание", data: contentData.govWaves.beginning },
    { id: "continuation", title: "Начало", data: contentData.govWaves.continuation },
    { id: "middle", title: "Продолжение", data: contentData.govWaves.middle },
    { id: "end", title: "Окончание", data: contentData.govWaves.end },
  ]

  return (
    <div className="space-y-6 opacity-95">
      <div className="flex items-center gap-3 pb-4 border-b" style={{ borderColor: getTieColor() + "40" }}>
        <div
          className="p-3 rounded-xl"
          style={{
            background: `linear-gradient(135deg, ${getTieColor()}20, ${getTieColor()}10)`,
          }}
        >
          <Radio className="w-6 h-6" style={{ color: getTieColor() }} />
        </div>
        <div className="flex-1">
          <h2 className="text-3xl font-bold" style={{ color: getTieColor() }}>
            Государственная волна
          </h2>
          <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
            Шаблоны объявлений для государственной волны
          </p>
        </div>
             </div>

      <Accordion type="multiple" value={waveCategories.map((category) => category.id)} onValueChange={() => {}} className="space-y-4">
        {waveCategories.map((category) => (
          <AccordionItem
            key={category.id}
            value={category.id}
            className={`border-2 rounded-2xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"
              }`}
          >
            <AccordionTrigger className="px-6 py-4 hover:no-underline">
              <div className="flex items-center gap-3">
                <Radio className="w-5 h-5" style={{ color: getTieColor() }} />
                <span className={`font-bold ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
                  {category.title}
                </span>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-6 pb-6 space-y-3">
              {category.data.map((text, index) => {
                const lineId = `${category.id}-${index}`
                const isCopied = copiedIndex === lineId
                const lastCopiedIndex =
                  copiedIndex !== null && copiedIndex.startsWith(category.id + "-")
                    ? parseInt(copiedIndex.replace(category.id + "-", ""), 10)
                    : -1
                const isNext = lastCopiedIndex >= 0 && index === lastCopiedIndex + 1
                return (
                  <button
                    key={index}
                    onClick={() => copyToClipboard(text, lineId)}
                    className={`w-full p-4 rounded-xl border-2 text-left transition-all duration-200 group ${isCopied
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
                        {text}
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
              })}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </div>
  )
}
