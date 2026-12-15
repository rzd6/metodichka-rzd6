"use client"

import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { AlertTriangle, BadgeCheck, BookOpenCheck, ExternalLink, FileSearch, LoaderCircle, ShieldCheck, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { useTheme } from "@/contexts/theme-context"
import { getThemeColor } from "@/lib/theme-utils"
import { getAssignedRoles, normalizeStoredRole } from "@/data/roles"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

type ReviewFinding = {
  severity: "critical" | "warning" | "note"
  criterion: string
  message: string
  evidence: string
}

type Review = {
  id: string
  url: string
  topicDate?: string
  title: string
  reviewerId: string
  reviewerName: string
  createdAt: string
  isRzd: boolean
  moderationStatus?: string
  ai: {
    summary: string
    findings: ReviewFinding[]
  }
}

const fetcher = async (url: string) => {
  const response = await fetch(url)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || "Не удалось загрузить список проверок")
  return result as { reviews: Review[] }
}

const severityLabel: Record<ReviewFinding["severity"], string> = {
  critical: "Критично",
  warning: "Замечание",
  note: "Проверить",
}

export function RpBioCheckSection() {
  const { theme } = useTheme()
  const color = getThemeColor(theme.colorTheme)
  const dark = theme.mode === "dark"
  const [reviewerId, setReviewerId] = useState("")
  const [reviewerUsername, setReviewerUsername] = useState("")
  const [canDeleteAnyReview, setCanDeleteAnyReview] = useState(false)
  const [pendingDeleteReview, setPendingDeleteReview] = useState<Review | null>(null)
  const [deletePassword, setDeletePassword] = useState("")
  const [isDeletingReview, setIsDeletingReview] = useState(false)

  useEffect(() => {
    try {
      const currentUser = JSON.parse(localStorage.getItem("currentUser") || "{}")
      setReviewerId(String(currentUser.id ?? ""))
      setReviewerUsername(String(currentUser.nickname ?? ""))
      const primaryRole = normalizeStoredRole(String(currentUser.position ?? currentUser.role ?? ""))
      setCanDeleteAnyReview(
        getAssignedRoles(primaryRole, typeof currentUser.secondaryRole === "string" ? currentUser.secondaryRole : undefined)
          .includes("Тех. Администратор"),
      )
    } catch {
      setReviewerId("")
      setReviewerUsername("")
      setCanDeleteAnyReview(false)
    }
  }, [])

  const { data, error, isLoading, mutate } = useSWR<{ reviews: Review[] }>(
    reviewerId ? `/api/rp-bio-reviews?reviewerId=${encodeURIComponent(reviewerId)}` : null,
    fetcher,
  )
  const reviews = useMemo(() => data?.reviews ?? [], [data])
  const [selectedId, setSelectedId] = useState("")
  const selected = reviews.find((review) => review.id === selectedId) ?? reviews[0]
  const [inputMode, setInputMode] = useState<"link" | "text">("link")
  const [topicUrl, setTopicUrl] = useState("")
  const [bioTitle, setBioTitle] = useState("")
  const [bioText, setBioText] = useState("")
  const [formError, setFormError] = useState("")
  const [isRzd, setIsRzd] = useState(true)
  const [busy, setBusy] = useState(false)

  async function deleteReview(review: Review, password: string) {
    if ((!canDeleteAnyReview && review.reviewerId !== reviewerId) || !reviewerUsername || !password) return
    setIsDeletingReview(true)
    try {
      const response = await fetch("/api/rp-bio-reviews", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: reviewerUsername, password, id: review.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "Не удалось удалить проверку")
      if (selectedId === review.id) setSelectedId("")
      setPendingDeleteReview(null)
      setDeletePassword("")
      await mutate()
      toast.success("Проверка удалена")
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Не удалось удалить проверку")
    } finally {
      setIsDeletingReview(false)
    }
  }

  async function runCheck(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewerId || (inputMode === "link" ? !topicUrl.trim() : bioText.trim().length < 100)) return
    setBusy(true)
    setFormError("")
    try {
      const payload = inputMode === "link"
        ? { reviewerId, topicUrl: topicUrl.trim(), isRzd }
        : { reviewerId, bioTitle: bioTitle.trim(), bioText: bioText.trim(), isRzd }
      const response = await fetch("/api/rp-bio-reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "Проверка не выполнена")
      setTopicUrl("")
      setBioTitle("")
      setBioText("")
      setSelectedId(result.review.id)
      await mutate()
      toast.success("Проверка биографии завершена")
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Проверка не выполнена"
      setFormError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  const surface = dark ? "border-white/10 bg-[#0e1318]/85" : "border-black/10 bg-white/90"
  const muted = dark ? "text-white/60" : "text-gray-600"

  return (
    <section className="flex flex-col gap-5" aria-labelledby="rp-bio-heading">
      <header className="flex items-center gap-3 border-b pb-4" style={{ borderColor: `${color}55` }}>
        <div className="rounded-xl p-3" style={{ backgroundColor: `${color}18` }}>
          <FileSearch className="size-6" style={{ color }} aria-hidden="true" />
        </div>
        <div>
          <h1 id="rp-bio-heading" className="text-2xl font-bold sm:text-3xl" style={{ color }}>
            Проверка РП-биографий
          </h1>
          <p className={`mt-1 text-sm ${muted}`}>Проверяется только первое сообщение; ответы по теме показываются отдельно</p>
        </div>
      </header>

      <Card className={`rounded-2xl ${surface}`}>
        <CardHeader className="pb-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ShieldCheck className="size-5" style={{ color }} aria-hidden="true" />Новая проверка
          </h2>
          <p className={`text-sm ${muted}`}>
            Проверьте биографию по ссылке на форум или вставьте её текст вручную, если автоматическое чтение темы не сработало.
          </p>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={runCheck}>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Способ добавления биографии">
              <Button type="button" variant={inputMode === "link" ? "default" : "outline"} aria-pressed={inputMode === "link"} onClick={() => setInputMode("link")} style={inputMode === "link" ? { backgroundColor: color, color: "#111" } : undefined}>
                По ссылке
              </Button>
              <Button type="button" variant={inputMode === "text" ? "default" : "outline"} aria-pressed={inputMode === "text"} onClick={() => setInputMode("text")} style={inputMode === "text" ? { backgroundColor: color, color: "#111" } : undefined}>
                Вставить текст
              </Button>
            </div>
            {inputMode === "link" ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="bio-url">Ссылка на тему форума</Label>
                <p className={`text-xs ${muted}`}>Если автоматическое чтение не сработает, переключитесь на «Вставить текст» и добавьте основное сообщение вручную.</p>
                <Input
                  id="bio-url"
                  type="url"
                  required
                  maxLength={500}
                  placeholder="https://forum.gtaprovince.ru/topic/…"
                  value={topicUrl}
                  onChange={(event) => setTopicUrl(event.target.value)}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="bio-title">Заголовок темы (необязательно)</Label>
                  <Input
                    id="bio-title"
                    maxLength={200}
                    placeholder="Биография Имя Фамилия"
                    value={bioTitle}
                    onChange={(event) => setBioTitle(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="bio-text">Текст биографии</Label>
                  <p className={`text-xs ${muted}`}>Вставьте основное сообщение целиком, без ответов из темы. Минимум 100 символов.</p>
                  <Textarea
                    id="bio-text"
                    required
                    minLength={100}
                    maxLength={60000}
                    rows={12}
                    value={bioText}
                    onChange={(event) => setBioText(event.target.value)}
                    placeholder="Вставьте сюда полный текст РП-биографии…"
                    className="max-h-[32rem] min-h-48 resize-y"
                  />
                  <span className={`text-right text-xs ${muted}`}>{bioText.length.toLocaleString("ru-RU")} / 60 000</span>
                </div>
              </div>
            )}
            <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${dark ? "border-white/10" : "border-black/10"}`}>
              <input
                type="checkbox"
                className="mt-1 accent-current"
                style={{ accentColor: color }}
                checked={isRzd}
                onChange={(event) => setIsRzd(event.target.checked)}
              />
              <span>
                <span className="block font-medium">Проверка для РЖД</span>
                <span className={`mt-0.5 block ${muted}`}>Дополнительно оценить профильное образование и специальность.</span>
              </span>
            </label>
            <div className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${dark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]"}`}>
              <AlertTriangle className="mt-0.5 size-4 shrink-0" style={{ color }} aria-hidden="true" />
              <p className={muted}>ИИ не редактирует текст и не заменяет решение руководителя. Замечания будут сопровождаться цитатами, когда их удаётся подтвердить содержимым темы.</p>
            </div>
            {formError && <p className="rounded-lg border border-red-500/30 bg-red-500/[0.06] p-3 text-sm text-red-400" role="alert">{formError}</p>}
            <Button type="submit" disabled={busy || !reviewerId || (inputMode === "text" && bioText.trim().length < 100)} style={{ backgroundColor: color }} className="w-fit text-black hover:opacity-90">
              {busy ? <LoaderCircle className="animate-spin" data-icon="inline-start" /> : <BookOpenCheck data-icon="inline-start" />}
              {busy ? "Проверяем биографию…" : inputMode === "link" ? "Проверить по ссылке" : "Проверить текст"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[minmax(250px,0.8fr)_minmax(0,1.7fr)]">
        <Card className={`rounded-2xl ${surface}`}>
          <CardHeader className="pb-3">
            <h2 className="text-lg font-semibold">История проверок</h2>
            <p className={`text-sm ${muted}`}>Последние сохранённые проверки</p>
          </CardHeader>
          <CardContent className="flex max-h-[min(70vh,48rem)] flex-col gap-2 overflow-y-auto overscroll-contain pr-2">
            {isLoading && <p className={`py-4 text-sm ${muted}`} role="status">Загружаем историю…</p>}
            {error && <p className="py-3 text-sm text-red-400" role="alert">{error.message}</p>}
            {!isLoading && !error && reviews.length === 0 && <p className={`py-4 text-sm ${muted}`}>Пока нет проверок. Вставьте ссылку на тему выше.</p>}
            {reviews.map((review) => (
              <div key={review.id} className={`flex items-center gap-2 rounded-xl border p-2 transition-colors ${selected?.id === review.id ? "bg-white/[0.06]" : dark ? "border-white/10 hover:bg-white/[0.04]" : "border-black/10 hover:bg-black/[0.03]"}`} style={selected?.id === review.id ? { borderColor: color } : undefined}>
                <button type="button" onClick={() => setSelectedId(review.id)} className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg p-1 text-left">
                  <span className="line-clamp-2 text-sm font-medium">{review.title}</span>
                  <span className={`text-xs ${muted}`}>{new Date(review.createdAt).toLocaleString("ru-RU")}</span>
                </button>
                {review.url && <a href={review.url} target="_blank" rel="noopener noreferrer" aria-label={`Открыть тему: ${review.title}`} className="rounded-md p-2 hover:bg-white/10" style={{ color }}>
                  <ExternalLink className="size-4" aria-hidden="true" />
                </a>}
                {(review.reviewerId === reviewerId || canDeleteAnyReview) && <Button type="button" variant="ghost" size="icon" aria-label={`Удалить проверку: ${review.title}`} onClick={() => { setDeletePassword(""); setPendingDeleteReview(review) }} className="shrink-0 text-red-400 hover:text-red-300">
                  <Trash2 data-icon="inline-start" />
                </Button>}
              </div>
            ))}
          </CardContent>
        </Card>

        {selected ? (
          <Card className={`rounded-2xl ${surface}`}>
            <CardHeader className="gap-2 pb-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">Результат проверки</h2>
                <p className={`mt-1 text-sm ${muted}`}>
                  Опубликовано: {selected.topicDate ? new Date(`${selected.topicDate}T12:00:00`).toLocaleDateString("ru-RU") : "дата не определена"} · Проверил(а): {selected.reviewerName}
                </p>
              </div>
              {selected.url && <a href={selected.url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-sm underline underline-offset-4" style={{ color }}>
                Открыть тему <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>}
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className={`rounded-xl border p-4 ${dark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]"}`}>
                <div className="mb-2 flex items-center gap-2 font-semibold">
                  <BadgeCheck className="size-4" style={{ color }} aria-hidden="true" />Общий вывод
                </div>
                <p className={`text-sm leading-relaxed ${muted}`}>{selected.ai.summary}</p>
              </div>

              {selected.moderationStatus && (
                <aside className={`rounded-xl border p-4 ${dark ? "border-white/10 bg-white/[0.03]" : "border-black/10 bg-black/[0.02]"}`} aria-label="Ответ в теме отдельно от биографии">
                  <h3 className="font-semibold">Отдельный ответ в теме</h3>
                  <p className={`mt-1 text-sm ${muted}`}>{selected.moderationStatus}</p>
                  <p className={`mt-1 text-xs ${muted}`}>Ответ не учитывался при AI-анализе биографии.</p>
                </aside>
              )}

              <div>
                <h3 className="mb-2 font-semibold">Недочёты</h3>
                {selected.ai.findings.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {selected.ai.findings.map((finding, index) => (
                      <li key={`${finding.criterion}-${index}`} className={`rounded-xl border p-3 text-sm ${finding.severity === "critical" ? "border-red-500/25 bg-red-500/[0.05]" : finding.severity === "warning" ? "border-amber-500/25 bg-amber-500/[0.05]" : dark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-black/[0.02]"}`}>
                        <div className="flex flex-wrap items-center gap-2 font-medium">
                          <span>{finding.criterion}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] ${finding.severity === "critical" ? "bg-red-500/15 text-red-400" : finding.severity === "warning" ? "bg-amber-500/15 text-amber-500" : "bg-white/10 text-muted-foreground"}`}>
                            {severityLabel[finding.severity]}
                          </span>
                        </div>
                        <p className={`mt-1 ${muted}`}>{finding.message}</p>
                        {finding.evidence && <blockquote className={`mt-2 border-l-2 pl-2 text-xs italic ${muted}`}>{finding.evidence}</blockquote>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={`rounded-xl border p-3 text-sm ${dark ? "border-white/10 bg-white/[0.02]" : "border-black/10 bg-black/[0.02]"}`}>
                    По результатам AI-анализа недочётов не выявлено.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card className={`rounded-2xl ${surface}`}>
            <CardContent className={`flex min-h-56 flex-col items-center justify-center gap-2 text-center ${muted}`}>
              <FileSearch className="size-8 opacity-60" aria-hidden="true" />
              <p>Выберите проверку из списка или вставьте ссылку на новую тему.</p>
            </CardContent>
          </Card>
        )}
      </div>
      <Dialog
        open={Boolean(pendingDeleteReview)}
        onOpenChange={(open) => {
          if (!open && !isDeletingReview) {
            setPendingDeleteReview(null)
            setDeletePassword("")
          }
        }}
      >
        <DialogContent className={dark ? "border-white/10 bg-[#0e1318] text-white" : "bg-white text-gray-900"}>
          <DialogHeader>
            <DialogTitle>Подтвердите удаление</DialogTitle>
            <DialogDescription className={muted}>
              {pendingDeleteReview ? `Удалить проверку «${pendingDeleteReview.title}»? Введите пароль учетной записи.` : "Введите пароль учетной записи для подтверждения."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (pendingDeleteReview) void deleteReview(pendingDeleteReview, deletePassword)
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="rp-bio-delete-password">Пароль</Label>
              <Input
                id="rp-bio-delete-password"
                type="password"
                autoComplete="current-password"
                required
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={isDeletingReview} onClick={() => setPendingDeleteReview(null)}>
                Отмена
              </Button>
              <Button type="submit" disabled={isDeletingReview || !deletePassword} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                {isDeletingReview ? "Удаляем…" : "Удалить"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
