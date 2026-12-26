"use client"

import type React from "react"

import { useState, useEffect, useRef } from "react"
import useSWR from "swr"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  FileText,
  Upload,
  Trash2,
  FileIcon,
  Copy,
  Check,
  X,
  ExternalLink,
  Info,
  CheckCircle2,
  Circle,
  Sparkles,
  LoaderCircle,
} from "lucide-react"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { useToast } from "@/hooks/use-toast"
import { useTheme } from "@/contexts/theme-context"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

import {
  getWeeklyNormForPosition,
  getPromotionRequirementsForPosition,
  getReprimandCriteriaForPosition,
  getReprimandPointsRequired,
  getRoleFromPosition,
  allPositions,
  type Position,
} from "@/data/positions"
import { getAllUsers, getUserRoles, type UserRole } from "@/data/users"
import { getThemeColor } from "@/lib/theme-utils" // Import centralized utility
import { reconcileInterfactionActivities } from "@/lib/screenshot-activity-reconcile"

type ReportType = "weekly" | "pto" | "cdud" | "warning" | "leader"

const ACTIVITY_TYPES = [
  "Лекция",
  "Лекция про объекты железной дороги",
  "Мероприятие",
  "Выездное мероприятие",
  "Межфракционное мероприятие",
  "Мероприятие по тех. осмотру поездов",
  "Тренировка",
  "Автономный рейс",
  "Рейс с диспетчером",
  "Сопровождение рейса",
  "Экзамен",
  "Открытое собеседование",
  "Дежурство на станции",
  "Дежурство на переезде",
  "Индивидуальное собеседование по электронному заявлению",
  "Помощь в проведении открытого собеседования",
  "Заранее подготовленное мероприятие",
  "RP-мероприятие для сотрудника",
] as const

type ScreenshotAnalysisItem = {
  index: number
  capturedDate: string | null
  capturedTime: string | null
  isCurrentWeek: boolean | null
  hudTimeVisible: boolean
  chatTimestampVisible: boolean
  serverSignatureVisible: boolean
  serverSignatureText: string | null
  requiredChatPhraseVisible: boolean
  chatExcerpt: string | null
  activityType: string
  activityTitle: string
  groupId: string
  shotNumber: number
  expectedShots: number | null
  issues: string[]
  file: File
}

type ScreenshotAnalysisGroup = {
  id: string
  activityTitle: string
  activityType: string
  screenshots: ScreenshotAnalysisItem[]
  expectedShots: number | null
}

type ScreenshotAnalysis = {
  week: { start: string; end: string }
  screenshots: ScreenshotAnalysisItem[]
  groups: ScreenshotAnalysisGroup[]
  failedBatches?: string[]
  unprocessedFiles?: File[]
}

interface WorkEntry {
  id: string
  title: string
  activityType: string
  folderUrl: string | string[] // Can be single URL or array of URLs
  uploadDate: string
  filesCount: number
  uploadedOn?: string
  performedDate?: string
  screenshotDates?: string[]
  reviewFlags?: string[]
}

interface GlobalWorkEntry extends WorkEntry {
  userNickname: string
  userPosition: string
}

interface ReportData {
  fullName: string
  fullNameGenitive: string
  position: string
  dateFrom: string
  dateTo: string
  onlineHours: string
  onlineMinutes: string
  workEntries: WorkEntry[]
}

interface PTOReportData {
  fullName: string
  fullNameGenitive: string
  position: string
  dateFrom: string
  dateTo: string
  workEntries: WorkEntry[]
}

interface CDUDReportData {
  fullName: string
  fullNameGenitive: string
  position: string
  dateFrom: string
  dateTo: string
  workEntries: WorkEntry[]
}

interface WarningReportData {
  fullName: string
  fullNameGenitive: string
  position: string
  signature: string // Added signature field, removed reason field
  workEntries: WorkEntry[]
}

interface LeaderReportData {
  dateFrom: string
  dateTo: string
  interviewLinks: string[]
  firedPSJ: string
  firedocs: string
  totalFired: string
  totalHired: string
  firstRanks: string
  middleStaff: string
  seniorStaff: string
  managementStaff: string
  totalStaff: string
  callsCount: string
  seniorHired: string
  staffChanges: string
  warnings: string
  penaltyReceived: string
  penaltyPaid: string
  penaltyBalance: string
  lectures: Array<{ name: string; link: string }>
  branchEvents: Array<{ name: string; link: string }>
  interFactionEvents: Array<{ name: string; link: string }>
  staffEvaluations: StaffEvaluation[]
  ptoWorkEntries: WorkEntry[]
  cdudWorkEntries: WorkEntry[]
  globalWeeklyEntries: GlobalWorkEntry[]
}

interface StaffEvaluation {
  nickname: string
  role: string
  evaluation: string
}

function parseReportDate(value: string | null | undefined): string | null {
  if (!value) return null
  const isoDate = value.match(/^(\d{4}-\d{2}-\d{2})/)
  if (isoDate) return isoDate[1]
  const localizedDate = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
  if (!localizedDate) return null
  return `${localizedDate[3]}-${localizedDate[2].padStart(2, "0")}-${localizedDate[1].padStart(2, "0")}`
}

function readFilenameTimestamp(filename: string): string | null {
  const match = filename.match(/(20\d{2})[-_.](\d{2})[-_.](\d{2})[ T_-](\d{2})[-_.](\d{2})/)
  if (!match) return null
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}`
}

function getMoscowDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function formatEntryFolderDate(dates: string[]): string {
  const earliest = dates
    .map(parseReportDate)
    .filter((date): date is string => Boolean(date))
    .sort()[0]
  const iso = earliest ?? getMoscowDate(new Date())
  const [year, month, day] = iso.split("-")
  return year && month && day ? `${day}.${month}.${year}` : iso
}

function isWithinReportPeriod(date: string | null, start: string, end: string): boolean {
  return Boolean(date && date >= start && date <= end)
}

function getEvidenceRule(activityType: string, title: string, screenshots: ScreenshotAnalysisItem[] = []) {
  const normalized = `${activityType} ${title} ${screenshots.map((item) => item.chatExcerpt ?? "").join(" ")}`.toLowerCase()
  if (normalized.includes("открытое собеседован") || normalized.includes("помощь в проведении открытого собеседован")) {
    return { min: 7, max: 7, label: "7 (3 ожидание, 1 начало, 2 процесс, 1 конец)" }
  }
  if (normalized.includes("дежурств")) return { min: 4, max: 4, label: "4 скриншота с интервалом не менее 10 минут" }
  if (normalized.includes("экзамен")) {
    return /практическ|практик/.test(normalized)
      ? { min: 4, max: 4, label: "4 (начало, отправление, прибытие, конец)" }
      : { min: 2, max: 2, label: "2 (начало и конец; практический — 4)" }
  }
  if (normalized.includes("автономн")) return { min: 1, max: 2, label: "1–2 (сдача поезда / выезд из депо и сдача поезда)" }
  if (normalized.includes("сопровожд") || normalized.includes("рейс с диспетчером")) return { min: 2, max: 2, label: "2 (доклады о рейсе)" }
  if (normalized.includes("лекц") || normalized.includes("трениров")) return { min: 2, max: 2, label: "2 (начало и конец)" }
  if (normalized.includes("мероприят")) return { min: 3, max: 3, label: "3 (начало, середина и конец)" }
  return null
}

function formatOpenInterviewTitle(screenshots: ScreenshotAnalysisItem[]): string | null {
  const timedScreenshots = screenshots
    .filter((item): item is ScreenshotAnalysisItem & { capturedDate: string; capturedTime: string } => Boolean(item.capturedDate && item.capturedTime))
    .sort((left, right) => `${left.capturedDate}T${left.capturedTime}`.localeCompare(`${right.capturedDate}T${right.capturedTime}`))
  const first = timedScreenshots[0]
  const last = timedScreenshots[timedScreenshots.length - 1]
  if (!first || !last) return null

  const formatDate = (value: string) => {
    const [year, month, day] = value.split("-")
    return `${day}.${month}.${year}`
  }
  const dateAndRange = first.capturedDate === last.capturedDate
    ? `${formatDate(first.capturedDate)} | ${first.capturedTime}-${last.capturedTime}`
    : `${formatDate(first.capturedDate)} ${first.capturedTime} – ${formatDate(last.capturedDate)} ${last.capturedTime}`
  return dateAndRange
}

function getEvidenceUploadScreenshots(activityType: string, title: string, screenshots: ScreenshotAnalysisItem[]) {
  const rule = getEvidenceRule(activityType, title, screenshots)
  if (!rule || screenshots.length <= rule.max) return screenshots

  const ordered = [...screenshots].sort((left, right) => {
    const leftTime = left.capturedDate && left.capturedTime ? `${left.capturedDate}T${left.capturedTime}` : null
    const rightTime = right.capturedDate && right.capturedTime ? `${right.capturedDate}T${right.capturedTime}` : null
    if (leftTime && rightTime) return leftTime.localeCompare(rightTime) || left.index - right.index
    if (leftTime) return -1
    if (rightTime) return 1
    return left.index - right.index
  })
  const count = rule.max
  return Array.from({ length: count }, (_, index) => ordered[Math.round(index * (ordered.length - 1) / (count - 1))])
}

function isEvidenceCountValid(activityType: string, title: string, screenshots: ScreenshotAnalysisItem[]) {
  const evidenceScreenshots = getEvidenceUploadScreenshots(activityType, title, screenshots)
  const rule = getEvidenceRule(activityType, title, evidenceScreenshots)
  if (rule && (evidenceScreenshots.length < rule.min || evidenceScreenshots.length > rule.max)) return false
  if (`${activityType} ${title}`.toLowerCase().includes("дежурств")) {
    const timestamps = evidenceScreenshots
      .map((item) => item.capturedDate && item.capturedTime ? Date.parse(`${item.capturedDate}T${item.capturedTime}:00Z`) : NaN)
      .sort((a, b) => a - b)
    return timestamps.length === evidenceScreenshots.length && timestamps.every(Number.isFinite)
      && timestamps.every((time, index) => index === 0 || time - timestamps[index - 1] >= 10 * 60_000)
  }
  return true
}

function getScreenshotReviewFlags(
  screenshots: ScreenshotAnalysisItem[],
  expectedShots: number | null,
  week: { start: string; end: string },
): string[] {
  const flags: string[] = []
  const first = screenshots[0]
  const evidenceScreenshots = first
    ? getEvidenceUploadScreenshots(first.activityType, first.activityTitle, screenshots)
    : screenshots
  const evidence = first ? getEvidenceRule(first.activityType, first.activityTitle, evidenceScreenshots) : null
  if (evidenceScreenshots.some((item) => !item.capturedDate || !item.capturedTime || (!item.hudTimeVisible && !item.chatTimestampVisible))) {
    flags.push("Не удалось найти дату и время над HUD или /timestamp в чате")
  }
  if (evidenceScreenshots.some((item) => item.capturedDate && !isWithinReportPeriod(item.capturedDate, week.start, week.end))) {
    flags.push("Дата скриншота вне недели отчёта")
  }
  if (evidenceScreenshots.some((item) => !item.serverSignatureVisible)) flags.push("Не удалось проверить подпись сервера")
  if (evidenceScreenshots.some((item) => item.activityType.toLowerCase().startsWith("лекц") && !item.requiredChatPhraseVisible)) {
    flags.push("Не подтверждена фраза начала лекции")
  }
  if (evidenceScreenshots.some((item) => /^название лекции не найдено$/i.test(item.activityTitle.trim()))) {
    flags.push("Не удалось определить название лекции")
  }
  if (evidence && (evidenceScreenshots.length < evidence.min || evidenceScreenshots.length > evidence.max)) {
    flags.push(`Кадров: ${evidenceScreenshots.length}; требуется ${evidence.label}`)
  }
  if (first && /дежурств/i.test(first.activityType)) {
    const timestamps = evidenceScreenshots
      .map((item) => item.capturedDate && item.capturedTime ? Date.parse(`${item.capturedDate}T${item.capturedTime}:00Z`) : NaN)
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    if (timestamps.some((time, index) => index > 0 && time - timestamps[index - 1] < 10 * 60_000)) {
      flags.push("Для дежурства между скриншотами должно пройти не менее 10 минут")
    }
  }
  if (screenshots.some((item) => item.issues.some((issue) => /неувер|неразбор|нечитаем/i.test(issue)))) {
    flags.push("Распознавание требует ручной проверки")
  }
  return [...new Set(flags)]
}

function getEntryUploadDate(entry: WorkEntry): string | null {
  return parseReportDate(entry.uploadedOn) ?? parseReportDate(entry.uploadDate)
}

function getEntryPerformedDate(entry: WorkEntry): string | null {
  const storedDate = parseReportDate(entry.performedDate)
  if (storedDate) return storedDate
  return (entry.screenshotDates ?? [])
    .map(parseReportDate)
    .filter((date): date is string => Boolean(date))
    .sort()[0] ?? null
}

function formatEntryPerformedDate(entry: WorkEntry): string {
  const date = getEntryPerformedDate(entry)
  return date ? new Date(`${date}T12:00:00`).toLocaleDateString("ru-RU") : "не определена"
}

function hasScreenshotDatesInPeriod(entry: WorkEntry, start: string, end: string): boolean {
  const dates = (entry.screenshotDates ?? []).map(parseReportDate).filter((date): date is string => Boolean(date))
  return dates.length === entry.filesCount && dates.length > 0 && dates.every((date) => isWithinReportPeriod(date, start, end))
}

function getEntryReviewFlags(entry: WorkEntry, start: string, end: string): string[] {
  const flags = [...(entry.reviewFlags ?? [])]
  const dates = (entry.screenshotDates ?? []).map(parseReportDate).filter((date): date is string => Boolean(date))
  if (dates.length !== entry.filesCount || dates.length === 0) {
    if (!flags.some((flag) => /дат.*скриншот|дату и время/i.test(flag))) {
      flags.push("Дата скриншота не подтверждена")
    }
  } else if (
    dates.some((date) => !isWithinReportPeriod(date, start, end)) &&
    !flags.some((flag) => /дата скриншота вне/i.test(flag))
  ) {
    flags.push("Дата скриншота вне периода отчёта")
  }
  return [...new Set(flags)]
}

function getSafeFolderUrls(folderUrl: string | string[]): string[] {
  const allowedHosts = ["drive.google.com", "docs.google.com", "disk.yandex.ru", "disk.yandex.com", "yadi.sk"]
  return (Array.isArray(folderUrl) ? folderUrl : [folderUrl]).filter((value) => {
    try {
      const url = new URL(value)
      return url.protocol === "https:" && allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    } catch {
      return false
    }
  })
}

interface ActivityCount {
  activity: string
  count: number
  points: number
  maxPerWeek?: number
}

// Placeholder for point values, assuming this data will be fetched or defined elsewhere
// For now, define a sample structure. In a real app, this might come from a config file or API.
const pointValues = [
  { activity: "Лекция", points: 2, maxPerWeek: 5 },
  { activity: "RP-мероприятие", points: 4, maxPerWeek: 10 },
  { activity: "Индивидуальное собеседование", points: 10 },
  { activity: "Открытое собеседование", points: 20, maxPerWeek: 10 }, // Example of multiple points for one activity
  { activity: "Помощь в проведении открытого собеседования", points: 10 },
  { activity: "Межфракционное мероприятие", points: 20 },
  { activity: "Глобальное мероприятие", points: 50 },
  { activity: "Подготовленное мероприятие", points: 30 },
  { activity: "Написание текста в новостную группу", points: 10 },
  { activity: "Сопровождение рейса (ДНЦ)", points: 5 },
  { activity: "Выполнение рейса (ТЧМ)", points: 5 },
  { activity: "Проведение экзамена", points: 10 },
  { activity: "Мероприятие по Тех. Осмотру поездов", points: 15 }, // Added as an example
  // Add other activities and their point values as needed
]

// Helper function to get points for an activity type
const getPointsForActivity = (activityType: string): number => {
  const normalizedActivityType = activityType.toLowerCase()
  for (const pv of pointValues) {
    if (normalizedActivityType.includes(pv.activity.toLowerCase())) return pv.points
  }
  return 0
}

const getPremiumPerActivity = (activityType: string, title: string, acceptedCount = 0, alreadyDone = 0) => {
  const normalized = `${activityType} ${title}`.toLowerCase()
  if (normalized.includes("помощь в проведении открытого собеседования")) return { amount: 20_000, label: "помощь в открытом собеседовании" }
  if (normalized.includes("индивидуальное собеседование")) return { amount: 20_000, label: "индивидуальное собеседование" }
  if (normalized.includes("открыт") && normalized.includes("собеседован")) return { amount: 50_000 + Math.max(0, acceptedCount) * 10_000, label: "открытое собеседование" }
  if (normalized.includes("межфракцион")) return { amount: 40_000, label: "межфракционное мероприятие" }
  if (normalized.includes("глобальн") && normalized.includes("мероприяти")) return { amount: 100_000, label: "глобальное мероприятие со сценарием" }
  if (normalized.includes("заранее подготовленное мероприятие")) return { amount: 30_000, label: "подготовленное мероприятие" }
  if (normalized.includes("сопровожд") || normalized.includes("рейс с диспетчером")) return { amount: 10_000, label: "сопровождение рейса (ДНЦ)" }
  if (normalized.includes("автономн") || normalized.includes("выполнение рейса")) return { amount: 10_000, label: "выполнение рейса (ТЧМ)" }
  if (normalized.includes("экзамен")) return { amount: 20_000, label: "проведение экзамена" }
  if (normalized.includes("лекц")) return { amount: alreadyDone < 5 ? 5_000 : 0, label: "лекция (лимит 5)" }
  if (normalized.includes("трениров")) return { amount: alreadyDone < 5 ? 7_000 : 0, label: "тренировка (лимит 5)" }
  if (normalized.includes("rp-мероприятие")) return { amount: alreadyDone < 10 ? 4_000 : 0, label: "RP-мероприятие (лимит 10)" }
  return { amount: 0, label: "" }
}

const positionToGenitive = (position: string): string => {
  const genitiveMap: { [key: string]: string } = {
    "Первый Заместитель Начальника Депо": "Первого Заместителя Начальника Депо",
    "Заместитель Начальника Депо по кадровой работе": "Заместителя Начальника Депо по кадровой работе",
    "Заместитель Начальника Депо по эксплуатации": "Заместителя Начальника Депо по эксплуатации",
    "Начальник ЦдУД": "Начальника ЦдУД",
    "Начальник ПТО": "Начальника ПТО",
    "Начальник ЭО": "Начальника ЭО",
    "Заместитель Начальника ЦдУД": "Заместителя Начальника ЦдУД",
    "Заместитель Начальника ПТО": "Заместителя Начальника ПТО",
    "Заместитель Начальника ЭО": "Заместителя Начальника ЭО",
  }
  return genitiveMap[position] || position
}

// Helper function to extract relevant activity types from a requirement string
const getActivityTypesFromRequirement = (requirement: string): string[] => {
  const normalizedReq = requirement.toLowerCase().trim()
  const possibleMatches: string[] = []

  if (normalizedReq.includes("индивидуальн") && normalizedReq.includes("собеседован")) return ["индивидуальное собеседование по электронному заявлению"]
  if (normalizedReq.includes("помощь") && normalizedReq.includes("собеседован")) return ["помощь в проведении открытого собеседования"]
  if (normalizedReq.includes("подготовленн") && normalizedReq.includes("мероприяти")) return ["заранее подготовленное мероприятие"]
  if (normalizedReq.includes("rp-мероприяти")) return ["rp-мероприятие для сотрудника"]
  if (normalizedReq.includes("машинист") && normalizedReq.includes("диспетчер")) {
    return ["лекция-машинист", "лекция-диспетчер"]
  }

  const activityMappings: { [key: string]: string[] } = {
    "лекция про объекты железной дороги": ["лекция про объекты железной дороги"],
    "лекции про объекты железной дороги": ["лекция про объекты железной дороги"],
    "межфракционное мероприятие": ["межфракционное мероприятие"],
    "выездное мероприятие": ["выездное мероприятие", "выездные мероприятия"],
    "мероприятие для сотрудников": ["мероприятие для сотрудников"],
    "мероприятие по тех. осмотру": ["мероприятие по тех. осмотру поездов"],
    лекция: ["лекция"],
    тренировка: ["тренировка"],
    "автономный рейс": ["автономный рейс"],
    "рейс с диспетчером": ["рейс с диспетчером"],
    "поездной рейс": ["поездной рейс"],
    экзамен: ["экзамен"],
    собеседование: ["собеседование", "открытое собеседование", "индивидуальное собеседование"],
    "отстоять на станции": ["отстоять на станции", "отстоять на переезде"],
    "сопроводить рейс": ["сопровождение рейса"],
    "индивидуальное собеседование": ["индивидуальное собеседование по электронному заявлению"],
    "помощь в проведении открытого собеседования": ["помощь в проведении открытого собеседования"],
    "подготовленное мероприятие": ["заранее подготовленное мероприятие"],
    "rp-мероприятие": ["rp-мероприятие для сотрудника"],
    мероприятие: ["мероприятие", "общее мероприятие"],
  }

  // Prioritize more specific matches first (railway lectures before general lectures)
  const sortedMappings = Object.entries(activityMappings).sort((a, b) => b[0].length - a[0].length)

  for (const [key, types] of sortedMappings) {
    if (normalizedReq.includes(key)) {
      possibleMatches.push(...types)
      // If we found a specific match, don't look for more general ones
      if (key.includes("лекция про объекты")) {
        return [...new Set(possibleMatches)].map((t) => t.trim())
      }
    }
  }

  // Fallback to broader checks if specific matches aren't found
  if (possibleMatches.length === 0) {
    if (normalizedReq.includes("объект") && normalizedReq.includes("железн")) {
      possibleMatches.push("лекция про объекты железной дороги")
    } else if (normalizedReq.includes("межфракционн")) {
      possibleMatches.push("межфракционное мероприятие")
    } else if (normalizedReq.includes("выездн")) {
      possibleMatches.push("выездное мероприятие")
    } else if (normalizedReq.includes("лекци")) {
      possibleMatches.push("лекция")
    } else if (normalizedReq.includes("трениров")) {
      possibleMatches.push("тренировка")
    } else if (normalizedReq.includes("собрани")) {
      possibleMatches.push("присутствие на еженедельном собрании")
    } else if (normalizedReq.includes("экзамен")) {
      possibleMatches.push("экзамен")
    } else if (normalizedReq.includes("собеседовани")) {
      possibleMatches.push("собеседование")
    } else if (normalizedReq.includes("автономн")) {
      possibleMatches.push("автономный рейс")
    } else if (normalizedReq.includes("диспетчер")) {
      possibleMatches.push("рейс с диспетчером")
    } else if (normalizedReq.includes("поездн")) {
      possibleMatches.push("поездной рейс")
    } else if (normalizedReq.includes("отстоя")) {
      possibleMatches.push("отстоять на станции/переезде")
    } else if (normalizedReq.includes("сопровод")) {
      possibleMatches.push("сопровождение рейса")
    } else if (normalizedReq.includes("уборк")) {
      possibleMatches.push("рп уборка")
    } else if (normalizedReq.includes("маркер") || normalizedReq.includes("метк")) {
      possibleMatches.push("маркеры")
    } else if (normalizedReq.includes("мероприяти")) {
      possibleMatches.push("мероприятие")
    }
  }

  return [...new Set(possibleMatches)].map((t) => t.trim())
}

// Helper function to extract number from a requirement string
const extractNumberFromRequirement = (requirement: string): number => {
  // Try to find any number in the requirement text
  // Handles formats like: "5", "5-ти", "пять", etc.
  const matches = requirement.match(/(\d+)/g)
  if (matches && matches.length > 0) {
    // If there are multiple numbers, take the first one (usually the count)
    return Number.parseInt(matches[0])
  }

  // Fallback: try to find written numbers (один, два, три, etc.)
  const writtenNumbers: { [key: string]: number } = {
    один: 1,
    одн: 1,
    два: 2,
    двух: 2,
    две: 2,
    три: 3,
    трёх: 3,
    трех: 3,
    четыре: 4,
    четырёх: 4,
    четырех: 4,
    пять: 5,
    пяти: 5,
    шесть: 6,
    шести: 6,
    семь: 7,
    семи: 7,
    восемь: 8,
    восьми: 8,
    девять: 9,
    девяти: 9,
    десять: 10,
    десяти: 10,
  }

  const normalizedReq = requirement.toLowerCase()
  for (const [word, num] of Object.entries(writtenNumbers)) {
    if (normalizedReq.includes(word)) {
      return num
    }
  }

  return 1 // Default to 1 if no number found
}

const getRequiredActivityCount = (requirement: string): number => {
  const normalized = requirement.toLowerCase().replace(/ё/g, "е")
  if (normalized.includes("отстоять") && normalized.includes("30 минут")) {
    if (/четыр[её]х|четыре/.test(normalized)) return 4
    if (/тр[её]х|три/.test(normalized)) return 3
    if (/двух|две|2 разных/.test(normalized)) return 2
    return 1
  }
  return extractNumberFromRequirement(requirement)
}

const getRequiredEvidenceCount = (requirement: string): number => {
  const normalized = requirement.toLowerCase().replace(/ё/g, "е")
  const activityCount = getRequiredActivityCount(requirement)

  if (normalized.includes("40 меток")) return 40
  if (normalized.includes("отработать 7")) return 7
  if (normalized.includes("отстоять") && normalized.includes("30 минут")) return activityCount * 4
  if (normalized.includes("экзамен") || normalized.includes("тэул") || normalized.includes("пэул")) {
    return activityCount * (/практическ|пэул/.test(normalized) ? 4 : 2)
  }
  if (normalized.includes("лекци") || normalized.includes("трениров")) return activityCount * 2
  if (normalized.includes("мероприят")) return activityCount * 3
  if (normalized.includes("сопровод") || normalized.includes("рейс с диспетчером") || normalized.includes("поездных рейс")) {
    return activityCount * 2
  }
  if (normalized.includes("автономн")) return activityCount

  return activityCount
}

const getActivityTypeFromRequirement = (requirement: string): string => {
  const req = requirement.toLowerCase()

  // Map requirement to activity types based on keywords
  if (req.includes("тех.") && req.includes("осмотр") && req.includes("мероприят")) {
    return "Мероприятие по тех. осмотру поездов"
  }
  if (req.includes("индивидуальн") && req.includes("собеседован")) {
    return "Индивидуальное собеседование по электронному заявлению"
  }
  if (req.includes("помощь") && req.includes("собеседован")) {
    return "Помощь в проведении открытого собеседования"
  }
  if (req.includes("подготовленн") && req.includes("мероприяти")) {
    return "Заранее подготовленное мероприятие"
  }
  if (req.includes("rp-мероприяти")) return "RP-мероприятие для сотрудника"
  if (req.includes("собеседован")) {
    return "Открытое собеседование"
  }
  if (req.includes("межфракцион") || req.includes("совместн")) {
    return "Межфракционное мероприятие"
  }
  if (req.includes("экзамен") || req.includes("тэул") || req.includes("пэул")) {
    return "Экзамен"
  }
  if (req.includes("автономн")) {
    return "Автономный рейс"
  }
  if (req.includes("сопровод")) {
    return "Сопровождение рейса"
  }
  if (req.includes("рейс") || req.includes("поездн")) {
    return "Рейс с диспетчером"
  }
  if (req.includes("тренировк")) {
    return "Тренировка"
  }
  if (req.includes("метк")) {
    return "Маркеры"
  }
  if (req.includes("лекци")) {
    // Special handling for railway object lectures
    if (req.includes("объект") && req.includes("железн")) {
      return "Лекция про объекты железной дороги"
    }
    return "Лекция"
  }
  if (req.includes("отстоять") || req.includes("станци") || req.includes("переезд")) {
    return "Дежурство на станции"
  }
  if (req.includes("дежурств")) {
    return "Дежурство на станции"
  }
  if (req.includes("отработать") || req.includes("тех. осмотр")) {
    return "Тех. осмотр поезда"
  }
  if (req.includes("мероприят")) {
    return "Мероприятие"
  }

  // Default fallback
  return "Экзамен"
}

const getRequirementsForReportType = (type: "pto" | "cdud", position: string): string[] | null => {
  if (!position) return null

  switch (type) {
    case "pto":
      const ptoReqs = getPromotionRequirementsForPosition(position as Position)
      return ptoReqs ? [...ptoReqs.requirements, ...Object.values(ptoReqs.alternatives ?? {}).flat()] : null
    case "cdud":
      const cdudReqs = getPromotionRequirementsForPosition(position as Position)
      return cdudReqs ? [...cdudReqs.requirements, ...Object.values(cdudReqs.alternatives ?? {}).flat()] : null
    default:
      return null
  }
}

const normalizePromotionText = (value: string) => value.toLowerCase().replace(/ё/g, "е").replace(/[^а-яa-z0-9]+/g, " ").trim()

function matchesPromotionEntry(entry: WorkEntry, requirement: string): boolean {
  const requirementText = normalizePromotionText(requirement)
  const entryText = normalizePromotionText(`${entry.activityType} ${entry.title}`)
  const activityType = normalizePromotionText(entry.activityType)
  const contains = (pattern: RegExp) => pattern.test(requirementText)

  if (contains(/лекци/)) {
    if (!activityType.includes("лекци") && !entryText.includes("лекци")) return false
    const quotedTopic = requirement.match(/[«“„"]([^»”"]+)[»”"]/u)?.[1]
    const topic = normalizePromotionText(quotedTopic ?? (contains(/вступительн/) ? "вступительная" : contains(/авари/) ? "авария" : ""))
    return !topic || topic.split(/\s+/).filter((word) => word.length > 2).every((word) => entryText.includes(word))
  }

  if (contains(/экзамен|тэул|пэул/)) {
    if (!activityType.includes("экзам") && !entryText.includes("экзам")) return false
    if (contains(/псго/)) return entryText.includes("псго")
    if (contains(/лиценз/)) return entryText.includes("лиценз") || entryText.includes("машинист")
    if (contains(/практич|пэул/)) return entryText.includes("практич") || entryText.includes("пэул")
    if (contains(/теорет|тэул/)) return entryText.includes("теорет") || entryText.includes("тэул")
    return true
  }

  if (contains(/автономн/)) return entryText.includes("автоном")
  if (contains(/трениров/)) return entryText.includes("трениров")
  if (contains(/мероприят/)) return entryText.includes("мероприят") || entryText.includes("собеседован")
  if (contains(/отстоять|дежурств/)) return entryText.includes("дежурств") || entryText.includes("дежурю")
  if (contains(/сопровод/)) return entryText.includes("сопровожд") || entryText.includes("диспетчер")
  if (contains(/рейс/)) return entryText.includes("рейс") || entryText.includes("сопровожд")
  if (contains(/метк/)) return entryText.includes("метк") || entryText.includes("марк")
  if (contains(/электрик|отработать/)) return entryText.includes("электрик") || entryText.includes("слесар") || entryText.includes("тех осмотр")

  const meaningfulWords = requirementText.split(/\s+/).filter((word) => word.length > 3 && !/^(прослушать|присутствовать|провести|совершить|отработать|сдать|одном|одной|двух|разных|минут|скриншоты|каждые|будучи|знание|управление|локомотивом|google|форма)$/.test(word))
  return meaningfulWords.length > 0 && meaningfulWords.every((word) => entryText.includes(word))
}

// Mock user profile data, assuming it's fetched elsewhere or statically defined
// In a real application, this would likely come from a context or API call.
const userProfile = {
  signature: "Иванов И.И.", // Example signature
  // Other profile properties if needed
}

type WeeklyReportSectionKey =
  | "lecture"
  | "training"
  | "inter-faction"
  | "field-event"
  | "event"
  | "tech-inspection"
  | "prepared-event"
  | "rp-event"
  | "open-interview"
  | "interview-help"
  | "individual-interview"
  | "exam"
  | "autonomous-trip"
  | "dispatcher-trip"
  | "escort-trip"
  | "duty"
  | "other"

interface WeeklyReportSectionDefinition {
  key: WeeklyReportSectionKey
  pluralLabel: string
  singularLabel: string
  omitTitleWhenSingle?: boolean
}

const WEEKLY_REPORT_SECTIONS: WeeklyReportSectionDefinition[] = [
  { key: "lecture", pluralLabel: "Лекции", singularLabel: "Лекция" },
  { key: "training", pluralLabel: "Тренировки", singularLabel: "Тренировка" },
  { key: "inter-faction", pluralLabel: "Межфракционные мероприятия", singularLabel: "Межфракционное мероприятие" },
  { key: "field-event", pluralLabel: "Выездные мероприятия", singularLabel: "Выездное мероприятие" },
  { key: "event", pluralLabel: "Мероприятия", singularLabel: "Мероприятие" },
  { key: "tech-inspection", pluralLabel: "Мероприятия по техническому осмотру поездов", singularLabel: "Мероприятие по техническому осмотру поездов" },
  { key: "prepared-event", pluralLabel: "Заранее подготовленные мероприятия", singularLabel: "Заранее подготовленное мероприятие" },
  { key: "rp-event", pluralLabel: "RP-мероприятия", singularLabel: "RP-мероприятие" },
  { key: "open-interview", pluralLabel: "Открытые собеседования", singularLabel: "Открытое собеседование", omitTitleWhenSingle: true },
  { key: "interview-help", pluralLabel: "Помощь в проведении открытых собеседований", singularLabel: "Помощь в проведении открытого собеседования", omitTitleWhenSingle: true },
  { key: "individual-interview", pluralLabel: "Индивидуальные собеседования", singularLabel: "Индивидуальное собеседование" },
  { key: "exam", pluralLabel: "Экзамены", singularLabel: "Экзамен" },
  { key: "autonomous-trip", pluralLabel: "Автономные рейсы", singularLabel: "Автономный рейс" },
  { key: "dispatcher-trip", pluralLabel: "Рейсы с диспетчером", singularLabel: "Рейс с диспетчером" },
  { key: "escort-trip", pluralLabel: "Сопровождение рейсов", singularLabel: "Сопровождение рейса" },
  { key: "duty", pluralLabel: "Дежурства", singularLabel: "Дежурство" },
  { key: "other", pluralLabel: "Другое", singularLabel: "Другое" },
]

function normalizeGroupingText(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim()
}

function classifyWeeklyEntry(entry: WorkEntry): WeeklyReportSectionKey {
  const type = normalizeGroupingText(entry.activityType)
  const title = normalizeGroupingText(entry.title)

  if (type.includes("помощь") && type.includes("собеседован")) return "interview-help"
  if (type.includes("индивидуальн") && type.includes("собеседован")) return "individual-interview"
  if (type.includes("открыт") && type.includes("собеседован")) return "open-interview"
  if (type.includes("межфракцион")) return "inter-faction"
  if (type.includes("выездн")) return "field-event"
  if (type.includes("тех") && type.includes("осмотр")) return "tech-inspection"
  if (type.includes("заранее подготовлен") || (type.includes("подготовлен") && type.includes("мероприят"))) return "prepared-event"
  if (type.includes("rp-мероприят") || type.includes("rp мероприят")) return "rp-event"
  if (type.includes("лекци")) return "lecture"
  if (type.includes("трениров")) return "training"
  if (type.includes("экзамен")) return "exam"
  if (type.includes("автономн")) return "autonomous-trip"
  if (type.includes("сопровожд")) return "escort-trip"
  if (type.includes("рейс") && type.includes("диспетчер")) return "dispatcher-trip"
  if (type.includes("дежурств")) return "duty"
  if (type.includes("мероприят")) return "event"

  // Fallback by title for entries saved without a recognized activity type.
  if (/^\d{1,2}\.\d{1,2}\.\d{4}\s*\|/.test(title) || (title.includes("открыт") && title.includes("собеседован"))) return "open-interview"
  if (title.includes("межфракцион")) return "inter-faction"
  if (title.includes("выездн")) return "field-event"
  if (title.startsWith("лекция")) return "lecture"
  if (title.startsWith("тренировка")) return "training"
  if (title.startsWith("экзамен")) return "exam"
  return "other"
}

function stripWrappingQuotes(value: string): string {
  let result = value.trim()
  const stripPair = (open: string, close: string) => {
    if (result.length >= 2 && result.startsWith(open) && result.endsWith(close)) {
      result = result.slice(1, -1).trim()
      return true
    }
    return false
  }
  while (stripPair("«", "»") || stripPair("“", "”") || stripPair("„", "“") || stripPair("\"", "\"")) {
    // unwrap nested quotes
  }
  return result
}

function cleanWeeklyEntryTitle(title: string, sectionKey: WeeklyReportSectionKey): string {
  let cleaned = title.replace(/\s+/g, " ").trim()
  if (!cleaned) return cleaned

  const stripLabel = (labelPattern: string): boolean => {
    const quoted = cleaned.match(new RegExp(`^${labelPattern}\\s*([«"„“])\\s*(.+)$`, "i"))
    if (quoted) {
      const closingQuote = quoted[1] === "«" ? "»" : quoted[1] === "„" ? "[“”]" : quoted[1] === "“" ? "”" : "\""
      cleaned = quoted[2].trim().replace(new RegExp(`${closingQuote}\\s*$`), "").trim()
      return true
    }
    const dashed = cleaned.match(new RegExp(`^${labelPattern}\\s*[:—–-]\\s*(.+)$`, "i"))
    if (dashed) {
      cleaned = dashed[1].trim()
      return true
    }
    return false
  }
  const stripSpacedLabel = (labelPattern: string): boolean => {
    const spaced = cleaned.match(new RegExp(`^${labelPattern}\\s+(.+)$`, "i"))
    // "Лекция для сотрудников" и "Тренировка по бегу" — цельные названия:
    // убираем метку только перед самостоятельным названием с заглавной буквы/цифры/кавычки.
    if (!spaced || !/^[A-ZА-ЯЁ0-9«"„“]/u.test(spaced[1])) return false
    cleaned = spaced[1].trim()
    return true
  }

  if (sectionKey === "lecture") {
    const label = "лекци[яю](?:\\s+(?:на|по)\\s+тем[еу])?"
    if (!stripLabel(label)) stripSpacedLabel(label)
  } else if (sectionKey === "training") {
    if (!stripLabel("тренировка")) stripSpacedLabel("тренировка")
  } else if (sectionKey === "inter-faction") {
    stripLabel("(?:межфракционное\\s+)?(?:мероприятие|мп)")
  } else if (sectionKey === "field-event") {
    stripLabel("выездное\\s+мероприятие")
  } else if (sectionKey === "event") {
    stripLabel("мероприятие")
  } else if (sectionKey === "open-interview") {
    stripLabel("открытое\\s+собеседование")
  } else if (sectionKey === "interview-help") {
    stripLabel("помощь\\s+в\\s+проведении\\s+открытого\\s+собеседования")
  }

  return stripWrappingQuotes(cleaned)
}

function formatWeeklyReportEntries(
  entries: WorkEntry[],
  formatUrls: (folderUrl: string | string[]) => string,
): string[] {
  const grouped = new Map<WeeklyReportSectionKey, WorkEntry[]>()
  for (const entry of entries) {
    const key = classifyWeeklyEntry(entry)
    const list = grouped.get(key) ?? []
    list.push(entry)
    grouped.set(key, list)
  }

  const lines: string[] = []
  let sectionNumber = 0

  for (const section of WEEKLY_REPORT_SECTIONS) {
    const items = grouped.get(section.key)
    if (!items || items.length === 0) continue
    sectionNumber += 1

    if (items.length === 1) {
      const entry = items[0]
      const cleanedTitle = cleanWeeklyEntryTitle(entry.title, section.key)
      const titleLabel = !cleanedTitle || section.omitTitleWhenSingle
        ? section.singularLabel
        : normalizeGroupingText(cleanedTitle).startsWith(normalizeGroupingText(section.singularLabel))
          ? cleanedTitle
          : `${section.singularLabel} «${cleanedTitle}»`
      lines.push(`${sectionNumber}. ${titleLabel} - ${formatUrls(entry.folderUrl)}`)
      continue
    }

    lines.push(`${sectionNumber}. ${section.pluralLabel}:`)
    items.forEach((entry, index) => {
      const cleanedTitle = cleanWeeklyEntryTitle(entry.title, section.key) || entry.title
      lines.push(`${sectionNumber}.${index + 1} ${cleanedTitle} - ${formatUrls(entry.folderUrl)}`)
    })
  }

  return lines
}

export function ReportGenerationSection() {
  const { toast } = useToast()
  const { theme } = useTheme()

  const getTieColor = () => getThemeColor(theme.colorTheme)

  const [reportType, setReportType] = useState<ReportType>("weekly")

  const [initialReportTypeSet, setInitialReportTypeSet] = useState(false)

  const [isDragging, setIsDragging] = useState(false)
  const [reportData, setReportData] = useState<ReportData>({
    fullName: "",
    fullNameGenitive: "",
    position: "",
    dateFrom: "",
    dateTo: "",
    onlineHours: "",
    onlineMinutes: "",
    workEntries: [],
  })

  const [ptoReportData, setPTOReportData] = useState<PTOReportData>({
    fullName: "",
    fullNameGenitive: "",
    position: "",
    dateFrom: "",
    dateTo: "",
    workEntries: [],
  })

  const [cdudReportData, setCDUDReportData] = useState<CDUDReportData>({
    fullName: "",
    fullNameGenitive: "",
    position: "",
    dateFrom: "",
    dateTo: "",
    workEntries: [],
  })

  const [warningReportData, setWarningReportData] = useState<WarningReportData>({
    fullName: "",
    fullNameGenitive: "",
    position: "",
    signature: "", // Initialized signature field instead of reason
    workEntries: [],
  })

  const [leaderReportData, setLeaderReportData] = useState<LeaderReportData>({
    dateFrom: "",
    dateTo: "",
    interviewLinks: [""],
    firedPSJ: "",
    firedocs: "",
    totalFired: "",
    totalHired: "",
    firstRanks: "",
    middleStaff: "",
    seniorStaff: "",
    managementStaff: "",
    totalStaff: "",
    callsCount: "",
    seniorHired: "",
    staffChanges: "",
    warnings: "",
    penaltyReceived: "",
    penaltyPaid: "",
    penaltyBalance: "",
    lectures: [{ name: "", link: "" }],
    branchEvents: [{ name: "", link: "" }],
    interFactionEvents: [{ name: "", link: "" }],
    staffEvaluations: [],
    ptoWorkEntries: [],
    cdudWorkEntries: [],
    globalWeeklyEntries: [],
  })

  const [showTitleDialog, setShowTitleDialog] = useState(false)
  const [showRequirementsDialog, setShowRequirementsDialog] = useState(false)

  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [previewUrls, setPreviewUrls] = useState<string[]>([])
  const [screenshotAnalysis, setScreenshotAnalysis] = useState<ScreenshotAnalysis | null>(null)
  const [isAnalyzingScreenshots, setIsAnalyzingScreenshots] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState<{ completed: number; total: number } | null>(null)
  const [isUploadingAnalyzedGroups, setIsUploadingAnalyzedGroups] = useState(false)
  const [uploadingScreenshotGroupId, setUploadingScreenshotGroupId] = useState<string | null>(null)
  const [acceptedCountByGroup, setAcceptedCountByGroup] = useState<Record<string, number>>({})
  const [entryTitle, setEntryTitle] = useState("")
  const [activityType, setActivityType] = useState("")
  const [customActivityType, setCustomActivityType] = useState("") // Added state for custom activity type
  const [nickname, setNickname] = useState("")
  const [currentUploadTarget, setCurrentUploadTarget] = useState<
    "weekly" | "pto" | "cdud" | "warning" | "leader-pto" | "leader-cdud" | "leader-manual"
  >("weekly")

  const [generatedReportText, setGeneratedReportText] = useState("")
  const [isCopied, setIsCopied] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadingFileIndexes, setUploadingFileIndexes] = useState<Set<number>>(new Set())

  const [currentUser, setCurrentUser] = useState<{ nickname?: string; password?: string; position?: string; role?: string; secondaryRole?: string } | null>(null)
  const [previewPosition, setPreviewPosition] = useState("")
  const previewPositionRef = useRef("")
  const hydratedReportDataRef = useRef(false)
  const { data: globalWeeklyReports, mutate: refreshGlobalWeeklyReports } = useSWR<GlobalWorkEntry[]>(
    currentUser?.nickname ? `/api/report-data?global=weekly&user=${encodeURIComponent(currentUser.nickname)}` : null,
    async () => {
      if (!currentUser?.nickname || !currentUser.password) return []
      const headers = { "Content-Type": "application/json" }
      const requestList = async () => {
        const response = await fetch("/api/report-data", {
          method: "POST",
          headers,
          cache: "no-store",
          body: JSON.stringify({ action: "list", username: currentUser.nickname, password: currentUser.password }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || "Не удалось загрузить общие отчёты")
        return Array.isArray(result.data) ? result.data as GlobalWorkEntry[] : []
      }
      const entries = await requestList()
      if (typeof window === "undefined") return entries
      const migrationKey = `globalWeeklyReportsMigrated:${currentUser.nickname}`
      if (localStorage.getItem(migrationKey) === "1") return entries
      if (entries.length > 0) {
        localStorage.setItem(migrationKey, "1")
        return entries
      }
      try {
        const legacy = JSON.parse(localStorage.getItem("globalWeeklyReports") || "[]")
        const ownLegacyEntries = Array.isArray(legacy)
          ? legacy.filter((entry): entry is GlobalWorkEntry => entry?.userNickname === currentUser.nickname && typeof entry.id === "string")
          : []
        for (const entry of ownLegacyEntries) {
          const response = await fetch("/api/report-data", {
            method: "POST",
            headers,
            cache: "no-store",
            body: JSON.stringify({ username: currentUser.nickname, password: currentUser.password, entry }),
          })
          if (!response.ok) throw new Error("Не удалось перенести старые записи отчётов")
        }
        localStorage.setItem(migrationKey, "1")
        return ownLegacyEntries.length ? await requestList() : entries
      } catch {
        return entries
      }
    },
    { revalidateOnFocus: true },
  )
  const ownGlobalWeeklyEntries = (globalWeeklyReports ?? []).filter(
    (entry) => entry.userNickname === currentUser?.nickname,
  )
  const weeklyWorkEntries = [
    ...reportData.workEntries,
    ...ownGlobalWeeklyEntries.filter((entry) => !reportData.workEntries.some((localEntry) => localEntry.id === entry.id)),
  ]
  const reportPeriod = {
    start: parseReportDate(leaderReportData.dateFrom) ?? "",
    end: parseReportDate(leaderReportData.dateTo) ?? "",
  }
  const hasReportPeriod = Boolean(reportPeriod.start && reportPeriod.end && reportPeriod.start <= reportPeriod.end)
  const globalEntriesUploadedInPeriod = hasReportPeriod
    ? leaderReportData.globalWeeklyEntries.filter((entry) =>
        isWithinReportPeriod(getEntryUploadDate(entry), reportPeriod.start, reportPeriod.end),
      )
    : []
  const globalEntriesForLeaderReport = globalEntriesUploadedInPeriod.filter((entry) =>
    hasScreenshotDatesInPeriod(entry, reportPeriod.start, reportPeriod.end),
  )
  const globalEntriesExcludedForDates = globalEntriesUploadedInPeriod.filter(
    (entry) => !hasScreenshotDatesInPeriod(entry, reportPeriod.start, reportPeriod.end),
  )

  const MAX_FILE_SIZE = 15 * 1024 * 1024
  const MAX_BATCH_SIZE = 3.5 * 1024 * 1024 // Leave room for multipart/form-data overhead on hosted runtimes
  const MAX_ANALYSIS_BATCH_SIZE = 3.5 * 1024 * 1024
  const MAX_ANALYSIS_BATCH_FILES = 7

  // Helper function to load data from localStorage for specific report types
  const loadReportData = (key: string, setter: React.Dispatch<React.SetStateAction<any>>, preservePosition = false) => {
    const savedData = localStorage.getItem(key)
    if (savedData) {
      try {
        const parsed = JSON.parse(savedData)
        // Basic handling for workEntries to ensure they have expected structure
        if (parsed.workEntries) {
          parsed.workEntries = parsed.workEntries.map((entry: any) => ({
            id: entry.id || Date.now().toString(), // Ensure ID exists
            title: entry.title || "",
            activityType: entry.activityType || "",
            folderUrl: entry.folderUrl || "",
            uploadDate: entry.uploadDate || new Date().toLocaleDateString("ru-RU"),
            filesCount: entry.filesCount || 1,
            uploadedOn: entry.uploadedOn || undefined,
            performedDate: entry.performedDate || undefined,
            screenshotDates: Array.isArray(entry.screenshotDates) ? entry.screenshotDates : [],
            reviewFlags: Array.isArray(entry.reviewFlags) ? entry.reviewFlags : [],
          }))
        } else {
          parsed.workEntries = [] // Ensure workEntries is an array
        }

        if (preservePosition) {
          delete parsed.position
        }

        setter((prev: any) => ({ ...prev, ...parsed }))
      } catch (error) {
        console.error(`Failed to load saved ${key} data:`, error)
      }
    }
  }

  // Helper function to save data to localStorage
  const saveReportData = (key: string, data: any) => {
    localStorage.setItem(key, JSON.stringify(data))
  }

  // Load initial user data and set default dates
  useEffect(() => {
    const loadCurrentUser = () => {
      const savedUser = localStorage.getItem("currentUser")
      if (savedUser) {
        const parsedUser = JSON.parse(savedUser)
        const userPosition = parsedUser.position || ""

          setCurrentUser({
            nickname: parsedUser.nickname,
            password: parsedUser.password,
            position: userPosition,
            role: parsedUser.role,
            secondaryRole: parsedUser.secondaryRole,
          })
    if (!previewPositionRef.current) {
      previewPositionRef.current = userPosition
      setPreviewPosition(userPosition)
    }
    setPTOReportData((prev) => ({ ...prev, position: userPosition }))
    setCDUDReportData((prev) => ({ ...prev, position: userPosition }))
    setWarningReportData((prev) => ({ ...prev, position: userPosition }))
    setReportData((prev) => ({ ...prev, position: userPosition }))


        if (!initialReportTypeSet && userPosition) {
          const role = getRoleFromPosition(userPosition as Position)
          let defaultReportType: ReportType = "weekly"

          switch (role) {
            case "Руководство":
              defaultReportType = "leader"
              break
            case "ПТО":
              defaultReportType = "pto"
              break
            case "ЦдУД":
              defaultReportType = "cdud"
              break
            case "Старший Состав":
            case "Заместитель":
              defaultReportType = "weekly"
              break
            default:
              defaultReportType = "weekly"
          }

          setReportType(defaultReportType)
          setInitialReportTypeSet(true)
        }

        setReportData((prev) => {
          const newData = { ...prev, position: userPosition }
          return newData
        })
        setPTOReportData((prev) => ({ ...prev, position: userPosition }))
        setCDUDReportData((prev) => ({ ...prev, position: userPosition }))
        setWarningReportData((prev) => ({ ...prev, position: userPosition }))
        setLeaderReportData((prev) => ({ ...prev, position: userPosition }))
      }
    }

    loadCurrentUser()

    // Load saved report data for each type, preserving position from user profile
    const loadWeeklyReports = () => loadReportData("reportData", setReportData, true)
    const loadPTOReports = () => loadReportData("ptoReportData", setPTOReportData, true)
    const loadCDUDReports = () => loadReportData("cdudReportData", setCDUDReportData, true)
    const loadWarningReports = () => loadReportData("warningReportData", setWarningReportData, true)
    const loadLeaderReports = () => loadReportData("leaderReportData", setLeaderReportData, true)

    const today = new Date()
    const dayOfWeek = today.getDay()
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1
    const monday = new Date(today)
    monday.setDate(today.getDate() - diff)

    const formatDate = (date: Date) => {
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, "0")
      const day = String(date.getDate()).padStart(2, "0")
      return `${year}-${month}-${day}`
    }

    const defaultDateFrom = formatDate(monday)
    const defaultDateTo = formatDate(today)

    // Set default dates if no saved data exists
    if (!localStorage.getItem("reportData")) {
      setReportData((prev) => ({
        ...prev,
        dateFrom: defaultDateFrom,
        dateTo: defaultDateTo,
      }))
    }
    if (!localStorage.getItem("ptoReportData")) {
      setPTOReportData((prev) => ({ ...prev, dateFrom: defaultDateFrom, dateTo: defaultDateTo }))
    }
    if (!localStorage.getItem("cdudReportData")) {
      setCDUDReportData((prev) => ({ ...prev, dateFrom: defaultDateFrom, dateTo: defaultDateTo }))
    }
    if (!localStorage.getItem("warningReportData")) {
      setWarningReportData((prev) => ({ ...prev, dateFrom: defaultDateFrom, dateTo: defaultDateTo }))
    }
    if (!localStorage.getItem("leaderReportData")) {
      setLeaderReportData((prev) => ({ ...prev, dateFrom: defaultDateFrom, dateTo: defaultDateTo }))
    }

    loadWeeklyReports()
    loadPTOReports()
    loadCDUDReports()
    loadWarningReports()
    loadLeaderReports()

  }, [reportType]) // Re-run effect if reportType changes to load leader-specific data

  useEffect(() => {
    if (globalWeeklyReports) {
      setLeaderReportData((prev) => ({ ...prev, globalWeeklyEntries: globalWeeklyReports }))
    }
  }, [globalWeeklyReports])

  // Save report data to localStorage whenever it changes
  useEffect(() => {
    if (hydratedReportDataRef.current) saveReportData("reportData", reportData)
  }, [reportData])

  useEffect(() => {
    hydratedReportDataRef.current = true
  }, [])

  useEffect(() => {
    if (hydratedReportDataRef.current) saveReportData("ptoReportData", ptoReportData)
  }, [ptoReportData])

  useEffect(() => {
    if (hydratedReportDataRef.current) saveReportData("cdudReportData", cdudReportData)
  }, [cdudReportData])

  useEffect(() => {
    if (hydratedReportDataRef.current) saveReportData("warningReportData", warningReportData)
  }, [warningReportData])

  useEffect(() => {
    if (hydratedReportDataRef.current) saveReportData("leaderReportData", leaderReportData)
  }, [leaderReportData])

  useEffect(() => {
    const urls = pendingFiles.map((file) => URL.createObjectURL(file))
    setPreviewUrls(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [pendingFiles])

  const processFiles = (files: File[], target: typeof currentUploadTarget = currentUploadTarget) => {
    setScreenshotAnalysis(null)
    setPendingFiles(files)
    setEntryTitle("")
    setActivityType("")
    setCustomActivityType("") // Reset custom activity type
    setCurrentUploadTarget(target)
    const isScreenshotBatch = target === "weekly" && files.length > 0 && files.every((file) => file.type.startsWith("image/"))
    setShowTitleDialog(true)
    if (isScreenshotBatch) {
      void analyzeScreenshots(files)
    }
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDrop = (e: React.DragEvent, target: typeof currentUploadTarget = currentUploadTarget) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)

    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) {
      processFiles(files, target)
    }
  }

  const handleFileSelect = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: typeof currentUploadTarget = currentUploadTarget,
  ) => {
    const files = e.target.files
    if (files && files.length > 0) {
      processFiles(Array.from(files), target)
    }
    e.target.value = ""
  }

  const optimizeUploadFiles = async (files: File[]): Promise<File[]> => {
    return Promise.all(
      files.map(async (file) => {
        if (!file.type.startsWith("image/") || file.size <= 700 * 1024) return file
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82))
        return blob ? new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" }) : file
      }),
    )
  }

  // Для AI-проверки важно сохранить мелкий текст игрового чата: не уменьшаем
  // скриншоты 1920×1080 и кодируем JPEG в высоком качестве.
  const optimizeAnalysisImages = async (files: File[]): Promise<File[]> => {
    return Promise.all(
      files.map(async (file) => {
        if (!file.type.startsWith("image/") || file.size <= 700 * 1024) return file
        const bitmap = await createImageBitmap(file)
        const encode = async (maxDimension: number, quality: number) => {
          const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
          const canvas = document.createElement("canvas")
          canvas.width = Math.max(1, Math.round(bitmap.width * scale))
          canvas.height = Math.max(1, Math.round(bitmap.height * scale))
          const context = canvas.getContext("2d")
          if (!context) return null
          context.imageSmoothingEnabled = true
          context.imageSmoothingQuality = "high"
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
        }
        let blob = await encode(2048, 0.92)
        if (blob && blob.size > 3.2 * 1024 * 1024) blob = await encode(1920, 0.86)
        if (blob && blob.size > 3.2 * 1024 * 1024) blob = await encode(1600, 0.8)
        bitmap.close()
        if (!blob) return file
        if (blob.size >= file.size && file.size <= 3.2 * 1024 * 1024) return file
        return new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" })
      }),
    )
  }

  const splitAnalysisFilesIntoBatches = (files: File[]) => {
    const batches: { files: File[]; startIndex: number }[] = []
    let startIndex = 0

    while (startIndex < files.length) {
      const batchFiles: File[] = []
      let batchSize = 0
      let index = startIndex

      while (index < files.length && batchFiles.length < MAX_ANALYSIS_BATCH_FILES) {
        const file = files[index]
        if (file.size > MAX_BATCH_SIZE) {
          throw new Error(`Снимок «${file.name}» слишком велик для AI-проверки даже после сжатия.`)
        }
        if (batchFiles.length > 0 && batchSize + file.size > MAX_BATCH_SIZE) break
        batchFiles.push(file)
        batchSize += file.size
        index += 1
      }

      if (batchFiles.length === 0) throw new Error("Не удалось подготовить пакет изображений для AI-проверки.")
      batches.push({ files: batchFiles, startIndex })
      if (index >= files.length) break
      startIndex += Math.max(1, batchFiles.length - 1)
    }

    return batches
  }

  const analyzeScreenshots = async (filesToAnalyze: File[] = pendingFiles, preserveExisting = false) => {
    const previousAnalysis = screenshotAnalysis
    const analysisRunId = Date.now()
    setScreenshotAnalysis(null)
    const imageFiles = filesToAnalyze
      .filter((file) => file.type.startsWith("image/"))
      .map((file, position) => ({ file, position, time: readFilenameTimestamp(file.name) }))
      .sort((left, right) => {
        if (left.time && right.time) return left.time.localeCompare(right.time) || left.position - right.position
        if (left.time) return -1
        if (right.time) return 1
        return left.position - right.position
      })
      .map((entry) => entry.file)
    if (imageFiles.length === 0) {
      toast({ title: "Нет изображений", description: "Для AI-проверки добавьте скриншоты в формате изображения.", variant: "destructive" })
      return
    }

    setIsAnalyzingScreenshots(true)
    try {
      const optimizedImages = await optimizeAnalysisImages(imageFiles)
      const batches = splitAnalysisFilesIntoBatches(optimizedImages)
      const screenshotByIndex = new Map<number, ScreenshotAnalysisItem>()
      const groupByScreenshotIndex = new Map<number, string>()
      const groupParents = new Map<string, string>()
      let analysisWeek: { start: string; end: string } | null = null
      const findGroupRoot = (groupId: string): string => {
        const parent = groupParents.get(groupId)
        if (!parent) {
          groupParents.set(groupId, groupId)
          return groupId
        }
        if (parent === groupId) return groupId
        const root = findGroupRoot(parent)
        groupParents.set(groupId, root)
        return root
      }
      const joinGroups = (left: string, right: string) => {
        const leftRoot = findGroupRoot(left)
        const rightRoot = findGroupRoot(right)
        if (leftRoot !== rightRoot) groupParents.set(rightRoot, leftRoot)
      }
      setAnalysisProgress({ completed: 0, total: batches.length })

      type BatchAnalysisResult = {
        week: { start: string; end: string } | null
        screenshots: Omit<ScreenshotAnalysisItem, "file">[]
        failedFiles: { index: number; message: string }[]
      }
      const requestAnalysis = async (files: File[]): Promise<BatchAnalysisResult> => {
        const requestChunk = async (chunk: File[], startIndex: number): Promise<BatchAnalysisResult> => {
          let lastError = "Ошибка соединения"
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const formData = new FormData()
            chunk.forEach((file) => formData.append("screenshots", file, file.name))
            try {
              const response = await fetch("/api/analyze-report-screenshots", { method: "POST", body: formData })
              const result = await response.json().catch(() => ({}))
              if (response.ok && Array.isArray(result.screenshots) && result.screenshots.length === chunk.length) {
                return {
                  week: result.week,
                  screenshots: result.screenshots.map((item: Omit<ScreenshotAnalysisItem, "file">) => ({
                    ...item,
                    index: item.index + startIndex,
                  })),
                  failedFiles: [],
                }
              }
              lastError = result.error || (response.ok ? "ИИ вернул не все изображения в пакете." : `HTTP ${response.status}`)
              if (![429, 502, 503, 504].includes(response.status) || attempt === 2) break
            } catch (error) {
              lastError = error instanceof Error ? error.message : "Ошибка соединения"
              if (attempt === 2) break
            }
            await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1500))
          }

          if (chunk.length === 1) {
            return { week: null, screenshots: [], failedFiles: [{ index: startIndex, message: lastError }] }
          }

          const midpoint = Math.ceil(chunk.length / 2)
          const firstHalf = await requestChunk(chunk.slice(0, midpoint), startIndex)
          const secondHalf = await requestChunk(chunk.slice(midpoint), startIndex + midpoint)
          return {
            week: firstHalf.week ?? secondHalf.week,
            screenshots: [...firstHalf.screenshots, ...secondHalf.screenshots],
            failedFiles: [...firstHalf.failedFiles, ...secondHalf.failedFiles],
          }
        }

        return requestChunk(files, 0)
      }

      const compressContextFiles = async (files: File[], maxDimension: number, quality: number) => Promise.all(files.map(async (file) => {
        if (!file.type.startsWith("image/")) return file
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
        if (!blob || blob.size >= file.size) return file
        return new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" })
      }))

      let completedBatches = 0
      const analysisWarnings: string[] = []
      const failedFileErrors = new Map<number, string>()
      const interviewShotIndexes = new Set<number>()
      for (const [batchIndex, batch] of batches.entries()) {
        try {
          const result = await requestAnalysis(batch.files)
          for (const failedFile of result.failedFiles) {
            const index = batch.startIndex + failedFile.index
            if (!screenshotByIndex.has(index)) failedFileErrors.set(index, failedFile.message)
          }
          for (const item of result.screenshots) {
            const index = batch.startIndex + item.index
            failedFileErrors.delete(index)
            const groupId = `run-${analysisRunId}-batch-${batchIndex}-${item.groupId}`
            const previousGroupId = groupByScreenshotIndex.get(index)
            if (previousGroupId) joinGroups(previousGroupId, groupId)
            groupByScreenshotIndex.set(index, groupId)
            findGroupRoot(groupId)
            if (item.expectedShots === 7) interviewShotIndexes.add(index)
            if (!screenshotByIndex.has(index) && imageFiles[index]) {
              screenshotByIndex.set(index, { ...item, index, groupId, file: imageFiles[index] })
            }
          }
          analysisWeek ??= result.week
        } catch (error) {
          analysisWarnings.push(`Пакет ${batchIndex + 1}: ${error instanceof Error ? error.message : "ошибка анализа"}`)
        } finally {
          completedBatches += 1
          setAnalysisProgress({ completed: completedBatches, total: batches.length })
        }
      }

      const interviewStartsByGroup = new Map<string, number>()
      for (const index of interviewShotIndexes) {
        const groupId = groupByScreenshotIndex.get(index)
        if (!groupId) continue
        const root = findGroupRoot(groupId)
        const groupIndexes = [...groupByScreenshotIndex.entries()]
          .filter(([, candidateId]) => findGroupRoot(candidateId) === root)
          .map(([candidateIndex]) => candidateIndex)
        if (groupIndexes.length > 0) {
          interviewStartsByGroup.set(root, Math.min(...groupIndexes))
        }
      }

      const interviewStarts = [...new Set(interviewStartsByGroup.values())]
        .filter((startIndex) => optimizedImages.length - startIndex > MAX_ANALYSIS_BATCH_FILES)
      if (interviewStarts.length > 0) {
        setAnalysisProgress({ completed: completedBatches, total: batches.length + interviewStarts.length })
      }
      for (const [interviewIndex, startIndex] of interviewStarts.entries()) {
        const contextFiles = optimizedImages.slice(startIndex, startIndex + 7)
        if (contextFiles.length <= MAX_ANALYSIS_BATCH_FILES) continue
        try {
          let preparedContext = contextFiles
          if (preparedContext.reduce((total, file) => total + file.size, 0) > MAX_ANALYSIS_BATCH_SIZE) {
            preparedContext = await compressContextFiles(preparedContext, 1600, 0.8)
          }
          if (preparedContext.reduce((total, file) => total + file.size, 0) > MAX_ANALYSIS_BATCH_SIZE) {
            preparedContext = await compressContextFiles(preparedContext, 1280, 0.65)
          }
          if (preparedContext.reduce((total, file) => total + file.size, 0) > MAX_ANALYSIS_BATCH_SIZE) {
            throw new Error("Семь кадров превышают лимит размера даже после сжатия.")
          }

          const result = await requestAnalysis(preparedContext)
          if (result.failedFiles.length > 0) {
            analysisWarnings.push(`Контекст собеседования от кадра ${startIndex + 1}: не удалось разобрать ${result.failedFiles.length} кадр(а)`)
          }
          for (const item of result.screenshots) {
            const index = startIndex + item.index
            const groupId = `run-${analysisRunId}-interview-${interviewIndex}-${item.groupId}`
            const previousGroupId = groupByScreenshotIndex.get(index)
            if (previousGroupId) joinGroups(previousGroupId, groupId)
            groupByScreenshotIndex.set(index, groupId)
            findGroupRoot(groupId)
            if (imageFiles[index]) screenshotByIndex.set(index, { ...item, index, groupId, file: imageFiles[index] })
          }
          analysisWeek ??= result.week
        } catch (error) {
          analysisWarnings.push(`Контекст собеседования от кадра ${startIndex + 1}: ${error instanceof Error ? error.message : "ошибка анализа"}`)
        } finally {
          completedBatches += 1
          setAnalysisProgress({ completed: completedBatches, total: batches.length + interviewStarts.length })
        }
      }

      const failedBatches = [
        ...analysisWarnings,
        ...[...failedFileErrors.entries()]
          .filter(([index]) => !screenshotByIndex.has(index))
          .map(([index, message]) => `Скриншот «${imageFiles[index]?.name ?? `№${index + 1}`}»: ${message}`),
      ]

      if (!analysisWeek || screenshotByIndex.size === 0) {
        if (previousAnalysis) {
          setScreenshotAnalysis({
            ...previousAnalysis,
            failedBatches: preserveExisting ? failedBatches : [...(previousAnalysis.failedBatches ?? []), ...failedBatches],
          })
          return
        }
        throw new Error(failedBatches.join("; ") || "Не удалось получить период отчёта из ответа ИИ.")
      }

      const mergedScreenshots = reconcileInterfactionActivities(
        [...screenshotByIndex.entries()].map(([index, item]) => ({
          ...item,
          groupId: findGroupRoot(groupByScreenshotIndex.get(index) ?? item.groupId),
        })),
      )
      const mergedGroupItems = new Map<string, ScreenshotAnalysisItem[]>()
      for (const item of mergedScreenshots) {
        const groupItems = mergedGroupItems.get(item.groupId) ?? []
        groupItems.push(item)
        mergedGroupItems.set(item.groupId, groupItems)
      }
      const mergedGroupSizes = new Map<string, number>()
      const mergedShotNumbers = new Map<number, number>()
      const activityTitlesByGroup = new Map<string, string>()
      for (const [groupId, groupItems] of mergedGroupItems) {
        groupItems.sort((left, right) => {
          const leftTime = left.capturedDate && left.capturedTime ? `${left.capturedDate}T${left.capturedTime}` : null
          const rightTime = right.capturedDate && right.capturedTime ? `${right.capturedDate}T${right.capturedTime}` : null
          if (leftTime && rightTime) return leftTime.localeCompare(rightTime) || left.index - right.index
          if (leftTime) return -1
          if (rightTime) return 1
          return left.index - right.index
        })
        const titleCounts = new Map<string, number>()
        for (const item of groupItems) {
          const quotedLectureTitle = item.activityType.toLowerCase().startsWith("лекц")
            ? item.chatExcerpt?.match(/лекци[а-яё]*[^«“„"]{0,50}[«“„"]([^»”"]{2,100})[»”"]/iu)?.[1]?.trim()
            : null
          const title = quotedLectureTitle || item.activityTitle.trim()
          if (!title || /^название лекции не найдено$/i.test(title)) continue
          titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1)
        }
        const bestTitle = [...titleCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0]
        const isOpenInterview = groupItems.some((item) => item.activityType.toLowerCase().includes("открытое собеседован"))
        const openInterviewTitle = isOpenInterview ? formatOpenInterviewTitle(groupItems) : null
        activityTitlesByGroup.set(groupId, openInterviewTitle ?? bestTitle ?? "")
        mergedGroupSizes.set(groupId, groupItems.length)
        groupItems.forEach((item, index) => mergedShotNumbers.set(item.index, index + 1))
      }
      const screenshots = mergedScreenshots
        .map((item) => {
          const groupItems = mergedGroupItems.get(item.groupId) ?? [item]
          const groupSize = mergedGroupSizes.get(item.groupId) ?? 1
          const issues = [...item.issues]
          const evidenceSize = getEvidenceUploadScreenshots(item.activityType, item.activityTitle, groupItems).length
          if (
            item.expectedShots !== null &&
            evidenceSize !== item.expectedShots &&
            !issues.some((issue) => issue.toLowerCase().includes("кадр"))
          ) {
            issues.push(`В группе ${groupSize} скриншот(а), ожидается ${item.expectedShots}`)
          }
          return { ...item, shotNumber: mergedShotNumbers.get(item.index) ?? item.shotNumber, issues }
        })
        .sort((left, right) => {
          const leftTime = left.capturedDate && left.capturedTime ? `${left.capturedDate}T${left.capturedTime}` : null
          const rightTime = right.capturedDate && right.capturedTime ? `${right.capturedDate}T${right.capturedTime}` : null
          if (leftTime && rightTime) return leftTime.localeCompare(rightTime) || left.index - right.index
          if (leftTime) return -1
          if (rightTime) return 1
          return left.index - right.index
        })
      const groupsById = new Map<string, ScreenshotAnalysisGroup>()
      for (const screenshot of screenshots) {
        const group = groupsById.get(screenshot.groupId) ?? {
          id: screenshot.groupId,
          activityTitle: activityTitlesByGroup.get(screenshot.groupId) ?? screenshot.activityTitle,
          activityType: screenshot.activityType,
          screenshots: [],
          expectedShots: screenshot.expectedShots,
        }
        group.screenshots.push(screenshot)
        groupsById.set(group.id, group)
      }
      const groups = [...groupsById.values()].sort((left, right) => {
        const leftDate = left.screenshots[0]?.capturedDate ?? "9999-99-99"
        const rightDate = right.screenshots[0]?.capturedDate ?? "9999-99-99"
        const leftTime = left.screenshots[0]?.capturedTime ?? "99:99"
        const rightTime = right.screenshots[0]?.capturedTime ?? "99:99"
        return `${leftDate}T${leftTime}`.localeCompare(`${rightDate}T${rightTime}`)
      })
      const analyzedFiles = new Set(screenshots.map((item) => item.file))
      const unprocessedImages = imageFiles.filter((file) => !analyzedFiles.has(file))
      const remainingPreviousFiles = (previousAnalysis?.unprocessedFiles ?? []).filter((file) => !filesToAnalyze.includes(file))
      const combinedScreenshots = preserveExisting ? [...(previousAnalysis?.screenshots ?? []), ...screenshots] : screenshots
      const combinedGroups = preserveExisting ? [...(previousAnalysis?.groups ?? []), ...groups] : groups
      const remainingUnprocessedFiles = [...remainingPreviousFiles, ...unprocessedImages]
      setPendingFiles(preserveExisting ? pendingFiles : filesToAnalyze)
      setScreenshotAnalysis({
        week: analysisWeek,
        screenshots: combinedScreenshots,
        groups: combinedGroups,
        failedBatches: preserveExisting ? failedBatches : [...(previousAnalysis?.failedBatches ?? []), ...failedBatches],
        unprocessedFiles: remainingUnprocessedFiles,
      })
      if (failedBatches.length > 0 || unprocessedImages.length > 0) {
        toast({
          title: "Анализ выполнен частично",
          description: `Готовы группы для ${screenshots.length} из ${imageFiles.length} скриншотов. Неразобранные файлы сохранены — можно повторить проверку.`,
          variant: "destructive",
        })
      }
    } catch (error) {
      if (previousAnalysis) setScreenshotAnalysis(previousAnalysis)
      toast({
        title: "Не удалось проверить скриншоты",
        description: error instanceof Error ? error.message : "Попробуйте отправить меньше изображений.",
        variant: "destructive",
      })
    } finally {
      setIsAnalyzingScreenshots(false)
      setAnalysisProgress(null)
    }
  }

  const updateScreenshotGroup = (
    groupId: string,
    updates: Partial<Pick<ScreenshotAnalysisGroup, "activityTitle" | "activityType">>,
  ) => {
    setScreenshotAnalysis((current) => current
      ? { ...current, groups: current.groups.map((group) => group.id === groupId ? { ...group, ...updates } : group) }
      : null)
  }

  const findIncompleteWeeklyEntry = (
    activityType: string,
    title: string,
    week: { start: string; end: string },
    additionalFiles: number,
  ) => {
    const evidenceRule = getEvidenceRule(activityType, title)
    const normalizedTitle = title.trim().toLocaleLowerCase("ru-RU")
    const candidates = weeklyWorkEntries.filter((entry) => {
      if (entry.activityType.trim().toLocaleLowerCase("ru-RU") !== activityType.trim().toLocaleLowerCase("ru-RU")) return false
      if (entry.title.trim().toLocaleLowerCase("ru-RU") !== normalizedTitle) return false
      const evidenceDates = (entry.screenshotDates ?? []).map(parseReportDate).filter((date): date is string => Boolean(date))
      const entryDate = evidenceDates.find((date) => date >= week.start && date <= week.end)
        ?? parseReportDate(entry.uploadedOn)
        ?? parseReportDate(entry.uploadDate)
      return Boolean(entryDate && entryDate >= week.start && entryDate <= week.end)
    })
    // Сортируем: сначала неполные (есть место для новых скриншотов), потом полные
    return candidates.sort((left, right) => {
      const leftRule = getEvidenceRule(left.activityType, left.title)
      const rightRule = getEvidenceRule(right.activityType, right.title)
      const leftCount = Math.max(0, Number(left.filesCount) || 0)
      const rightCount = Math.max(0, Number(right.filesCount) || 0)
      const leftHasSpace = !leftRule || leftCount + additionalFiles <= leftRule.max
      const rightHasSpace = !rightRule || rightCount + additionalFiles <= rightRule.max
      if (leftHasSpace && !rightHasSpace) return -1
      if (!leftHasSpace && rightHasSpace) return 1
      return (right.uploadedOn ?? right.uploadDate).localeCompare(left.uploadedOn ?? left.uploadDate)
    })[0] ?? null
  }

  const uploadScreenshotGroup = async (group: ScreenshotAnalysisGroup) => {
    if (!screenshotAnalysis || isUploading || isUploadingAnalyzedGroups || uploadingScreenshotGroupId) return
    const evidenceScreenshots = getEvidenceUploadScreenshots(group.activityType, group.activityTitle, group.screenshots)
    const existingEntry = findIncompleteWeeklyEntry(group.activityType, group.activityTitle, screenshotAnalysis.week, evidenceScreenshots.length)
    if (!isEvidenceCountValid(group.activityType, group.activityTitle, evidenceScreenshots) && !existingEntry) {
      toast({ title: "Активность пока неполная", description: `Для этой активности нужно ${getEvidenceRule(group.activityType, group.activityTitle, group.screenshots)?.label ?? "больше доказательств"}. Добавьте недостающие скриншоты перед загрузкой.`, variant: "destructive" })
      return
    }
    setUploadingScreenshotGroupId(group.id)
    try {
      const uploaded = await addEntry(evidenceScreenshots.map((item) => item.file), "weekly", {
        title: group.activityTitle,
        activityType: group.activityType,
        appendToEntryId: existingEntry?.id,
        keepDialogOpen: true,
        silent: true,
        screenshotDates: evidenceScreenshots.map((item) => item.capturedDate).filter((date): date is string => Boolean(date)),
        reviewFlags: [
          ...getScreenshotReviewFlags(evidenceScreenshots, group.expectedShots, screenshotAnalysis.week),
          ...(getPremiumEstimateForGroup(group, screenshotAnalysis.groups.findIndex((item) => item.id === group.id)).amount > 0
            ? [`Расчётная премия: ${getPremiumEstimateForGroup(group, screenshotAnalysis.groups.findIndex((item) => item.id === group.id)).amount.toLocaleString("ru-RU")} ₽`]
            : []),
        ],
      })
      if (!uploaded) return
      setScreenshotAnalysis((current) => {
        if (!current) return null
        const groups = current.groups.filter((item) => item.id !== group.id)
        const screenshots = current.screenshots.filter((item) => item.groupId !== group.id)
        return groups.length > 0 || current.unprocessedFiles?.length
          ? { ...current, groups, screenshots }
          : null
      })
      setPendingFiles((current) => current.filter((file) => !group.screenshots.some((item) => item.file === file)))
      if (screenshotAnalysis.groups.length === 1 && (screenshotAnalysis.unprocessedFiles?.length ?? 0) === 0) {
        setShowTitleDialog(false)
      }
    } finally {
      setUploadingScreenshotGroupId(null)
    }
  }

  const uploadScreenshotGroups = async (
    groups: ScreenshotAnalysisGroup[],
    target: typeof currentUploadTarget,
    week: { start: string; end: string },
  ) => {
    const incompleteGroups = groups.filter((group) => {
      const evidenceScreenshots = getEvidenceUploadScreenshots(group.activityType, group.activityTitle, group.screenshots)
      return !isEvidenceCountValid(group.activityType, group.activityTitle, evidenceScreenshots)
        && !(target === "weekly" && findIncompleteWeeklyEntry(group.activityType, group.activityTitle, week, evidenceScreenshots.length))
    })
    if (incompleteGroups.length > 0) {
      toast({ title: "Есть незавершённые активности", description: `Дополните ${incompleteGroups.length} группу(ы) скриншотами до требуемого количества.`, variant: "destructive" })
      return
    }
    setIsUploadingAnalyzedGroups(true)
    let uploadedGroups = 0
    const failedGroups: ScreenshotAnalysisGroup[] = []
    for (const group of groups) {
      const evidenceScreenshots = getEvidenceUploadScreenshots(group.activityType, group.activityTitle, group.screenshots)
      const existingEntry = target === "weekly"
        ? findIncompleteWeeklyEntry(group.activityType, group.activityTitle, week, evidenceScreenshots.length)
        : null
      const uploaded = await addEntry(evidenceScreenshots.map((item) => item.file), target, {
        title: group.activityTitle,
        activityType: group.activityType,
        appendToEntryId: existingEntry?.id,
        keepDialogOpen: true,
        silent: true,
        screenshotDates: evidenceScreenshots.map((item) => item.capturedDate).filter((date): date is string => Boolean(date)),
        reviewFlags: [
          ...getScreenshotReviewFlags(evidenceScreenshots, group.expectedShots, week),
          ...(getPremiumEstimateForGroup(group, groups.indexOf(group)).amount > 0
            ? [`Расчётная премия: ${getPremiumEstimateForGroup(group, groups.indexOf(group)).amount.toLocaleString("ru-RU")} ₽`]
            : []),
        ],
      })
      if (uploaded) uploadedGroups += 1
      else failedGroups.push(group)
    }
    setIsUploadingAnalyzedGroups(false)
    const unprocessedImages = screenshotAnalysis?.unprocessedFiles ?? []
    const retainedFiles = [...failedGroups.flatMap((group) => group.screenshots.map((item) => item.file)), ...unprocessedImages]
    setPendingFiles(retainedFiles)
    setScreenshotAnalysis((current) => {
      if (!current || failedGroups.length === 0) return null
      const retainedIds = new Set(failedGroups.map((group) => group.id))
      return {
        ...current,
        groups: failedGroups,
        screenshots: current.screenshots.filter((item) => retainedIds.has(item.groupId)),
        unprocessedFiles: unprocessedImages,
      }
    })
    setEntryTitle("")
    setActivityType("")
    setCustomActivityType("")
    if (unprocessedImages.length === 0) setShowTitleDialog(false)
    toast({
      title: uploadedGroups === groups.length ? "Группы загружены" : uploadedGroups === 0 ? "Не удалось загрузить группы" : "Загрузка завершена частично",
      description: `${uploadedGroups < groups.length ? `Не удалось загрузить групп: ${groups.length - uploadedGroups}. ` : ""}${unprocessedImages.length > 0 ? `Загружено групп: ${uploadedGroups} из ${groups.length}. Осталось скриншотов: ${unprocessedImages.length}.` : `Загружено групп: ${uploadedGroups} из ${groups.length}.`}`,
      variant: uploadedGroups === groups.length && unprocessedImages.length === 0 ? "default" : "destructive",
    })
  }

  const uploadAllScreenshotGroups = async () => {
    if (!screenshotAnalysis || currentUploadTarget !== "weekly") return
    await uploadScreenshotGroups(screenshotAnalysis.groups, "weekly", screenshotAnalysis.week)
  }

  const splitFilesIntoBatches = (files: File[]): File[][] => {
    const batches: File[][] = []
    let currentBatch: File[] = []
    let currentBatchSize = 0

    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        throw new Error(
          `Файл "${file.name}" слишком большой (${(file.size / 1024 / 1024).toFixed(2)} МБ). Максимальный размер файла: 4 МБ`,
        )
      }

      // If adding this file would exceed batch size, start a new batch
      if (currentBatchSize + file.size > MAX_BATCH_SIZE && currentBatch.length > 0) {
        batches.push(currentBatch)
        currentBatch = [file]
        currentBatchSize = file.size
      } else {
        currentBatch.push(file)
        currentBatchSize += file.size
      }
    }

    // Add the last batch if it has files
    if (currentBatch.length > 0) {
      batches.push(currentBatch)
    }

    return batches
  }

  const uploadToDrive = async (
    files: File[],
    target: typeof currentUploadTarget,
    title: string,
    activity: string,
    options: { entryDate?: string; folderId?: string } = {},
  ): Promise<{ folderUrls: string[]; fileCount: number }> => {
    setIsUploading(true)
    try {
      const category = target === "weekly" ? "weekly" : target === "pto" || target === "leader-pto" ? "pto" : target === "cdud" || target === "leader-cdud" ? "cdud" : target === "warning" ? "warning" : "leader"
      const optimizedFiles = await optimizeUploadFiles(files)
      const batches = splitFilesIntoBatches(optimizedFiles)
      const folderUrls: string[] = []
      let processedCount = 0
      let uniqueFileCount = 0
      for (const batch of batches) {
        const formData = new FormData()
        formData.append("category", category)
        formData.append("nickname", currentUser?.nickname || nickname || "Без ника")
        formData.append("activityType", activity)
        formData.append("activityTitle", title)
        if (options.entryDate) formData.append("entryDate", options.entryDate)
        if (options.folderId) formData.append("folderId", options.folderId)
        batch.forEach((file) => formData.append("file", file))

        const response = await fetch("/api/upload-to-drive", { method: "POST", body: formData })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) {
          throw new Error(result.error || result.details || `Не удалось загрузить файлы в Google Drive (${response.status})`)
        }
        if (result.folderUrl && !folderUrls.includes(result.folderUrl)) folderUrls.push(result.folderUrl)
        uniqueFileCount += Array.isArray(result.files) ? result.files.length : batch.length
        const finishedIndexes = batch.map((_, batchIndex) => processedCount + batchIndex)
        processedCount += batch.length
        setUploadingFileIndexes((current) => {
          const next = new Set(current)
          finishedIndexes.forEach((index) => next.delete(index))
          return next
        })
      }
      return { folderUrls, fileCount: uniqueFileCount }
    } catch (error) {
      setUploadingFileIndexes(new Set())
      throw error
    } finally {
      setIsUploading(false)
    }
  }

  const addEntry = async (
    files: File[],
    target: typeof currentUploadTarget = currentUploadTarget,
        overrides?: {
          title?: string
          activityType?: string
          keepDialogOpen?: boolean
          silent?: boolean
          appendToEntryId?: string
          screenshotDates?: string[]
          reviewFlags?: string[]
        },
  ): Promise<boolean> => {
    const finalTitle = (overrides?.title ?? entryTitle).trim()
    const finalActivityType = overrides?.activityType ?? (
      target === "pto" || target === "cdud" || target === "leader-pto" || target === "leader-cdud"
        ? finalTitle
        : activityType === "Другое" && customActivityType.trim()
          ? customActivityType.trim()
          : activityType
    )

    if (!finalTitle) {
      toast({
        title: "Ошибка",
        description: "Пожалуйста, укажите название работы или выбранное требование",
        variant: "destructive",
      })
      return false
    }

    if ((target === "pto" || target === "cdud" || target === "leader-pto" || target === "leader-cdud") && finalTitle) {
      const requiredScreenshots = getRequiredEvidenceCount(finalTitle)
      if (files.length !== requiredScreenshots) {
        toast({
          title: "Неверное количество скриншотов",
          description: `Для требования «${finalTitle}» нужно загрузить ровно ${requiredScreenshots}. Сейчас выбрано: ${files.length}.`,
          variant: "destructive",
        })
        return false
      }
    }

    if (!finalActivityType && !(target === "pto" || target === "cdud" || target === "leader-pto" || target === "leader-cdud")) {
      toast({
        title: "Ошибка",
        description: "Пожалуйста, укажите тип активности",
        variant: "destructive",
      })
      return false
    }

    if (reportType === "warning" && target === "warning") {
      const position = currentUser?.position || ""
      const pointsRequired = getReprimandPointsRequired(position as Position)

      if (pointsRequired) {
        const pointValue = pointValues.find((pv) => finalActivityType.toLowerCase().includes(pv.activity.toLowerCase()))

        if (pointValue?.maxPerWeek) {
          const currentCount = warningReportData.workEntries.filter((e) => e.activityType === finalActivityType).length

          if (currentCount >= pointValue.maxPerWeek) {
            toast({
              title: "Превышен лимит",
              description: `Максимальное количество "${finalActivityType}" в неделю: ${pointValue.maxPerWeek}`,
              variant: "destructive",
            })
            return false
          }
        }
      }
    }



    setUploadingFileIndexes(new Set(files.map((_, index) => index)))
    try {
      const existingWeeklyEntry = target === "weekly" && overrides?.appendToEntryId
        ? weeklyWorkEntries.find((entry) => entry.id === overrides.appendToEntryId) ?? null
        : null
      // Every new report gets its own dated folder; an existing entry keeps uploading into its own folder,
      // so older folders and their files are never modified.
      const existingFolderUrl = existingWeeklyEntry?.folderUrl
      const existingFolder = Array.isArray(existingFolderUrl) ? existingFolderUrl[0] : existingFolderUrl
      const existingFolderId = existingFolder?.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1]
      const entryDateSource = existingWeeklyEntry ? existingWeeklyEntry.screenshotDates ?? [] : overrides?.screenshotDates ?? []
      const entryDate = formatEntryFolderDate(entryDateSource)
      const { folderUrls, fileCount } = await uploadToDrive(files, target, finalTitle, finalActivityType, {
        entryDate,
        folderId: existingFolderId,
      })
      const uploadedAt = new Date()
      const newEntry: WorkEntry = existingWeeklyEntry
        ? {
            ...existingWeeklyEntry,
            folderUrl: folderUrls.length === 1 ? folderUrls[0] : folderUrls.length > 1 ? folderUrls : existingWeeklyEntry.folderUrl,
            screenshotDates: [...(existingWeeklyEntry.screenshotDates ?? []), ...(overrides?.screenshotDates ?? [])],
            performedDate: [...(existingWeeklyEntry.screenshotDates ?? []), ...(overrides?.screenshotDates ?? [])]
              .map(parseReportDate)
              .filter((date): date is string => Boolean(date))
              .sort()[0] ?? existingWeeklyEntry.performedDate,
            reviewFlags: [...new Set([
              ...(existingWeeklyEntry.reviewFlags ?? []).filter((flag) => flag !== "AI-проверка не выполнена"),
              ...(overrides?.reviewFlags ?? []),
            ])],
            filesCount: Math.max(0, Number(existingWeeklyEntry.filesCount) || 0) + fileCount,
          }
        : {
            id: `${Date.now()}`,
            title: finalTitle,
            activityType: finalActivityType,
            folderUrl: folderUrls.length === 1 ? folderUrls[0] : folderUrls,
            uploadDate: uploadedAt.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }),
            uploadedOn: getMoscowDate(uploadedAt),
            performedDate: (overrides?.screenshotDates ?? [])
              .map(parseReportDate)
              .filter((date): date is string => Boolean(date))
              .sort()[0],
            screenshotDates: overrides?.screenshotDates ?? [],
            reviewFlags: overrides?.reviewFlags ?? (target === "weekly" ? ["AI-проверка не выполнена"] : []),
            filesCount: fileCount,
          }


        switch (target) {
          case "weekly":
            if (!currentUser?.nickname || !currentUser.password) {
              throw new Error("Не удалось подтвердить аккаунт для сохранения общей записи")
            }
            const globalEntry: GlobalWorkEntry = {
              ...newEntry,
              userNickname: currentUser.nickname,
              userPosition: ownGlobalWeeklyEntries.find((entry) => entry.id === newEntry.id)?.userPosition || reportData.position || "Не указана",
            }
            const savedResponse = await fetch("/api/report-data", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              cache: "no-store",
              body: JSON.stringify({ username: currentUser.nickname, password: currentUser.password, entry: globalEntry }),
            })
            const savedResult = await savedResponse.json()
            if (!savedResponse.ok) throw new Error(savedResult.error || "Не удалось сохранить общую запись")
            setReportData((prev) => ({
              ...prev,
              workEntries: existingWeeklyEntry
                ? prev.workEntries.map((entry) => entry.id === newEntry.id ? newEntry : entry)
                : [...prev.workEntries, newEntry],
            }))
            await refreshGlobalWeeklyReports()
            break
          case "pto":
            setPTOReportData((prev) => {
              const updated = {
                ...prev,
                workEntries: [...prev.workEntries, newEntry],
              }
              return updated
            })
            break
          case "cdud":
            setCDUDReportData((prev) => {
              const updated = {
                ...prev,
                workEntries: [...prev.workEntries, newEntry],
              }
              return updated
            })
            break
          case "warning":
            setWarningReportData((prev) => {
              const updated = {
                ...prev,
                workEntries: [...prev.workEntries, newEntry],
              }
              return updated
            })
            break
          case "leader-manual":
            setLeaderReportData((prev) => ({
              ...prev,
              lectures: [
                ...prev.lectures,
                ...folderUrls.map((url, index) => ({
                  name: folderUrls.length > 1 ? `${finalTitle} (часть ${index + 1})` : finalTitle,
                  link: url,
                })),
              ],
            }))
            break
          case "leader-pto":
            setLeaderReportData((prev) => ({
              ...prev,
              ptoWorkEntries: [...prev.ptoWorkEntries, newEntry],
            }))
            break
          case "leader-cdud":
            setLeaderReportData((prev) => ({
              ...prev,
              cdudWorkEntries: [...prev.cdudWorkEntries, newEntry],
            }))
            break
        }

        const batchMessage = folderUrls.length > 1 ? ` в ${folderUrls.length} альбома(ов)` : ""
        if (!overrides?.silent) {
          toast({
            title: "Успешно",
            description: `Загружено ${fileCount} файл(ов)${batchMessage}`,
          })
        }

        if (!overrides?.keepDialogOpen) {
          setShowTitleDialog(false)
          setPendingFiles([])
          setEntryTitle("")
          setActivityType("")
          setCustomActivityType("")
          setNickname("")
          setScreenshotAnalysis(null)
        }
      return true
    } catch (error) {
      console.error("[v0] Upload error", error)
      const errorMessage = error instanceof Error ? error.message : "Не удалось загрузить файлы"
      toast({
        title: "Ошибка",
        description: errorMessage,
        variant: "destructive",
      })
      return false
    }
  }

  const removeEntry = async (entryId: string, target: typeof currentUploadTarget = "weekly") => {
    if (target === "weekly") {
      if (!currentUser?.nickname || !currentUser.password) {
        toast({ title: "Ошибка", description: "Не удалось подтвердить аккаунт", variant: "destructive" })
        return
      }
      const response = await fetch("/api/report-data", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: currentUser.nickname, password: currentUser.password, id: entryId }),
      })
      const result = await response.json()
      if (!response.ok) {
        toast({ title: "Не удалось удалить", description: result.error || "Попробуйте ещё раз", variant: "destructive" })
        return
      }
      await refreshGlobalWeeklyReports()
    }
    switch (target) {
      case "weekly":
        setReportData((prev) => ({
          ...prev,
          workEntries: prev.workEntries.filter((entry) => entry.id !== entryId),
        }))

        break
      case "pto":
        setPTOReportData((prev) => ({
          ...prev,
          workEntries: prev.workEntries.filter((entry) => entry.id !== entryId),
        }))
        break
      case "cdud":
        setCDUDReportData((prev) => ({
          ...prev,
          workEntries: prev.workEntries.filter((entry) => entry.id !== entryId),
        }))
        break
      case "warning":
        setWarningReportData((prev) => ({
          ...prev,
          workEntries: prev.workEntries.filter((entry) => entry.id !== entryId),
        }))
        break
      case "leader-manual":
        setLeaderReportData((prev) => ({
          ...prev,
          lectures: prev.lectures.filter((_, i) => prev.lectures[i].name !== entryId), // Assuming entryId is the name here
        }))
        break
      case "leader-pto":
        setLeaderReportData((prev) => ({
          ...prev,
          ptoWorkEntries: prev.ptoWorkEntries.filter((entry) => entry.id !== entryId),
        }))
        break
      case "leader-cdud":
        setLeaderReportData((prev) => ({
          ...prev,
          cdudWorkEntries: prev.cdudWorkEntries.filter((entry) => entry.id !== entryId),
        }))
        break
    }

    toast({
      title: "Удалено",
      description: "Запись удалена из отчёта",
    })
  }

  const formatDate = (dateString: string): string => {
    if (!dateString) return ""
    const [year, month, day] = dateString.split("-")
    return `${day}.${month}.${year}`
  }

  const formatFolderUrls = (folderUrl: string | string[]): string => {
    if (typeof folderUrl === "string") {
      return folderUrl
    }
    return folderUrl.join("\n")
  }

  const generateWeeklyReport = (): string => {
    const position = reportData.position || currentUser?.position || ""
    const positionGenitive = positionToGenitive(position)
    const today = new Date().toLocaleDateString("ru-RU")

    let report = `Начальнику депо\nОАО "РЖД" по Республике Провинция\nОт ${positionGenitive}, ${reportData.fullNameGenitive}\n\n`
    report += `Еженедельный отчёт.\n- Я, ${reportData.fullName}, находящийся в должности ${position}, прошу вас рассмотреть мой еженедельный отчёт за период с ${formatDate(reportData.dateFrom)} по ${formatDate(reportData.dateTo)}.\n\n`
    report += `Отчёт о проделанной работе.\n\n`

    const groupedWeeklyEntries = formatWeeklyReportEntries(weeklyWorkEntries, formatFolderUrls)
    if (groupedWeeklyEntries.length > 0) {
      report += `${groupedWeeklyEntries.join("\n")}\n`
    }

    report += `\nВаша статистика онлайна за период:\n`
    report += `${formatDate(reportData.dateFrom)}-${formatDate(reportData.dateTo)} - ${reportData.onlineHours}ч. ${reportData.onlineMinutes}мин.\n\n`
    report += `${position}, ${reportData.fullName}\n\n`
    report += `Дата: ${today}`

    return report
  }

  const generatePTOReport = (): string => {
    const today = new Date().toLocaleDateString("ru-RU")

    let report = `Начальнику Производственно-технического отдела\nОАО "РЖД" по Республике Провинция\nот ${ptoReportData.fullNameGenitive}\n\n`
    report += `Отчёт о проделанной работе ПТО\n\n`
    report += `Я, ${ptoReportData.fullName}, находящийся в должности ${ptoReportData.position}, оставляю отчёт о проделанной работе для повышения в должности с ${formatDate(ptoReportData.dateFrom)} по ${formatDate(ptoReportData.dateTo)} и прикрепляю к отчёту следующие документы:\n\n`

    ptoReportData.workEntries.forEach((entry, index) => {
      report += `${index + 1}. ${entry.title} - «${formatFolderUrls(entry.folderUrl)}»\n`
    })

    report += `\nДата: ${today}\n`
    report += `Подпись: ${userProfile.signature || ""}`

    return report
  }

  const generateCDUDReport = (): string => {
    const today = new Date().toLocaleDateString("ru-RU")

    let report = `Начальнику Центральной дирекции Управления Движением\nОАО "РЖД" по Республике Провинция\nот ${cdudReportData.fullNameGenitive}\n\n`
    report += `Отчёт о проделанной работе ЦдУД\n\n`
    report += `Я, ${cdudReportData.fullName}, находящийся в должности ${cdudReportData.position}, оставляю отчёт о проделанной работе для повышения в должности с ${formatDate(cdudReportData.dateFrom)} по ${formatDate(cdudReportData.dateTo)} и прикрепляю к отчёту следующие документы:\n\n`

    cdudReportData.workEntries.forEach((entry, index) => {
      report += `${index + 1}. ${entry.title} - «${formatFolderUrls(entry.folderUrl)}»\n`
    })

    report += `\nДата: ${today}\n`
    report += `Подпись: ${userProfile.signature || ""}`

    return report
  }

  const generateWarningReport = (): string => {
    const today = new Date().toLocaleDateString("ru-RU")

    let report = `Начальнику депо\nОАО "РЖД" по Республике Провинция\nОт ${warningReportData.fullNameGenitive}\n\n`
    report += `Заявление\n\n`
    report += `Я, ${warningReportData.fullName}, находящийся в должности ${warningReportData.position}, прошу вас рассмотреть моё заявление на отработку дисциплинарного взыскания в виде выговора.\n\n`
    report += `Ниже прикладываю доказательства выполнения минимальный требований:\n\n`

    warningReportData.workEntries.forEach((entry, index) => {
      report += `${index + 1}. ${entry.title} - ${formatFolderUrls(entry.folderUrl)}\n`
    })

    report += `\nДата: ${today}\n`
    report += `Подпись: ${warningReportData.signature || ""}` // Use signature from form data

    return report
  }

  const generateLeaderReport = (): string => {
    let report = `ЛИДЕРСКИЙ ОТЧЁТ\n`
    report += `Период: ${formatDate(leaderReportData.dateFrom)} - ${formatDate(leaderReportData.dateTo)}\n\n`

    report += `1. ОТЧЁТНЫЙ ПЕРИОД\n`
    report += `С ${formatDate(leaderReportData.dateFrom)} по ${formatDate(leaderReportData.dateTo)}\n\n`

    report += `2. СОБЕСЕДОВАНИЯ\n`
    report += `Количество: ${leaderReportData.interviewLinks.filter((l) => l.trim()).length}\n`
    leaderReportData.interviewLinks
      .filter((l) => l.trim())
      .forEach((link, i) => {
        report += `${i + 1}. ${link}\n`
      })
    report += `\n`

    report += `3. СТАТИСТИКА УВОЛЬНЕНИЙ И ПРИЁМА\n`
    report += `Уволено ПСЖ: ${leaderReportData.firedPSJ}\n`
    report += `Уволено с ОЧС: ${leaderReportData.firedocs}\n`
    report += `Всего уволено: ${leaderReportData.totalFired}\n`
    report += `Всего принято: ${leaderReportData.totalHired}\n\n`

    report += `4. ТЕКУЩИЙ СОСТАВ ПО РАНГАМ\n`
    report += `Первые ранги: ${leaderReportData.firstRanks}\n`
    report += `Средний состав: ${leaderReportData.middleStaff}\n`
    report += `Старший состав: ${leaderReportData.seniorStaff}\n`
    report += `Руководящий состав: ${leaderReportData.managementStaff}\n`
    report += `Всего сотрудников: ${leaderReportData.totalStaff}\n\n`

    report += `5. ОБЗВОНЫ И ПРИЁМ В СТАРШИЙ СОСТАВ\n`
    report += `Обзвонов проведено: ${leaderReportData.callsCount}\n`
    report += `Принято в старший состав: ${leaderReportData.seniorHired}\n\n`

    report += `6. КАДРОВЫЕ ПЕРЕСТАНОВКИ\n`
    report += `${leaderReportData.staffChanges}\n\n`

    report += `7. ВЫДАННЫЕ ВЫГОВОРЫ\n`
    report += `${leaderReportData.warnings}\n\n`

    report += `8. ФОНД НЕУСТОЕК\n`
    report += `Получено: ${leaderReportData.penaltyReceived}\n`
    report += `Выплачено: ${leaderReportData.penaltyPaid}\n`
    report += `Остаток: ${leaderReportData.penaltyBalance}\n\n`

    report += `9. ЛЕКЦИИ, ТРЕНИРОВКИ, МЕРОПРИЯТИЯ\n`
    if (globalEntriesForLeaderReport.length > 0) {
      report += `Глобальная активность за период:\n`
      globalEntriesForLeaderReport.forEach((entry, index) => {
        const screenshotDates = entry.screenshotDates?.map(parseReportDate).filter(Boolean).join(", ") || "дата не подтверждена"
        const reviewFlags = getEntryReviewFlags(entry, reportPeriod.start, reportPeriod.end)
        report += `${index + 1}. ${entry.activityType} — ${entry.title} (${entry.userNickname}; скриншоты: ${screenshotDates}) — ${formatFolderUrls(entry.folderUrl)}`
        if (reviewFlags.length > 0) report += ` — ПЕРЕПРОВЕРИТЬ: ${reviewFlags.join("; ")}`
        report += `\n`
      })
      report += `\n`
    }
    if (globalEntriesExcludedForDates.length > 0) {
      report += `Не включено в активность периода — ПЕРЕПРОВЕРИТЬ даты скриншотов:\n`
      globalEntriesExcludedForDates.forEach((entry, index) => {
        const reviewFlags = getEntryReviewFlags(entry, reportPeriod.start, reportPeriod.end)
        report += `${index + 1}. ${entry.userNickname} — ${entry.activityType}: ${entry.title} — ${reviewFlags.join("; ")} — ${formatFolderUrls(entry.folderUrl)}\n`
      })
      report += `\n`
    }
    if (leaderReportData.ptoWorkEntries.length > 0) {
      report += `ПТО:\n`
      leaderReportData.ptoWorkEntries.forEach((entry, i) => {
        report += `${i + 1}. ${entry.title} - ${formatFolderUrls(entry.folderUrl)}\n`
      })
    }
    if (leaderReportData.cdudWorkEntries.length > 0) {
      report += `ЦдУД:\n`
      leaderReportData.cdudWorkEntries.forEach((entry, i) => {
        report += `${i + 1}. ${entry.title} - ${formatFolderUrls(entry.folderUrl)}\n`
      })
    }
    leaderReportData.lectures
      .filter((l) => l.name.trim())
      .forEach((lecture, i) => {
        report += `${i + 1}. ${lecture.name} - ${lecture.link}\n`
      })
    report += `\n`

    report += `10. МЕРОПРИЯТИЯ ОТ ФИЛИАЛОВ\n`
    leaderReportData.branchEvents
      .filter((e) => e.name.trim())
      .forEach((event, i) => {
        report += `${i + 1}. ${event.name} - ${event.link}\n`
      })
    report += `\n`

    report += `11. МЕЖФРАКЦИОННЫЕ МЕРОПРИЯТИЯ (С УЧАСТИЕМ ЛИДЕРА)\n`
    leaderReportData.interFactionEvents
      .filter((e) => e.name.trim())
      .forEach((event, i) => {
        report += `${i + 1}. ${event.name} - ${event.link}\n`
      })
    report += `\n`

    report += `12. ОЦЕНКА РАБОТЫ СТАРШЕГО СОСТАВА\n`
    leaderReportData.staffEvaluations
      .filter((s) => s.nickname.trim())
      .forEach((staff) => {
        report += `${staff.nickname} (${staff.role})\n`
        report += `Оценка: ${staff.evaluation}\n\n`
      })

    return report
  }

  const shouldShowReportType = (type: string): boolean => {
    const position = previewPosition || currentUser?.position || ""
    if (!position) return true

    const positionRole = getRoleFromPosition(position as Position)
    const assignedRoles = currentUser ? getUserRoles(currentUser as any) : [positionRole]
    const hasRole = (wanted: UserRole) => assignedRoles.includes(wanted)

    if (hasRole("Тех. Администратор") || hasRole("Руководство") || hasRole("Администратор")) return true

    switch (type) {
      case "weekly":
        return hasRole("Заместитель") || hasRole("Старший Состав")
      case "pto":
        return hasRole("ПТО")
      case "cdud":
        return hasRole("ЦдУД")
      case "warning":
        return true
      case "leader":
        return false
      default:
        return true
    }
  }

  const getRequirementsForCurrentReport = (): string[] | null => {
    let position = previewPosition || currentUser?.position || ""

    // Нормализуем позицию: убираем префиксы вроде [ТЧ], [ЭО], [РЖД] и т.д.
    position = position.replace(/^\[.*?\]\s*/, "").trim()

    if (!position) return null

    switch (reportType) {
      case "weekly":
        const weeklyReqs = getWeeklyNormForPosition(position as Position)
        return weeklyReqs
      case "pto":
      case "cdud":
        const promoReqs = getPromotionRequirementsForPosition(position as Position)
        return promoReqs ? promoReqs.requirements : null
      case "warning":
        const warningReqs = getReprimandCriteriaForPosition(position as Position)
        return warningReqs
      default:
        return null
    }
  }

  // Modified isRequirementFulfilled to accept reportType as an argument
  const isRequirementFulfilled = (
    reportType: "weekly" | "pto" | "cdud" | "warning",
    requirement: string,
  ): { fulfilled: boolean; progress: string; percentage: number } => {
    const entries =
      reportType === "weekly"
        ? weeklyWorkEntries.filter((entry) => {
            const reportStart = reportData.dateFrom?.trim()
            const reportEnd = reportData.dateTo?.trim()
            if (!reportStart || !reportEnd) return true
            const screenshotDates = (entry.screenshotDates ?? [])
              .map((d) => parseReportDate(d))
              .filter((d): d is string => Boolean(d))
            // Если есть даты скриншотов — проверяем их
            if (screenshotDates.length > 0) {
              return screenshotDates.some((d) => d >= reportStart && d <= reportEnd)
            }
            // Если скриншотов нет — проверяем дату загрузки, но не исключаем запись если не распарсилось
            const uploadDate = parseReportDate(entry.uploadedOn ?? entry.uploadDate)
            if (uploadDate) {
              return uploadDate >= reportStart && uploadDate <= reportEnd
            }
            return true
          })
        : reportType === "pto"
          ? ptoReportData.workEntries
          : reportType === "cdud"
            ? cdudReportData.workEntries
            : warningReportData.workEntries

    if (reportType === "pto" || reportType === "cdud") {
      const position = previewPosition || currentUser?.position || ""
      const alternatives = getPromotionRequirementsForPosition(position as Position)?.alternatives?.[requirement] ?? []
      const evidenceOptions = [requirement, ...alternatives].map((title) => {
        const matchingCount = entries.filter((entry) => matchesPromotionEntry(entry, title)).length
        const requiredCount = getRequiredActivityCount(title)
        const percentage = Math.min((matchingCount / requiredCount) * 100, 100)
        return { fulfilled: matchingCount >= requiredCount, progress: `${matchingCount}/${requiredCount}`, percentage }
      })
      return evidenceOptions.reduce((best, current) => current.percentage > best.percentage ? current : best)
    }

    // Split by "/" to handle alternative requirements
    const requirementParts = requirement.toLowerCase().includes("младшего/среднего")
      ? [requirement.trim()]
      : requirement.split("/").map((part) => part.trim())

    // Get activity types that could match this requirement
    const activityTypes = getActivityTypesFromRequirement(requirement)

    let requiredCount = 1

    if (requirementParts.length > 1) {
      // Multiple alternatives - find the minimum count across all parts
      const counts = requirementParts.map((part) => extractNumberFromRequirement(part)).filter((count) => count > 0)

      requiredCount = counts.length > 0 ? Math.min(...counts) : 1
    } else {
      requiredCount = extractNumberFromRequirement(requirement)
    }


    const specialLectureRequirement = reportType === "weekly"
      ? getRequirementsForCurrentReport()?.find((candidate) =>
          getActivityTypesFromRequirement(candidate).some((type) =>
            type === "лекция-машинист" || type === "лекция-диспетчер",
          ),
        )
      : undefined
    const isConjunctiveSpecialLectureRequirement = specialLectureRequirement
      ? specialLectureRequirement.toLowerCase().includes("машинист") &&
        specialLectureRequirement.toLowerCase().includes("диспетчер") &&
        /\sи\s/.test(specialLectureRequirement.toLowerCase()) &&
        !specialLectureRequirement.toLowerCase().includes("или") &&
        !specialLectureRequirement.includes("/")
      : false
    const reservedSpecialLectureCount = specialLectureRequirement
      ? Math.max(1, extractNumberFromRequirement(specialLectureRequirement)) *
        (isConjunctiveSpecialLectureRequirement ? 2 : 1)
      : 0
    const excessSpecialLectureEntryIds = new Set(
      entries
        .filter((entry) => {
          const type = entry.activityType.toLowerCase().trim()
          const title = entry.title.toLowerCase().trim()
          return type.includes("лекци") && (title.includes("машинист") || title.includes("диспетчер"))
        })
        .slice(reservedSpecialLectureCount)
        .map((entry) => entry.id),
    )

    const matchingEntries = entries.filter((entry) => {
      const normalizedEntryType = entry.activityType.toLowerCase().trim()
      const normalizedEntryTitle = entry.title.toLowerCase().trim()
      const normalizedEntryText = `${normalizedEntryType} ${normalizedEntryTitle}`
        .replace(/ё/g, "е")
        .replace(/[–—-]/g, " ")
        .replace(/\s+/g, " ")
        .trim()

      const matches = activityTypes.some((type) => {
        const normalizedType = type.toLowerCase().trim().replace(/ё/g, "е")

        // Strict matching for railway lectures vs general lectures
        if (normalizedType === "лекция про объекты железной дороги") {
          return normalizedEntryText.includes("объект") && normalizedEntryText.includes("железн")
        }

        if (normalizedType === "лекция") {
          const isRailwayLecture = normalizedEntryText.includes("объект") && normalizedEntryText.includes("железн")
          const isSpecificLecture = normalizedEntryText.includes("машинист") || normalizedEntryText.includes("диспетчер")
          const isGeneralLecture = normalizedEntryText.includes("лекци") && !isRailwayLecture && !isSpecificLecture
          return isGeneralLecture || (isSpecificLecture && excessSpecialLectureEntryIds.has(entry.id))
        }

        if (normalizedType === "лекция-машинист") {
          return normalizedEntryText.includes("лекци") && normalizedEntryText.includes("машинист")
        }
        if (normalizedType === "лекция-диспетчер") {
          return normalizedEntryText.includes("лекци") && normalizedEntryText.includes("диспетчер")
        }

        if (normalizedType.includes("выездн") || normalizedType.includes("межфракционн")) {
          return normalizedEntryText.includes(normalizedType.split(" ")[0])
        }

        // General event matching - exclude specific types
        if (normalizedType === "мероприятие" || normalizedType === "общее мероприятие") {
          const isGeneralEvent =
            normalizedEntryText.includes("мероприятие") || normalizedEntryText.includes("мероприяти")
          const isSpecificEvent = normalizedEntryText.includes("выездн") || normalizedEntryText.includes("межфракционн")
          return isGeneralEvent && !isSpecificEvent
        }

        // Match the selected activity against both the recorded category and its title.
        return normalizedEntryText.includes(normalizedType) || normalizedType.includes(normalizedEntryType)
      })

      if (matches) {
      }
      return matches
    })

    const isSpecialLectureCriterion = activityTypes.some(
      (type) => type === "лекция-машинист" || type === "лекция-диспетчер",
    )
    const isConjunctiveSpecialLectureCriterion =
      isSpecialLectureCriterion &&
      requirement.toLowerCase().includes("машинист") &&
      requirement.toLowerCase().includes("диспетчер") &&
      /\sи\s/.test(requirement.toLowerCase()) &&
      !requirement.toLowerCase().includes("или") &&
      !requirement.includes("/")
    const specialLectureCounts = isConjunctiveSpecialLectureCriterion
      ? activityTypes.map((type) =>
          entries.filter((entry) => {
            const normalizedEntryType = entry.activityType.toLowerCase().trim()
            const normalizedEntryTitle = entry.title.toLowerCase().trim()
            const lectureMatches = normalizedEntryType.includes("лекци")
            return type === "лекция-машинист"
              ? lectureMatches && normalizedEntryTitle.includes("машинист")
              : lectureMatches && normalizedEntryTitle.includes("диспетчер")
          }).length,
        )
      : []
    const matchingCount = isConjunctiveSpecialLectureCriterion
      ? specialLectureCounts.reduce((total, count) => total + Math.min(count, requiredCount), 0)
      : isSpecialLectureCriterion
        ? Math.min(matchingEntries.length, requiredCount)
        : matchingEntries.length
    const totalRequiredCount = isConjunctiveSpecialLectureCriterion
      ? requiredCount * activityTypes.length
      : requiredCount

    const fulfilled = isConjunctiveSpecialLectureCriterion
      ? specialLectureCounts.every((count) => count >= requiredCount)
      : matchingCount >= requiredCount
    const percentage = totalRequiredCount > 0 ? Math.min((matchingCount / totalRequiredCount) * 100, 100) : 0
    const progress = `${matchingCount}/${totalRequiredCount}`


    return {
      fulfilled,
      progress,
      percentage,
    }
  }

  const calculateWarningProgress = (): {
    totalPoints: number
    activityCounts: ActivityCount[]
    progress: number
  } => {
    const position = currentUser?.position || ""
    const pointsRequired = getReprimandPointsRequired(position as Position)

    if (!pointsRequired) {
      return { totalPoints: 0, activityCounts: [], progress: 0 }
    }

    const activityMap = new Map<string, ActivityCount>()

    warningReportData.workEntries.forEach((entry) => {
      const points = getPointsForActivity(entry.activityType)
      const pointValue = pointValues.find((pv) => entry.activityType.toLowerCase().includes(pv.activity.toLowerCase()))

      if (points > 0) {
        const key = entry.activityType // Use the exact activity type for grouping
        const existing = activityMap.get(key)

        if (existing) {
          activityMap.set(key, {
            ...existing,
            count: existing.count + 1,
            points: existing.points + points,
          })
        } else {
          activityMap.set(key, {
            activity: entry.activityType,
            count: 1,
            points: points,
            maxPerWeek: pointValue?.maxPerWeek,
          })
        }
      }
    })

    const activityCounts = Array.from(activityMap.values())
    const totalPoints = activityCounts.reduce((sum, ac) => sum + ac.points, 0)
    const progress = pointsRequired > 0 ? (totalPoints / pointsRequired) * 100 : 0

    return { totalPoints, activityCounts, progress: Math.min(progress, 100) }
  }

  const RequirementsDialog = () => {
    const requirements = getRequirementsForCurrentReport()
    if (!requirements) {
      return null
    }

    // Pass reportType to isRequirementFulfilled
    const requirementResults = requirements.map((req) =>
      isRequirementFulfilled(reportType === "leader" ? "weekly" : reportType, req),
    )
    const totalPercentage = requirementResults.reduce((sum, result) => sum + result.percentage, 0)
    const progress = requirements.length > 0 ? totalPercentage / requirements.length : 0
    const fulfilledCount = requirementResults.filter((result) => result.fulfilled).length

    const position = previewPosition || currentUser?.position || ""
    const pointsRequired = reportType === "warning" ? getReprimandPointsRequired(position as Position) : null
    const promotionNotes =
      reportType === "pto" || reportType === "cdud"
        ? getPromotionRequirementsForPosition(position as Position)?.notes ?? []
        : []

    const warningProgress = reportType === "warning" && pointsRequired ? calculateWarningProgress() : null

    // Helper to determine current entries for the selected report type
    const currentEntries =
      reportType === "weekly"
        ? weeklyWorkEntries
        : reportType === "pto"
          ? ptoReportData.workEntries
          : reportType === "cdud"
            ? cdudReportData.workEntries
            : warningReportData.workEntries

    // Helper to handle deletion of an entry within the RequirementsDialog
    const handleDeleteEntry = (index: number) => {
      const entryIdToRemove = currentEntries[index].id
      // Call the appropriate removeEntry function based on the current report type
      switch (reportType) {
        case "weekly":
          removeEntry(entryIdToRemove, "weekly")
          break
        case "pto":
          removeEntry(entryIdToRemove, "pto")
          break
        case "cdud":
          removeEntry(entryIdToRemove, "cdud")
          break
        case "warning":
          removeEntry(entryIdToRemove, "warning")
          break
        default:
          break
      }
    }

    return (
      <Dialog open={showRequirementsDialog} onOpenChange={setShowRequirementsDialog}>
        <DialogContent
          className={`max-w-3xl max-h-[80vh] overflow-y-auto ${theme.mode === "dark" ? "bg-[#0f1419] border-white/10" : "bg-white border-gray-200"}`}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Info className="w-5 h-5" style={{ color: getTieColor() }} />
              Требования для отчёта
            </DialogTitle>
            <DialogDescription>
              {warningProgress ? (
                <>
                  Набрано жетонов: {warningProgress.totalPoints} из {pointsRequired} (
                  {Math.round(warningProgress.progress)}%)
                </>
              ) : (
                <>
                  Выполнено требований: {fulfilledCount} из {requirements.length} ({Math.round(progress)}%)
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 mt-4">
            {/* Progress bar */}
            <div className="w-full bg-gray-200 dark:bg-white/10 rounded-full h-3 overflow-hidden">
              <div
                className="h-full transition-all duration-300 rounded-full"
                style={{
                  width: `${warningProgress ? warningProgress.progress : progress}%`,
                  backgroundColor: getTieColor(),
                }}
              />
            </div>

            {(reportType === "pto" || reportType === "cdud") && (
              <section aria-label="Правила оформления скриншотов" className="rounded-lg border bg-muted/40 p-4">
                <h3 className="font-semibold">Правила скриншотов</h3>
                <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
                  <li>На каждом скриншоте должны быть видны сервер в нижнем углу, чат, HUD и время над HUD либо команда /timestamp.</li>
                  <li>Скриншоты принимаются не старше 14 дней и только после назначения на текущую должность. Не используйте фото с телефона или изменённые изображения.</li>
                  <li>Скриншоты из игровой консоли F8 не принимаются; исключение — доказательство выплаты за рейс для машиниста.</li>
                  <li>Лекция: 2 кадра — начало и конец. Мероприятие (включая межфракционное): 3 кадра — начало, процесс и завершение.</li>
                </ul>
                {reportType === "cdud" && (
                  <div className="mt-3 border-t pt-3 text-sm">
                    <h4 className="font-medium">Дополнительно для ЦдУД</h4>
                    <ul className="mt-1 flex flex-col gap-1 text-muted-foreground">
                      <li>Рейс с ДНЦ: доклады диспетчера в начале и конце. Автономный рейс: один кадр в конце с уведомлением о выплате; консоль разрешена только для этого уведомления.</li>
                      <li>Рейс с машинистом для повышения помощника: отправление из депо и прибытие с закреплением состава.</li>
                      <li>Теоретический экзамен: начало и конец. Практический: начало, отправление, прибытие и окончание.</li>
                      <li>Google-форма ПСГО: от 7 баллов; лицензия машиниста: от 10 баллов.</li>
                    </ul>
                  </div>
                )}
              </section>
            )}

            {warningProgress && pointsRequired ? (
              <div className="space-y-4">
                <h3 className="font-semibold text-lg">Система баллов (жетонов):</h3>
                <div
                  className={`p-4 rounded-lg border ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-50 border-gray-200"}`}
                >
                  <p className="text-sm mb-4">
                    Для вашей должности требуется набрать <strong>{pointsRequired} жетонов</strong>.
                  </p>

                  {/* Activity counts */}
                  {warningProgress.activityCounts.length > 0 && (
                    <div className="space-y-2 mb-4">
                      <h4 className="font-medium text-sm">Выполненные активности:</h4>
                      {warningProgress.activityCounts.map((ac, index) => (
                        <div
                          key={index}
                          className={`flex items-center justify-between p-2 rounded border ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-200"}`}
                        >
                          <span className="text-sm">{ac.activity}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground">
                              Сделано: {ac.count} раз{ac.maxPerWeek ? ` (макс. ${ac.maxPerWeek}/нед.)` : ""}
                            </span>
                            <span
                              className="px-2 py-1 rounded text-xs font-medium"
                              style={{
                                backgroundColor: getTieColor() + "20",
                                color: getTieColor(),
                              }}
                            >
                              {ac.points} жетонов
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Point values reference */}
                  <div className="space-y-2 text-xs border-t pt-3 mt-3">
                    <h4 className="font-medium text-sm mb-2">Стоимость активностей:</h4>
                    {pointValues.map((pv, index) => (
                      <p key={index}>
                        • {pv.activity} - {pv.points} жетонов
                        {pv.maxPerWeek && ` (макс. ${pv.maxPerWeek} в неделю)`}
                      </p>
                    ))}
                  </div>
                </div>

                {/* Uploaded entries list */}
                {currentEntries.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">Загруженные доказательства:</h4>
                    {currentEntries.map((entry, index) => (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between p-3 rounded-lg border ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-50 border-gray-200"}`}
                      >
                        <div className="flex-1">
                          <p className="text-sm font-medium">{entry.title}</p>
                          <p className="text-xs text-muted-foreground">{entry.activityType}</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteEntry(index)}
                          className="text-red-500 hover:text-red-600 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Requirements list for non-points systems */}
                <div className="space-y-3">
                  <h3 className="font-semibold text-lg">Список требований:</h3>
                  {requirements.map((req, index) => {
                    const result = requirementResults[index]
                    return (
                      <div
                        key={index}
                        className={`flex items-start gap-3 p-3 rounded-lg border-2 ${result.fulfilled
                            ? theme.mode === "dark"
                              ? "bg-green-500/10 border-green-500/30"
                              : "bg-green-50 border-green-200"
                            : theme.mode === "dark"
                              ? "bg-white/5 border-white/10"
                              : "bg-gray-50 border-gray-200"
                          }`}
                      >
                        {result.fulfilled ? (
                          <CheckCircle2 className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="w-5 h-5 text-gray-400 flex-shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1">
                          <p className={`text-sm ${result.fulfilled ? "line-through opacity-70" : ""}`}>
                            {req}
                            {getPromotionRequirementsForPosition(position as Position)?.alternatives?.[req]?.length ? (
                              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                                Или: {getPromotionRequirementsForPosition(position as Position)?.alternatives?.[req]?.join("; ")}
                              </span>
                            ) : null}
                          </p>
                          {(result.fulfilled || result.progress !== `0/${getRequiredActivityCount(req)}`) && (
                            <p className="text-xs text-muted-foreground mt-1">
                              Подтверждения: {result.fulfilled ? "все загружены" : `${result.progress} (${Math.round(result.percentage)}%)`}
                            </p>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {promotionNotes.length > 0 && (
                    <div className={`rounded-lg border p-3 text-sm ${theme.mode === "dark" ? "border-amber-500/25 bg-amber-500/[0.06] text-white/80" : "border-amber-300 bg-amber-50 text-gray-700"}`}>
                      <h4 className="mb-1 font-semibold">Примечания по замене требований</h4>
                      <ul className="flex flex-col gap-1">
                        {promotionNotes.map((note) => <li key={note}>{note}</li>)}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Uploaded entries list */}
                {currentEntries.length > 0 && (
                  <div className="space-y-2 mt-4">
                    <h4 className="font-medium text-sm">Загруженные доказательства:</h4>
                    {currentEntries.map((entry, index) => (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between p-3 rounded-lg border ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-50 border-gray-200"}`}
                      >
                        <div className="flex-1">
                          <p className="text-sm font-medium">{entry.title}</p>
                          <p className="text-xs text-muted-foreground">{entry.activityType}</p>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDeleteEntry(index)}
                          className="text-red-500 hover:text-red-600 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  const handleGenerateReport = () => {
    let report = ""

    switch (reportType) {
      case "weekly":
        if (!reportData.position || !reportData.fullName || !reportData.fullNameGenitive) {
          toast({
            title: "Ошибка",
            description: "Заполните все обязательные поля",
            variant: "destructive",
          })
          return
        }
        report = generateWeeklyReport()
        break
      case "pto":
        if (!ptoReportData.fullName || !ptoReportData.position) {
          toast({
            title: "Ошибка",
            description: "Заполните все обязательные поля",
            variant: "destructive",
          })
          return
        }
        report = generatePTOReport()
        break
      case "cdud":
        if (!cdudReportData.fullName || !cdudReportData.position) {
          toast({
            title: "Ошибка",
            description: "Заполните все обязательные поля",
            variant: "destructive",
          })
          return
        }
        report = generateCDUDReport()
        break
      case "warning":
        if (!warningReportData.fullName || !warningReportData.position || !warningReportData.signature) {
          toast({
            title: "Ошибка",
            description: "Заполните все обязательные поля",
            variant: "destructive",
          })
          return
        }
        report = generateWarningReport()
        break
      case "leader":
        report = generateLeaderReport()
        break
    }

    setGeneratedReportText(report)
    toast({
      title: "Отчёт сформирован",
      description: "Отчёт готов к копированию",
    })
  }

  const copyReportToClipboard = () => {
    navigator.clipboard.writeText(generatedReportText)
    setIsCopied(true)
    setTimeout(() => setIsCopied(false), 2000)
    toast({
      title: "Скопировано",
      description: "Отчёт скопирован в буфер обмена",
    })
  }

  const addInterviewLink = () => {
    setLeaderReportData((prev) => ({
      ...prev,
      interviewLinks: [...prev.interviewLinks, ""],
    }))
  }

  const addLecture = () => {
    setLeaderReportData((prev) => ({
      ...prev,
      lectures: [...prev.lectures, { name: "", link: "" }],
    }))
  }

  const addBranchEvent = () => {
    setLeaderReportData((prev) => ({
      ...prev,
      branchEvents: [...prev.branchEvents, { name: "", link: "" }],
    }))
  }

  const addInterFactionEvent = () => {
    setLeaderReportData((prev) => ({
      ...prev,
      interFactionEvents: [...prev.interFactionEvents, { name: "", link: "" }],
    }))
  }

  const addStaffEvaluation = () => {
    setLeaderReportData((prev) => ({
      ...prev,
      staffEvaluations: [...prev.staffEvaluations, { nickname: "", role: "", evaluation: "" }],
    }))
  }

  // Effect to populate staffEvaluations when the component mounts or when reportType changes to 'leader'
  useEffect(() => {
    const loadStaffEvaluations = async () => {
      if (reportType === "leader") {
        // Get all users and filter for Заместитель and Старший Состав roles
        const allUsers = await getAllUsers()
        const staffUsers = allUsers.filter((user) => user.role === "Заместитель" || user.role === "Старший Состав")

        // Map to StaffEvaluation format
        const staffEvals = staffUsers.map((user) => ({
          nickname: user.nickname || "", // Ensure nickname is not undefined
          role: user.role || "", // Ensure role is not undefined
          evaluation: "",
        }))

        // Only update if the staff list has changed
        setLeaderReportData((prev) => {
          // Create sorted comma-separated strings for comparison
          const existingNicknames = prev.staffEvaluations
            .map((s) => s.nickname)
            .sort()
            .join(",")
          const newNicknames = staffEvals
            .map((s) => s.nickname)
            .sort()
            .join(",")

          if (existingNicknames !== newNicknames) {
            // Preserve existing evaluations for users that still exist
            const updatedEvals = staffEvals.map((newStaff) => {
              const existing = prev.staffEvaluations.find((s) => s.nickname === newStaff.nickname)
              return existing ? { ...newStaff, evaluation: existing.evaluation } : newStaff
            })
            return { ...prev, staffEvaluations: updatedEvals }
          }
          return prev // Return previous state if no change
        })
      }
    }
    loadStaffEvaluations()
  }, [reportType]) // Re-run this effect if reportType changes

  const handleConfirmUpload = () => {
    if (!entryTitle.trim()) {
      toast({
        title: "Ошибка",
        description: "Пожалуйста, укажите название работы или выбранное требование.",
        variant: "destructive",
      })
      return
    }
    if (currentUploadTarget === "pto" || currentUploadTarget === "cdud") {
      const requiredCount = getRequiredEvidenceCount(entryTitle)
      if (pendingFiles.length !== requiredCount) {
        toast({
          title: "Неверное количество скриншотов",
          description: `Для этого критерия нужно загрузить ровно ${requiredCount}. Выбрано: ${pendingFiles.length}.`,
          variant: "destructive",
        })
        return
      }
    }
    if (currentUploadTarget === "pto" || currentUploadTarget === "cdud") {
      const requiredCount = getRequiredEvidenceCount(entryTitle)
      if (pendingFiles.length !== requiredCount) {
        toast({
          title: "Неверное количество скриншотов",
          description: `Для критерия «${entryTitle}» нужно ${requiredCount} ${requiredCount === 1 ? "скриншот" : "скриншотов"}. Сейчас выбрано: ${pendingFiles.length}. Загрузка отменена.`,
          variant: "destructive",
        })
        return
      }
    }

    if (pendingFiles.length > 0) {
      void addEntry(pendingFiles, currentUploadTarget)
    }
  }

  const getPremiumEstimateForGroup = (group: ScreenshotAnalysisGroup, groupIndex: number) => {
    const base = getPremiumPerActivity(group.activityType, group.activityTitle)
    const activityName = `${group.activityType} ${group.activityTitle}`.toLowerCase()
    const criterionKey = activityName.includes("лекц")
      ? "лекц"
      : activityName.includes("трениров")
        ? "трениров"
        : activityName.includes("rp-мероприятие")
          ? "rp-мероприятие"
          : null
    if (criterionKey && currentUploadTarget === "weekly") {
      const matchingRequirement = getRequirementsForCurrentReport()?.find((requirement) =>
        getActivityTypesFromRequirement(requirement).some((type) => type.toLowerCase().includes(criterionKey)),
      )
      if (!matchingRequirement) return { ...base, amount: 0 }

      const requiredCount = extractNumberFromRequirement(matchingRequirement)
      const matchesRequirement = (activityType: string) => {
        const normalized = activityType.toLowerCase()
        if (criterionKey === "лекц") {
          const isObjectLecture = normalized.includes("объект") && normalized.includes("железн")
          return normalized.includes("лекц") && (matchingRequirement.toLowerCase().includes("объект")
            ? isObjectLecture
            : !isObjectLecture)
        }
        return normalized.includes(criterionKey)
      }
      const completedBeforeGroup = reportData.workEntries.filter((entry) => matchesRequirement(entry.activityType)).length
        + (screenshotAnalysis?.groups.slice(0, groupIndex).filter((item) =>
          matchesRequirement(item.activityType) && isEvidenceCountValid(item.activityType, item.activityTitle, item.screenshots),
        ).length ?? 0)
      if (completedBeforeGroup < requiredCount) return { ...base, amount: 0 }
    }

    const isLimitedActivity = /лимит/.test(base.label)
    const alreadyDone = isLimitedActivity
      ? reportData.workEntries.filter((entry) => getPremiumPerActivity(entry.activityType, entry.title).label === base.label).length
        + (screenshotAnalysis?.groups.slice(0, groupIndex).filter((item) => getPremiumPerActivity(item.activityType, item.activityTitle).label === base.label).length ?? 0)
      : 0
    return getPremiumPerActivity(group.activityType, group.activityTitle, acceptedCountByGroup[group.id] ?? 0, alreadyDone)
  }

  const analysisCoversPending = Boolean(screenshotAnalysis
    && screenshotAnalysis.screenshots.length === pendingFiles.filter((file) => file.type.startsWith("image/")).length
    && (screenshotAnalysis.unprocessedFiles?.length ?? 0) === 0)
  const totalPendingPremium = screenshotAnalysis && analysisCoversPending
    ? screenshotAnalysis.groups.reduce(
      (total, group, index) => total + (isEvidenceCountValid(group.activityType, group.activityTitle, group.screenshots)
        ? getPremiumEstimateForGroup(group, index).amount
        : 0),
      0,
    )
    : 0

  return (
    <div className="space-y-6 opacity-95">
      <div className="flex items-center gap-3 pb-4 border-b" style={{ borderColor: getTieColor() + "40" }}>
        <div
          className="p-3 rounded-xl"
          style={{
            background: `linear-gradient(135deg, ${getTieColor()}20, ${getTieColor()}10)`,
          }}
        >
          <FileText className="w-6 h-6" style={{ color: getTieColor() }} />
        </div>
        <div>
          <h2 className="text-3xl font-bold" style={{ color: getTieColor() }}>
            Генератор отчётов
          </h2>
          <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
            Создание отчётов для различных подразделений РЖД
          </p>
        </div>
      </div>

  {currentUser && getUserRoles(currentUser as any).includes("Тех. Администратор") && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3">
          <Label htmlFor="report-preview-position">Временная должность для генерации</Label>
          <Select
            value={previewPosition}
            onValueChange={(value) => {
              previewPositionRef.current = value
              setPreviewPosition(value)
              setReportData((prev) => ({ ...prev, position: value }))
              setPTOReportData((prev) => ({ ...prev, position: value }))
              setCDUDReportData((prev) => ({ ...prev, position: value }))
              setWarningReportData((prev) => ({ ...prev, position: value }))
            }}
          >
            <SelectTrigger id="report-preview-position" className="mt-2 max-w-md">
              <SelectValue placeholder="Выберите должность для проверки" />
            </SelectTrigger>
            <SelectContent>
              {allPositions.map((position) => (
                <SelectItem key={position} value={position}>{position}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-2 text-xs text-amber-200/80">Только для проверки этого раздела; профиль в остальных разделах не меняется.</p>
        </div>
      )}

      <RequirementsDialog />

      <div className="flex gap-3 flex-wrap">
        {shouldShowReportType("weekly") && (
          <button
            onClick={() => setReportType("weekly")}
            className={`px-6 py-3 rounded-xl font-medium transition-all duration-200 border-2 ${reportType === "weekly"
                ? `border-[${getTieColor()}] text-white`
                : theme.mode === "dark"
                  ? "border-white/10 text-white/70 hover:border-white/20"
                  : "border-gray-200 text-gray-600 hover:border-gray-300"
              }`}
            style={
              reportType === "weekly"
                ? {
                  backgroundColor: getTieColor(),
                  borderColor: getTieColor(),
                }
                : {}
            }
          >
            Еженедельный отчёт
          </button>
        )}

        {shouldShowReportType("pto") && (
          <button
            onClick={() => setReportType("pto")}
            className={`px-6 py-3 rounded-xl font-medium transition-all duration-200 border-2 ${reportType === "pto"
                ? `border-[${getTieColor()}] text-white`
                : theme.mode === "dark"
                  ? "border-white/10 text-white/70 hover:border-white/20"
                  : "border-gray-200 text-gray-600 hover:border-gray-300"
              }`}
            style={
              reportType === "pto"
                ? {
                  backgroundColor: getTieColor(),
                  borderColor: getTieColor(),
                }
                : {}
            }
          >
            Отчёт ПТО
          </button>
        )}

        {shouldShowReportType("cdud") && (
          <button
            onClick={() => setReportType("cdud")}
            className={`px-6 py-3 rounded-xl font-medium transition-all duration-200 border-2 ${reportType === "cdud"
                ? `border-[${getTieColor()}] text-white`
                : theme.mode === "dark"
                  ? "border-white/10 text-white/70 hover:border-white/20"
                  : "border-gray-200 text-gray-600 hover:border-gray-300"
              }`}
            style={
              reportType === "cdud"
                ? {
                  backgroundColor: getTieColor(),
                  borderColor: getTieColor(),
                }
                : {}
            }
          >
            Отчёт ЦдУД
          </button>
        )}

        {shouldShowReportType("warning") && (
          <button
            onClick={() => setReportType("warning")}
            className={`px-6 py-3 rounded-xl font-medium transition-all duration-200 border-2 ${reportType === "warning"
                ? `border-[${getTieColor()}] text-white`
                : theme.mode === "dark"
                  ? "border-white/10 text-white/70 hover:border-white/20"
                  : "border-gray-200 text-gray-600 hover:border-gray-300"
              }`}
            style={
              reportType === "warning"
                ? {
                  backgroundColor: getTieColor(),
                  borderColor: getTieColor(),
                }
                : {}
            }
          >
            Снятие выговора
          </button>
        )}

        {shouldShowReportType("leader") && (
          <button
            onClick={() => setReportType("leader")}
            className={`px-6 py-3 rounded-xl font-medium transition-all duration-200 border-2 ${reportType === "leader"
                ? `border-[${getTieColor()}] text-white`
                : theme.mode === "dark"
                  ? "border-white/10 text-white/70 hover:border-white/20"
                  : "border-gray-200 text-gray-600 hover:border-gray-300"
              }`}
            style={
              reportType === "leader"
                ? {
                  backgroundColor: getTieColor(),
                  borderColor: getTieColor(),
                }
                : {}
            }
          >
            Лидерский отчёт
          </button>
        )}
      </div>

      {/* Weekly Report */}
      {reportType === "weekly" && (
        <div className="space-y-6">
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Еженедельный отчёт старшего состава</CardTitle>
                  <CardDescription>Укажите ваши данные для формирования отчёта</CardDescription>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShowRequirementsDialog(true)}
                  disabled={!getRequirementsForCurrentReport()}
                  className="border-2"
                  style={{
                    borderColor: getTieColor() + "50",
                    color: getTieColor(),
                  }}
                >
                  <Info className="w-4 h-4 mr-2" />
                  Требования
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Position selector removed as position is now auto-filled from user profile */}

              {/* Full name fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="fullName">ФИО (Именительный падеж) *</Label>
                  <Input
                    id="fullName"
                    placeholder="Иванов Иван Иванович"
                    value={reportData.fullName}
                    onChange={(e) => setReportData({ ...reportData, fullName: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fullNameGenitive">ФИО (Родительный падеж) *</Label>
                  <Input
                    id="fullNameGenitive"
                    placeholder="Иванова Ивана Ивановича"
                    value={reportData.fullNameGenitive}
                    onChange={(e) => setReportData({ ...reportData, fullNameGenitive: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="position">Должность</Label>
                <Input
                  id="position"
                  value={reportData.position}
                  readOnly
                  className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-300"} cursor-not-allowed`}
                />
                <p className="text-sm text-muted-foreground">Должность автоматически берётся из вашего профиля</p>
              </div>

              {/* Date range */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="dateFrom">Период с *</Label>
                  <Input
                    id="dateFrom"
                    type="date"
                    value={reportData.dateFrom}
                    onChange={(e) => setReportData({ ...reportData, dateFrom: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="dateTo">Период по *</Label>
                  <Input
                    id="dateTo"
                    type="date"
                    value={reportData.dateTo}
                    onChange={(e) => setReportData({ ...reportData, dateTo: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Online time */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="onlineHours">Часы онлайна *</Label>
                  <Input
                    id="onlineHours"
                    type="number"
                    placeholder="0"
                    value={reportData.onlineHours}
                    onChange={(e) => setReportData({ ...reportData, onlineHours: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="onlineMinutes">Минуты онлайна *</Label>
                  <Input
                    id="onlineMinutes"
                    type="number"
                    placeholder="0"
                    value={reportData.onlineMinutes}
                    onChange={(e) => setReportData({ ...reportData, onlineMinutes: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* File upload area */}
              <div
                className="flex flex-col items-center justify-center gap-4 p-8 rounded-lg border text-center"
                style={{
                  background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                  borderColor: getTieColor() + "30",
                }}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, "weekly")}
              >
                <div
                  className="p-4 rounded-full transition-colors duration-200"
                  style={{
                    backgroundColor: getTieColor() + (isDragging ? "30" : "15"),
                  }}
                >
                  <Upload className="w-8 h-8 transition-colors" style={{ color: getTieColor() }} />
                </div>

                <div className="space-y-2">
                  <p className="text-lg font-medium">
                    {isDragging ? "Отпустите файлы для загрузки" : "Перетащите скриншоты сюда"}
                  </p>
                  <p className="text-sm text-muted-foreground">или</p>
                  <Button
                    variant="outline"
                    onClick={() => document.getElementById("fileInputWeekly")?.click()}
                    className="border-2"
                    style={{
                      borderColor: getTieColor() + "50",
                      color: getTieColor(),
                    }}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    Выбрать файлы
                  </Button>
                  <input
                    id="fileInputWeekly"
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleFileSelect(e, "weekly")}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Поддерживаются: изображения (PNG, JPG, JPEG). Можно выбрать несколько файлов
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Work entries list */}
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <CardTitle>Проделанная работа ({weeklyWorkEntries.length})</CardTitle>
              <CardDescription>
                {weeklyWorkEntries.length > 0
                  ? "Загруженные записи о выполненной работе"
                  : "Здесь будут отображаться загруженные записи о работе"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {weeklyWorkEntries.length > 0 ? (
                <Accordion type="single" collapsible className="space-y-3">
                  {weeklyWorkEntries.map((entry, index) => (
                    <AccordionItem
                      key={entry.id}
                      value={entry.id}
                      className={`border-2 rounded-xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
                    >
                      <div className="flex items-center gap-2 px-4">
                        <AccordionTrigger className="min-w-0 flex-1 gap-4 py-3 hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:text-white [&>svg]:opacity-100">
                          <div className="flex min-w-0 items-center gap-3 text-left">
                            <div
                              className="p-2 rounded-lg"
                              style={{
                                backgroundColor: getTieColor() + "20",
                              }}
                            >
                              <FileIcon className="w-4 h-4" style={{ color: getTieColor() }} />
                            </div>
                            <div className="min-w-0">
                              <span
                                className={`font-semibold block ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}
                              >
                                {index + 1}. {entry.title}
                              </span>
                              <span className={`text-sm ${theme.mode === "dark" ? "text-white/60" : "text-gray-600"}`}>
                                {entry.activityType && `${entry.activityType} • `}
                                Дата проведения: {formatEntryPerformedDate(entry)} • {entry.filesCount} файл(ов)
                              </span>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Удалить запись «${entry.title}»`}
                          onClick={() => removeEntry(entry.id, "weekly")}
                          className="shrink-0 hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                      <AccordionContent className="px-4 pb-4">
                        <div className="space-y-3">
                          <div
                            className="p-3 rounded-lg border"
                            style={{
                              background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                              borderColor: getTieColor() + "30",
                            }}
                          >
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата загрузки:</span> {entry.uploadDate}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата проведения:</span> {formatEntryPerformedDate(entry)}
                            </p>
                            {entry.activityType && (
                              <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                                <span className="font-medium">Тип активности:</span> {entry.activityType}
                              </p>
                            )}
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Название:</span> {entry.title}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Файлов:</span> {entry.filesCount}
                            </p>

                            <div className="flex items-start gap-2">
                              <p
                                className={`text-sm font-medium ${theme.mode === "dark" ? "text-white/90" : "text-gray-700"}`}
                              >
                                Ссылка на папку:
                              </p>
                              <div className="flex flex-col gap-1">
                                {typeof entry.folderUrl === "string" ? (
                                  <a
                                    href={entry.folderUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                    style={{ color: getTieColor() }}
                                  >
                                    {entry.folderUrl}
                                  </a>
                                ) : (
                                  entry.folderUrl.map((url, idx) => (
                                    <a
                                      key={idx}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                      style={{ color: getTieColor() }}
                                    >
                                      {url}
                                    </a>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : (
                <div
                  className="p-8 rounded-lg border-2 border-dashed text-center"
                  style={{
                    borderColor: getTieColor() + "30",
                    background: `linear-gradient(135deg, ${getTieColor()}05, ${getTieColor()}02)`,
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Пока нет загруженных записей. Используйте форму выше для загрузки файлов.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {reportType === "pto" && (
        <div className="space-y-6">
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Отчёт ПТО для повышения</CardTitle>
                  <CardDescription>Заполните данные для отчёта Производственно-технического отдела</CardDescription>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShowRequirementsDialog(true)}
                  disabled={!getRequirementsForCurrentReport()}
                  className="border-2"
                  style={{
                    borderColor: getTieColor() + "50",
                    color: getTieColor(),
                  }}
                >
                  <Info className="w-4 h-4 mr-2" />
                  Требования
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Position selector removed as position is now auto-filled from user profile */}

              {/* Name fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="ptoFullName">ФИО (Именительный падеж) *</Label>
                  <Input
                    id="ptoFullName"
                    placeholder="Иванов Иван Иванович"
                    value={ptoReportData.fullName}
                    onChange={(e) => setPTOReportData({ ...ptoReportData, fullName: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ptoFullNameGenitive">ФИО (Родительный падеж) *</Label>
                  <Input
                    id="ptoFullNameGenitive"
                    placeholder="Иванова Ивана Ивановича"
                    value={ptoReportData.fullNameGenitive}
                    onChange={(e) => setPTOReportData({ ...ptoReportData, fullNameGenitive: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ptoPosition">Должность</Label>
                <Input
                  id="ptoPosition"
                  value={ptoReportData.position}
                  readOnly
                  className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-300"} cursor-not-allowed`}
                />
                <p className="text-sm text-muted-foreground">Должность автоматически берётся из вашего профиля</p>
              </div>

              {/* Date range */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="ptoDateFrom">Период с *</Label>
                  <Input
                    id="ptoDateFrom"
                    type="date"
                    value={ptoReportData.dateFrom}
                    onChange={(e) => setPTOReportData({ ...ptoReportData, dateFrom: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ptoDateTo">Период по *</Label>
                  <Input
                    id="ptoDateTo"
                    type="date"
                    value={ptoReportData.dateTo}
                    onChange={(e) => setPTOReportData({ ...ptoReportData, dateTo: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* File upload area */}
              <div
                className="flex flex-col items-center justify-center gap-4 p-8 rounded-lg border text-center"
                style={{
                  background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                  borderColor: getTieColor() + "30",
                }}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, "pto")}
              >
                <div
                  className="p-4 rounded-full transition-colors duration-200"
                  style={{
                    backgroundColor: getTieColor() + (isDragging ? "30" : "15"),
                  }}
                >
                  <Upload className="w-8 h-8 transition-colors" style={{ color: getTieColor() }} />
                </div>

                <div className="space-y-2">
                  <p className="text-lg font-medium">
                    {isDragging ? "Отпустите файлы для загрузки" : "Перетащите скриншоты сюда"}
                  </p>
                  <p className="text-sm text-muted-foreground">или</p>
                  <Button
                    variant="outline"
                    onClick={() => document.getElementById("fileInputPTO")?.click()}
                    className="border-2"
                    style={{
                      borderColor: getTieColor() + "50",
                      color: getTieColor(),
                    }}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    Выбрать файлы
                  </Button>
                  <input
                    id="fileInputPTO"
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleFileSelect(e, "pto")}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Поддерживаются: изображения (PNG, JPG, JPEG). Можно выбрать несколько файлов
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Work entries list for PTO */}
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <CardTitle>Выполненные требования ({ptoReportData.workEntries.length})</CardTitle>
              <CardDescription>
                {ptoReportData.workEntries.length > 0
                  ? "Загруженные доказательства выполнения требований"
                  : "Здесь будут отображаться загруженные доказательства"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {ptoReportData.workEntries.length > 0 ? (
                <Accordion type="single" collapsible className="space-y-3">
                  {ptoReportData.workEntries.map((entry, index) => (
                    <AccordionItem
                      key={entry.id}
                      value={entry.id}
                      className={`border-2 rounded-xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
                    >
                      <div className="flex items-center gap-2 px-4">
                        <AccordionTrigger className="min-w-0 flex-1 gap-4 py-3 hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:text-white [&>svg]:opacity-100">
                          <div className="flex min-w-0 items-center gap-3 text-left">
                            <div className="p-2 rounded-lg" style={{ backgroundColor: getTieColor() + "20" }}>
                              <FileIcon className="w-4 h-4" style={{ color: getTieColor() }} />
                            </div>
                            <div className="min-w-0">
                              <span className={`font-semibold block ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
                                {index + 1}. {entry.title}
                              </span>
                              <span className={`text-sm ${theme.mode === "dark" ? "text-white/60" : "text-gray-600"}`}>
                                Дата проведения: {formatEntryPerformedDate(entry)} • {entry.filesCount} файл(ов)
                              </span>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <Button type="button" variant="ghost" size="sm" aria-label={`Удалить запись «${entry.title}»`} onClick={() => removeEntry(entry.id, "pto")} className="shrink-0 hover:bg-destructive/10 hover:text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                      <AccordionContent className="px-4 pb-4">
                        <div className="space-y-3">
                          <div
                            className="p-3 rounded-lg border"
                            style={{
                              background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                              borderColor: getTieColor() + "30",
                            }}
                          >
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата загрузки:</span> {entry.uploadDate}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата проведения:</span> {formatEntryPerformedDate(entry)}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Требование:</span> {entry.title}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Файлов:</span> {entry.filesCount}
                            </p>

                            <div className="flex items-start gap-2">
                              <p
                                className={`text-sm font-medium ${theme.mode === "dark" ? "text-white/90" : "text-gray-700"}`}
                              >
                                Ссылка на папку:
                              </p>
                              <div className="flex flex-col gap-1">
                                {typeof entry.folderUrl === "string" ? (
                                  <a
                                    href={entry.folderUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                    style={{ color: getTieColor() }}
                                  >
                                    {entry.folderUrl}
                                  </a>
                                ) : (
                                  entry.folderUrl.map((url, idx) => (
                                    <a
                                      key={idx}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                      style={{ color: getTieColor() }}
                                    >
                                      {url}
                                    </a>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : (
                <div
                  className="p-8 rounded-lg border-2 border-dashed text-center"
                  style={{
                    borderColor: getTieColor() + "30",
                    background: `linear-gradient(135deg, ${getTieColor()}05, ${getTieColor()}02)`,
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Пока нет загруженных записей. Используйте форму выше для загрузки файлов.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {reportType === "cdud" && (
        <div className="space-y-6">
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Отчёт ЦдУД для повышения</CardTitle>
                  <CardDescription>
                    Заполните данные для отчёта Центральной дирекции Управления Движением
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShowRequirementsDialog(true)}
                  disabled={!getRequirementsForCurrentReport()}
                  className="border-2"
                  style={{
                    borderColor: getTieColor() + "50",
                    color: getTieColor(),
                  }}
                >
                  <Info className="w-4 h-4 mr-2" />
                  Требования
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Position selector removed as position is now auto-filled from user profile */}

              {/* Name fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="cdudFullName">ФИО (Именительный падеж) *</Label>
                  <Input
                    id="cdudFullName"
                    placeholder="Иванов Иван Иванович"
                    value={cdudReportData.fullName}
                    onChange={(e) => setCDUDReportData({ ...cdudReportData, fullName: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cdudFullNameGenitive">ФИО (Родительный падеж) *</Label>
                  <Input
                    id="cdudFullNameGenitive"
                    placeholder="Иванова Ивана Ивановича"
                    value={cdudReportData.fullNameGenitive}
                    onChange={(e) => setCDUDReportData({ ...cdudReportData, fullNameGenitive: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="cdudPosition">Должность</Label>
                <Input
                  id="cdudPosition"
                  value={cdudReportData.position}
                  readOnly
                  className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-300"} cursor-not-allowed`}
                />
                <p className="text-sm text-muted-foreground">Должность автоматически берётся из вашего профиля</p>
              </div>

              {/* Date range */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="cdudDateFrom">Период с *</Label>
                  <Input
                    id="cdudDateFrom"
                    type="date"
                    value={cdudReportData.dateFrom}
                    onChange={(e) => setCDUDReportData({ ...cdudReportData, dateFrom: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cdudDateTo">Период по *</Label>
                  <Input
                    id="cdudDateTo"
                    type="date"
                    value={cdudReportData.dateTo}
                    onChange={(e) => setCDUDReportData({ ...cdudReportData, dateTo: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* File upload area */}
              <div
                className="flex flex-col items-center justify-center gap-4 p-8 rounded-lg border text-center"
                style={{
                  background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                  borderColor: getTieColor() + "30",
                }}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, "cdud")}
              >
                <div
                  className="p-4 rounded-full transition-colors duration-200"
                  style={{
                    backgroundColor: getTieColor() + (isDragging ? "30" : "15"),
                  }}
                >
                  <Upload className="w-8 h-8 transition-colors" style={{ color: getTieColor() }} />
                </div>

                <div className="space-y-2">
                  <p className="text-lg font-medium">
                    {isDragging ? "Отпустите файлы для загрузки" : "Перетащите скриншоты сюда"}
                  </p>
                  <p className="text-sm text-muted-foreground">или</p>
                  <Button
                    variant="outline"
                    onClick={() => document.getElementById("fileInputCDUD")?.click()}
                    className="border-2"
                    style={{
                      borderColor: getTieColor() + "50",
                      color: getTieColor(),
                    }}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    Выбрать файлы
                  </Button>
                  <input
                    id="fileInputCDUD"
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleFileSelect(e, "cdud")}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Поддерживаются: изображения (PNG, JPG, JPEG). Можно выбрать несколько файлов
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Work entries list for CDUD */}
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <CardTitle>Выполненные требования ({cdudReportData.workEntries.length})</CardTitle>
              <CardDescription>
                {cdudReportData.workEntries.length > 0
                  ? "Загруженные доказательства выполнения требований"
                  : "Здесь будут отображаться загруженные доказательства"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {cdudReportData.workEntries.length > 0 ? (
                <Accordion type="single" collapsible className="space-y-3">
                  {cdudReportData.workEntries.map((entry, index) => (
                    <AccordionItem
                      key={entry.id}
                      value={entry.id}
                      className={`border-2 rounded-xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
                    >
                      <div className="flex items-center gap-2 px-4">
                        <AccordionTrigger className="min-w-0 flex-1 gap-4 py-3 hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:text-white [&>svg]:opacity-100">
                          <div className="flex min-w-0 items-center gap-3 text-left">
                            <div className="p-2 rounded-lg" style={{ backgroundColor: getTieColor() + "20" }}>
                              <FileIcon className="w-4 h-4" style={{ color: getTieColor() }} />
                            </div>
                            <div className="min-w-0">
                              <span className={`font-semibold block ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
                                {index + 1}. {entry.title}
                              </span>
                              <span className={`text-sm ${theme.mode === "dark" ? "text-white/60" : "text-gray-600"}`}>
                                Дата проведения: {formatEntryPerformedDate(entry)} • {entry.filesCount} файл(ов)
                              </span>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <Button type="button" variant="ghost" size="sm" aria-label={`Удалить запись «${entry.title}»`} onClick={() => removeEntry(entry.id, "cdud")} className="shrink-0 hover:bg-destructive/10 hover:text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                      <AccordionContent className="px-4 pb-4">
                        <div className="space-y-3">
                          <div
                            className="p-3 rounded-lg border"
                            style={{
                              background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                              borderColor: getTieColor() + "30",
                            }}
                          >
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата загрузки:</span> {entry.uploadDate}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата проведения:</span> {formatEntryPerformedDate(entry)}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Требование:</span> {entry.title}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Файлов:</span> {entry.filesCount}
                            </p>

                            <div className="flex items-start gap-2">
                              <p
                                className={`text-sm font-medium ${theme.mode === "dark" ? "text-white/90" : "text-gray-700"}`}
                              >
                                Ссылка на папку:
                              </p>
                              <div className="flex flex-col gap-1">
                                {typeof entry.folderUrl === "string" ? (
                                  <a
                                    href={entry.folderUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                    style={{ color: getTieColor() }}
                                  >
                                    {entry.folderUrl}
                                  </a>
                                ) : (
                                  entry.folderUrl.map((url, idx) => (
                                    <a
                                      key={idx}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                      style={{ color: getTieColor() }}
                                    >
                                      {url}
                                    </a>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : (
                <div
                  className="p-8 rounded-lg border-2 border-dashed text-center"
                  style={{
                    borderColor: getTieColor() + "30",
                    background: `linear-gradient(135deg, ${getTieColor()}05, ${getTieColor()}02)`,
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Пока нет загруженных записей. Используйте форму выше для загрузки файлов.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {reportType === "warning" && (
        <div className="space-y-6">
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Заявление на отработку выговора</CardTitle>
                  <CardDescription>
                    Заполните данные для заявления на отработку дисциплинарного взыскания
                  </CardDescription>
                </div>
                <Button
                  variant="outline"
                  onClick={() => setShowRequirementsDialog(true)}
                  disabled={!getRequirementsForCurrentReport()}
                  className="border-2"
                  style={{
                    borderColor: getTieColor() + "50",
                    color: getTieColor(),
                  }}
                >
                  <Info className="w-4 h-4 mr-2" />
                  Требования
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Position selector removed as position is now auto-filled from user profile */}

              {/* Name fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="warningFullName">ФИО (Именительный падеж) *</Label>
                  <Input
                    id="warningFullName"
                    placeholder="Иванов Иван Иванович"
                    value={warningReportData.fullName}
                    onChange={(e) => setWarningReportData({ ...warningReportData, fullName: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="warningFullNameGenitive">ФИО (Родительный падеж) *</Label>
                  <Input
                    id="warningFullNameGenitive"
                    placeholder="Иванова Ивана Ивановича"
                    value={warningReportData.fullNameGenitive}
                    onChange={(e) => setWarningReportData({ ...warningReportData, fullNameGenitive: e.target.value })}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="warningPosition">Должность</Label>
                <Input
                  id="warningPosition"
                  value={warningReportData.position}
                  readOnly
                  className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-gray-100 border-gray-300"} cursor-not-allowed`}
                />
                <p className="text-sm text-muted-foreground">Должность автоматически берётся из вашего профиля</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="warningSignature">Подпись *</Label>
                <Input
                  id="warningSignature"
                  placeholder="Иванов И. И."
                  value={warningReportData.signature || ""}
                  onChange={(e) => setWarningReportData((prev) => ({ ...prev, signature: e.target.value }))}
                  className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                />
                <p className="text-sm text-muted-foreground">Введите вашу подпись для заявления</p>
              </div>

              {/* File upload area */}
              <div
                className="flex flex-col items-center justify-center gap-4 p-8 rounded-lg border text-center"
                style={{
                  background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                  borderColor: getTieColor() + "30",
                }}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, "warning")}
              >
                <div
                  className="p-4 rounded-full transition-colors duration-200"
                  style={{
                    backgroundColor: getTieColor() + (isDragging ? "30" : "15"),
                  }}
                >
                  <Upload className="w-8 h-8 transition-colors" style={{ color: getTieColor() }} />
                </div>

                <div className="space-y-2">
                  <p className="text-lg font-medium">
                    {isDragging ? "Отпустите файлы для загрузки" : "Перетащите скриншоты сюда"}
                  </p>
                  <p className="text-sm text-muted-foreground">или</p>
                  <Button
                    variant="outline"
                    onClick={() => document.getElementById("fileInputWarning")?.click()}
                    className="border-2"
                    style={{
                      borderColor: getTieColor() + "50",
                      color: getTieColor(),
                    }}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    Выбрать файлы
                  </Button>
                  <input
                    id="fileInputWarning"
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleFileSelect(e, "warning")}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  Поддерживаются: изображения (PNG, JPG, JPEG). Можно выбрать несколько файлов
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Work entries list for warning */}
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <CardTitle>Доказательства нарушений ({warningReportData.workEntries.length})</CardTitle>
              <CardDescription>
                {warningReportData.workEntries.length > 0
                  ? "Загруженные доказательства нарушений"
                  : "Здесь будут отображаться загруженные доказательства"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {warningReportData.workEntries.length > 0 ? (
                <Accordion type="single" collapsible className="space-y-3">
                  {warningReportData.workEntries.map((entry, index) => (
                    <AccordionItem
                      key={entry.id}
                      value={entry.id}
                      className={`border-2 rounded-xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
                    >
                      <div className="flex items-center gap-2 px-4">
                        <AccordionTrigger className="min-w-0 flex-1 gap-4 py-3 hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:text-white [&>svg]:opacity-100">
                          <div className="flex min-w-0 items-center gap-3 text-left">
                            <div className="p-2 rounded-lg" style={{ backgroundColor: getTieColor() + "20" }}>
                              <FileIcon className="w-4 h-4" style={{ color: getTieColor() }} />
                            </div>
                            <div className="min-w-0">
                              <span className={`font-semibold block ${theme.mode === "dark" ? "text-white" : "text-gray-900"}`}>
                                {index + 1}. {entry.title}
                              </span>
                              <span className={`text-sm ${theme.mode === "dark" ? "text-white/60" : "text-gray-600"}`}>
                                Дата проведения: {formatEntryPerformedDate(entry)} • {entry.filesCount} файл(ов)
                              </span>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <Button type="button" variant="ghost" size="sm" aria-label={`Удалить запись «${entry.title}»`} onClick={() => removeEntry(entry.id, "warning")} className="shrink-0 hover:bg-destructive/10 hover:text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                      <AccordionContent className="px-4 pb-4">
                        <div className="space-y-3">
                          <div
                            className="p-3 rounded-lg border"
                            style={{
                              background: `linear-gradient(135deg, ${getTieColor()}10, ${getTieColor()}05)`,
                              borderColor: getTieColor() + "30",
                            }}
                          >
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата загрузки:</span> {entry.uploadDate}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Дата проведения:</span> {formatEntryPerformedDate(entry)}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Требование:</span> {entry.title}
                            </p>
                            <p className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"}`}>
                              <span className="font-medium">Файлов:</span> {entry.filesCount}
                            </p>

                            <div className="flex items-start gap-2">
                              <p
                                className={`text-sm font-medium ${theme.mode === "dark" ? "text-white/90" : "text-gray-700"}`}
                              >
                                Ссылка на папку:
                              </p>
                              <div className="flex flex-col gap-1">
                                {typeof entry.folderUrl === "string" ? (
                                  <a
                                    href={entry.folderUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                    style={{ color: getTieColor() }}
                                  >
                                    {entry.folderUrl}
                                  </a>
                                ) : (
                                  entry.folderUrl.map((url, idx) => (
                                    <a
                                      key={idx}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`text-sm ${theme.mode === "dark" ? "text-white/70" : "text-gray-600"} break-all underline hover:no-underline`}
                                      style={{ color: getTieColor() }}
                                    >
                                      {url}
                                    </a>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : (
                <div
                  className="p-8 rounded-lg border-2 border-dashed text-center"
                  style={{
                    borderColor: getTieColor() + "30",
                    background: `linear-gradient(135deg, ${getTieColor()}05, ${getTieColor()}02)`,
                  }}
                >
                  <p className="text-sm text-muted-foreground">
                    Пока нет загруженных записей. Используйте форму выше для загрузки файлов.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {reportType === "leader" && (
        <div className="space-y-6">
          <Card
            className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
          >
            <CardHeader>
              <CardTitle>Лидерский отчёт</CardTitle>
              <CardDescription>Комплексный отчёт лидера фракции с 12 разделами</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Period */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="leaderDateFrom">Период с *</Label>
                  <Input
                    id="leaderDateFrom"
                    type="date"
                    value={leaderReportData.dateFrom}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, dateFrom: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="leaderDateTo">Период по *</Label>
                  <Input
                    id="leaderDateTo"
                    type="date"
                    value={leaderReportData.dateTo}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, dateTo: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10 [color-scheme:dark]" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Section 2: Interviews */}
              <div className="space-y-3">
                <Label>2. Ссылки на собеседования</Label>
                {leaderReportData.interviewLinks.map((link, index) => (
                  <div key={index} className="flex gap-2">
                    <Input
                      placeholder="Ссылка на собеседование"
                      value={link}
                      onChange={(e) => {
                        const newLinks = [...leaderReportData.interviewLinks]
                        newLinks[index] = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, interviewLinks: newLinks }))
                      }}
                      className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                    />
                    {leaderReportData.interviewLinks.length > 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setLeaderReportData((prev) => ({
                            ...prev,
                            interviewLinks: prev.interviewLinks.filter((_, i) => i !== index),
                          }))
                        }}
                        className="hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button variant="outline" onClick={addInterviewLink} className="w-full bg-transparent">
                  Добавить ссылку
                </Button>
              </div>

              {/* Section 3: Staff statistics */}
              <div className="space-y-3">
                <Label>3. Статистика увольнений и приёма</Label>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    placeholder="Уволенных ПСЖ"
                    value={leaderReportData.firedPSJ}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, firedPSJ: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Уволенных с ОЧС"
                    value={leaderReportData.firedocs}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, firedocs: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Всего уволенных"
                    value={leaderReportData.totalFired}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, totalFired: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Всего принятых"
                    value={leaderReportData.totalHired}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, totalHired: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Section 4: Current staff count */}
              <div className="space-y-3">
                <Label>4. Количество сотрудников по рангам</Label>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    placeholder="Первые ранги"
                    value={leaderReportData.firstRanks}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, firstRanks: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Средний состав"
                    value={leaderReportData.middleStaff}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, middleStaff: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Старший состав"
                    value={leaderReportData.seniorStaff}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, seniorStaff: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Руководящий состав"
                    value={leaderReportData.managementStaff}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, managementStaff: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Всего сотрудников"
                    value={leaderReportData.totalStaff}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, totalStaff: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Section 5: Calls and senior hires */}
              <div className="space-y-3">
                <Label>5. Обзвоны и приём в старший состав</Label>
                <div className="grid grid-cols-2 gap-4">
                  <Input
                    placeholder="Количество обзвонов"
                    value={leaderReportData.callsCount}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, callsCount: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Принято в старший состав"
                    value={leaderReportData.seniorHired}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, seniorHired: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Section 6: Staff changes */}
              <div className="space-y-2">
                <Label htmlFor="staffChanges">6. Кадровые перестановки</Label>
                <Textarea
                  id="staffChanges"
                  placeholder="Никнеймы, отделы, повышения, понижения..."
                  value={leaderReportData.staffChanges}
                  onChange={(e) => setLeaderReportData((prev) => ({ ...prev, staffChanges: e.target.value }))}
                  rows={4}
                  className={theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}
                />
              </div>

              {/* Section 7: Warnings */}
              <div className="space-y-2">
                <Label htmlFor="warnings">7. Выданные выговоры</Label>
                <Textarea
                  id="warnings"
                  placeholder="Никнеймы, причины, количество..."
                  value={leaderReportData.warnings}
                  onChange={(e) => setLeaderReportData((prev) => ({ ...prev, warnings: e.target.value }))}
                  rows={4}
                  className={theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}
                />
              </div>

              {/* Section 8: Penalty fund */}
              <div className="space-y-3">
                <Label>8. Фонд неустоек</Label>
                <div className="grid grid-cols-3 gap-4">
                  <Input
                    placeholder="Получено"
                    value={leaderReportData.penaltyReceived}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, penaltyReceived: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Выплачено"
                    value={leaderReportData.penaltyPaid}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, penaltyPaid: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                  <Input
                    placeholder="Остаток"
                    value={leaderReportData.penaltyBalance}
                    onChange={(e) => setLeaderReportData((prev) => ({ ...prev, penaltyBalance: e.target.value }))}
                    className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                  />
                </div>
              </div>

              {/* Section 9: Global Weekly Reports from All Users */}
              <Card
                className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
              >
                <CardHeader>
                  <CardTitle>9. Глобальная активность за период ({globalEntriesForLeaderReport.length})</CardTitle>
                  <CardDescription>
                    {hasReportPeriod
                      ? `Показаны загрузки и скриншоты за ${formatDate(reportPeriod.start)} — ${formatDate(reportPeriod.end)}`
                      : "Укажите период отчёта, чтобы отфильтровать загрузки и даты скриншотов."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {globalEntriesExcludedForDates.length > 0 && (
                    <div role="status" className="flex flex-col gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm">
                      <p className="font-medium text-destructive">
                        Не включено в итоговую активность — перепроверьте даты скриншотов ({globalEntriesExcludedForDates.length})
                      </p>
                      {globalEntriesExcludedForDates.map((entry) => {
                        const reviewFlags = getEntryReviewFlags(entry, reportPeriod.start, reportPeriod.end)
                        const folderUrls = getSafeFolderUrls(entry.folderUrl)
                        return (
                          <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p>{entry.userNickname} — {entry.title}</p>
                              <p className="text-xs text-muted-foreground">{reviewFlags.join("; ")}</p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {folderUrls.map((url, folderIndex) => (
                                <Button
                                  key={`${entry.id}-review-${folderIndex}`}
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                                >
                                  <ExternalLink data-icon="inline-start" />
                                  {folderUrls.length > 1 ? `Папка ${folderIndex + 1}` : "Проверить скриншоты"}
                                </Button>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {globalEntriesForLeaderReport.length > 0 ? (
                    <Accordion type="single" collapsible className="flex flex-col gap-3">
                      {globalEntriesForLeaderReport.map((entry) => {
                        const reviewFlags = getEntryReviewFlags(entry, reportPeriod.start, reportPeriod.end)
                        const screenshotDates = entry.screenshotDates?.map(parseReportDate).filter(Boolean).join(", ") || "не подтверждены"
                        const folderUrls = getSafeFolderUrls(entry.folderUrl)
                        return (
                          <AccordionItem
                            key={entry.id}
                            value={entry.id}
                            className={`border-2 rounded-xl overflow-hidden ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
                          >
                            <AccordionTrigger className="px-4 py-3 gap-4 hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0 [&>svg]:text-white [&>svg]:opacity-100">
                              <div className="flex w-full items-center justify-between gap-3 pr-4">
                                <div className="flex items-center gap-3">
                                  <div className="rounded-lg p-2" style={{ backgroundColor: getTieColor() + "20" }}>
                                    <FileIcon className="size-4" style={{ color: getTieColor() }} />
                                  </div>
                                  <div className="text-left">
                                    <div className="font-medium">{entry.activityType} — {entry.title}</div>
                                    <div className="text-sm text-muted-foreground">
                                      {entry.userNickname} · проведение {formatEntryPerformedDate(entry)} · {entry.filesCount} скриншота
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </AccordionTrigger>
                            <AccordionContent className="px-4 pb-4">
                              <div className="flex flex-col gap-3 pt-2">
                                <div className="flex flex-wrap gap-x-2 text-sm">
                                  <span className="text-muted-foreground">Должность:</span>
                                  <span>{entry.userPosition}</span>
                                </div>
                                <div className="flex flex-wrap gap-x-2 text-sm">
                                  <span className="text-muted-foreground">Дата загрузки:</span>
                                  <span>{entry.uploadDate}</span>
                                </div>
                                <div className="flex flex-wrap gap-x-2 text-sm">
                                  <span className="text-muted-foreground">Дата проведения:</span>
                                  <span>{formatEntryPerformedDate(entry)}</span>
                                </div>
                                <div className="flex flex-wrap gap-x-2 text-sm">
                                  <span className="text-muted-foreground">Даты на скриншотах:</span>
                                  <span>{screenshotDates}</span>
                                </div>
                                {reviewFlags.length > 0 && (
                                  <div role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                                    <span className="font-medium">Перепроверить:</span> {reviewFlags.join("; ")}
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-2">
                                  {folderUrls.map((url, folderIndex) => (
                                    <Button
                                      key={`${entry.id}-folder-${folderIndex}`}
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                                    >
                                      <ExternalLink data-icon="inline-start" />
                                      {folderUrls.length > 1 ? `Открыть папку ${folderIndex + 1}` : "Открыть папку с материалами"}
                                    </Button>
                                  ))}
                                  {folderUrls.length === 0 && <p className="text-sm text-muted-foreground">Ссылка на папку недоступна.</p>}
                                </div>
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        )
                      })}
                    </Accordion>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
                      <FileIcon className="size-12 opacity-50" />
                      <p>Нет загрузок, где дата загрузки и даты всех скриншотов входят в выбранный период.</p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Section 10: Branch events */}
              <div className="space-y-3">
                <Label>10. Мероприятия от филиалов</Label>
                {leaderReportData.branchEvents.map((event, index) => (
                  <div key={index} className="flex gap-2">
                    <Input
                      placeholder="Название"
                      value={event.name}
                      onChange={(e) => {
                        const newEvents = [...leaderReportData.branchEvents]
                        newEvents[index].name = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, branchEvents: newEvents }))
                      }}
                      className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                    />
                    <Input
                      placeholder="Ссылка"
                      value={event.link}
                      onChange={(e) => {
                        const newEvents = [...leaderReportData.branchEvents]
                        newEvents[index].link = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, branchEvents: newEvents }))
                      }}
                      className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                    />
                    {leaderReportData.branchEvents.length > 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setLeaderReportData((prev) => ({
                            ...prev,
                            branchEvents: prev.branchEvents.filter((_, i) => i !== index),
                          }))
                        }}
                        className="hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button variant="outline" onClick={addBranchEvent} className="w-full bg-transparent">
                  Добавить мероприятие
                </Button>
              </div>

              {/* Section 11: Inter-faction events */}
              <div className="space-y-3">
                <Label>11. Межфракционные мероприятия (с участием лидера)</Label>
                {leaderReportData.interFactionEvents.map((event, index) => (
                  <div key={index} className="flex gap-2">
                    <Input
                      placeholder="Название"
                      value={event.name}
                      onChange={(e) => {
                        const newEvents = [...leaderReportData.interFactionEvents]
                        newEvents[index].name = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, interFactionEvents: newEvents }))
                      }}
                      className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                    />
                    <Input
                      placeholder="Ссылка"
                      value={event.link}
                      onChange={(e) => {
                        const newEvents = [...leaderReportData.interFactionEvents]
                        newEvents[index].link = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, interFactionEvents: newEvents }))
                      }}
                      className={`h-12 ${theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}`}
                    />
                    {leaderReportData.interFactionEvents.length > 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setLeaderReportData((prev) => ({
                            ...prev,
                            interFactionEvents: prev.interFactionEvents.filter((_, i) => i !== index),
                          }))
                        }}
                        className="hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button variant="outline" onClick={addInterFactionEvent} className="w-full bg-transparent">
                  Добавить мероприятие
                </Button>
              </div>

              {/* Section 12: Staff evaluations with auto-populated users */}
              <div className="space-y-3">
                <Label>12. Оценка работы старшего состава и заместителей</Label>
                {leaderReportData.staffEvaluations.map((staff, index) => (
                  <div
                    key={index}
                    className="space-y-2 p-4 rounded-lg border"
                    style={{ borderColor: getTieColor() + "30" }}
                  >
                    <div className="flex items-center gap-2">
                      <div
                        className="px-3 py-1 rounded-md text-sm font-medium"
                        style={{
                          backgroundColor: getTieColor() + "20",
                          color: getTieColor(),
                        }}
                      >
                        {staff.nickname}
                      </div>
                      <div className="text-sm text-muted-foreground">({staff.role})</div>
                    </div>
                    <Textarea
                      placeholder="Характеристика работы сотрудника (оценка/10, комментарий)"
                      value={staff.evaluation}
                      onChange={(e) => {
                        const newEvals = [...leaderReportData.staffEvaluations]
                        newEvals[index].evaluation = e.target.value
                        setLeaderReportData((prev) => ({ ...prev, staffEvaluations: newEvals }))
                      }}
                      rows={3}
                      className={theme.mode === "dark" ? "bg-white/5 border-white/10" : "bg-white border-gray-300"}
                    />
                  </div>
                ))}
                {leaderReportData.staffEvaluations.length === 0 && (
                  <div
                    className="p-6 rounded-lg border text-center text-sm text-muted-foreground"
                    style={{ borderColor: getTieColor() + "20" }}
                  >
                    Нет сотрудников с ролью "Заместитель" или "Старший Состав" в разделе управления
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Generate Report Button */}
      <Card
        className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
      >
        <CardContent className="pt-6">
          <Button
            onClick={handleGenerateReport}
            className="w-full h-14 text-lg font-semibold"
            style={{
              backgroundColor: getTieColor(),
              color: "white",
            }}
          >
            <FileText className="w-5 h-5 mr-2" />
            Сформировать отчёт
          </Button>
        </CardContent>
      </Card>

      {/* Generated Report Display */}
      {generatedReportText && (
        <Card
          className={`border-2 rounded-2xl ${theme.mode === "dark" ? "bg-[#0f1419]/50 border-white/10" : "bg-white border-gray-200"}`}
        >
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Сформированный отчёт</CardTitle>
              <Button
                onClick={copyReportToClipboard}
                variant="outline"
                className="border-2 bg-transparent"
                style={{
                  borderColor: getTieColor() + "50",
                  color: getTieColor(),
                }}
              >
                {isCopied ? (
                  <>
                    <Check className="w-4 h-4 mr-2" />
                    Скопировано
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 mr-2" />
                    Копировать
                  </>
                )}
              </Button>
            </div>
            <CardDescription>Нажмите кнопку выше, чтобы скопировать отчёт в буфер обмена</CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className={`p-6 rounded-xl border-2 font-mono text-sm whitespace-pre-wrap ${theme.mode === "dark" ? "bg-[#0f1419]/80 border-white/10" : "bg-gray-50 border-gray-200"}`}
            >
              {generatedReportText}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Upload Dialog */}
      <Dialog open={showTitleDialog} onOpenChange={setShowTitleDialog}>
        <DialogContent
          className={`w-[min(94vw,56rem)] max-h-[min(88dvh,52rem)] overflow-y-auto overscroll-contain ${theme.mode === "dark" ? "bg-[#0f1419] border-white/10" : "bg-white border-gray-200"}`}
        >
          <DialogHeader>
            <DialogTitle className={theme.mode === "dark" ? "text-white" : "text-gray-900"}>
              Информация о работе
            </DialogTitle>
            <DialogDescription className={theme.mode === "dark" ? "text-white/70" : "text-gray-600"}>
              {currentUploadTarget === "weekly" && screenshotAnalysis
                ? "Проверьте и загрузите каждую лекцию прямо в её карточке."
                : currentUploadTarget === "pto" || currentUploadTarget === "cdud"
                  ? "Выберите требование, которое вы выполнили"
                  : "Укажите тип и название выполненной работы"}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col rounded-xl border border-dashed border-white/15 bg-black/10 p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Предпросмотр скриншотов</p>
                  <p className="text-xs text-muted-foreground">Выбрано: {pendingFiles.length}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => document.getElementById("previewFileInput")?.click()}>
                    <Upload data-icon="inline-start" /> Добавить
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => analyzeScreenshots()}
                    disabled={isAnalyzingScreenshots || isUploading || isUploadingAnalyzedGroups || pendingFiles.every((file) => !file.type.startsWith("image/"))}
                  >
                    {isAnalyzingScreenshots ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Sparkles data-icon="inline-start" />}
                    <span aria-live="polite">
                      {isAnalyzingScreenshots
                        ? analysisProgress
                          ? `Проверяю пакет ${analysisProgress.completed}/${analysisProgress.total}…`
                          : "Подготавливаю снимки…"
                        : "Проверить скриншоты"}
                    </span>
                  </Button>
                </div>
                <input
                  id="previewFileInput"
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      const addedFiles = Array.from(e.target.files)
                      setPendingFiles((current) => [...current, ...addedFiles])
                      setScreenshotAnalysis((current) => current
                        ? {
                            ...current,
                            unprocessedFiles: [
                              ...(current.unprocessedFiles ?? []),
                              ...addedFiles.filter((file) => file.type.startsWith("image/")),
                            ],
                          }
                        : current)
                    }
                    e.target.value = ""
                  }}
                />
              </div>
              <div className="grid max-h-[min(42dvh,24rem)] grid-cols-2 content-start gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-3">
                {previewUrls.map((url, index) => {
                  const isFileUploading = uploadingFileIndexes.has(index)
                  return (
                    <div key={`${url}-${index}`} className={`group relative aspect-video overflow-hidden rounded-lg border border-white/10 bg-black/20 ${isFileUploading ? "animate-pulse" : ""}`}>
                      {pendingFiles[index]?.type.startsWith("image/") ? (
                        <img src={url} alt={`Предпросмотр скриншота ${index + 1}`} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-muted-foreground">PDF</div>
                      )}
                      {isFileUploading && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                          <Upload className="h-5 w-5 animate-bounce text-white" aria-label="Загрузка" />
                        </div>
                      )}
                      <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white">{index + 1}</span>
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        aria-label={`Удалить скриншот ${index + 1}`}
                        className="absolute right-1 top-1 h-7 w-7 opacity-0 transition-opacity group-hover:opacity-100"
                        onClick={() => {
                              setPendingFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))
                        }}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>
            {screenshotAnalysis && (
              <section aria-label="Результаты проверки скриншотов" className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
                <div>
                  <p className="text-sm font-semibold">AI-проверка и сортировка</p>
                  <p className="text-xs text-muted-foreground">Неделя по Москве: {screenshotAnalysis.week.start} — {screenshotAnalysis.week.end}.</p>
                  {totalPendingPremium > 0 && (
                    <p className="mt-1 text-sm font-medium">Предварительная премия за эти активности: {totalPendingPremium.toLocaleString("ru-RU")} ₽</p>
                  )}
                </div>
                {screenshotAnalysis.unprocessedFiles && screenshotAnalysis.unprocessedFiles.length > 0 && (
                  <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">
                        Не обработано скриншотов: {screenshotAnalysis.unprocessedFiles.length}. Можно повторить только эти файлы или исключить ненужные.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void analyzeScreenshots(screenshotAnalysis.unprocessedFiles, true)}
                        disabled={isAnalyzingScreenshots || isUploading || isUploadingAnalyzedGroups}
                      >
                        {isAnalyzingScreenshots ? "Проверяю…" : "Повторить для неразобранных"}
                      </Button>
                    </div>
                    <ul className="flex flex-col gap-2">
                      {screenshotAnalysis.unprocessedFiles.map((file) => (
                        <li key={`${file.name}-${file.lastModified}`} className="flex items-center justify-between gap-3 rounded-md bg-background/70 px-3 py-2 text-xs">
                          <span className="truncate">{file.name}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Исключить ${file.name}`}
                            onClick={() => {
                              setScreenshotAnalysis((current) => current ? {
                                ...current,
                                unprocessedFiles: (current.unprocessedFiles ?? []).filter((item) => item !== file),
                              } : null)
                              setPendingFiles((current) => current.filter((item) => item !== file))
                            }}
                          >
                            <X />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {screenshotAnalysis.failedBatches && screenshotAnalysis.failedBatches.length > 0 && (
                  <p className="text-xs text-muted-foreground">Неудачные запросы повторены автоматически: {screenshotAnalysis.failedBatches.join("; ")}</p>
                )}
                <div className="space-y-2">
                  {screenshotAnalysis.groups.map((group, groupIndex) => {
                    const evidenceScreenshots = getEvidenceUploadScreenshots(group.activityType, group.activityTitle, group.screenshots)
                    const reviewFlags = getScreenshotReviewFlags(evidenceScreenshots, group.expectedShots, screenshotAnalysis.week)
                    const evidenceRule = getEvidenceRule(group.activityType, group.activityTitle, group.screenshots)
                    const isCountIncomplete = Boolean(evidenceRule && evidenceScreenshots.length < evidenceRule.min)
                    const isGroupIncomplete = !isEvidenceCountValid(group.activityType, group.activityTitle, group.screenshots)
                    const premiumEstimate = getPremiumEstimateForGroup(group, groupIndex)
                    return (
                      <article key={group.id} className="rounded-lg border bg-background/70 p-3">
                        <div className="flex flex-col gap-3">
                          <div>
                            <p className="break-words text-sm font-medium">
                              {groupIndex + 1}. {group.activityType} — {group.activityTitle || "Название не распознано — впишите вручную"}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Загружено кадров: {group.screenshots.length}{evidenceRule ? ` · ${evidenceScreenshots.length < group.screenshots.length ? `для отчёта: ${evidenceRule.label}` : `нужно ${evidenceRule.label}`}` : ""}
                            </p>
                            {isGroupIncomplete && (
                              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                                {isCountIncomplete
                                  ? "Не хватает кадров. Добавьте продолжение к этой активности и повторите проверку — группа будет собрана вместе."
                                  : !analysisCoversPending
                                    ? "Есть новые или неразобранные скриншоты. Повторите проверку, чтобы присоединить их к этой активности перед загрузкой."
                                    : "Проверьте время на кадрах: для дежурства между каждым скриншотом должно быть не менее 10 минут."}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => void uploadScreenshotGroup(group)}
                              disabled={isUploading || isUploadingAnalyzedGroups || Boolean(uploadingScreenshotGroupId) || !group.activityType || !group.activityTitle.trim() || isGroupIncomplete}
                              className="flex-1 text-white sm:flex-none"
                              style={{ backgroundColor: getTieColor() }}
                            >
                              {uploadingScreenshotGroupId === group.id
                                ? <><LoaderCircle data-icon="inline-start" className="animate-spin" />Загружаю…</>
                                : "Загрузить эту активность"}
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`Исключить группу ${group.activityTitle}`}
                              disabled={isUploading || isUploadingAnalyzedGroups || Boolean(uploadingScreenshotGroupId)}
                              onClick={() => {
                                setScreenshotAnalysis((current) => current ? {
                                  ...current,
                                  groups: current.groups.filter((item) => item.id !== group.id),
                                  screenshots: current.screenshots.filter((item) => item.groupId !== group.id),
                                } : null)
                                setPendingFiles((current) => current.filter(
                                  (file) => !group.screenshots.some((item) => item.file === file),
                                ))
                              }}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        </div>
                        <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                          <div className="min-w-0 space-y-2">
                            <Label htmlFor={`activity-type-${group.id}`}>Тип активности</Label>
                            <Select value={group.activityType} onValueChange={(value) => updateScreenshotGroup(group.id, { activityType: value })}>
                              <SelectTrigger id={`activity-type-${group.id}`} className="w-full min-w-0 overflow-hidden">
                                <SelectValue className="min-w-0 flex-1 truncate" placeholder="Выберите тип активности" />
                              </SelectTrigger>
                              <SelectContent className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]">
                                {ACTIVITY_TYPES.map((type) => <SelectItem key={type} value={type}><span className="block max-w-full whitespace-normal break-words">{type}</span></SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="min-w-0 space-y-2">
                            <Label htmlFor={`activity-title-${group.id}`}>Название работы *</Label>
                            <Textarea
                              id={`activity-title-${group.id}`}
                              rows={2}
                              className="min-h-20 resize-y"
                              value={group.activityTitle}
                              onChange={(event) => updateScreenshotGroup(group.id, { activityTitle: event.target.value })}
                              placeholder="Введите название работы, например: Межфракционное мероприятие ОКБ-М и РЖД"
                            />
                            <p className="text-xs text-muted-foreground">Проверьте название, распознанное ИИ. Если оно не указано на скриншоте, впишите его вручную.</p>
                            {group.activityType.toLowerCase().includes("открытое собеседование") && (
                              <div className="flex flex-col gap-1">
                                <Label htmlFor={`accepted-count-${group.id}`}>Сколько сотрудников принято (+10 000 ₽ за каждого)</Label>
                                <Input
                                  id={`accepted-count-${group.id}`}
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={acceptedCountByGroup[group.id] ?? 0}
                                  onChange={(event) => setAcceptedCountByGroup((current) => ({ ...current, [group.id]: Math.max(0, Number.parseInt(event.target.value, 10) || 0) }))}
                                />
                              </div>
                            )}
                            {premiumEstimate.amount > 0 && (
                              <p className="text-sm font-medium">{isGroupIncomplete ? "Потенциальная премия" : "Премия"}: {premiumEstimate.amount.toLocaleString("ru-RU")} ₽ · {premiumEstimate.label}</p>
                            )}
                          </div>
                        </div>
                        {reviewFlags.length > 0 && (
                          <div
                            role="note"
                            aria-label="Замечания к скриншотам"
                            className={`mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm ${theme.mode === "dark" ? "text-amber-200" : "text-amber-950"}`}
                          >
                            <p className="font-semibold">Проверьте перед загрузкой</p>
                            <ul className="mt-1 flex flex-col gap-1">
                              {reviewFlags.map((flag) => <li key={flag}>{flag}</li>)}
                            </ul>
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
                {currentUploadTarget === "weekly" && screenshotAnalysis.groups.length > 0 && (
                  <Button
                    type="button"
                    onClick={uploadAllScreenshotGroups}
                    disabled={isUploading || isUploadingAnalyzedGroups || Boolean(uploadingScreenshotGroupId) || isAnalyzingScreenshots || screenshotAnalysis.screenshots.length !== pendingFiles.filter((file) => file.type.startsWith("image/")).length || (screenshotAnalysis.unprocessedFiles?.length ?? 0) > 0 || screenshotAnalysis.groups.some((group) => !isEvidenceCountValid(group.activityType, group.activityTitle, group.screenshots))}
                    className="w-full text-white"
                    style={{ backgroundColor: getTieColor() }}
                  >
                    {isUploadingAnalyzedGroups ? "Загружаю группы…" : `Разложить и загрузить все группы (${screenshotAnalysis.groups.length})`}
                  </Button>
                )}
                <p className="text-xs text-muted-foreground">Выбирайте или исключайте каждую активность прямо в её карточке. Неполные группы и дежурства с интервалом менее 10 минут загрузить нельзя.</p>
              </section>
            )}
            {currentUploadTarget === "weekly" && pendingFiles.some((file) => file.type.startsWith("image/")) && !screenshotAnalysis ? (
              <div className="space-y-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3" role="status">
                <p className="text-sm font-medium">Сначала завершите проверку скриншотов</p>
                <p className="text-xs text-muted-foreground">Заголовок и тип активности нельзя вводить вручную для изображений до успешной AI-проверки.</p>
                <Button type="button" variant="outline" onClick={() => void analyzeScreenshots(pendingFiles)} disabled={isAnalyzingScreenshots}>
                  Повторить проверку
                </Button>
              </div>
            ) : currentUploadTarget === "weekly" && screenshotAnalysis
              ? null
              : currentUploadTarget === "pto" || currentUploadTarget === "cdud" ? (
              <div className="space-y-2">
                <Label className={theme.mode === "dark" ? "text-white" : "text-gray-900"}>
                  Выполненное требование *
                </Label>
                <Select
                  value={entryTitle}
                  onValueChange={(value) => {
                    setEntryTitle(value)
                    // Automatically set the activity type based on the requirement
                    const mappedActivityType = getActivityTypeFromRequirement(value)
                    setActivityType(mappedActivityType)
                  }}
                >
                  <SelectTrigger
                    className={
                      theme.mode === "dark" ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300"
                    }
                  >
                      <SelectValue className="block max-w-full truncate text-left" placeholder="Выберите требование" />
                  </SelectTrigger>
                  <SelectContent
                    className={theme.mode === "dark" ? "bg-[#0f1419] border-white/10" : "bg-white border-gray-200"}
                  >
                    {(() => {
                      const requirements = getRequirementsForReportType(currentUploadTarget === "pto" ? "pto" : "cdud", previewPosition || currentUser?.position || "")
                      return requirements
                        ? requirements.map((req, index) => (
                          <SelectItem
                            key={index}
                            value={req}
                            className={
                              theme.mode === "dark"
                                ? "text-white hover:bg-white/5 focus:bg-white/10"
                                : "text-gray-900 hover:bg-gray-100"
                            }
                          >
                            <span className="block max-w-[min(72vw,28rem)] truncate">{req}</span>
                          </SelectItem>
                        ))
                        : null
                    })()}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <>
                <div className="min-w-0 space-y-2">
                  <Label className={theme.mode === "dark" ? "text-white" : "text-gray-900"}>Тип активности *</Label>
                  <Select value={activityType} onValueChange={setActivityType}>
                    <SelectTrigger
                      className={`w-full min-w-0 overflow-hidden ${theme.mode === "dark" ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-300"}`}
                    >
                      <SelectValue className="min-w-0 flex-1 truncate" placeholder="Выберите тип активности" />
                    </SelectTrigger>
                    <SelectContent
                      className={`max-w-[calc(100vw-2rem)] ${theme.mode === "dark" ? "bg-[#0f1419] border-white/10" : "bg-white border-gray-200"}`}
                    >
                      {ACTIVITY_TYPES.map((type) => (
                        <SelectItem
                          key={type}
                          value={type}
                          className={
                            theme.mode === "dark"
                              ? "text-white hover:bg-white/5 focus:bg-white/10"
                              : "text-gray-900 hover:bg-gray-100"
                          }
                        >
                          <span className="block max-w-[min(72vw,28rem)] whitespace-normal break-words">{type}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="activity-title-input" className={theme.mode === "dark" ? "text-white" : "text-gray-900"}>Название работы *</Label>
                  <Textarea
                    id="activity-title-input"
                    rows={2}
                    className={`min-h-20 resize-y ${theme.mode === "dark" ? "bg-white/5 border-white/10 text-white placeholder:text-white/40" : "bg-white border-gray-300"}`}
                    value={entryTitle}
                    onChange={(e) => setEntryTitle(e.target.value)}
                    placeholder="Введите название работы, например: Межфракционное мероприятие ОКБ-М и РЖД"
                  />
                  <p className="text-xs text-muted-foreground">Укажите понятное название выполненной работы.</p>
                </div>
              </>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowTitleDialog(false)
                setPendingFiles([])
                setScreenshotAnalysis(null)
                setEntryTitle("")
                setActivityType("")
                setCustomActivityType("")
              }}
              className={
                theme.mode === "dark"
                  ? "border-white/10 text-white hover:bg-white/5"
                  : "border-gray-300 hover:bg-gray-100"
              }
            >
              Отмена
            </Button>
            {!(currentUploadTarget === "weekly" && screenshotAnalysis) && (
              <Button
                onClick={handleConfirmUpload}
                disabled={isUploading || isAnalyzingScreenshots || isUploadingAnalyzedGroups || !entryTitle}
                className="text-white"
                style={{ backgroundColor: getTieColor() }}
              >
                {isUploading ? "Загрузка..." : currentUploadTarget === "weekly" ? "Загрузить выбранное" : "Загрузить"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
