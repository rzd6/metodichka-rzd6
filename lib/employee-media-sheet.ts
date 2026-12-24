import { google } from "googleapis"
import { GoogleAuth } from "google-auth-library"
import { EMPLOYEE_SPREADSHEET_ID, EMPLOYEE_SHEET_NAME } from "./employee-sheet"
import type { MediaEmployeeInput } from "./employee-media-sync"

const SERVICE_ACCOUNT_EMAIL = "rzd6-metodichka@rzd-metodichka.iam.gserviceaccount.com"

function getSheetsAuth() {
  let privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  if (!privateKey) throw new Error("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY не задан")
  privateKey = privateKey
    .replace(/^\$'([\s\S]*)'$/, "$1")
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n")
  if (!privateKey.includes("-----BEGIN")) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY имеет неверный формат (не содержит BEGIN PRIVATE KEY)")
  }
  return new GoogleAuth({
    credentials: {
      client_email: SERVICE_ACCOUNT_EMAIL,
      private_key: privateKey,
    },
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  })
}

/** Same heuristic as /api/sync-from-sheets: skip headers, section separators and totals rows. */
function isSectionRow(nickname: string, positionRaw: string): boolean {
  if (!nickname) return true
  if (/общее количество/i.test(nickname)) return true
  if (/дирекция|руководящий|отдел|^ЦдУД$|^ПТО$/i.test(nickname)) return true
  if (/никнейм|ранг|должность/i.test(nickname)) return true
  if (!positionRaw || /должность|ранг|никнейм/i.test(positionRaw)) return true
  return false
}

/**
 * Reads only the columns required for media sync (A — никнейм, C — должность для
 * фильтра служебных строк, E — личные данные, F — мед.карта с датой и ссылкой).
 */
export async function fetchMediaEmployeesFromSheet(): Promise<MediaEmployeeInput[]> {
  const auth = getSheetsAuth()
  const sheetsApi = google.sheets({ version: "v4", auth })

  let response
  for (let attempt = 0; ; attempt++) {
    try {
      response = await sheetsApi.spreadsheets.get({
        spreadsheetId: EMPLOYEE_SPREADSHEET_ID,
        includeGridData: true,
        ranges: [`'${EMPLOYEE_SHEET_NAME}'!A:F`],
        fields: "sheets(data(rowData(values(formattedValue,userEnteredValue,hyperlink))))",
      })
      break
    } catch (error: any) {
      const status = error?.response?.status ?? error?.code
      const transient =
        status === 429 ||
        (typeof status === "number" && status >= 500) ||
        ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"].includes(String(status))
      if (!transient || attempt >= 2) throw error
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }

  const sheetData = response.data.sheets?.[0]
  const rowData: any[] = sheetData?.data?.[0]?.rowData ?? []
  const employees: MediaEmployeeInput[] = []

  for (const row of rowData) {
    const cells: any[] = row?.values ?? []
    const getCellText = (idx: number) =>
      String(cells[idx]?.formattedValue ?? cells[idx]?.userEnteredValue?.stringValue ?? "").trim()
    const getCellHyperlink = (idx: number): string | null => {
      const cell = cells[idx]
      if (!cell) return null
      if (cell.hyperlink) return String(cell.hyperlink).trim()
      const formula = cell.userEnteredValue?.formulaValue ?? ""
      const match = String(formula).match(/HYPERLINK\("([^"]+)"/i)
      if (match) return match[1].trim()
      const text = getCellText(idx)
      if (/https?:\/\//i.test(text)) return text
      return null
    }

    const nickname = getCellText(0)
    const positionRaw = getCellText(2)
    if (isSectionRow(nickname, positionRaw)) continue

    const medicalCardExpiry = getCellText(5)
    employees.push({
      nickname,
      documentsUrl: getCellHyperlink(4),
      medicalCardUrl: getCellHyperlink(5),
      medicalCardExpiry: medicalCardExpiry || null,
    })
  }

  return employees
}
