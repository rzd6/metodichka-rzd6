"use client"

import { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Plus, Trash2, UserX, Database, CalendarClock, Pencil, Check, X, Upload, Square, CheckSquare } from "lucide-react"
import { useTheme } from "@/contexts/theme-context"
import { getThemeColor } from "@/lib/theme-utils"
import type { UserRole } from "@/data/users"
import { canClaimShift, canDeleteOwnShift, canDeleteAnyShift, canManageTrainDB } from "@/data/users"
import { useToast } from "@/hooks/use-toast"

interface TrainRecord {
  id: string
  train_number: number
  direction: string
  class: string
  depart_depot: string | null
  depart_start: string | null
  arrive_middle: string | null
  depart_middle: string | null
  arrive_end: string | null
  arrive_depot: string | null
  platform_start: number
  platform_middle: number
  platform_end: number
  created_at: string
}

interface TrainShift {
  id: string
  train_id: string
  train_number: number
  claimed_by_nickname: string
  claimed_by_role: string
  shift_date: string
  delay_minutes?: number
  created_at: string
  direction?: string
  class?: string
  depart_start?: string | null
  arrive_middle?: string | null
  depart_middle?: string | null
  arrive_end?: string | null
  platform_start?: number
  platform_middle?: number
  platform_end?: number
}

interface TrainScheduleSectionProps {
  userRole: UserRole
  userNickname?: string
  secondaryRole?: "Тех. Администратор" | "РЖД"
}

const ALL_CLASSES = ["Пассажирский", "Скоростной", "Туристический", "Пригородный"] as const
const CLASS_ABBR: Record<string, string> = {
  Пассажирский: "ПАСС",
  Скоростной: "СКОР",
  Туристический: "ТУР",
  Пригородный: "ПРИГ",
}

const DIRECTIONS = [
  { value: "mirny-privolzhsk", label: "Мирный — Приволжск", short: "1/3" },
  { value: "privolzhsk-mirny", label: "Приволжск — Мирный", short: "2/4" },
] as const

const DIRECTION_TABS = [
  { id: "mirny-privolzhsk", label: "Мирный — Приволжск" },
  { id: "privolzhsk-mirny", label: "Приволжск — Мирный" },
] as const

type DirectionTab = "mirny-privolzhsk" | "privolzhsk-mirny"

const VALID_DEPARTURE_MINUTES = [0, 15, 30, 45]

function addMinutes(time: string | null | undefined, mins: number): string {
  if (!time) return "—"
  const [h, m] = time.split(":").map(Number)
  const total = h * 60 + m + mins
  const hh = Math.floor(((total % 1440) + 1440) % 1440 / 60).toString().padStart(2, "0")
  const mm = (((total % 1440) + 1440) % 1440 % 60).toString().padStart(2, "0")
  return `${hh}:${mm}`
}

function timeToMinutes(t: string | null | undefined): number {
  if (!t) return 9999
  const [h, m] = t.split(":").map(Number)
  return (isNaN(h) || isNaN(m)) ? 9999 : h * 60 + m
}

function getMoscowTime(): string {
  return new Date().toLocaleTimeString("ru-RU", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function getMoscowDateISO(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" })
}


async function apiFetch(path: string, options?: RequestInit) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options?.headers ?? {}) },
  })
  return res.json()
}

async function triggerSheetsSync(date: string) {
  try {
    await apiFetch("/api/sync-to-sheets", {
      method: "POST",
      body: JSON.stringify({ date }),
    })
  } catch {
    // silent — sync is best-effort
  }
}

function validateDepartureTime(time: string, trainClass: string): boolean {
  if (!time) return true
  if (trainClass !== "Пассажирский") return true // only enforce for passenger
  const parts = time.split(":")
  if (parts.length !== 2) return false
  const minutes = parseInt(parts[1])
  return VALID_DEPARTURE_MINUTES.includes(minutes)
}


export function TrainScheduleSection({ userRole, userNickname, secondaryRole }: TrainScheduleSectionProps) {
  const { theme } = useTheme()
  const { toast } = useToast()

  const [trains, setTrains] = useState<TrainRecord[]>([])
  const [shifts, setShifts] = useState<TrainShift[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [trainsLoading, setTrainsLoading] = useState(true)
  const [shiftsLoading, setShiftsLoading] = useState(true)
  const [trainsError, setTrainsError] = useState(false)
  const [shiftsError, setShiftsError] = useState(false)
  const pendingScrollRestore = useRef<number | null>(null)

  const preserveScrollPosition = () => {
    pendingScrollRestore.current = window.scrollY
  }

  useLayoutEffect(() => {
    if (pendingScrollRestore.current === null) return
    const frame = window.requestAnimationFrame(() => {
      const scrollTop = pendingScrollRestore.current
      if (scrollTop !== null) window.scrollTo({ top: scrollTop, behavior: "instant" })
      pendingScrollRestore.current = null
    })
    return () => window.cancelAnimationFrame(frame)
  }, [trains, shifts])

  const [activeDirection, setActiveDirection] = useState<DirectionTab>("mirny-privolzhsk")
  const [searchTerm, setSearchTerm] = useState("")
  const [shiftDate, setShiftDate] = useState(getMoscowDateISO())
  const [deleteShiftTarget, setDeleteShiftTarget] = useState<TrainShift | null>(null)

  // No language toggle — always Russian

  // Moscow clock
  const [moscowTime, setMoscowTime] = useState(getMoscowTime())
  useEffect(() => {
    const id = setInterval(() => setMoscowTime(getMoscowTime()), 10_000)
    return () => clearInterval(id)
  }, [])

  // Admin panel
  const [showAdminPanel, setShowAdminPanel] = useState(false)
  const [showTrainForm, setShowTrainForm] = useState(false)
  const [trainForm, setTrainForm] = useState({
    train_number: "",
    direction: "mirny-privolzhsk",
    class: "Пассажирский",
    depart_depot: "",
    depart_start: "",
    arrive_middle: "",
    depart_middle: "",
    arrive_end: "",
    arrive_depot: "",
    platform_start: "1",
    platform_middle: "1",
    platform_end: "1",
  })
  const [deleteTrainTarget, setDeleteTrainTarget] = useState<TrainRecord | null>(null)
  const [editingTrainId, setEditingTrainId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<Partial<typeof trainForm>>({})

  // Bulk delete
  const [selectedTrainIds, setSelectedTrainIds] = useState<Set<string>>(new Set())
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false)
  const [bulkSelectMode, setBulkSelectMode] = useState(false)

  // XLSX import
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [xlsxPreview, setXlsxPreview] = useState<{
    trains: Array<{
      train_number: number
      direction: string
      depart_depot: string | null
      depart_start: string | null
      arrive_middle: string | null
      depart_middle: string | null
      arrive_end: string | null
      arrive_depot: string | null
      platform_start: number
      platform_middle: number
      platform_end: number
    }>
    detectedDirection: string
  } | null>(null)
  const [xlsxClass, setXlsxClass] = useState("Пассажирский")

  const getTieColor = () => getThemeColor(theme.colorTheme)
  const isDark = theme.mode === "dark"
  const searchQuery = searchTerm.trim().toLowerCase()
  const matchesTrainSearch = (train: TrainRecord) =>
    !searchQuery ||
    String(train.train_number).includes(searchQuery) ||
    (train.depart_start ?? "").toLowerCase().includes(searchQuery)

  const loadTrains = useCallback(async () => {
    setTrainsLoading(true)
    setTrainsError(false)
    try {
      const res = await fetch("/api/trains", { headers: { "Content-Type": "application/json" } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const { data } = await res.json()
      if (Array.isArray(data)) setTrains(data)
      else throw new Error("no data")
    } catch {
      setTrainsError(true)
    } finally {
      setTrainsLoading(false)
    }
  }, [])

  const loadShifts = useCallback(async () => {
    setShiftsLoading(true)
    setShiftsError(false)
    try {
      const res = await fetch(`/api/train-shifts?date=${shiftDate}&with_trains=1`, { cache: "no-store", headers: { "Content-Type": "application/json" } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const { data } = await res.json()
      if (Array.isArray(data)) setShifts(data)
      else throw new Error("no data")
    } catch {
      setShiftsError(true)
    } finally {
      setShiftsLoading(false)
    }
  }, [shiftDate])

  useEffect(() => { loadTrains() }, [loadTrains])
  useEffect(() => { loadShifts() }, [loadShifts])

  // ---- Shift actions ----
  const handleClaimShift = async (trainNumber: number) => {
    const train = trains.find((t) => t.train_number === trainNumber)
    if (!train) {
      toast({ title: "Рейс не найден", description: `Рейс №${trainNumber} отсутствует в базе данных`, variant: "destructive" })
      return
    }
    const alreadyClaimed = shifts.find((s) => s.train_number === trainNumber)
    if (alreadyClaimed) {
      toast({ title: "Рейс занят", description: `Рейс №${trainNumber} уже занял ${alreadyClaimed.claimed_by_nickname}`, variant: "destructive" })
      return
    }
    preserveScrollPosition()
    setIsLoading(true)
    try {
      const { data, error } = await apiFetch("/api/train-shifts", {
        method: "POST",
        body: JSON.stringify({
          train_id: train.id,
          train_number: train.train_number,
          claimed_by_nickname: userNickname || "Неизвестный",
          claimed_by_role: userRole,
          shift_date: shiftDate,
        }),
      })
      if (error) throw new Error(error)
      if (data) {
        await loadShifts()
        toast({ title: "Рейс занят", description: `Рейс №${trainNumber} закреплён за вами` })
        // Auto-sync to Sheets
        triggerSheetsSync(shiftDate)
      }
    } catch (err: any) {
      toast({ title: "Ошибка", description: err?.message || "Не удалось занять рейс", variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeleteShift = async () => {
    if (!deleteShiftTarget) return
    setIsLoading(true)
    const targetId = deleteShiftTarget.id
    const targetDate = deleteShiftTarget.shift_date
    preserveScrollPosition()
    setShifts((prev) => prev.filter((s) => s.id !== targetId))
    setDeleteShiftTarget(null)
    try {
      const { error } = await apiFetch("/api/train-shifts", {
        method: "DELETE",
        body: JSON.stringify({
          id: targetId,
          train_number: deleteShiftTarget.train_number,
          shift_date: targetDate,
        }),
      })
      if (error) throw new Error(error)
      await loadShifts()
      toast({ title: "Рейс освобождён" })
      // Auto-sync to Sheets
      triggerSheetsSync(targetDate)
    } catch (err: any) {
      await loadShifts()
      toast({ title: "Ошибка", description: err?.message || "Не удалось освободить рейс", variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  // ---- Train DB actions ----
  const handleAddTrain = async (e: React.FormEvent) => {
    e.preventDefault()
    if (trainForm.depart_depot && !validateDepartureTime(trainForm.depart_depot, trainForm.class)) {
      toast({ title: "Неверное время отправления из депо", description: "Для пассажирских рейсов отправление из депо должно быть в 00, 15, 30 или 45 минут", variant: "destructive" })
      return
    }
    preserveScrollPosition()
    setIsLoading(true)
    try {
      const { data, error } = await apiFetch("/api/trains", {
        method: "POST",
        body: JSON.stringify({
          train_number: parseInt(trainForm.train_number),
          direction: trainForm.direction,
          class: trainForm.class,
          depart_depot: trainForm.depart_depot || null,
          depart_start: trainForm.depart_start || null,
          arrive_middle: trainForm.arrive_middle || null,
          depart_middle: trainForm.depart_middle || null,
          arrive_end: trainForm.arrive_end || null,
          arrive_depot: trainForm.arrive_depot || null,
          platform_start: parseInt(trainForm.platform_start) || 1,
          platform_middle: parseInt(trainForm.platform_middle) || 1,
          platform_end: parseInt(trainForm.platform_end) || 1,
        }),
      })
      if (error) throw new Error(error)
      if (!data) {
        toast({ title: "Рейс с таким номером уже существует", variant: "destructive" })
      } else {
        const addedNum = trainForm.train_number
        await loadTrains()
        setShowTrainForm(false)
        setTrainForm({
          train_number: "", direction: "mirny-privolzhsk", class: "Пассажирский",
          depart_depot: "", depart_start: "", arrive_middle: "", depart_middle: "", arrive_end: "", arrive_depot: "",
          platform_start: "1", platform_middle: "1", platform_end: "1",
        })
        toast({ title: "Рейс добавлен", description: `Рейс №${addedNum} добавлен в базу` })
      }
    } catch (err: any) {
      toast({ title: "Ошибка", description: err?.message || "Не удалось добавить рейс", variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeleteTrain = async () => {
    if (!deleteTrainTarget) return
    preserveScrollPosition()
    setIsLoading(true)
    try {
      const { error } = await apiFetch("/api/trains", {
        method: "DELETE",
        body: JSON.stringify({ id: deleteTrainTarget.id }),
      })
      if (error) throw new Error(error)
      await loadTrains()
      await loadShifts()
      toast({ title: "Рейс удалён из базы" })
      setDeleteTrainTarget(null)
    } catch (err: any) {
      toast({ title: "Ошибка", description: err?.message, variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  // ---- Bulk delete ----
  const handleBulkDelete = async () => {
    preserveScrollPosition()
    setIsLoading(true)
    setShowBulkDeleteConfirm(false)
    try {
      for (const id of selectedTrainIds) {
        await apiFetch("/api/trains", { method: "DELETE", body: JSON.stringify({ id }) })
      }
      await loadTrains()
      await loadShifts()
      toast({ title: `Удалено ${selectedTrainIds.size} рейсов` })
      setSelectedTrainIds(new Set())
      setBulkSelectMode(false)
    } catch (err: any) {
      toast({ title: "Ошибка при удалении", description: err?.message, variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const toggleSelectTrain = (id: string) => {
    setSelectedTrainIds((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedTrainIds.size === trains.length) {
      setSelectedTrainIds(new Set())
    } else {
      setSelectedTrainIds(new Set(trains.map((t) => t.id)))
    }
  }

  // ---- XLSX import ----
  const handleXlsxFile = async (file: File) => {
    try {
      const { read, utils } = await import("xlsx")
      const buf = await file.arrayBuffer()
      // cellDates: false — read raw values so cell.w gives us the formatted "H:MM" string
      const wb = read(buf, { cellDates: false })
      const ws = wb.Sheets[wb.SheetNames[0]]

      // Helper: get formatted time string from a cell (e.g. "0:15"), or null
      const cellW = (col: number, row: number): string | null => {
        const addr = utils.encode_cell({ r: row, c: col })
        const cell = ws[addr]
        if (!cell) return null
        const w = String(cell.w ?? "").trim()
        if (!/^\d{1,2}:\d{2}$/.test(w)) return null
        // Normalize "1:15" → "01:15" to avoid sorting issues
        const [h, m] = w.split(":")
        return `${h.padStart(2, "0")}:${m}`
      }

      // Detect direction from row 0 merged header — col C (index 2) = first station name
      // File layout rows 0-1 are headers, data starts at row 2
      const firstStationCell = ws[utils.encode_cell({ r: 0, c: 2 })]
      const firstStation = String(firstStationCell?.v ?? firstStationCell?.w ?? "").trim()
      const isMirnyFirst = firstStation.toLowerCase().includes("мирн")
      const direction = isMirnyFirst ? "mirny-privolzhsk" : "privolzhsk-mirny"

      // Default platforms:
      // mirny-privolzhsk:  Мирный=1,    Невский=4, Приволжск=2
      // privolzhsk-mirny:  Приволжск=1, Невский=1, Мирный=2
      const defaultPlatforms = isMirnyFirst
        ? { start: 1, middle: 4, end: 2 }
        : { start: 1, middle: 1, end: 2 }

      // Column layout (0-indexed):
      // A(0)=№  B(1)=Депо отпр  C(2)=Ст.А приб  D(3)=Ст.А отпр
      // E(4)=Невск приб  F(5)=Невск отпр  G(6)=Ст.Б приб
      // H(7)=Ст.Б отпр   I(8)=Депо приб
      const range = utils.decode_range(ws["!ref"] ?? "A1")
      const parsed = []
      for (let r = 2; r <= range.e.r; r++) {
        const numCell = ws[utils.encode_cell({ r, c: 0 })]
        if (!numCell) continue
        const num = typeof numCell.v === "number" ? numCell.v : parseInt(String(numCell.v ?? ""), 10)
        if (!num || isNaN(num) || num <= 0) continue

        parsed.push({
          train_number:  num,
          direction,
          depart_depot:  cellW(1, r),  // B — Депо отправление
          depart_start:  cellW(3, r),  // D — Нач. станция отправление (C = прибытие, пропускаем)
          arrive_middle: cellW(4, r),  // E — Невский прибытие
          depart_middle: cellW(5, r),  // F — Невский отправление
          arrive_end:    cellW(6, r),  // G — Кон. станция прибытие (H = отправление, пропускаем)
          arrive_depot:  cellW(8, r),  // I — Депо прибытие
          platform_start:  defaultPlatforms.start,
          platform_middle: defaultPlatforms.middle,
          platform_end:    defaultPlatforms.end,
        })
      }

      if (parsed.length === 0) {
        toast({ title: "Рейсов не найдено", description: "Файл не содержит строк с номерами рейсов", variant: "destructive" })
        return
      }

      setXlsxPreview({ trains: parsed, detectedDirection: direction })
    } catch (err: any) {
      toast({ title: "Ошибка чтения файла", description: err?.message, variant: "destructive" })
    }
  }


  const handleXlsxImport = async () => {
    if (!xlsxPreview) return
    preserveScrollPosition()
    setIsLoading(true)
    let added = 0
    let skipped = 0
    try {
      for (const t of xlsxPreview.trains) {
        const { data } = await apiFetch("/api/trains", {
          method: "POST",
          body: JSON.stringify({ ...t, class: xlsxClass }),
        })
        if (data) added++
        else skipped++
      }
      await loadTrains()
      setXlsxPreview(null)
      toast({ title: `Импорт завершён`, description: `Добавлено: ${added}, пропущено (уже есть): ${skipped}` })
    } catch (err: any) {
      toast({ title: "Ошибка импорта", description: err?.message, variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const handleEditSave = async (train: TrainRecord) => {
    const cls = editForm.class || train.class
    if (editForm.depart_depot && !validateDepartureTime(editForm.depart_depot, cls)) {
      toast({ title: "Неверное время отправления из депо", description: "Для пассажирских рейсов — только 00, 15, 30 или 45 мин", variant: "destructive" })
      return
    }
    setIsLoading(true)
    try {
      const updates: Record<string, any> = {}
      if ("train_number" in editForm) updates.train_number = parseInt(editForm.train_number || "0")
      if ("direction" in editForm) updates.direction = editForm.direction
      if ("class" in editForm) updates.class = editForm.class
      if ("depart_depot" in editForm) updates.depart_depot = editForm.depart_depot || null
      if ("depart_start" in editForm) updates.depart_start = editForm.depart_start || null
      if ("arrive_middle" in editForm) updates.arrive_middle = editForm.arrive_middle || null
      if ("depart_middle" in editForm) updates.depart_middle = editForm.depart_middle || null
      if ("arrive_end" in editForm) updates.arrive_end = editForm.arrive_end || null
      if ("arrive_depot" in editForm) updates.arrive_depot = editForm.arrive_depot || null
      if ("platform_start" in editForm) updates.platform_start = parseInt(editForm.platform_start || "1")
      if ("platform_middle" in editForm) updates.platform_middle = parseInt(editForm.platform_middle || "1")
      if ("platform_end" in editForm) updates.platform_end = parseInt(editForm.platform_end || "1")

      const { error } = await apiFetch("/api/trains", {
        method: "PATCH",
        body: JSON.stringify({ id: train.id, ...updates }),
      })
      if (error) throw new Error(error)
      await loadTrains()
      setEditingTrainId(null)
      setEditForm({})
      toast({ title: "Рейс обновлён" })
      // Auto-sync if this train has an active shift
      const hasShift = shifts.some((s) => s.train_number === train.train_number)
      if (hasShift) triggerSheetsSync(shiftDate)
    } catch (err: any) {
      toast({ title: "Ошибка", description: err?.message, variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const startEdit = (train: TrainRecord) => {
    setEditingTrainId(train.id)
    setEditForm({
      train_number: String(train.train_number),
      direction: train.direction,
      class: train.class,
      depart_depot: train.depart_depot || "",
      depart_start: train.depart_start || "",
      arrive_middle: train.arrive_middle || "",
      depart_middle: train.depart_middle || "",
      arrive_end: train.arrive_end || "",
      arrive_depot: train.arrive_depot || "",
      platform_start: String(train.platform_start),
      platform_middle: String(train.platform_middle),
      platform_end: String(train.platform_end),
    })
  }

  const canRemoveShift = (shift: TrainShift) => {
    if (canDeleteAnyShift(userRole, secondaryRole)) return true
    if (canDeleteOwnShift(userRole, secondaryRole) && shift.claimed_by_nickname === userNickname) return true
    return false
  }

  // ---- Colours ----
  const boardBg = "#1a1f2e"
  const headerBg = "#c0392b"
  const rowEvenBg = "#141820"
  const rowOddBg = "#1a1f2e"
  const borderClr = "#2a3040"

  return (
    <div className="space-y-6 opacity-95">
      {/* Section header */}
      <div className="flex items-center gap-3 pb-4 border-b" style={{ borderColor: getTieColor() + "40" }}>
        <div
          className="p-3 rounded-xl"
          style={{ background: `linear-gradient(135deg, ${getTieColor()}20, ${getTieColor()}10)` }}
        >
          <CalendarClock className="w-6 h-6" style={{ color: getTieColor() }} />
        </div>
        <div>
          <h2 className="text-3xl font-bold" style={{ color: getTieColor() }}>
            Расписание рейсов
          </h2>
          <p className={`text-sm ${isDark ? "text-white/70" : "text-gray-600"}`}>
            Движение поездов по станциям РЖД
          </p>
        </div>
      </div>

      {/* ===== ЗАНЯТЬ РЕЙС — с переключением направления, датой, временем МСК и базой рейсов ===== */}
            {canClaimShift(userRole, secondaryRole) && (
        <div
          className="rounded-xl overflow-hidden"
          style={{ background: boardBg, border: `1px solid ${borderClr}` }}
        >
          {/* Top bar: заголовок + дата + время МСК + база рейсов */}
          <div className="px-5 py-3 flex flex-wrap items-center gap-3" style={{ borderBottom: `1px solid ${borderClr}`, background: "#252b3b" }}>
            <p className="text-white/80 text-xs uppercase tracking-widest font-bold mr-auto">Занять рейс</p>
            <Input
              type="date"
              value={shiftDate}
              onChange={(e) => setShiftDate(e.target.value)}
              className="h-8 w-40 text-sm bg-white/5 border-white/20 text-white [color-scheme:dark]"
            />
            <div className="flex items-center gap-2">
              <span className="text-white/50 text-xs leading-tight">МСК</span>
              <div
                className="text-white font-bold text-sm px-2.5 py-1 rounded"
                style={{ background: "#1a1f2e", border: `1px solid ${borderClr}`, fontVariantNumeric: "tabular-nums" }}
              >
                {moscowTime}
              </div>
            </div>
            {canManageTrainDB(userRole, secondaryRole) && (
              <button
                onClick={() => { setShowAdminPanel((v) => !v); setEditingTrainId(null) }}
                className="flex items-center gap-1.5 h-8 px-3 rounded text-sm font-medium text-white/70 hover:text-white border border-white/20 hover:border-white/40 transition-colors"
              >
                <Database className="w-4 h-4" />
                База рейсов
              </button>
            )}
          </div>

          {/* Direction tabs */}
          <div className="flex gap-0" style={{ borderBottom: `1px solid ${borderClr}` }}>
            {DIRECTION_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveDirection(tab.id)}
                className="flex-1 py-2.5 text-sm font-semibold tracking-wide transition-all"
                style={
                  activeDirection === tab.id
                    ? { background: getTieColor(), color: "#fff" }
                    : { background: "#252b3b", color: "rgba(255,255,255,0.55)" }
                }
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="border-b px-5 py-3" style={{ borderColor: borderClr, background: "#252b3b" }}>
            <label htmlFor="train-schedule-search" className="sr-only">Поиск рейса по номеру или времени отправления</label>
            <Input
              id="train-schedule-search"
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Номер рейса или время отправления, например 901 или 18:30"
              className="h-9 border-white/15 bg-[#1a1f2e] text-sm text-white placeholder:text-white/40"
            />
          </div>

          {trainsLoading || shiftsLoading ? (
            <div className="flex items-center gap-3 px-5 py-6">
              <div className="w-4 h-4 border-2 border-white/20 border-t-white/60 rounded-full animate-spin flex-shrink-0" />
              <p className="text-white/40 text-sm">Подключение к базе данных...</p>
            </div>
          ) : trainsError || shiftsError ? (
            <p className="px-5 py-6 text-red-400/80 text-sm">Не удалось подключиться к базе данных</p>
          ) : trains.length === 0 ? (
            <p className="px-5 py-6 text-white/30 text-sm">
              На данный момент рейсов не запланировано
            </p>
          ) : (
            <div>
              {DIRECTIONS.filter(({ value: dir }) => dir === activeDirection).map(({ value: dir, label: dirLabel, short }) => {
                const group = [...trains]
                  .filter((train) => train.direction === dir && matchesTrainSearch(train))
                  .sort((a, b) => timeToMinutes(a.depart_start) - timeToMinutes(b.depart_start))

                if (group.length === 0) return null

                return (
                  <div key={dir}>
                    {/* Direction sub-header */}
                    <div className="px-5 py-1.5" style={{ background: "#1d2230", borderBottom: `1px solid ${borderClr}` }}>
                      <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: "#f5c518" }}>
                        {dirLabel} ({short})
                      </span>
                    </div>

                    {/* Column header row: Номер, Категория, Маршрут, Отпр.депо, Отпр.станция, Приб.станция, Приб.депо, Путь, Машинист */}
                    <div
                      className="grid text-white/60 text-[11px] font-semibold uppercase tracking-wide px-5 py-1.5"
                      style={{ gridTemplateColumns: "56px 60px 1fr 80px 90px 90px 80px 44px 1fr", background: "#181c28", borderBottom: `1px solid ${borderClr}` }}
                    >
                      <span>Номер</span>
                      <span>Кат.</span>
                      <span>Маршрут</span>
                      <span className="text-center">Отпр. депо</span>
                      <span className="text-center">Отправление</span>
                      <span className="text-center">Прибытие</span>
                      <span className="text-center">Приб. депо</span>
                      <span className="text-center">Путь</span>
                      <span className="text-center">Машинист</span>
                    </div>

                    {group.map((train, idx) => {
                      const shift = shifts.find((s) => s.train_number === train.train_number)
                      const isClaimed = !!shift
                      const isMe = isClaimed && shift!.claimed_by_nickname === userNickname
                      const abbr = CLASS_ABBR[train.class] ?? train.class
                      // Время отправления из депо (для старта): depart_start - offset
                      // Прибытие в депо = arrive_end + offset (Мирный:3мин, Приволжск:5мин)
                      const depotArrival = train.arrive_depot || "—"
                      // Время отправления (пассажирское) = depart_start
                      const departureTime = train.depart_start
                      // Если станция стартовая — показываем depart_start; конечная — arrive_end есть
                      const rowBg = idx % 2 === 0 ? rowEvenBg : rowOddBg

                      return (
                        <div
                          key={train.id}
                          className="grid items-center px-5 py-2.5 text-sm"
                          style={{
                            gridTemplateColumns: "56px 60px 1fr 80px 90px 90px 80px 44px 1fr",
                            background: rowBg,
                            borderBottom: `1px solid ${borderClr}`,
                            opacity: isClaimed && !isMe ? 0.7 : 1,
                          }}
                        >
                          {/* Train number */}
                          <span className="text-lg font-extrabold" style={{ color: "#f5c518" }}>
                            {train.train_number}
                          </span>

                          {/* Category */}
                          <span className="text-xs font-bold text-white/60 uppercase">{abbr}</span>

                          {/* Route */}
                          <span className="text-xs font-semibold" style={{ color: "#f5c518" }}>
                            {dir === "mirny-privolzhsk" ? "Мирный — Приволжск" : "Приволжск — Мирный"}
                          </span>

                          {/* Отпр. депо */}
                          <span className="text-center text-sm font-bold text-white/70" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {train.depart_depot || <span className="text-white/25">—</span>}
                          </span>

                          {/* Отправление (из стартовой станции) */}
                          <span className="text-center text-sm font-bold text-white" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {departureTime || <span className="text-white/30">—</span>}
                          </span>

                          {/* Прибытие (в конечную станцию) */}
                          <span className="text-center text-sm font-bold text-white" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {train.arrive_end || <span className="text-white/30">—</span>}
                          </span>

                          {/* Приб. депо */}
                          <span className="text-center text-sm font-bold text-white/70" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {depotArrival !== "—" ? depotArrival : <span className="text-white/25">—</span>}
                          </span>

                          {/* Путь на начальной станции */}
                          <span className="text-center font-bold text-white/80">{train.platform_start}</span>

                          {/* Driver / claim button */}
                          <div className="text-center">
                            {isClaimed ? (
                              <div className="flex items-center justify-center gap-2">
                                <span className="text-sm font-semibold" style={{ color: isMe ? getTieColor() : "#4ade80" }}>
                                  {shift!.claimed_by_nickname}
                                </span>
                                {canRemoveShift(shift!) && (
                                  <button
                                    onClick={() => setDeleteShiftTarget(shift!)}
                                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500/20 text-red-400/60 hover:text-red-400 transition-colors"
                                    title="Освободить рейс"
                                  >
                                    <UserX className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ) : (
                              <button
                                onClick={() => handleClaimShift(train.train_number)}
                                disabled={isLoading}
                                className="inline-flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold text-white transition-all disabled:opacity-50 hover:opacity-90"
                                style={{ background: getTieColor() }}
                              >
                                Занять
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })}
              {searchQuery && !trains.some((train) => train.direction === activeDirection && matchesTrainSearch(train)) && (
                <p className="px-5 py-6 text-sm text-white/60">По этому номеру или времени отправления рейсов не найдено.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===== БАЗА РЕЙСОВ (admin panel) ===== */}
      {canManageTrainDB(userRole, secondaryRole) && showAdminPanel && (
        <div className="rounded-xl overflow-hidden" style={{ background: boardBg, border: `1px solid ${borderClr}` }}>
          {/* Header */}
          <div className="px-5 py-3 flex flex-wrap items-center gap-2" style={{ background: headerBg }}>
            <span className="text-white font-bold text-sm uppercase tracking-wide mr-auto">База рейсов</span>
            {/* Bulk select toggle */}
            <button
              onClick={() => { setBulkSelectMode((v) => !v); setSelectedTrainIds(new Set()) }}
              className={`flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold transition-colors border ${bulkSelectMode ? "bg-white/30 border-white/60 text-white" : "bg-white/10 border-white/20 text-white/70 hover:bg-white/20"}`}
              title="Выбрать несколько для удаления"
            >
              {bulkSelectMode ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
              Выбрать
            </button>
            {bulkSelectMode && selectedTrainIds.size > 0 && (
              <button
                onClick={() => setShowBulkDeleteConfirm(true)}
                className="flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold text-white bg-red-600 hover:bg-red-500 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Удалить ({selectedTrainIds.size})
              </button>
            )}
            {/* xlsx import */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold text-white bg-white/20 hover:bg-white/30 transition-colors"
              title="Импорт рейсов из xlsx-файла"
            >
              <Upload className="w-3.5 h-3.5" />
              Из файла
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) { handleXlsxFile(f); e.target.value = "" } }}
            />
            <button
              onClick={() => { setShowTrainForm((v) => !v); setEditingTrainId(null) }}
              className="flex items-center gap-1.5 h-7 px-3 rounded text-xs font-semibold text-white bg-white/20 hover:bg-white/30 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить
            </button>
          </div>

          {/* Add form */}
          {showTrainForm && (
            <form
              onSubmit={handleAddTrain}
              className="px-5 py-4 space-y-4"
              style={{ borderBottom: `1px solid ${borderClr}`, background: "#0f1419" }}
            >
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-white/60">Номер рейса *</Label>
                  <Input
                    type="number" min={1} required
                    placeholder="301"
                    value={trainForm.train_number}
                    onChange={(e) => setTrainForm((f) => ({ ...f, train_number: e.target.value }))}
                    className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]"
                  />
                </div>
                <div className="space-y-1.5 col-span-2">
                  <Label className="text-xs text-white/60">Направление *</Label>
                  <Select value={trainForm.direction} onValueChange={(v) => setTrainForm((f) => ({ ...f, direction: v }))}>
                    <SelectTrigger className="h-8 text-sm bg-white/5 border-white/10 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DIRECTIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label} ({d.short})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-white/60">Категория</Label>
                  <Select value={trainForm.class} onValueChange={(v) => setTrainForm((f) => ({ ...f, class: v }))}>
                    <SelectTrigger className="h-8 text-sm bg-white/5 border-white/10 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ALL_CLASSES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-white/40 uppercase tracking-wide">
                  Время
                  {trainForm.class === "Пассажирский" && <span className="ml-2 text-white/25">— отпр. из депо только 00/15/30/45</span>}
                </p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {trainForm.direction === "mirny-privolzhsk" ? (
                    <>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">
                          Отпр. депо
                          {trainForm.class === "Пассажирский" && <span className="ml-1 text-white/30">(00/15/30/45)</span>}
                        </Label>
                        <Input type="time" value={trainForm.depart_depot} onChange={(e) => setTrainForm((f) => ({ ...f, depart_depot: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Отпр. Мирный</Label>
                        <Input type="time" value={trainForm.depart_start} onChange={(e) => setTrainForm((f) => ({ ...f, depart_start: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. Невский</Label>
                        <Input type="time" value={trainForm.arrive_middle} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Отпр. Невский</Label>
                        <Input type="time" value={trainForm.depart_middle} onChange={(e) => setTrainForm((f) => ({ ...f, depart_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. Приволжск</Label>
                        <Input type="time" value={trainForm.arrive_end} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_end: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. депо</Label>
                        <Input type="time" value={trainForm.arrive_depot} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_depot: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Мирном</Label>
                        <Input type="number" min={1} value={trainForm.platform_start} onChange={(e) => setTrainForm((f) => ({ ...f, platform_start: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Невском</Label>
                        <Input type="number" min={1} value={trainForm.platform_middle} onChange={(e) => setTrainForm((f) => ({ ...f, platform_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Приволжске</Label>
                        <Input type="number" min={1} value={trainForm.platform_end} onChange={(e) => setTrainForm((f) => ({ ...f, platform_end: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">
                          Отпр. депо
                          {trainForm.class === "Пассажирский" && <span className="ml-1 text-white/30">(00/15/30/45)</span>}
                        </Label>
                        <Input type="time" value={trainForm.depart_depot} onChange={(e) => setTrainForm((f) => ({ ...f, depart_depot: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Отпр. Приволжск</Label>
                        <Input type="time" value={trainForm.depart_start} onChange={(e) => setTrainForm((f) => ({ ...f, depart_start: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. Невский</Label>
                        <Input type="time" value={trainForm.arrive_middle} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Отпр. Невский</Label>
                        <Input type="time" value={trainForm.depart_middle} onChange={(e) => setTrainForm((f) => ({ ...f, depart_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. Мирный</Label>
                        <Input type="time" value={trainForm.arrive_end} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_end: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Приб. депо</Label>
                        <Input type="time" value={trainForm.arrive_depot} onChange={(e) => setTrainForm((f) => ({ ...f, arrive_depot: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Приволжске</Label>
                        <Input type="number" min={1} value={trainForm.platform_start} onChange={(e) => setTrainForm((f) => ({ ...f, platform_start: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Невском</Label>
                        <Input type="number" min={1} value={trainForm.platform_middle} onChange={(e) => setTrainForm((f) => ({ ...f, platform_middle: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-white/60">Путь в Мирном</Label>
                        <Input type="number" min={1} value={trainForm.platform_end} onChange={(e) => setTrainForm((f) => ({ ...f, platform_end: e.target.value }))} className="h-8 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={isLoading} size="sm" className="text-white font-semibold h-8" style={{ background: getTieColor() }}>
                  Добавить рейс
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-8 bg-transparent border-white/20 text-white/70 hover:bg-white/10" onClick={() => setShowTrainForm(false)}>
                  Отмена
                </Button>
              </div>
            </form>
          )}

          {/* XLSX preview */}
          {xlsxPreview && (
            <div className="px-5 py-4 space-y-4" style={{ borderBottom: `1px solid ${borderClr}`, background: "#0f1419" }}>
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-white font-semibold text-sm">
                  Файл содержит {xlsxPreview.trains.length} рейсов •{" "}
                  {xlsxPreview.detectedDirection === "mirny-privolzhsk" ? "Мирный — Приволжск" : "Приволжск — Мирный"}
                </span>
                <div className="flex items-center gap-2 ml-auto">
                  <Label className="text-xs text-white/60">Категория для всех</Label>
                  <Select value={xlsxClass} onValueChange={setXlsxClass}>
                    <SelectTrigger className="h-7 w-44 text-xs bg-white/5 border-white/10 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ALL_CLASSES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {/* Preview table */}
              <div className="overflow-x-auto rounded border border-white/10">
                <table className="w-full text-xs text-white/80">
                  <thead>
                    <tr className="text-white/40 uppercase tracking-wide" style={{ background: "#1a1f2e" }}>
                      <th className="px-3 py-1.5 text-left">№</th>
                      <th className="px-3 py-1.5">Отпр.депо</th>
                      <th className="px-3 py-1.5">Отпр.нач.</th>
                      <th className="px-3 py-1.5">Приб.Невск.</th>
                      <th className="px-3 py-1.5">Отпр.Невск.</th>
                      <th className="px-3 py-1.5">Приб.кон.</th>
                      <th className="px-3 py-1.5">Приб.депо</th>
                      <th className="px-3 py-1.5">Пути</th>
                    </tr>
                  </thead>
                  <tbody>
                    {xlsxPreview.trains.map((t, i) => (
                      <tr key={t.train_number} style={{ background: i % 2 === 0 ? rowEvenBg : rowOddBg }}>
                        <td className="px-3 py-1 font-bold" style={{ color: "#f5c518" }}>{t.train_number}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.depart_depot ?? "—"}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.depart_start ?? "—"}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.arrive_middle ?? "—"}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.depart_middle ?? "—"}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.arrive_end ?? "—"}</td>
                        <td className="px-3 py-1 text-center font-mono">{t.arrive_depot ?? "—"}</td>
                        <td className="px-3 py-1 text-center">{t.platform_start}/{t.platform_middle}/{t.platform_end}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2">
                <Button size="sm" disabled={isLoading} onClick={handleXlsxImport} className="h-8 text-white font-semibold" style={{ background: getTieColor() }}>
                  <Check className="w-3.5 h-3.5 mr-1.5" /> Сохранить {xlsxPreview.trains.length} рейсов
                </Button>
                <Button size="sm" variant="outline" onClick={() => setXlsxPreview(null)} className="h-8 bg-transparent border-white/20 text-white/70 hover:bg-white/10">
                  Отмена
                </Button>
              </div>
            </div>
          )}

          {/* Trains list grouped by direction */}
          {trainsLoading ? (
            <div className="flex items-center justify-center gap-3 py-8">
              <div className="w-4 h-4 border-2 border-white/20 border-t-white/60 rounded-full animate-spin flex-shrink-0" />
              <p className="text-white/40 text-sm">Загрузка базы рейсов...</p>
            </div>
          ) : trainsError ? (
            <p className="text-center py-8 text-red-400/80 text-sm">Не удалось подключиться к базе данных</p>
          ) : trains.length === 0 ? (
            <p className="text-center py-8 text-white/40 text-sm">База рейсов пуста</p>
          ) : (
            <div className="divide-y divide-[#2a3040]">
              {[
                { dir: "mirny-privolzhsk" as const, label: "МИРНЫЙ — ПРИВОЛЖСК (1/3)" },
                { dir: "privolzhsk-mirny" as const, label: "ПРИВОЛЖСК — МИРНЫЙ (2/4)" },
              ].map(({ dir, label }) => {
                const group = [...trains]
                  .filter((t) => t.direction === dir)
                  .sort((a, b) => timeToMinutes(a.depart_start) - timeToMinutes(b.depart_start))
                if (group.length === 0) return null
                return (
                  <div key={dir}>
                    <div className="px-5 py-2 flex items-center gap-3" style={{ background: "#252b3b" }}>
                      {bulkSelectMode && (
                        <button
                          onClick={toggleSelectAll}
                          className="text-white/40 hover:text-white/70 transition-colors"
                          title="Выбрать все"
                        >
                          {selectedTrainIds.size === trains.length
                            ? <CheckSquare className="w-4 h-4 text-white/70" />
                            : <Square className="w-4 h-4" />}
                        </button>
                      )}
                      <span className="text-xs font-bold uppercase tracking-widest" style={{ color: "#f5c518" }}>{label}</span>
                    </div>
                    {group.map((train, idx) => {
                      const shift = shifts.find((sh) => sh.train_number === train.train_number)
                      const isEditing = editingTrainId === train.id
                      const ef = editForm
                      const depoDepart = train.depart_depot || "—"
                      const rowBg = idx % 2 === 0 ? rowEvenBg : rowOddBg
                      const startStation = dir === "mirny-privolzhsk" ? "Мирный" : "Приволжск"
                      const endStation = dir === "mirny-privolzhsk" ? "Приволжск" : "Мирный"
                      const currentClass = isEditing ? (ef.class || train.class) : train.class

                      return (
                        <div key={train.id} className="px-5 py-3 flex gap-3 items-start" style={{ background: rowBg }}>
                          {bulkSelectMode && (
                            <button
                              onClick={() => toggleSelectTrain(train.id)}
                              className="mt-0.5 flex-shrink-0 text-white/40 hover:text-white/70 transition-colors"
                            >
                              {selectedTrainIds.has(train.id)
                                ? <CheckSquare className="w-4 h-4 text-white" />
                                : <Square className="w-4 h-4" />}
                            </button>
                          )}
                          <div className="flex-1 min-w-0">
                          {isEditing ? (
                            <div className="space-y-3">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Номер</Label>
                                  <Input type="number" min={1} value={ef.train_number ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, train_number: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Категория</Label>
                                  <Select value={ef.class ?? train.class} onValueChange={(v) => setEditForm((f) => ({ ...f, class: v }))}>
                                    <SelectTrigger className="h-7 text-sm bg-white/5 border-white/10 text-white">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {ALL_CLASSES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                                    </SelectContent>
                                  </Select>
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">
                                    Отпр. депо
                                    {currentClass === "Пассажирский" && <span className="ml-1 text-white/30">(00/15/30/45)</span>}
                                  </Label>
                                  <Input type="time" value={ef.depart_depot ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, depart_depot: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Отпр. {startStation}</Label>
                                  <Input type="time" value={ef.depart_start ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, depart_start: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Приб. Невский</Label>
                                  <Input type="time" value={ef.arrive_middle ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, arrive_middle: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Отпр. Невский</Label>
                                  <Input type="time" value={ef.depart_middle ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, depart_middle: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Приб. {endStation}</Label>
                                  <Input type="time" value={ef.arrive_end ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, arrive_end: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Приб. депо</Label>
                                  <Input type="time" value={ef.arrive_depot ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, arrive_depot: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Путь {startStation === "Мирный" ? "Мирный" : "Приволжск"}</Label>
                                  <Input type="number" min={1} value={ef.platform_start ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, platform_start: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Путь Невский</Label>
                                  <Input type="number" min={1} value={ef.platform_middle ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, platform_middle: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs text-white/60">Путь {endStation === "Мирный" ? "Мирный" : "Приволжск"}</Label>
                                  <Input type="number" min={1} value={ef.platform_end ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, platform_end: e.target.value }))} className="h-7 text-sm bg-white/5 border-white/10 text-white [color-scheme:dark]" />
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <button onClick={() => handleEditSave(train)} disabled={isLoading} className="flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold text-white bg-green-600 hover:bg-green-500 transition-colors disabled:opacity-50">
                                  <Check className="w-3.5 h-3.5" /> Сохранить
                                </button>
                                <button onClick={() => { setEditingTrainId(null); setEditForm({}) }} className="flex items-center gap-1.5 px-3 h-7 rounded text-xs font-semibold text-white/60 hover:text-white bg-white/10 hover:bg-white/20 transition-colors">
                                  <X className="w-3.5 h-3.5" /> Отмена
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-3 mb-2">
                                <span className="text-xl font-extrabold w-9 flex-shrink-0" style={{ color: "#f5c518" }}>{train.train_number}</span>
                                <span className="text-xs font-bold uppercase text-white/50 tracking-wide w-12 flex-shrink-0">{CLASS_ABBR[train.class] ?? train.class}</span>
                                <span className="text-white/80 text-xs flex-1">{startStation} — {endStation}</span>
                                {shift
                                  ? <span className="text-green-400 text-xs font-semibold">{shift.claimed_by_nickname}</span>
                                  : <span className="text-white/25 text-xs italic">Свободен</span>
                                }
                                <div className="flex items-center gap-1">
                                  <button onClick={() => startEdit(train)} className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white/80 transition-colors" title="Редактировать">
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button onClick={() => setDeleteTrainTarget(train)} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500/20 text-red-500/50 hover:text-red-400 transition-colors" title="Удалить из базы">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              <div className="flex items-start gap-4 flex-wrap text-xs">
                                <div className="flex flex-col">
                                  <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Отпр. депо</span>
                                  <span className="font-mono font-semibold" style={{ color: "#f5c518" }}>{depoDepart}</span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Отпр. {startStation}</span>
                                  <span className="font-mono font-semibold text-white">{train.depart_start || "—"}</span>
                                </div>
                                {(train.arrive_middle || train.depart_middle) && (
                                  <>
                                    <div className="flex flex-col">
                                      <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Приб. Невский</span>
                                      <span className="font-mono font-semibold text-white">{train.arrive_middle || "—"}</span>
                                    </div>
                                    <div className="flex flex-col">
                                      <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Отпр. Невский</span>
                                      <span className="font-mono font-semibold text-white">{train.depart_middle || "—"}</span>
                                    </div>
                                  </>
                                )}
                                <div className="flex flex-col">
                                  <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Приб. {endStation}</span>
                                  <span className="font-mono font-semibold text-white">{train.arrive_end || "—"}</span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Приб. депо</span>
                                  <span className="font-mono font-semibold text-white">{train.arrive_depot || "—"}</span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Путь {startStation === "Мирный" ? "Мирный" : "Приволжск"}</span>
                                  <span className="font-mono font-semibold text-white">{train.platform_start}</span>
                                </div>
                                {train.platform_middle > 0 && (
                                  <div className="flex flex-col">
                                    <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Путь Невский</span>
                                    <span className="font-mono font-semibold text-white">{train.platform_middle}</span>
                                  </div>
                                )}
                                {train.platform_end > 0 && (
                                  <div className="flex flex-col">
                                    <span className="text-[10px] text-white/35 uppercase tracking-wide mb-0.5">Путь {endStation === "Мирный" ? "Мирный" : "Приволжск"}</span>
                                    <span className="font-mono font-semibold text-white">{train.platform_end}</span>
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* CONFIRM DIALOGS */}
      <AlertDialog open={!!deleteShiftTarget} onOpenChange={(o) => !o && setDeleteShiftTarget(null)}>
        <AlertDialogContent className="bg-[#1a1f2e] border border-[#2a3040] text-white rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Отменить рейс?</AlertDialogTitle>
            <AlertDialogDescription className="text-white/60">
              Рейс №{deleteShiftTarget?.train_number} ({deleteShiftTarget?.claimed_by_nickname}) будет освобождён.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-white/5 border-white/10 text-white hover:bg-white/10">Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteShift} className="bg-red-600 hover:bg-red-700 text-white border-0">
              <UserX className="w-4 h-4 mr-2" /> Освободить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showBulkDeleteConfirm} onOpenChange={(o) => !o && setShowBulkDeleteConfirm(false)}>
        <AlertDialogContent className="bg-[#1a1f2e] border border-[#2a3040] text-white rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить {selectedTrainIds.size} рейсов из базы?</AlertDialogTitle>
            <AlertDialogDescription className="text-white/60">
              Все выбранные рейсы и записи на них будут удалены. Это действие необратимо.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-white/5 border-white/10 text-white hover:bg-white/10">Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={handleBulkDelete} className="bg-red-600 hover:bg-red-700 text-white border-0">
              <Trash2 className="w-4 h-4 mr-2" /> Удалить все
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTrainTarget} onOpenChange={(o) => !o && setDeleteTrainTarget(null)}>
        <AlertDialogContent className="bg-[#1a1f2e] border border-[#2a3040] text-white rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить рейс из базы?</AlertDialogTitle>
            <AlertDialogDescription className="text-white/60">
              Рейс №{deleteTrainTarget?.train_number} будет удалён. Все записи на него также будут удалены.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-white/5 border-white/10 text-white hover:bg-white/10">Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteTrain} className="bg-red-600 hover:bg-red-700 text-white border-0">
              <Trash2 className="w-4 h-4 mr-2" /> Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
