"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { Sidebar } from "@/components/sidebar"
import { ContentSection } from "@/components/sections/content-section"
import { ThemeProvider, useTheme } from "@/contexts/theme-context"
import { AccessProvider } from "@/contexts/access-context"
import { TechModeGuard } from "@/components/tech-mode-guard"
import type { UserRole } from "@/data/users"
import { getAllUsers, getUserRoles } from "@/data/users"
import { getThemeColor } from "@/lib/theme-utils"
import { proxyImageUrl } from "@/lib/image-proxy"
import { getArticles } from "@/lib/supabase-rzd"
import { getReadNotificationIds } from "@/lib/notification-reads"
import { OnboardingTour } from "@/components/onboarding-tour"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

interface LocalUser {
  id: string
  nickname: string
  role: UserRole
  vkAccessToken: string
  secondaryRole?: string
  roles?: UserRole[]
  customAvatar?: string
  reportTag?: string
  gender?: "male" | "female"
  isDefaultPassword?: boolean
  position?: string
  medicalCard?: string
}

function MainContentInner() {
  const [activeSection, setActiveSection] = useState("contents")
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [user, setUser] = useState<LocalUser | null>(null)
  const [showAccountWarnings, setShowAccountWarnings] = useState(false)
  const [customBg, setCustomBg] = useState<string | null>(null)
  const [globalTechMode, setGlobalTechMode] = useState(false)
  const { theme } = useTheme()

  useEffect(() => {
    const syncSidebarToViewport = () => setIsCollapsed(window.innerWidth < 768)
    syncSidebarToViewport()
    window.addEventListener("resize", syncSidebarToViewport)
    return () => window.removeEventListener("resize", syncSidebarToViewport)
  }, [])

  const DEFAULT_BACKGROUND =
    "https://hebbkx1anhila5yf.public.blob.vercel-storage.com/sapsan-bridge-P2tdAk8LEJIgwJMoqXjcGPvLxnyjps.jpg"

  // Load custom background from localStorage on mount + listen for updates
  useEffect(() => {
    const loadCustomBg = () => {
      const stored = localStorage.getItem("rzd-custom-bg")
      setCustomBg(stored || null)
    }
    loadCustomBg()
    window.addEventListener("customBgUpdated", loadCustomBg)
    return () => window.removeEventListener("customBgUpdated", loadCustomBg)
  }, [])

  // Sync the sheet first so account warnings use the latest medical-card value.
  useEffect(() => {
    const auth = localStorage.getItem("currentUser")
    if (!auth) return

    const refreshAfterSheetSync = async () => {
      try {
        await fetch("/api/sync-from-sheets", { cache: "no-store" })
      } catch {
        // Still refresh from the database if the sheet service is unavailable.
      }
      await refreshCurrentUserRef.current?.()
      setShowAccountWarnings(true)
    }

    void refreshAfterSheetSync()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Poll global tech mode from Supabase every 10 seconds
  useEffect(() => {
    const fetchTechMode = async () => {
      try {
        const res = await fetch("/api/tech-mode")
        const data = await res.json()
        setGlobalTechMode(!!data.enabled)
      } catch {
        // Network error — keep current state
      }
    }

    fetchTechMode()
    const interval = setInterval(fetchTechMode, 10000)

    // Also listen for local tech mode toggle events from settings modal
    const handleTechModeChange = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (typeof detail?.enabled === "boolean") {
        setGlobalTechMode(detail.enabled)
      }
    }
    window.addEventListener("techModeChanged", handleTechModeChange)

    return () => {
      clearInterval(interval)
      window.removeEventListener("techModeChanged", handleTechModeChange)
    }
  }, [])

  const getBackgroundImage = () => {
    // Custom uploaded bg takes priority
    if (customBg) return customBg
    const bg = theme.background
    if (!bg || bg.startsWith("/backgrounds/")) return DEFAULT_BACKGROUND
    return bg
  }

  const getTieColor = () => getThemeColor(theme.colorTheme)

  // Keeps a stable reference to the latest refreshFromDb so handleSectionChange
  // can call it without capturing a stale closure.
  const refreshCurrentUserRef = useRef<(() => Promise<void>) | null>(null)

  const handleSectionChange = useCallback((section: string) => {
    setActiveSection(section)
    if (section === "admin" && refreshCurrentUserRef.current) {
      refreshCurrentUserRef.current()
    }
  }, [])

  useEffect(() => {
    // Initial auth check — load from localStorage, then verify in DB once
    const authData = localStorage.getItem("currentUser")
    if (!authData) {
      window.location.replace("/login")
      return
    }

    let userData: LocalUser
    try {
      userData = JSON.parse(authData)
    } catch {
      window.location.replace("/login")
      return
    }

    // Show stored data immediately — no waiting for DB
    setUser(userData)

    // Verify + refresh from DB in background (does NOT log out on network error)
    const refreshFromDb = async (currentData: LocalUser) => {
      // Dev test account lives only in localStorage — skip DB verification entirely
      if ((currentData as any).isDev === true || currentData.id === "dev-test-account") return

      try {
        const allUsers = await getAllUsers(true)
        // The user directory helper returns an empty list when its request fails.
        // Keep the current session in that case instead of treating it as a deleted account.
        if (allUsers.length === 0) return

        const dbUser = allUsers.find((u) => String(u.id) === String(currentData.id))

        if (!dbUser) {
          // Account was explicitly deleted — log out
          localStorage.removeItem("currentUser")
          window.location.replace("/login")
          return
        }

        if (
          dbUser.nickname !== currentData.nickname ||
          dbUser.role !== currentData.role ||
          dbUser.secondaryRole !== currentData.secondaryRole ||
          dbUser.customAvatar !== currentData.customAvatar ||
          dbUser.reportTag !== currentData.reportTag ||
          dbUser.gender !== currentData.gender ||
          dbUser.position !== currentData.position ||
          dbUser.isDefaultPassword !== currentData.isDefaultPassword ||
          dbUser.medicalCard !== currentData.medicalCard
        ) {
          const updated: LocalUser = {
            id: dbUser.id,
            nickname: dbUser.nickname,
            role: dbUser.role,
            roles: dbUser.roles,
            vkAccessToken: currentData.vkAccessToken || "",
            secondaryRole: dbUser.secondaryRole,
            customAvatar: dbUser.customAvatar,
            reportTag: dbUser.reportTag,
            gender: dbUser.gender,
            position: dbUser.position,
            isDefaultPassword: dbUser.isDefaultPassword,
            medicalCard: dbUser.medicalCard,
          }
          localStorage.setItem("currentUser", JSON.stringify(updated))
          setUser(updated)
          window.dispatchEvent(new Event("userDataUpdated"))
        }
      } catch {
        // Network error — keep the user logged in, don't do anything
      }
    }

    // Refresh user data when returning to the tab, so medical card updates from the DB
    // are picked up without a full page reload.
    const handleWindowFocus = () => {
      const stored = localStorage.getItem("currentUser")
      if (stored) {
        try {
          const latest = JSON.parse(stored)
          refreshFromDb(latest)
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener("focus", handleWindowFocus)
    return () => window.removeEventListener("focus", handleWindowFocus)

    // Expose a no-arg version so handleSectionChange can trigger it
    refreshCurrentUserRef.current = async () => {
      const latest = localStorage.getItem("currentUser")
      if (latest) {
        try {
          await refreshFromDb(JSON.parse(latest))
        } catch { }
      }
    }

    refreshFromDb(userData)

    // Read persisted states before loading articles so automatic opening follows Neon data.
    const checkUnreadNotifications = async () => {
      if (!userData.id) return

      try {
        const readIds = await getReadNotificationIds(userData.id)
        const all = await getArticles()
        const filtered = all.filter((a) => {
          if (!a.is_published || !Array.isArray(a.allowed_roles)) return false
  const assignedRoles = getUserRoles(userData)
  if (assignedRoles.includes("Администратор")) assignedRoles.push("Руководство")
  return assignedRoles.some((role) => a.allowed_roles.includes(role))
        })
        const hasUnread = filtered.some((article) => !readIds.has(String(article.id)))

        const unreadCount = filtered.filter((article) => !readIds.has(String(article.id))).length
        localStorage.setItem("rzd-notifications-unread-count", String(unreadCount))

        if (unreadCount > 0) {
          window.dispatchEvent(new CustomEvent("autoOpenNotifications"))
        }
      } catch {
        // Keep the app usable if notification read states are temporarily unavailable.
      }
    }
    checkUnreadNotifications()

    const handleUserUpdate = () => {
      const latest = localStorage.getItem("currentUser")
      if (latest) {
        try {
          setUser(JSON.parse(latest))
        } catch { }
      }
    }

    window.addEventListener("userRoleUpdated", handleUserUpdate)
    window.addEventListener("userDataUpdated", handleUserUpdate)

    return () => {
      window.removeEventListener("userRoleUpdated", handleUserUpdate)
      window.removeEventListener("userDataUpdated", handleUserUpdate)
    }
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty("--scrollbar-color", getTieColor())
  }, [theme.colorTheme])

  const isTechAdmin = user ? getUserRoles(user).includes("Тех. Администратор") : false



  if (!user) {
    const spinColor = getThemeColor(theme.colorTheme)
    return (
      <div
        className="flex min-h-screen items-center justify-center flex-col gap-4"
        style={{ backgroundColor: "#0a0a0a" }}
      >
        <div
          className="w-12 h-12 rounded-full border-4 animate-spin"
          style={{
            borderColor: spinColor + "30",
            borderTopColor: spinColor,
          }}
        />
        <span className="text-sm font-mono" style={{ color: spinColor + "80" }}>
          Загрузка...
        </span>
      </div>
    )
  }

  return (
    <TechModeGuard isTechAdmin={isTechAdmin} currentUserNickname={user?.nickname} techMode={globalTechMode}>
    <div className="flex min-h-screen">
      {/* Fixed background layer */}
      <div
        className="fixed inset-0 -z-10"
        style={{
          backgroundColor: theme.mode === "dark" ? "#0a0a0a" : "#f0f0f0",
          backgroundImage: `url(${proxyImageUrl(getBackgroundImage())})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      />
      <Sidebar
        activeSection={activeSection}
          onSectionChange={handleSectionChange}
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
        user={user}
      />
      <main
        className={`min-w-0 flex-1 transition-all duration-300 ${isCollapsed ? "ml-20" : "ml-64"}`}
      >
        <div
          className={`min-h-screen ${theme.mode === "dark" ? "bg-black/70" : "bg-white/80"}`}
          style={{
            backdropFilter: `blur(${theme.blurAmount ?? 4}px)`,
            WebkitBackdropFilter: `blur(${theme.blurAmount ?? 4}px)`,
            transition: "backdrop-filter 0.4s ease, -webkit-backdrop-filter 0.4s ease",
          }}
        >
          <div className="relative p-4 space-y-3">
            <ContentSection
              activeSection={activeSection}
              onSectionChange={handleSectionChange}
              userRole={user?.role}
              userNickname={user?.nickname}
              userReportTag={user?.reportTag}
              secondaryRole={user?.secondaryRole}
              assignedRoles={user?.roles}
            />
          </div>
          </div>
        </main>
        {showAccountWarnings && user && (() => {
          const rawCard = user.medicalCard || ""
          // Поддерживаем форматы: 11.12.2026, 11/12/2026, 11-12-2026, 2026-12-11, 11.12.26
          const match = rawCard.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/) || rawCard.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/)
          let expiry: Date | null = null
          if (match) {
            if (match[1].length === 4) {
              // YYYY-MM-DD or YYYY.MM.DD
              expiry = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
            } else {
              // DD.MM.YYYY or DD.MM.YY
              const year = Number(match[3])
              const fullYear = year < 100 ? 2000 + year : year
              expiry = new Date(fullYear, Number(match[2]) - 1, Number(match[1]))
            }
          }
          const medicalExpired = Boolean(expiry && expiry.getTime() <= Date.now())
          if (!medicalExpired) return null
          return (
            <Dialog open={showAccountWarnings} onOpenChange={setShowAccountWarnings}>
              <DialogContent className="border-white/15 bg-[#11161c] text-white sm:max-w-md" showCloseButton={false}>
                <DialogHeader>
                  <DialogTitle>Требуется внимание</DialogTitle>
                  <DialogDescription className="text-white/65">Проверьте данные аккаунта перед продолжением работы.</DialogDescription>
                </DialogHeader>
                <div className="rounded-xl border border-red-400/35 bg-red-500/10 p-4 text-sm text-red-200">
                  Медицинская карта закончилась ({user.medicalCard}). Требуется её обновить.
                </div>
                <DialogFooter>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAccountWarnings(false)
                      refreshCurrentUserRef.current?.()
                    }}
                    className="min-h-11 rounded-xl border border-white/20 px-5 py-2.5 text-sm font-medium hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    Обновить данные
                  </button>
                  <button type="button" onClick={() => setShowAccountWarnings(false)} className="min-h-11 rounded-xl border border-white/20 px-5 py-2.5 text-sm font-medium hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
                    Закрыть
                  </button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )
        })()}
        {/* Временное отключение обучения: код тура сохранён для последующей доработки.
        <OnboardingTour user={{ id: user.id, role: user.role, nickname: user.nickname }} />
        */}
      </div>
    </TechModeGuard>
  )
}

export function MainContent() {
  return (
    <ThemeProvider>
      <AccessProvider>
        <MainContentInner />
      </AccessProvider>
    </ThemeProvider>
  )
}
