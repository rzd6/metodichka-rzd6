"use client"

import { useState, useEffect, useRef, type ReactNode } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Bell, Users, X, Crown, Shield, UsersRound, Train, Wrench, Terminal } from "lucide-react"
import Image from "next/image"
import { getArticles, type Article } from "@/lib/supabase-rzd"
import { useTheme } from "@/contexts/theme-context"
import { getThemeColor } from "@/lib/theme-utils"
import { getAvatarFilterFromColor } from "@/lib/color-utils"
import type { UserRole } from "@/data/users"
import { getAssignedRoles } from "@/data/roles"
import { getReadNotificationIds, markNotificationsAsRead } from "@/lib/notification-reads"

interface NotificationsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userRole: UserRole
  secondaryRole?: string
  refreshKey?: string
  userId?: string
  onUnreadChange?: (count: number) => void
}

function RoleBadgeIcon({ role, color }: { role: string; color: string }) {
  const cls = "w-3 h-3 flex-shrink-0"
  switch (role) {
    case "Руководство":
    case "Администратор": return <Crown className={cls} style={{ color }} />
    case "Заместитель": return <Shield className={cls} style={{ color }} />
    case "Старший Состав": return <UsersRound className={cls} style={{ color }} />
    case "ЦдУД": return <Train className={cls} style={{ color }} />
    case "ПТО": return <Wrench className={cls} style={{ color }} />
    case "Тех. Администратор": return <Terminal className={cls} style={{ color }} />
    case "Группа РЖД": return <Crown className={cls} style={{ color }} />
    default: return <Users className={cls} style={{ color }} />
  }
}

const ROLE_AVATARS: Record<string, string> = {
  Руководство: "/avatars/management.png",
  Заместитель: "/avatars/senior-staff.png",
  "Старший Состав": "/avatars/senior-staff.png",
  ЦдУД: "/avatars/cdud.png",
  ПТО: "/avatars/pto.png",
}

const NOTIFICATION_URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"']+|(?<![\w@])(?:[a-z0-9-]+\.)+(?:ru|com|org|net|io|dev|app|co|info|gg|me|tv|cc|online|site|рф)(?:\/[^\s<>"']*)?/gi
const NOTIFICATIONS_PAGE_SIZE = 10

function LinkifiedText({ text, color }: { text: string; color: string }) {
  const parts: ReactNode[] = []
  const urlPattern = new RegExp(NOTIFICATION_URL_PATTERN.source, NOTIFICATION_URL_PATTERN.flags)
  let cursor = 0
  let linkIndex = 0
  let match: RegExpExecArray | null

  while ((match = urlPattern.exec(text)) !== null) {
    let url = match[0]
    let trailingText = ""
    while (/[.,!?;:)\]}]/.test(url.slice(-1))) {
      trailingText = url.slice(-1) + trailingText
      url = url.slice(0, -1)
    }
    if (!url) continue

    if (match.index > cursor) parts.push(text.slice(cursor, match.index))
    const href = url.startsWith("www.") ? `https://${url}` : url
    parts.push(
      <a
        key={`link-${linkIndex++}`}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all underline underline-offset-2 hover:opacity-80 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2"
        style={{ color }}
      >
        {url}
      </a>,
    )
    if (trailingText) parts.push(trailingText)
    cursor = match.index + match[0].length
  }

  if (cursor < text.length) parts.push(text.slice(cursor))
  return <>{parts}</>
}

export function NotificationsModal({ open, onOpenChange, userRole, secondaryRole, refreshKey, userId, onUnreadChange }: NotificationsModalProps) {
  const { theme } = useTheme()
  const [articles, setArticles] = useState<Article[]>([])
  const [visibleCount, setVisibleCount] = useState(NOTIFICATIONS_PAGE_SIZE)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authorAvatars, setAuthorAvatars] = useState<Record<string, string | null>>({})
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const loadMoreRef = useRef<HTMLDivElement>(null)

  const getTieColor = () => getThemeColor(theme.colorTheme)

  useEffect(() => {
    if (!open) return
    let cancelled = false

    const loadNotifications = async () => {
      setIsLoading(true)
      setError(null)

      try {
        if (!userId) throw new Error("Не удалось определить пользователя")

        const readIds = await getReadNotificationIds(userId)
        const all = await getArticles()
        const assignedRoles = getAssignedRoles(userRole, secondaryRole)
        if (assignedRoles.includes("Администратор")) assignedRoles.push("Руководство")
        const filtered = all
          .filter((article) => {
            if (!article.is_published || !Array.isArray(article.allowed_roles)) return false
            if (assignedRoles.includes("Тех. Администратор")) return true
            return assignedRoles.some((role) => article.allowed_roles.includes(role))
          })
          .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
        const unread = filtered.filter((article) => !readIds.has(String(article.id)))

        if (cancelled) return
        setVisibleCount(NOTIFICATIONS_PAGE_SIZE)
        setArticles(filtered)
        onUnreadChange?.(unread.length)

        if (unread.length > 0) {
          try {
            await markNotificationsAsRead(userId, unread.map((article) => String(article.id)))
            if (!cancelled) onUnreadChange?.(0)
          } catch (error) {
            if (!cancelled) {
              setError(error instanceof Error ? error.message : "Не удалось сохранить прочтения уведомлений")
            }
          }
        }

        const authorIds = [...new Set(filtered.map((article) => article.author_id).filter(Boolean))]
        if (authorIds.length > 0 && !cancelled) {
          try {
            const response = await fetch("/api/users")
            const json = await response.json()
            const avatarMap: Record<string, string | null> = {}
            for (const author of json.data || []) {
              if (author.vk_avatar || author.avatar || author.custom_avatar) {
                avatarMap[author.id] = author.vk_avatar || author.avatar || author.custom_avatar
              }
            }
            if (!cancelled) setAuthorAvatars(avatarMap)
          } catch {
            // Keep notifications visible if author avatars are unavailable.
          }
        }
      } catch (error) {
        if (!cancelled) {
          setError(error instanceof Error ? error.message : "Не удалось загрузить уведомления")
          setArticles([])
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadNotifications()
    return () => {
      cancelled = true
    }
  }, [open, userRole, secondaryRole, refreshKey, userId, onUnreadChange])

  useEffect(() => {
    const target = loadMoreRef.current
    const root = scrollContainerRef.current
    if (!open || isLoading || !target || !root || visibleCount >= articles.length) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisibleCount((count) => Math.min(count + NOTIFICATIONS_PAGE_SIZE, articles.length))
        }
      },
      { root, rootMargin: "160px" },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [open, isLoading, visibleCount, articles.length])

  const getAuthorBlock = (article: Article) => {
    const isFaction = article.author_name === "Группа РЖД"
    const customAv = article.author_id ? authorAvatars[article.author_id] : null
    const authorRole = article.author_role || (isFaction ? "Группа РЖД" : "")
    const roleAvatar = (authorRole && ROLE_AVATARS[authorRole]) || (isFaction ? "/avatars/management.png" : "/avatars/senior-staff.png")
    const avatarSrc = customAv || roleAvatar
    const tieColor = getTieColor()

    return (
      <div className="flex items-center gap-2 flex-wrap">
        {/* Avatar */}
        <div
          className="w-5 h-5 rounded-full overflow-hidden border flex-shrink-0"
          style={{ borderColor: tieColor + "60" }}
        >
          <Image
            src={avatarSrc || "/placeholder.svg"}
            alt={article.author_name}
            width={20}
            height={20}
            className="w-full h-full object-cover object-center scale-110"
            style={customAv ? undefined : { filter: getAvatarFilterFromColor(theme.colorTheme) }}
          />
        </div>
        {/* Nickname */}
        <span className="text-sm font-medium" style={isFaction ? { color: tieColor } : {}}>
          {article.author_name}
        </span>
        {/* Role badge with icon */}
        {authorRole && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold"
            style={{ borderColor: tieColor + "50", color: tieColor, backgroundColor: tieColor + "12" }}
          >
            <RoleBadgeIcon role={authorRole} color={tieColor} />
            {authorRole === "Группа РЖД" ? "Фракция" : authorRole}
          </span>
        )}
        {/* Section label */}
        {article.section_label && (
          <span
            className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
            style={{ backgroundColor: tieColor + "18", color: tieColor }}
          >
            {article.section_label}
          </span>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={scrollContainerRef}
        className={`max-w-xl w-full max-h-[80vh] overflow-y-auto rounded-2xl border-2 ${
          theme.mode === "dark" ? "bg-[#0f1419] border-white/10 text-white" : "bg-white border-gray-200 text-gray-900"
        }`}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl font-bold" style={{ color: getTieColor() }}>
            <Bell className="w-5 h-5" />
            Уведомления
          </DialogTitle>
          <DialogDescription className="sr-only">
            Список уведомлений, доступных вашей роли. Непрочитанные уведомления отмечаются при открытии.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 space-y-3">
          {isLoading && (
            <div className="space-y-3 py-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`rounded-xl border-2 p-4 animate-pulse ${
                    theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-50 border-gray-200"
                  }`}
                  style={{ borderLeftWidth: "3px", borderLeftColor: getTieColor() + "60", opacity: 1 - (i - 1) * 0.2 }}
                >
                  <div className="h-4 rounded mb-2" style={{ backgroundColor: getTieColor() + "25", width: "60%" }} />
                  <div className="h-3 rounded mb-1.5" style={{ backgroundColor: getTieColor() + "15", width: "90%" }} />
                  <div className="h-3 rounded" style={{ backgroundColor: getTieColor() + "15", width: "70%" }} />
                </div>
              ))}
            </div>
          )}

          {!isLoading && error && (
            <div
              className="flex items-start gap-2 px-4 py-3 rounded-xl border text-sm"
              style={{ backgroundColor: "#ef44441a", borderColor: "#ef444440" }}
            >
              <X className="w-4 h-4 mt-0.5 flex-shrink-0 text-red-500" />
              <span className="text-red-500">{error}</span>
            </div>
          )}

          {!isLoading && !error && articles.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-12">
              <div
                className="p-4 rounded-full"
                style={{ backgroundColor: getTieColor() + "15" }}
              >
                <Bell className="w-8 h-8" style={{ color: getTieColor() + "80" }} />
              </div>
              <p className="text-sm text-muted-foreground">Нет новых уведомлений</p>
            </div>
          )}

          {!isLoading && articles.slice(0, visibleCount).map((article) => (
            <div
              key={article.id}
              className={`p-4 rounded-xl border-2 ${
                theme.mode === "dark"
                  ? "bg-white/5 border-white/10"
                  : "bg-gray-50 border-gray-200"
              }`}
              style={{ borderLeftWidth: "3px", borderLeftColor: getTieColor() }}
            >
              {article.image_url && article.image_url.length > 0 && (
                <div className={`mb-3 ${article.image_url.length === 1 ? "flex justify-center" : "grid grid-cols-2 gap-2"}`}>
                  {article.image_url.map((url, i) => (
                    <img
                      key={i}
                      src={url || "/placeholder.svg"}
                      alt={`${article.title} — изображение ${i + 1}`}
                      className="rounded-lg w-full max-h-48 object-contain"
                    />
                  ))}
                </div>
              )}

              <h3 className="font-bold text-base mb-2">
                <LinkifiedText text={article.title} color={getTieColor()} />
              </h3>
              <p
                className={`text-sm leading-relaxed whitespace-pre-wrap mb-3 ${
                  theme.mode === "dark" ? "text-white/70" : "text-gray-600"
                }`}
              >
                <LinkifiedText text={article.content} color={getTieColor()} />
              </p>

              <div className="flex items-center gap-3 flex-wrap">
                {getAuthorBlock(article)}
                <span className="text-xs text-muted-foreground">
                  {new Date(article.created_at).toLocaleDateString("ru-RU", {
                    day: "2-digit",
                    month: "long",
                    year: "numeric",
                  })}
                </span>
              </div>
            </div>
          ))}
          {!isLoading && visibleCount < articles.length && (
            <div ref={loadMoreRef} role="status" aria-live="polite" className="py-3 text-center text-xs text-muted-foreground">
              Прокрутите, чтобы загрузить следующие уведомления
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
