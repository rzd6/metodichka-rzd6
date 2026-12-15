import { NextResponse } from "next/server"
import { google } from "googleapis"
import { GoogleAuth } from "google-auth-library"
import { getSupabaseServer } from "@/lib/supabase-server"
import { EMPLOYEE_SPREADSHEET_ID, EMPLOYEE_SHEET_RANGE } from "@/lib/employee-sheet"
const SERVICE_ACCOUNT_EMAIL = "rzd6-metodichka@rzd-metodichka.iam.gserviceaccount.com"
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly"

function createSheetsAuth() {
  let privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  if (!privateKey) throw new Error("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY не задан")
  privateKey = privateKey
    .replace(/^\$'([\s\S]*)'$/, "$1")
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n")
  if (!privateKey.includes("-----BEGIN")) throw new Error("Неверный формат ключа Google Sheets")

  return new GoogleAuth({
    credentials: { client_email: SERVICE_ACCOUNT_EMAIL, private_key: privateKey },
    scopes: [SHEETS_SCOPE],
  })
}

export async function POST(request: Request) {
  let stage = "проверка учетной записи"
  try {
    const body = await request.json()
    const username = typeof body.username === "string" ? body.username.trim() : ""
    const password = typeof body.password === "string" ? body.password : ""
    if (!username || username.length > 100 || !password || password.length > 200) {
      return NextResponse.json({ error: "Учетные данные не подтверждены" }, { status: 401 })
    }

    const { data: user, error: userError } = await getSupabaseServer()
      .from("users")
      .select("id")
      .eq("username", username)
      .eq("password", password)
      .maybeSingle()
    if (userError) throw userError
    if (!user) return NextResponse.json({ error: "Учетные данные не подтверждены" }, { status: 401 })

    stage = "чтение листа «Сотрудники»"
    const sheets = google.sheets({ version: "v4", auth: createSheetsAuth() })
    const { data } = await sheets.spreadsheets.values.get({
      spreadsheetId: EMPLOYEE_SPREADSHEET_ID,
      range: EMPLOYEE_SHEET_RANGE,
    })
    const rows = (data.values ?? []).flatMap((row) => {
      const nickname = String(row[0] ?? "").trim()
      if (!nickname || /никнейм|общее количество|дирекция|руководящий|отдел/i.test(nickname)) return []
      return [{
        nickname,
        position: String(row[2] ?? "").trim(),
        warnings: String(row[12] ?? "").trim(),
        reprimands: String(row[13] ?? "").trim(),
      }]
    })

    return NextResponse.json({ data: rows }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[order-sheet-data] failed during ${stage}:`, message)
    return NextResponse.json({ error: `Не удалось выполнить этап: ${stage}` }, { status: 500 })
  }
}
