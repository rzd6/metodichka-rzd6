import { NextResponse } from "next/server"
import { fetchMediaEmployeesFromSheet } from "@/lib/employee-media-sheet"
import { fetchEmployeeMediaLinks, type EmployeeMediaLinkInfo } from "@/lib/employee-media-sync"

export const dynamic = "force-dynamic"
export const maxDuration = 60

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function GET() {
  const [sheetResult, mediaResult] = await Promise.allSettled([
    fetchMediaEmployeesFromSheet(),
    fetchEmployeeMediaLinks(),
  ])

  const warnings: string[] = []
  let sheetEmployees: string[] | null = null

  if (sheetResult.status === "fulfilled") {
    sheetEmployees = [
      ...new Set(
        sheetResult.value
          .map((employee) => employee.nickname.trim().toLowerCase())
          .filter(Boolean),
      ),
    ]
  } else {
    const message = errorMessage(sheetResult.reason)
    console.error("[employee-media-links] sheet membership failed:", message)
    warnings.push(`Не удалось определить сотрудников из таблицы: ${message}`)
  }

  if (sheetResult.status === "rejected" && mediaResult.status === "rejected") {
    return NextResponse.json(
      { success: false, error: errorMessage(mediaResult.reason), warnings: warnings.slice(0, 10) },
      { status: 500 },
    )
  }

  let employees: Record<string, EmployeeMediaLinkInfo> = {}
  if (mediaResult.status === "fulfilled") {
    employees = mediaResult.value.employees
    warnings.push(...mediaResult.value.warnings)
  } else {
    const message = errorMessage(mediaResult.reason)
    console.error("[employee-media-links] drive lookup failed:", message)
    warnings.push(`Не удалось получить медиа из Google Drive: ${message}`)
  }

  return NextResponse.json(
    {
      success: true,
      employees,
      sheetEmployees,
      warningCount: warnings.length,
      warnings: warnings.slice(0, 10),
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}
