/**
 * Client-side driver for background E/F media sync.
 *
 * The server processes employees in small batches so each HTTP request stays
 * short and progress is persisted in Google Drive/Supabase between batches.
 * The first request continues from the stored cursor, so closing the page
 * does not reset progress back to the first employees. This loop simply walks
 * the remaining batches while the page stays open; the table check itself is
 * never blocked by media downloads or OCR.
 */
let mediaSyncInFlight = false

const LOCKED_RETRY_DELAY_MS = 4_000
const MAX_LOCKED_RETRIES = 4

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function triggerEmployeeMediaSync(): void {
  if (typeof window === "undefined" || mediaSyncInFlight) return
  mediaSyncInFlight = true

  void (async () => {
    let offset: number | null = null
    let lockedRetries = 0
    for (let attempt = 0; attempt < 200; attempt++) {
      const response: Response = await fetch("/api/sync-employee-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(offset === null ? {} : { offset }),
        cache: "no-store",
      })
      if (!response.ok) return
      const data: {
        success?: boolean
        skipped?: string
        nextOffset?: number | string
        hasMore?: boolean
        uploadedDocuments?: number
        archivedDocuments?: number
        uploadedMedicalCards?: number
        updatedMedicalCards?: number
        removedMedicalCards?: number
        archivedEmployees?: number
      } | null = await response.json().catch(() => null)
      if (!data?.success) return
      if (data.skipped === "locked") {
        if (lockedRetries >= MAX_LOCKED_RETRIES) return
        lockedRetries += 1
        await wait(LOCKED_RETRY_DELAY_MS)
        continue
      }
      if (data.skipped) return
      lockedRetries = 0

      const changedCount =
        (Number(data.uploadedDocuments) || 0) +
        (Number(data.archivedDocuments) || 0) +
        (Number(data.uploadedMedicalCards) || 0) +
        (Number(data.updatedMedicalCards) || 0) +
        (Number(data.removedMedicalCards) || 0) +
        (Number(data.archivedEmployees) || 0)
      if (changedCount > 0 && typeof window !== "undefined") {
        window.dispatchEvent(new Event("employeeMediaSyncProgress"))
      }

      const nextOffset = Number(data.nextOffset)
      const hasMore = Boolean(data.hasMore)
      if (hasMore && Number.isFinite(nextOffset) && nextOffset > (offset ?? 0)) {
        offset = nextOffset
        continue
      }
      return
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      mediaSyncInFlight = false
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("employeeMediaSyncFinished"))
      }
    })
}
