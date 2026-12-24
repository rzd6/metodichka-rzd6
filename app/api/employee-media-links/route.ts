import { NextResponse } from "next/server"
import { fetchEmployeeMediaLinks } from "@/lib/employee-media-sync"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function GET() {
  try {
    const result = await fetchEmployeeMediaLinks()
    return NextResponse.json(
      {
        success: true,
        employees: result.employees,
        warningCount: result.warnings.length,
        warnings: result.warnings.slice(0, 10),
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("[employee-media-links] failed:", message)
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}
