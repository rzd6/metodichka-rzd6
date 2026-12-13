import { NextResponse } from "next/server"
import { getSupabaseServer } from "@/lib/supabase-server"

export const dynamic = "force-dynamic"

const REPORT_PREFIX = "global_weekly_report:"
const MAX_ENTRY_BYTES = 48_000

type GlobalWeeklyEntry = {
  id: string
  userNickname: string
  [key: string]: unknown
}

function isValidEntry(value: unknown): value is GlobalWeeklyEntry {
  if (!value || typeof value !== "object") return false
  const entry = value as Record<string, unknown>
  return typeof entry.id === "string" && entry.id.length > 0 && entry.id.length <= 100
    && typeof entry.userNickname === "string" && entry.userNickname.length > 0 && entry.userNickname.length <= 100
    && new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_ENTRY_BYTES
}

async function verifyUser(username: unknown, password: unknown) {
  if (typeof username !== "string" || !username.trim() || typeof password !== "string" || !password) return null
  const { data, error } = await getSupabaseServer()
    .from("users")
    .select("id,username,position,secondary_role")
    .eq("username", username.trim())
    .eq("password", password)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const user = await verifyUser(body.username, body.password)
    if (!user) return NextResponse.json({ error: "Учетные данные не подтверждены" }, { status: 401 })

    if (body.action === "list") {
      const { data, error } = await getSupabaseServer()
        .from("app_settings")
        .select("key,value")
        .like("key", `${REPORT_PREFIX}%`)
        .order("updated_at", { ascending: true })
      if (error) throw error
      const entries = (data ?? []).flatMap((row: { value: string }) => {
        try {
          const entry = JSON.parse(row.value)
          return isValidEntry(entry) ? [entry] : []
        } catch {
          return []
        }
      })
      return NextResponse.json({ data: entries }, { headers: { "Cache-Control": "no-store" } })
    }

    if (!isValidEntry(body.entry) || body.entry.userNickname !== user.username) {
      return NextResponse.json({ error: "Некорректная запись отчёта" }, { status: 400 })
    }

    const { error } = await getSupabaseServer().from("app_settings").upsert({
      key: `${REPORT_PREFIX}${body.entry.id}`,
      value: JSON.stringify(body.entry),
      updated_at: new Date().toISOString(),
    }, { onConflict: "key" })
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save report" }, { status: 500 })
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json()
    const user = await verifyUser(body.username, body.password)
    if (!user) return NextResponse.json({ error: "Учетные данные не подтверждены" }, { status: 401 })
    if (typeof body.id !== "string" || body.id.length > 100) {
      return NextResponse.json({ error: "Некорректный идентификатор записи" }, { status: 400 })
    }

    const key = `${REPORT_PREFIX}${body.id}`
    const db = getSupabaseServer()
    const { data: row, error: readError } = await db.from("app_settings").select("value").eq("key", key).maybeSingle()
    if (readError) throw readError
    if (!row) return NextResponse.json({ success: true })

    let entry: unknown
    try {
      entry = JSON.parse(row.value)
    } catch {
      return NextResponse.json({ error: "Запись отчёта повреждена" }, { status: 409 })
    }
    const assignedRoles = new Set<string>([String(user.position ?? "")])
    try {
      const storedRoles = JSON.parse(user.secondary_role ?? "null")
      if (Array.isArray(storedRoles?.roles)) {
        for (const role of storedRoles.roles) if (typeof role === "string") assignedRoles.add(role)
      }
      if (typeof storedRoles?.secondaryRole === "string") assignedRoles.add(storedRoles.secondaryRole)
    } catch {
      if (typeof user.secondary_role === "string") assignedRoles.add(user.secondary_role)
    }
    const canModerate = ["Руководство", "Администратор", "Тех. Администратор"].some((role) => assignedRoles.has(role))
    if (!isValidEntry(entry) || (entry.userNickname !== user.username && !canModerate)) {
      return NextResponse.json({ error: "Недостаточно прав для удаления этой записи" }, { status: 403 })
    }

    const { data: deletedRows, error } = await db.from("app_settings").delete().eq("key", key).select("key")
    if (error) throw error
    if (!deletedRows?.length) {
      return NextResponse.json({ error: "Запись не удалена. Обновите список и попробуйте ещё раз." }, { status: 409 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to delete report" }, { status: 500 })
  }
}
