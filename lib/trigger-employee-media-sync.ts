/**
 * Client-side driver for background E/F media sync.
 *
 * The server processes employees in small batches so each HTTP request stays
 * short and progress is persisted in Google Drive between batches. This loop
 * simply walks through the batches while the page stays open; the table check
 * itself is never blocked by media downloads or OCR.
 */
let mediaSyncInFlight = false

export function triggerEmployeeMediaSync(): void {
  if (typeof window === "undefined" || mediaSyncInFlight) return
  mediaSyncInFlight = true

  void (async () => {
    let offset = 0
    for (let attempt = 0; attempt < 200; attempt++) {
      const response = await fetch("/api/sync-employee-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offset }),
        cache: "no-store",
      })
      if (!response.ok) return
      const data = await response.json().catch(() => null)
      if (!data?.success || data.skipped || !data.hasMore) return
      const nextOffset = Number(data.nextOffset)
      if (!Number.isFinite(nextOffset) || nextOffset <= offset) return
      offset = nextOffset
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
