"use client"

import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { Check, Copy, FileCheck } from "lucide-react"
import { useTheme } from "@/contexts/theme-context"
import { contentData } from "@/data/content"
import { POSITION_RANK } from "@/data/roles"
import { getThemeColor } from "@/lib/theme-utils"
import { clipboardCopy } from "@/lib/clipboard"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

interface OrderAccount {
  id: string
  username: string
  vk_id: string | null
  position: string | null
  position_title: string | null
}

interface OrderSheetEmployee {
  nickname: string
  position: string
  warnings: string
  reprimands: string
}

const ACCOUNT_LIST_KEY = "/api/users?order_accounts=1"
const ORDER_NAME_KEY = "orders-full-name"

async function fetchOrderAccounts(url: string): Promise<OrderAccount[]> {
  const response = await fetch(url, { cache: "no-store" })
  const result = await response.json()
  if (!response.ok || result.error) throw new Error(result.error || "Не удалось загрузить аккаунты")
  return Array.isArray(result.data) ? result.data : []
}

function getVkProfileUrl(value: string | null): string | null {
  if (!value) return null
  const profile = value.trim()
    .replace(/^https?:\/\/(?:www\.)?vk\.com\//i, "")
    .replace(/^@/, "")
    .split(/[?#]/, 1)[0]
    .replace(/^\/+/, "")
  if (/^\d+$/.test(profile)) return `https://vk.com/id${profile}`
  if (/^id\d+$/i.test(profile) || /^(?:club|public|event)\d+$/i.test(profile)) {
    return `https://vk.com/${profile}`
  }
  if (/^[a-z][a-z0-9_.]{2,}$/i.test(profile)) return `https://vk.com/${encodeURIComponent(profile)}`
  return null
}

function safeMarkupText(value: string) {
  return value.replace(/[\[\]|]/g, " ").trim()
}

export function OrdersSection() {
  const [copiedIndex, setCopiedIndex] = useState<string | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<
    "disciplinary" | "dismissal" | "hiring" | "vacation" | "promotion" | "events" | "bonuses"
  >("disciplinary")
  const [fullName, setFullName] = useState("")
  const [selectedAccountId, setSelectedAccountId] = useState("")
  const [currentUserPosition, setCurrentUserPosition] = useState("")
  const [currentUserCredentials, setCurrentUserCredentials] = useState<{ username: string; password: string } | null>(null)
  const { theme, userProfile } = useTheme()
  const { data: accounts = [], error: accountsError } = useSWR(ACCOUNT_LIST_KEY, fetchOrderAccounts, {
    revalidateOnFocus: false,
  })
  const { data: sheetEmployees = [], error: sheetEmployeesError } = useSWR<OrderSheetEmployee[]>(
    currentUserCredentials?.username ? ["/api/order-sheet-data", currentUserCredentials.username] : null,
    async ([url]) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(currentUserCredentials),
      })
      const result = await response.json()
      if (!response.ok || result.error) throw new Error(result.error || "Не удалось загрузить сведения из таблицы")
      return Array.isArray(result.data) ? result.data as OrderSheetEmployee[] : []
    },
    { revalidateOnFocus: true },
  )

  useEffect(() => {
    try {
      setFullName(localStorage.getItem(ORDER_NAME_KEY) ?? "")
    } catch {
      setFullName("")
    }

    const loadCurrentUserPosition = () => {
      try {
        const currentUser = JSON.parse(localStorage.getItem("currentUser") || "null")
        setCurrentUserPosition(typeof currentUser?.position === "string" ? currentUser.position : "")
        setCurrentUserCredentials(
          typeof currentUser?.nickname === "string" && typeof currentUser?.password === "string"
            ? { username: currentUser.nickname, password: currentUser.password }
            : null,
        )
      } catch {
        setCurrentUserPosition("")
        setCurrentUserCredentials(null)
      }
    }

    loadCurrentUserPosition()
    window.addEventListener("userDataUpdated", loadCurrentUserPosition)
    return () => window.removeEventListener("userDataUpdated", loadCurrentUserPosition)
  }, [])

  const linkedAccounts = useMemo(
    () => [...accounts]
      .filter((account) => getVkProfileUrl(account.vk_id))
      .sort((a, b) => {
        const rankA = POSITION_RANK[a.position_title ?? a.position ?? ""] ?? 999
        const rankB = POSITION_RANK[b.position_title ?? b.position ?? ""] ?? 999
        return rankA - rankB
      }),
    [accounts],
  )
  const selectedAccount = linkedAccounts.find((account) => account.id === selectedAccountId)
  const selectedSheetEmployee = sheetEmployees.find((employee) => employee.nickname === selectedAccount?.username)
  const selectedEmployeePosition = selectedSheetEmployee?.position || selectedAccount?.position_title || selectedAccount?.position || ""
  const getTieColor = () => getThemeColor(theme.colorTheme)

  const updateFullName = (value: string) => {
    setFullName(value)
    try {
      localStorage.setItem(ORDER_NAME_KEY, value)
    } catch {
      // Keep the field usable if local storage is unavailable.
    }
  }

  const fillTemplate = (template: string) => {
    const safeName = safeMarkupText(fullName) || "Имя Фамилия"
    const position = safeMarkupText(currentUserPosition || userProfile.position || "Должность")
    const profileUrl = selectedAccount ? getVkProfileUrl(selectedAccount.vk_id) : null
    const accountMarkup = selectedAccount && profileUrl
      ? `[${profileUrl}|${safeMarkupText(selectedAccount.username)}]`
      : "Nick_Name"
    const warnings = safeMarkupText(selectedSheetEmployee?.warnings || "") || "0"
    const reprimands = safeMarkupText(selectedSheetEmployee?.reprimands || "") || "0"

    return template
      .replace(/\[Должность\s*\|\s*Имя Фамилия\]/gi, `[${position} | ${safeName}]`)
      .replaceAll("Nick_Name", accountMarkup)
      .replaceAll("П: 0/5 В: 0/3", `П: ${warnings}/5 В: ${reprimands}/3`)
  }

  const copyToClipboard = (text: string, id: string) => {
    clipboardCopy(text)
    setCopiedIndex(id)
    setTimeout(() => setCopiedIndex(null), 2000)
  }

  const renderCategory = (orders: string[], categoryKey: string) => (
    <div className="flex flex-col gap-4">
      {orders.map((order, index) => {
        const itemId = `${categoryKey}-${index}`
        const filledOrder = fillTemplate(order)

        return (
          <div
            key={itemId}
            className={`overflow-hidden rounded-2xl border-2 p-5 sm:p-6 ${
              theme.mode === "dark" ? "border-white/10 bg-[#0f1419]/50" : "border-gray-200 bg-white"
            }`}
          >
            <div className="mb-4 flex items-center gap-3">
              <FileCheck className="size-5" style={{ color: getTieColor() }} aria-hidden="true" />
              <span className={`font-bold ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
                Приказ {index + 1}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copyToClipboard(filledOrder, itemId)}
              aria-label={`${copiedIndex === itemId ? "Скопировано" : "Скопировать"} текст приказа ${index + 1}`}
              className={`group w-full rounded-xl border-2 p-4 text-left transition-colors ${
                theme.mode === "dark"
                  ? "border-white/10 bg-black/20 text-white/90 hover:border-white/30"
                  : "border-gray-200 bg-gray-50 text-gray-900 hover:border-gray-300"
              }`}
              style={{ borderLeftWidth: 4, borderLeftColor: getTieColor() }}
            >
              <span className="flex items-start justify-between gap-4">
                <span className="flex-1 whitespace-pre-wrap text-sm leading-relaxed">{filledOrder}</span>
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: `${getTieColor()}20` }}
                >
                  {copiedIndex === itemId ? (
                    <Check className="size-4" style={{ color: getTieColor() }} />
                  ) : (
                    <Copy className="size-4 opacity-70 group-hover:opacity-100" style={{ color: getTieColor() }} />
                  )}
                </span>
              </span>
            </button>
          </div>
        )
      })}
    </div>
  )

  const categories = [
    { id: "disciplinary", label: "Дисциплина" },
    { id: "dismissal", label: "Увольнение" },
    { id: "hiring", label: "Приём" },
    { id: "vacation", label: "Отпуск" },
    { id: "promotion", label: "Повышение" },
    { id: "events", label: "Мероприятия" },
    { id: "bonuses", label: "Премии" },
  ] as const

  return (
    <section aria-labelledby="orders-heading" className="flex flex-col gap-6 opacity-95">
      <header className="flex items-center gap-3 border-b pb-4" style={{ borderColor: `${getTieColor()}40` }}>
        <div className="rounded-xl p-3" style={{ background: `linear-gradient(135deg, ${getTieColor()}20, ${getTieColor()}10)` }}>
          <FileCheck className="size-6" style={{ color: getTieColor() }} aria-hidden="true" />
        </div>
        <div className="flex-1">
          <h2 id="orders-heading" className="text-2xl font-bold sm:text-3xl" style={{ color: getTieColor() }}>
            Приказы
          </h2>
          <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
            Шаблоны приказов для различных ситуаций
          </p>
        </div>
      </header>

      <section
        aria-label="Данные сотрудника для приказа"
        className={`grid gap-4 rounded-2xl border-2 p-4 sm:grid-cols-2 sm:p-5 ${
          theme.mode === "dark" ? "border-white/10 bg-[#0f1419]/50" : "border-gray-200 bg-white"
        }`}
      >
        <Field>
          <FieldLabel htmlFor="order-account">Аккаунт сотрудника</FieldLabel>
          <Select value={selectedAccountId} onValueChange={setSelectedAccountId}>
            <SelectTrigger id="order-account" className="w-full">
              <SelectValue placeholder="Выберите аккаунт с привязанным ВК" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Аккаунты методички</SelectLabel>
                {linkedAccounts.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {account.username} · {account.position_title || account.position || "Должность не указана"}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {accountsError && <p className="text-xs text-destructive">Не удалось загрузить список аккаунтов.</p>}
          {!accountsError && accounts.length > 0 && linkedAccounts.length === 0 && (
            <p className="text-xs text-muted-foreground">У сотрудников пока нет привязанных ссылок на ВК.</p>
          )}
          {selectedAccount && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Текущее положение: {selectedEmployeePosition || "не указано"}
            </p>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="order-full-name">Имя и фамилия для подписи</FieldLabel>
          <Input
            id="order-full-name"
            value={fullName}
            onChange={(event) => updateFullName(event.target.value)}
            placeholder="Имя Фамилия"
            autoComplete="name"
          />
        </Field>
        <p className={`sm:col-span-2 text-xs ${theme.mode === "dark" ? "text-white/55" : "text-gray-500"}`}>
          Имя сохраняется только в этом браузере и подставляется во все категории приказов. Должность в подписи берётся из вашего профиля, а ссылка на ВК — из выбранного аккаунта сотрудника.
        </p>
      </section>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Категории приказов">
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            role="tab"
            aria-selected={selectedCategory === category.id}
            onClick={() => setSelectedCategory(category.id)}
            className={`rounded-xl border-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              selectedCategory === category.id
                ? "text-white shadow-lg"
                : theme.mode === "dark"
                  ? "border-white/10 bg-[#0f1419]/50 text-white/70 hover:border-white/30"
                  : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
            }`}
            style={selectedCategory === category.id ? { backgroundColor: getTieColor(), borderColor: getTieColor() } : undefined}
          >
            {category.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="flex flex-col gap-4">
        {renderCategory(contentData.orders[selectedCategory], selectedCategory)}
      </div>
    </section>
  )
}
