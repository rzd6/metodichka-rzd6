import { NextRequest, NextResponse } from "next/server"
import { fetchMediaEmployeesFromSheet } from "@/lib/employee-media-sheet"
import { runEmployeeMediaSync } from "@/lib/employee-media-sync"

export const dynamic = "force-dynamic"
export const maxDuration = 300

const DEFAULT_BATCH_SIZE = 3

function parseNonNegativeInt(value: unknown, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10)
  if (!Number.isFinite(numeric) || numeric < 0) return fallback
  return Math.floor(numeric)
}

function getBatchSize(): number {
  const configured = Number(process.env.EMPLOYEE_MEDIA_SYNC_BATCH_SIZE ?? DEFAULT_BATCH_SIZE)
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_BATCH_SIZE
}

async function synchronize(request: NextRequest) {
  if (process.env.EMPLOYEE_MEDIA_SYNC_DISABLED === "1") {
    return NextResponse.json({ success: true, skipped: "disabled" })
  }

  let offset: number | undefined
  try {
    const body = await request.json()
    const rawOffset = (body as { offset?: unknown } | null)?.offset
    if (rawOffset !== undefined && rawOffset !== null) {
      offset = parseNonNegativeInt(rawOffset, 0)
    }
  } catch {
    // Empty or non-JSON body continues from the stored sync cursor.
  }

  try {
    const employees = await fetchMediaEmployeesFromSheet()
    const summary = await runEmployeeMediaSync(employees, {
      offset,
      limit: getBatchSize(),
    })
    console.log(
      "[sync-employee-media] batch result:",
      JSON.stringify({
        skipped: summary.skipped,
        offset,
        nextOffset: summary.nextOffset,
        hasMore: summary.hasMore,
        total: summary.totalEmployees,
        processed: summary.processedEmployees,
        uploadedDocuments: summary.uploadedDocuments,
        archivedDocuments: summary.archivedDocuments,
        uploadedMedicalCards: summary.uploadedMedicalCards,
        updatedMedicalCards: summary.updatedMedicalCards,
        removedMedicalCards: summary.removedMedicalCards,
        archivedEmployees: summary.archivedEmployees,
        warnings: summary.warnings.length,
        errors: summary.errors.length,
        durationMs: summary.durationMs,
      }),
    )
    return NextResponse.json({
      success: true,
      skipped: summary.skipped,
      total: summary.totalEmployees,
      processed: summary.processedEmployees,
      nextOffset: summary.nextOffset,
      hasMore: summary.hasMore,
      uploadedDocuments: summary.uploadedDocuments,
      archivedDocuments: summary.archivedDocuments,
      uploadedMedicalCards: summary.uploadedMedicalCards,
      updatedMedicalCards: summary.updatedMedicalCards,
      removedMedicalCards: summary.removedMedicalCards,
      archivedEmployees: summary.archivedEmployees,
      warnings: summary.warnings.slice(0, 10),
      errorCount: summary.errors.length,
      errors: summary.errors.slice(0, 5),
      durationMs: summary.durationMs,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("[sync-employee-media] failed:", message)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin")
  if (origin) {
    let originHost: string | null = null
    try {
      originHost = new URL(origin).host.toLowerCase()
    } catch {
      originHost = null
    }
    const acceptedHosts = [
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
      request.nextUrl.host,
    ]
      .flatMap((value) => (value ?? "").split(","))
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
    if (!originHost || !acceptedHosts.includes(originHost)) {
      return NextResponse.json({ error: "Запрос должен поступать с этого сайта" }, { status: 403 })
    }
  }
  return synchronize(request)
}
