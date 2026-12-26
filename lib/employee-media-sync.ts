import { createHash, randomUUID } from "node:crypto"
import { PassThrough } from "node:stream"
import { google, type drive_v3 } from "googleapis"
import { getSupabaseServer } from "./supabase-server"
import { listRemoteImages, type DownloadedImage, type RemoteImage } from "./employee-media-hosts"

export const MEDICAL_CARDS_FOLDER_ID = "1XKYb-hsMOstAj3hz54akWhtUhGKSlT_J"
export const DOCUMENTS_FOLDER_ID = "1RnBWq3UyG6YvWSUZkl7Dk_clhBOSjSBY"

const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder"
const ARCHIVE_FOLDER_NAME = "Архив"
const OCR_TEMP_FOLDER_NAME = "_service_ocr_tmp_v1"
const DOCUMENT_CLASSIFIER_VERSION = "v1"
const MEDIA_SYNC_LOCK_KEY = "employee_media_sync_lock"
const MEDIA_SYNC_LAST_RUN_KEY = "employee_media_sync_last_run_at"
const MEDIA_SYNC_CURSOR_KEY = "employee_media_sync_cursor"
const DEFAULT_LOCK_TTL_MS = 90 * 1000
const LOCK_HEARTBEAT_MS = 30 * 1000
const DEFAULT_COOLDOWN_MS = 60 * 1000
const DEFAULT_CONCURRENCY = 2

export type DocumentType = "passport" | "statistics" | "employment" | "drivers_license"

export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  passport: "Паспорт",
  statistics: "Статистика",
  employment: "Трудовая книжка",
  drivers_license: "Водительское Удостоверение",
}

const DOCUMENT_TYPES = Object.keys(DOCUMENT_LABELS) as DocumentType[]

export interface MediaEmployeeInput {
  nickname: string
  documentsUrl?: string | null
  medicalCardUrl?: string | null
  medicalCardExpiry?: string | null
}

export interface EmployeeMediaSyncSummary {
  skipped?: "locked" | "cooldown"
  employees: number
  totalEmployees: number
  nextOffset: number
  hasMore: boolean
  processedEmployees: number
  uploadedDocuments: number
  archivedDocuments: number
  uploadedMedicalCards: number
  updatedMedicalCards: number
  removedMedicalCards: number
  archivedEmployees: number
  warnings: string[]
  errors: string[]
  durationMs: number
}

export interface EmployeeMediaSyncOptions {
  medicalFolderId?: string
  documentsFolderId?: string
  drive?: drive_v3.Drive
  useLock?: boolean
  force?: boolean
  cooldownMs?: number
  lockTtlMs?: number
  concurrency?: number
  pageTimeoutMs?: number
  logger?: (message: string, ...args: unknown[]) => void
  /** Index of the first employee in this invocation (batched background sync). */
  offset?: number
  /** Maximum number of employees processed in this invocation. */
  limit?: number
  /** Archive folders of employees missing from the sheet (only when the sheet snapshot is complete). */
  archiveInactive?: boolean
}

interface DriveFileInfo {
  id: string
  name: string
  mimeType?: string | null
  size?: string | null
  md5Checksum?: string | null
  modifiedTime?: string | null
  appProperties?: Record<string, string> | null
}

interface SyncContext {
  drive: drive_v3.Drive
  documentsRootId: string
  medicalRootId: string
  archiveRoot: DriveFileInfo
  docsRootFolders: Map<string, DriveFileInfo>
  medicalByName: Map<string, DriveFileInfo>
  ocr: OcrSession
  summary: EmployeeMediaSyncSummary
  log: (message: string, ...args: unknown[]) => void
  warn: (message: string, ...args: unknown[]) => void
  pageTimeoutMs?: number
}

interface OcrSession {
  classify: (image: DownloadedImage, filename?: string) => Promise<DocumentType | null>
  cleanup: () => Promise<void>
}

// ─── Small utilities ──────────────────────────────────────────────────────────

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex")
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

function shortHash(value: string): string {
  return createHash("sha1").update(value).digest("hex")
}

function safePropertyValue(value: string, maxBytes = 124): string {
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value
  let result = ""
  for (const char of value) {
    if (Buffer.byteLength(result + char, "utf8") > maxBytes) break
    result += char
  }
  return result
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").trim()
}

function folderKey(value: string): string {
  return normalizeText(value).toLowerCase()
}

function normalizeUrl(value: string | null | undefined): string | null {
  const trimmed = normalizeText(value)
  if (!trimmed) return null
  return /^https?:\/\//i.test(trimmed) ? trimmed : null
}

function formatTimestamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
}

function extensionForMimeType(mimeType?: string | null): string {
  const mime = String(mimeType ?? "").toLowerCase().split(";")[0].trim()
  switch (mime) {
    case "image/png":
      return ".png"
    case "image/jpeg":
    case "image/jpg":
      return ".jpg"
    case "image/webp":
      return ".webp"
    case "image/gif":
      return ".gif"
    case "image/bmp":
      return ".bmp"
    default:
      return ""
  }
}

function isFolder(file: { mimeType?: string | null }): boolean {
  return file.mimeType === FOLDER_MIME_TYPE
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, limit), items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) return
      await worker(items[index], index)
    }
  })
  await Promise.all(workers)
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

// ─── Document classification (Google Drive OCR text) ──────────────────────────

export function classifyDocumentText(rawText: string): DocumentType | null {
  if (!rawText || !rawText.trim()) return null
  let text = rawText
    .toUpperCase()
    .replace(/Ё/g, "Е")
    .replace(/[^A-ZА-Я0-9]+/g, " ")
  // Map common Latin OCR lookalikes to Cyrillic before matching keywords.
  text = text
    .replace(/A/g, "А")
    .replace(/B/g, "В")
    .replace(/C/g, "С")
    .replace(/E/g, "Е")
    .replace(/H/g, "Н")
    .replace(/K/g, "К")
    .replace(/M/g, "М")
    .replace(/O/g, "О")
    .replace(/P/g, "Р")
    .replace(/T/g, "Т")
    .replace(/X/g, "Х")
  text = ` ${text.replace(/\s+/g, " ").trim()} `

  const scores: Record<DocumentType, number> = {
    passport: 0,
    statistics: 0,
    employment: 0,
    drivers_license: 0,
  }
  const has = (needle: string) => text.includes(` ${needle} `) || text.includes(needle)

  // Passport
  if (has("РЕСПУБЛИКА ПРОВИНЦИЯ")) scores.passport += 2
  if (has("ДАТА ВЫДАЧИ")) scores.passport += 3
  if (has("СЕМЕЙНОЕ ПОЛОЖЕНИЕ")) scores.passport += 3
  if (has("УРОВЕНЬ")) scores.passport += 1
  if (has("ФАМИЛИЯ")) scores.passport += 1
  if (/(?:^| )ПАСПОРТ(?: |$)/.test(text)) scores.passport += 2
  if (has("ДАТА РОЖДЕНИЯ")) scores.passport += 2

  // Driver's (transport) license
  if (has("ТРАНСПОРТНОЕ УДОСТОВЕРЕНИЕ")) scores.drivers_license += 6
  if (has("ВОДИТЕЛЬСКОЕ УДОСТОВЕРЕНИЕ")) scores.drivers_license += 6
  if (has("ГОРОД ВЫДАЧИ")) scores.drivers_license += 3
  if (has("НОМЕР ПАСПОРТА")) scores.drivers_license += 2
  if (has("ИМЯ ФАМИЛИЯ")) scores.drivers_license += 2

  // Employment record
  if (has("ТРУДОВАЯ КАРТОЧКА")) scores.employment += 6
  if (has("ТРУДОВАЯ КНИЖКА")) scores.employment += 6
  if (has("ГРАЖДАНИНА РЕСПУБЛИКИ ПРОВИНЦИИ")) scores.employment += 3
  if (has("ДАТА ПРИЕМА")) scores.employment += 3
  if (text.includes(" ДАТА УВОЛЬНЕН")) scores.employment += 2
  if (text.includes(" ПРИЧИНА УВОЛЬНЕН")) scores.employment += 2
  if (has("СТРУКТУРА")) scores.employment += 1
  if (has("ДОЛЖНОСТЬ")) scores.employment += 1
  if (has("ОЧС СТАТУС")) scores.employment += 1

  // Statistics screen
  if (has("СТАТИСТИКА")) scores.statistics += 4
  if (has("О ПЕРСОНАЖЕ")) scores.statistics += 3
  if (has("ВАШ НИКНЕЙМ")) scores.statistics += 3
  if (has("ВАШ БАНКОВСКИЙ СЧЕТ")) scores.statistics += 3
  if (has("ДАТА И ВРЕМЯ РЕГИСТРАЦИИ")) scores.statistics += 3
  if (has("ЛИЧНАЯ ИНФОРМАЦИЯ")) scores.statistics += 2
  if (has("ВОЕННЫЙ БИЛЕТ")) scores.statistics += 1

  let bestType: DocumentType | null = null
  let bestScore = 0
  for (const type of DOCUMENT_TYPES) {
    if (scores[type] > bestScore) {
      bestScore = scores[type]
      bestType = type
    }
  }
  return bestScore >= 6 ? bestType : null
}

export function documentTypeFromLabel(name: string): DocumentType | null {
  const normalized = name
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]+/g, " ")
    .trim()
  if (normalized === "паспорт") return "passport"
  if (normalized === "статистика") return "statistics"
  if (normalized === "трудовая книжка" || normalized === "трудовая карточка") return "employment"
  if (normalized === "водительское удостоверение" || normalized === "транспортное удостоверение") return "drivers_license"
  return null
}

// ─── Google Drive helpers ─────────────────────────────────────────────────────

function getMediaDriveClient(): drive_v3.Drive {
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!refreshToken || !clientId || !clientSecret) {
    throw new Error("Для загрузки в Google Drive не настроены GOOGLE_REFRESH_TOKEN, GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET")
  }
  const auth = new google.auth.OAuth2(clientId, clientSecret)
  auth.setCredentials({ refresh_token: refreshToken })
  return google.drive({ version: "v3", auth })
}

function getDriveErrorStatus(error: unknown): number | undefined {
  const candidate = error as { response?: { status?: number }; code?: number | string } | null
  if (candidate?.response?.status) return candidate.response.status
  if (typeof candidate?.code === "number") return candidate.code
  return undefined
}

async function withDriveRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      const status = getDriveErrorStatus(error)
      const retryable =
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        status === undefined
      if (attempt >= attempts || !retryable) throw error
      await sleep(400 * attempt)
    }
  }
  throw lastError
}

async function listChildren(drive: drive_v3.Drive, parentId: string): Promise<DriveFileInfo[]> {
  const files: DriveFileInfo[] = []
  let pageToken: string | undefined
  do {
    const response = await withDriveRetry(() =>
      drive.files.list({
        q: `'${parentId}' in parents and trashed = false`,
        fields:
          "nextPageToken, files(id,name,mimeType,size,md5Checksum,modifiedTime,appProperties)",
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      }),
    )
    for (const file of response.data.files ?? []) {
      if (!file.id) continue
      files.push({
        id: file.id,
        name: file.name ?? "",
        mimeType: file.mimeType,
        size: file.size,
        md5Checksum: file.md5Checksum,
        modifiedTime: file.modifiedTime,
        appProperties: (file.appProperties ?? undefined) as Record<string, string> | undefined,
      })
    }
    pageToken = response.data.nextPageToken ?? undefined
  } while (pageToken)
  return files
}

function fileFields() {
  return "id,name,mimeType,size,md5Checksum,modifiedTime,appProperties"
}

async function createFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId: string,
  appProperties?: Record<string, string>,
): Promise<DriveFileInfo> {
  const response = await withDriveRetry(() =>
    drive.files.create({
      requestBody: {
        name,
        mimeType: FOLDER_MIME_TYPE,
        parents: [parentId],
        ...(appProperties ? { appProperties } : {}),
      },
      fields: fileFields(),
      supportsAllDrives: true,
    }),
  )
  return response.data as DriveFileInfo
}

async function updateFileProperties(
  drive: drive_v3.Drive,
  fileId: string,
  appProperties: Record<string, string>,
  name?: string,
): Promise<DriveFileInfo> {
  const response = await withDriveRetry(() =>
    drive.files.update({
      fileId,
      requestBody: {
        ...(name ? { name } : {}),
        appProperties,
      },
      fields: fileFields(),
      supportsAllDrives: true,
    }),
  )
  return response.data as DriveFileInfo
}

function streamFromBuffer(buffer: Buffer): PassThrough {
  const stream = new PassThrough()
  stream.end(buffer)
  return stream
}

async function uploadImageFile(
  drive: drive_v3.Drive,
  input: {
    parentId: string
    name: string
    image: DownloadedImage
    appProperties: Record<string, string>
  },
): Promise<DriveFileInfo> {
  const response = await withDriveRetry(
    () =>
      drive.files.create({
        requestBody: {
          name: input.name,
          parents: [input.parentId],
          appProperties: input.appProperties,
        },
        media: {
          mimeType: input.image.mimeType,
          body: streamFromBuffer(input.image.buffer),
        },
        fields: fileFields(),
        supportsAllDrives: true,
      }),
    3,
  )
  return response.data as DriveFileInfo
}

async function updateImageFile(
  drive: drive_v3.Drive,
  fileId: string,
  input: {
    name?: string
    image: DownloadedImage
    appProperties: Record<string, string>
  },
): Promise<DriveFileInfo> {
  const response = await withDriveRetry(
    () =>
      drive.files.update({
        fileId,
        requestBody: {
          ...(input.name ? { name: input.name } : {}),
          mimeType: input.image.mimeType,
          appProperties: input.appProperties,
        },
        media: {
          mimeType: input.image.mimeType,
          body: streamFromBuffer(input.image.buffer),
        },
        fields: fileFields(),
        supportsAllDrives: true,
      }),
    3,
  )
  return response.data as DriveFileInfo
}

async function moveFile(
  drive: drive_v3.Drive,
  fileId: string,
  input: {
    addParents: string
    removeParents: string
    name?: string
    appProperties?: Record<string, string>
  },
): Promise<void> {
  await withDriveRetry(() =>
    drive.files.update({
      fileId,
      addParents: input.addParents,
      removeParents: input.removeParents,
      requestBody: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.appProperties ? { appProperties: input.appProperties } : {}),
      },
      fields: "id,parents",
      supportsAllDrives: true,
    }),
  )
}

async function deleteFile(drive: drive_v3.Drive, fileId: string): Promise<void> {
  await withDriveRetry(() => drive.files.delete({ fileId, supportsAllDrives: true }), 2)
}

// ─── OCR session ──────────────────────────────────────────────────────────────

function createOcrSession(
  drive: drive_v3.Drive,
  documentsRootId: string,
  log: (message: string, ...args: unknown[]) => void,
): OcrSession {
  let tempFolder: DriveFileInfo | null = null
  let ensurePromise: Promise<DriveFileInfo> | null = null
  let cleanedUp = false

  const ensureTempFolder = () => {
    if (!ensurePromise) {
      ensurePromise = (async () => {
        const rootChildren = await listChildren(drive, documentsRootId)
        let folder = rootChildren.find(
          (child) => isFolder(child) && child.appProperties?.kind === "media_sync_ocr_temp",
        )
        if (!folder) {
          folder = await createFolder(drive, OCR_TEMP_FOLDER_NAME, documentsRootId, {
            kind: "media_sync_ocr_temp",
          })
        }
        // Remove leftovers from a previous interrupted run.
        try {
          const staleChildren = await listChildren(drive, folder.id)
          for (const child of staleChildren) {
            await deleteFile(drive, child.id).catch(() => undefined)
          }
        } catch (error) {
          log("[employee-media-sync] не удалось очистить временную папку OCR:", errorMessage(error))
        }
        tempFolder = folder
        return folder
      })()
      ensurePromise.catch(() => {
        ensurePromise = null
      })
    }
    return ensurePromise
  }

  return {
    classify: async (image, filename) => {
      const folder = await ensureTempFolder()
      const docName = `ocr-${Date.now()}-${randomUUID().slice(0, 8)}-${(filename ?? "image").slice(0, 40)}`
      let docId: string | null = null
      try {
        const created = await withDriveRetry(() =>
          drive.files.create({
            requestBody: {
              name: docName,
              mimeType: "application/vnd.google-apps.document",
              parents: [folder.id],
              appProperties: { kind: "media_sync_ocr_item" },
            },
            media: {
              mimeType: image.mimeType,
              body: streamFromBuffer(image.buffer),
            },
            ocrLanguage: "ru",
            fields: "id",
            supportsAllDrives: true,
          }),
        )
        docId = created.data.id ?? null
        if (!docId) throw new Error("Google Drive не вернул ID OCR-документа")
        const exported = await withDriveRetry(() =>
          drive.files.export(
            { fileId: docId!, mimeType: "text/plain" },
            { responseType: "text" },
          ),
        )
        const text = typeof exported.data === "string" ? exported.data : String(exported.data ?? "")
        return classifyDocumentText(text)
      } finally {
        if (docId) {
          await deleteFile(drive, docId).catch((error) => {
            log("[employee-media-sync] не удалось удалить временный OCR-документ:", errorMessage(error))
          })
        }
      }
    },
    cleanup: async () => {
      if (cleanedUp) return
      cleanedUp = true
      if (!ensurePromise) return
      try {
        await ensurePromise
      } catch (error) {
        log("[employee-media-sync] временная папка OCR не создавалась:", errorMessage(error))
      }
      if (!tempFolder) return
      const folderId = (tempFolder as DriveFileInfo).id
      try {
        const children = await listChildren(drive, folderId)
        for (const child of children) {
          await deleteFile(drive, child.id).catch(() => undefined)
        }
        await deleteFile(drive, folderId)
      } catch (error) {
        log("[employee-media-sync] не удалось удалить временную папку OCR:", errorMessage(error))
      }
    },
  }
}

// ─── Documents sync ───────────────────────────────────────────────────────────

function computeListingDigest(link: string, items: RemoteImage[]): string {
  const keys = items.map((item) => item.sourceKey).sort()
  return shortHash(`${DOCUMENT_CLASSIFIER_VERSION}\n${link}\n${keys.join("\n")}`)
}

function sourceKeyProperty(item: RemoteImage): string {
  return shortHash(item.sourceKey)
}

async function ensureEmployeeDocumentsFolder(
  nickname: string,
  ctx: SyncContext,
): Promise<DriveFileInfo> {
  const key = folderKey(nickname)
  const existing = ctx.docsRootFolders.get(key)
  if (existing) return existing
  const created = await createFolder(ctx.drive, nickname, ctx.documentsRootId, {
    kind: "employee_documents",
    employee: safePropertyValue(nickname),
  })
  ctx.docsRootFolders.set(key, created)
  return created
}

async function ensureEmployeeArchiveFolder(
  employeeFolder: DriveFileInfo,
  nickname: string,
  ctx: SyncContext,
  cache: { archiveFolder: DriveFileInfo | null; archiveNames: Set<string>; archiveKeys: Set<string>; loaded: boolean },
): Promise<DriveFileInfo> {
  if (cache.archiveFolder) return cache.archiveFolder
  const children = await listChildren(ctx.drive, employeeFolder.id)
  const existing = children.find(
    (child) =>
      isFolder(child) &&
      (child.name === ARCHIVE_FOLDER_NAME || child.appProperties?.kind === "employee_documents_archive"),
  )
  if (existing) {
    cache.archiveFolder = existing
    if (!cache.loaded) {
      const archiveChildren = await listChildren(ctx.drive, existing.id)
      cache.loaded = true
      for (const child of archiveChildren) {
        cache.archiveNames.add(child.name)
        const key = child.appProperties?.sourceKey
        if (key) cache.archiveKeys.add(key)
      }
    }
    return existing
  }
  const created = await createFolder(ctx.drive, ARCHIVE_FOLDER_NAME, employeeFolder.id, {
    kind: "employee_documents_archive",
    employee: safePropertyValue(nickname),
  })
  cache.archiveFolder = created
  cache.loaded = true
  return created
}

async function processEmployeeDocuments(employee: MediaEmployeeInput, ctx: SyncContext): Promise<void> {
  const nickname = employee.nickname.trim()
  if (!nickname) return

  const nicknameKey = folderKey(nickname)
  const existingFolder = ctx.docsRootFolders.get(nicknameKey) ?? null
  let folder: DriveFileInfo
  if (existingFolder) {
    folder = existingFolder
  } else {
    try {
      folder = await ensureEmployeeDocumentsFolder(nickname, ctx)
    } catch (error) {
      const message = `Документы ${nickname}: не удалось создать папку на Диске (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
      return
    }
  }

  // Папка сотрудника должна существовать на Диске даже без ссылки или документов,
  // чтобы недостающие документы было видно и можно было загрузить вручную.
  const link = normalizeUrl(employee.documentsUrl)
  if (!link) return

  let listing
  try {
    listing = await listRemoteImages(link, { drive: ctx.drive, pageTimeoutMs: ctx.pageTimeoutMs })
  } catch (error) {
    const message = `Документы ${nickname}: не удалось прочитать ссылку (${errorMessage(error)}). Сохранённые файлы не изменены.`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
    return
  }
  if (listing.items.length === 0) {
    const message = `Документы ${nickname}: по ссылке нет изображений. Сохранённые файлы не изменены.`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
    return
  }

  const digest = computeListingDigest(link, listing.items)
  if (folder.appProperties?.listingDigest === digest) {
    return
  }

  let children: DriveFileInfo[] = []
  if (existingFolder) {
    try {
      children = await listChildren(ctx.drive, folder.id)
    } catch (error) {
      const message = `Документы ${nickname}: не удалось прочитать папку на Диске (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
      return
    }
  }

  const currentByType = new Map<DocumentType, DriveFileInfo>()
  const knownSourceKeys = new Set<string>()

  for (const child of children) {
    if (isFolder(child)) continue
    const props = child.appProperties ?? {}
    if (props.sourceKey) knownSourceKeys.add(props.sourceKey)
    let docType: DocumentType | null = null
    if (props.docType && DOCUMENT_TYPES.includes(props.docType as DocumentType)) {
      docType = props.docType as DocumentType
    } else {
      docType = documentTypeFromLabel(child.name)
    }
    if (docType && !currentByType.has(docType)) {
      currentByType.set(docType, child)
    }
  }

  const archiveCache: {
    archiveFolder: DriveFileInfo | null
    archiveNames: Set<string>
    archiveKeys: Set<string>
    loaded: boolean
  } = {
    archiveFolder: null,
    archiveNames: new Set(),
    archiveKeys: new Set(),
    loaded: false,
  }
  const existingArchiveFolder = children.find(
    (child) =>
      isFolder(child) &&
      (child.name === ARCHIVE_FOLDER_NAME || child.appProperties?.kind === "employee_documents_archive"),
  )
  if (existingArchiveFolder) {
    archiveCache.archiveFolder = existingArchiveFolder
    try {
      const archiveChildren = await listChildren(ctx.drive, existingArchiveFolder.id)
      archiveCache.loaded = true
      for (const child of archiveChildren) {
        archiveCache.archiveNames.add(child.name)
        const key = child.appProperties?.sourceKey
        if (key) archiveCache.archiveKeys.add(key)
      }
    } catch (error) {
      ctx.warn(`[employee-media-sync] Документы ${nickname}: не удалось прочитать архив:`, errorMessage(error))
    }
  }

  let hadFailures = false

  for (const item of listing.items) {
    const itemPropertyKey = sourceKeyProperty(item)
    if (knownSourceKeys.has(itemPropertyKey) || archiveCache.archiveKeys.has(itemPropertyKey)) {
      continue
    }

    let image: DownloadedImage
    try {
      image = await item.download()
    } catch (error) {
      hadFailures = true
      const message = `Документы ${nickname}: не удалось скачать изображение (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
      continue
    }

    const labelDocType = item.filename ? documentTypeFromLabel(item.filename) : null
    let docType: DocumentType | null = null
    try {
      docType = await ctx.ocr.classify(image, item.filename)
    } catch (error) {
      if (labelDocType) {
        docType = labelDocType
      } else {
        hadFailures = true
        const message = `Документы ${nickname}: не удалось распознать изображение (${errorMessage(error)})`
        ctx.summary.warnings.push(message)
        ctx.warn(`[employee-media-sync] ${message}`)
        continue
      }
    }
    if (!docType) docType = labelDocType
    if (!docType) {
      ctx.log(`[employee-media-sync] Документы ${nickname}: изображение не похоже ни на один документ — пропущено`)
      continue
    }

    const contentHash = sha256(image.buffer)
    const existing = currentByType.get(docType)
    if (existing?.appProperties?.sourceHash === contentHash) {
      knownSourceKeys.add(itemPropertyKey)
      continue
    }

    const now = new Date().toISOString()
    const appProperties: Record<string, string> = {
      kind: "employee_document",
      employee: safePropertyValue(nickname),
      docType,
      sourceKey: itemPropertyKey,
      sourceHash: contentHash,
      syncedAt: now,
    }

    let uploaded: DriveFileInfo
    try {
      uploaded = await uploadImageFile(ctx.drive, {
        parentId: folder.id,
        name: DOCUMENT_LABELS[docType],
        image,
        appProperties,
      })
    } catch (error) {
      hadFailures = true
      const message = `Документы ${nickname}: не удалось загрузить «${DOCUMENT_LABELS[docType]}» (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
      continue
    }

    ctx.summary.uploadedDocuments++

    if (existing) {
      try {
        const archiveFolder = await ensureEmployeeArchiveFolder(folder, nickname, ctx, archiveCache)
        let archiveName = `${DOCUMENT_LABELS[docType]}_${formatTimestamp(new Date())}${
          extensionForMimeType(existing.mimeType) || ""
        }`
        let suffix = 2
        while (archiveCache.archiveNames.has(archiveName)) {
          archiveName = `${DOCUMENT_LABELS[docType]}_${formatTimestamp(new Date())}_${suffix++}${
            extensionForMimeType(existing.mimeType) || ""
          }`
        }
        const archivedProps: Record<string, string> = {
          ...(existing.appProperties ?? {}),
          kind: "employee_document_archived",
          docType,
          archivedAt: now,
          archivedReason: "replaced",
        }
        await moveFile(ctx.drive, existing.id, {
          addParents: archiveFolder.id,
          removeParents: folder.id,
          name: archiveName,
          appProperties: archivedProps,
        })
        archiveCache.archiveNames.add(archiveName)
        if (existing.appProperties?.sourceKey) archiveCache.archiveKeys.add(existing.appProperties.sourceKey)
        ctx.summary.archivedDocuments++
      } catch (error) {
        hadFailures = true
        const message = `Документы ${nickname}: новый файл загружен, но не удалось перенести старую версию в архив (${errorMessage(error)})`
        ctx.summary.warnings.push(message)
        ctx.warn(`[employee-media-sync] ${message}`)
      }
    }

    currentByType.set(docType, uploaded)
    knownSourceKeys.add(itemPropertyKey)
  }

  if (!hadFailures) {
    try {
      const updatedFolder = await updateFileProperties(ctx.drive, folder.id, {
        kind: "employee_documents",
        employee: safePropertyValue(nickname),
        listingDigest: digest,
        sourceLinkHash: hashText(link).slice(0, 40),
        syncedAt: new Date().toISOString(),
        lastItemCount: String(listing.items.length),
      })
      ctx.docsRootFolders.set(nicknameKey, { ...folder, ...updatedFolder })
    } catch (error) {
      const message = `Документы ${nickname}: не удалось сохранить состояние синхронизации (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
    }
  }
}

// ─── Medical cards sync ───────────────────────────────────────────────────────

async function processMedicalCard(employee: MediaEmployeeInput, ctx: SyncContext): Promise<void> {
  const nickname = employee.nickname.trim()
  const link = normalizeUrl(employee.medicalCardUrl)
  if (!link) {
    // Ссылка из таблицы убрана — старая медкарта на Диске больше не актуальна,
    // иначе кнопка в панели администратора продолжает показывать прежний файл.
    const nicknameKey = folderKey(nickname)
    const stale = ctx.medicalByName.get(nicknameKey)
    if (!nickname) return
    if (!stale || stale.appProperties?.kind !== "medical_card") return
    try {
      await deleteFile(ctx.drive, stale.id)
      ctx.medicalByName.delete(nicknameKey)
      ctx.summary.removedMedicalCards++
    } catch (error) {
      const message = `Медкарта ${nickname}: не удалось удалить устаревший файл (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
    }
    return
  }
  const expiry = safePropertyValue(normalizeText(employee.medicalCardExpiry), 60)

  let listing
  try {
    listing = await listRemoteImages(link, { drive: ctx.drive, pageTimeoutMs: ctx.pageTimeoutMs })
  } catch (error) {
    const message = `Медкарта ${nickname}: не удалось прочитать ссылку (${errorMessage(error)}). Сохранённый файл не изменён.`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
    return
  }
  if (listing.items.length === 0) {
    const message = `Медкарта ${nickname}: по ссылке нет изображений. Сохранённый файл не изменён.`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
    return
  }

  const item = listing.items[0]
  const itemKey = sourceKeyProperty(item)
  const linkHash = hashText(link).slice(0, 40)
  const nicknameKey = folderKey(nickname)
  const existing = ctx.medicalByName.get(nicknameKey)
  const now = new Date().toISOString()

  if (existing) {
    const props = existing.appProperties ?? {}
    if (props.sourceKey === itemKey) {
      if (props.expiryDate !== expiry || props.sourceLinkHash !== linkHash || existing.name !== nickname) {
        try {
          const updated = await updateFileProperties(ctx.drive, existing.id, {
            ...props,
            kind: "medical_card",
            employee: safePropertyValue(nickname),
            sourceKey: itemKey,
            sourceLinkHash: linkHash,
            expiryDate: expiry,
            syncedAt: now,
          }, nickname)
          ctx.medicalByName.set(nicknameKey, { ...existing, ...updated })
          ctx.summary.updatedMedicalCards++
        } catch (error) {
          const message = `Медкарта ${nickname}: не удалось обновить срок действия (${errorMessage(error)})`
          ctx.summary.warnings.push(message)
          ctx.warn(`[employee-media-sync] ${message}`)
        }
      }
      return
    }
  }

  let image: DownloadedImage
  try {
    image = await item.download()
  } catch (error) {
    const message = `Медкарта ${nickname}: не удалось скачать изображение (${errorMessage(error)}). Сохранённый файл не изменён.`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
    return
  }

  const contentHash = sha256(image.buffer)
  const appProperties: Record<string, string> = {
    kind: "medical_card",
    employee: safePropertyValue(nickname),
    sourceKey: itemKey,
    sourceLinkHash: linkHash,
    sourceHash: contentHash,
    expiryDate: expiry,
    syncedAt: now,
  }

  try {
    if (existing) {
      if (existing.appProperties?.sourceHash === contentHash) {
        const updated = await updateFileProperties(ctx.drive, existing.id, {
          ...(existing.appProperties ?? {}),
          ...appProperties,
        }, nickname)
        ctx.medicalByName.set(nicknameKey, { ...existing, ...updated })
      } else {
        const updated = await updateImageFile(ctx.drive, existing.id, {
          name: nickname,
          image,
          appProperties,
        })
        ctx.medicalByName.set(nicknameKey, { ...existing, ...updated })
      }
      ctx.summary.updatedMedicalCards++
    } else {
      const uploaded = await uploadImageFile(ctx.drive, {
        parentId: ctx.medicalRootId,
        name: nickname,
        image,
        appProperties,
      })
      ctx.medicalByName.set(nicknameKey, uploaded)
      ctx.summary.uploadedMedicalCards++
    }
  } catch (error) {
    const message = `Медкарта ${nickname}: не удалось сохранить файл (${errorMessage(error)})`
    ctx.summary.warnings.push(message)
    ctx.warn(`[employee-media-sync] ${message}`)
  }
}

// ─── Employee media links for the admin panel ─────────────────────────────────

export interface EmployeeMediaLinkInfo {
  medicalCardUrl: string | null
  documentsFolderUrl: string | null
  documentCount: number
  hasDocuments: boolean
}

export interface EmployeeMediaLinksResult {
  employees: Record<string, EmployeeMediaLinkInfo>
  warnings: string[]
}

/**
 * Lists medical cards and employee document folders from Google Drive.
 * Keys are lowercased nicknames for case-insensitive matching in the UI.
 */
export async function fetchEmployeeMediaLinks(
  options: { drive?: drive_v3.Drive } = {},
): Promise<EmployeeMediaLinksResult> {
  const drive = options.drive ?? getMediaDriveClient()
  const warnings: string[] = []
  const employees: Record<string, EmployeeMediaLinkInfo> = {}

  const ensureEntry = (nickname: string) => {
    const key = folderKey(nickname)
    if (!key) return null
    if (!employees[key]) {
      employees[key] = {
        medicalCardUrl: null,
        documentsFolderUrl: null,
        documentCount: 0,
        hasDocuments: false,
      }
    }
    return employees[key]
  }

  const [medicalChildren, documentsRootChildren] = await Promise.all([
    listChildren(drive, MEDICAL_CARDS_FOLDER_ID),
    listChildren(drive, DOCUMENTS_FOLDER_ID),
  ])

  const medicalFiles = medicalChildren
    .filter((child) => !isFolder(child))
    .sort((left, right) => String(right.modifiedTime ?? "").localeCompare(String(left.modifiedTime ?? "")))
  for (const file of medicalFiles) {
    const entry = ensureEntry(file.name)
    if (!entry || entry.medicalCardUrl) continue
    entry.medicalCardUrl = `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`
  }

  const archiveRoot = documentsRootChildren.find(
    (child) =>
      isFolder(child) &&
      (child.appProperties?.kind === "archived_employees_root" || child.name === ARCHIVE_FOLDER_NAME),
  )
  const employeeFolders = documentsRootChildren.filter((child) => {
    if (!isFolder(child)) return false
    if (archiveRoot && child.id === archiveRoot.id) return false
    if (child.name === ARCHIVE_FOLDER_NAME) return false
    if (child.appProperties?.kind === "media_sync_ocr_temp") return false
    if (child.name.startsWith("_service_")) return false
    return Boolean(child.name.trim())
  })

  await mapWithConcurrency(employeeFolders, 5, async (folder) => {
    const entry = ensureEntry(folder.name)
    if (!entry) return
    entry.documentsFolderUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(folder.id)}`
    try {
      const children = await listChildren(drive, folder.id)
      const documentCount = children.filter((child) => !isFolder(child)).length
      entry.documentCount = documentCount
      entry.hasDocuments = documentCount > 0
    } catch (error) {
      warnings.push(`Не удалось прочитать папку документов ${folder.name}: ${errorMessage(error)}`)
    }
  })

  return { employees, warnings }
}

// ─── Archive employees that are no longer in the sheet ───────────────────────

async function archiveInactiveEmployees(activeNicknameKeys: Set<string>, ctx: SyncContext): Promise<void> {
  if (activeNicknameKeys.size === 0) {
    ctx.warn("[employee-media-sync] в таблице нет активных сотрудников — архивация уволенных пропущена")
    return
  }
  let rootChildren: DriveFileInfo[]
  try {
    rootChildren = await listChildren(ctx.drive, ctx.documentsRootId)
  } catch (error) {
    ctx.warn("[employee-media-sync] не удалось прочитать корень документов для архивации:", errorMessage(error))
    return
  }

  let archiveNames: Set<string>
  try {
    const archivedChildren = await listChildren(ctx.drive, ctx.archiveRoot.id)
    archiveNames = new Set(archivedChildren.map((child) => child.name))
  } catch (error) {
    ctx.warn("[employee-media-sync] не удалось прочитать папку архива:", errorMessage(error))
    archiveNames = new Set()
  }

  for (const child of rootChildren) {
    if (!isFolder(child)) continue
    if (child.id === ctx.archiveRoot.id) continue
    if (child.name === ARCHIVE_FOLDER_NAME) continue
    if (child.appProperties?.kind === "media_sync_ocr_temp") continue
    if (child.name.startsWith("_service_")) continue
    if (activeNicknameKeys.has(child.name.trim().toLowerCase())) continue

    const timestamp = formatTimestamp(new Date())
    let targetName = child.name
    if (archiveNames.has(targetName)) {
      targetName = `${child.name}_${timestamp}`
      let suffix = 2
      while (archiveNames.has(targetName)) {
        targetName = `${child.name}_${timestamp}_${suffix++}`
      }
    }
    try {
      await moveFile(ctx.drive, child.id, {
        addParents: ctx.archiveRoot.id,
        removeParents: ctx.documentsRootId,
        name: targetName,
        appProperties: {
          ...(child.appProperties ?? {}),
          kind: "archived_employee_documents",
          archivedAt: new Date().toISOString(),
          archivedReason: "not_in_sheet",
        },
      })
      archiveNames.add(targetName)
      ctx.summary.archivedEmployees++
      ctx.log(`[employee-media-sync] Сотрудник ${child.name} отсутствует в таблице — папка перемещена в архив`)
    } catch (error) {
      const message = `Не удалось переместить папку ${child.name} в архив (${errorMessage(error)})`
      ctx.summary.warnings.push(message)
      ctx.warn(`[employee-media-sync] ${message}`)
    }
  }
}

// ─── Supabase lock/cooldown ───────────────────────────────────────────────────

async function readSetting(supabase: any, key: string): Promise<string | null> {
  const { data, error } = await supabase.from("app_settings").select("value").eq("key", key).maybeSingle()
  if (error) throw error
  return typeof data?.value === "string" ? data.value : null
}

function parseLockTimestamp(value: string | null): number {
  if (!value) return Number.NaN
  const separator = value.indexOf(":")
  if (separator < 0) return Number.NaN
  return Number(value.slice(separator + 1))
}

async function acquireSyncLock(
  supabase: any,
  lockTtlMs: number,
): Promise<{ proceed: boolean; lockToken?: string }> {
  const lockToken = randomUUID()
  const lockValue = `${lockToken}:${Date.now()}`
  const inserted = await supabase.from("app_settings").insert({ key: MEDIA_SYNC_LOCK_KEY, value: lockValue })
  if (!inserted.error) return { proceed: true, lockToken }
  if (inserted.error.code !== "23505") throw inserted.error

  const currentValue = await readSetting(supabase, MEDIA_SYNC_LOCK_KEY)
  const lastBeat = parseLockTimestamp(currentValue)
  if (currentValue && Number.isFinite(lastBeat) && Date.now() - lastBeat < lockTtlMs) {
    return { proceed: false }
  }
  const { data, error } = await supabase
    .from("app_settings")
    .update({ value: lockValue, updated_at: new Date().toISOString() })
    .eq("key", MEDIA_SYNC_LOCK_KEY)
    .eq("value", currentValue)
    .select("key")
    .maybeSingle()
  if (error) throw error
  return data ? { proceed: true, lockToken } : { proceed: false }
}

function startLockHeartbeat(supabase: any, lockToken: string): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    void Promise.resolve(
      supabase
        .from("app_settings")
        .update({ value: `${lockToken}:${Date.now()}`, updated_at: new Date().toISOString() })
        .eq("key", MEDIA_SYNC_LOCK_KEY)
        .like("value", `${lockToken}:%`),
    )
      .then((result: any) => {
        if (result?.error) {
          console.warn("[employee-media-sync] не удалось продлить блокировку:", result.error.message ?? result.error)
        }
      })
      .catch(() => undefined)
  }, LOCK_HEARTBEAT_MS)
  // Do not keep Node.js process alive because of the lock timer.
  if (typeof timer === "object" && timer && typeof (timer as any).unref === "function") {
    ;(timer as any).unref()
  }
  return timer
}

async function releaseSyncLock(supabase: any, lockToken: string | undefined): Promise<void> {
  if (!supabase || !lockToken) return
  try {
    await supabase
      .from("app_settings")
      .delete()
      .eq("key", MEDIA_SYNC_LOCK_KEY)
      .like("value", `${lockToken}:%`)
  } catch {
    // Lock expires automatically after TTL.
  }
}

// ─── Orchestrator ─────────────────────────────────────────────────────────────

export async function runEmployeeMediaSync(
  employees: MediaEmployeeInput[],
  options: EmployeeMediaSyncOptions = {},
): Promise<EmployeeMediaSyncSummary> {
  const startedAt = Date.now()
  const normalizedEmployees: MediaEmployeeInput[] = []
  const seenNicknames = new Set<string>()
  for (const employee of employees) {
    const nickname = normalizeText(employee.nickname)
    if (!nickname || seenNicknames.has(nickname)) continue
    seenNicknames.add(nickname)
    normalizedEmployees.push({ ...employee, nickname })
  }

  const total = normalizedEmployees.length
  const configuredBatchSize = Number(process.env.EMPLOYEE_MEDIA_SYNC_BATCH_SIZE ?? 0)
  const rawLimit = options.limit ?? (Number.isFinite(configuredBatchSize) && configuredBatchSize > 0 ? configuredBatchSize : total)
  const limit = Math.max(0, Math.floor(Number.isFinite(rawLimit) ? rawLimit : total))

  const summary: EmployeeMediaSyncSummary = {
    employees: total,
    totalEmployees: total,
    nextOffset: 0,
    hasMore: total > 0,
    processedEmployees: 0,
    uploadedDocuments: 0,
    archivedDocuments: 0,
    uploadedMedicalCards: 0,
    updatedMedicalCards: 0,
    removedMedicalCards: 0,
    archivedEmployees: 0,
    warnings: [],
    errors: [],
    durationMs: 0,
  }
  const log = options.logger ?? ((message: string, ...args: unknown[]) => console.log(message, ...args))
  const warn = options.logger ?? ((message: string, ...args: unknown[]) => console.warn(message, ...args))

  let supabase: any = null
  let lockToken: string | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  if (options.useLock !== false) {
    try {
      supabase = getSupabaseServer()
    } catch (error) {
      warn("[employee-media-sync] Supabase недоступен, синхронизация продолжится без блокировки:", errorMessage(error))
    }
  }

  // Без явного offset продолжаем с места, где остановился прошлый заход:
  // иначе каждый заход начинается с первых сотрудников и хвост списка не обновляется.
  let offset = Math.max(0, Math.min(total, Math.floor(options.offset ?? 0)))
  if (supabase && options.offset === undefined) {
    try {
      const storedCursor = await readSetting(supabase, MEDIA_SYNC_CURSOR_KEY)
      const parsedCursor = storedCursor ? Number.parseInt(storedCursor, 10) : Number.NaN
      if (Number.isFinite(parsedCursor) && parsedCursor >= 0) {
        offset = Math.max(0, Math.min(total, parsedCursor))
      }
    } catch (error) {
      warn("[employee-media-sync] не удалось прочитать курсор синхронизации:", errorMessage(error))
    }
  }
  const batch = normalizedEmployees.slice(offset, offset + limit)
  const finalNextOffset = offset + batch.length
  const finalHasMore = finalNextOffset < total
  summary.nextOffset = offset
  summary.hasMore = finalHasMore

  if (supabase) {
    const cooldownMs = options.cooldownMs ?? Number(process.env.EMPLOYEE_MEDIA_SYNC_COOLDOWN_MS ?? DEFAULT_COOLDOWN_MS)
    if (offset === 0 && !options.force && Number.isFinite(cooldownMs) && cooldownMs > 0) {
      try {
        const lastRun = await readSetting(supabase, MEDIA_SYNC_LAST_RUN_KEY)
        const lastRunMs = lastRun ? Date.parse(lastRun) : Number.NaN
        if (Number.isFinite(lastRunMs) && Date.now() - lastRunMs < cooldownMs) {
          return { ...summary, skipped: "cooldown", durationMs: Date.now() - startedAt }
        }
      } catch (error) {
        warn("[employee-media-sync] не удалось проверить троттлинг Supabase, продолжаем:", errorMessage(error))
      }
    }

    try {
      const lockTtlMs = options.lockTtlMs ?? Number(process.env.EMPLOYEE_MEDIA_SYNC_LOCK_TTL_MS ?? DEFAULT_LOCK_TTL_MS)
      const lock = await acquireSyncLock(supabase, Number.isFinite(lockTtlMs) && lockTtlMs > 0 ? lockTtlMs : DEFAULT_LOCK_TTL_MS)
      if (!lock.proceed) {
        return { ...summary, skipped: "locked", durationMs: Date.now() - startedAt }
      }
      lockToken = lock.lockToken
      heartbeat = startLockHeartbeat(supabase, lockToken!)
    } catch (error) {
      warn("[employee-media-sync] не удалось захватить блокировку Supabase, продолжаем без неё:", errorMessage(error))
      lockToken = undefined
    }

    if (lockToken) {
      try {
        const nowIso = new Date().toISOString()
        const { error } = await supabase
          .from("app_settings")
          .upsert({ key: MEDIA_SYNC_LAST_RUN_KEY, value: nowIso, updated_at: nowIso }, { onConflict: "key" })
        if (error) throw error
      } catch (error) {
        warn("[employee-media-sync] не удалось записать время последней проверки:", errorMessage(error))
      }
    }
  }

  try {
    const drive = options.drive ?? getMediaDriveClient()
    const documentsRootId = options.documentsFolderId ?? DOCUMENTS_FOLDER_ID
    const medicalRootId = options.medicalFolderId ?? MEDICAL_CARDS_FOLDER_ID
    const configuredConcurrency = Number(process.env.EMPLOYEE_MEDIA_SYNC_CONCURRENCY ?? DEFAULT_CONCURRENCY)
    const concurrency = Math.max(
      1,
      options.concurrency ?? (Number.isFinite(configuredConcurrency) && configuredConcurrency > 0 ? configuredConcurrency : DEFAULT_CONCURRENCY),
    )

    const rootChildren = await listChildren(drive, documentsRootId)
    let archiveRoot = rootChildren.find(
      (child) => isFolder(child) && child.appProperties?.kind === "archived_employees_root",
    )
    if (!archiveRoot) {
      archiveRoot =
        rootChildren.find((child) => isFolder(child) && child.name === ARCHIVE_FOLDER_NAME) ??
        (await createFolder(drive, ARCHIVE_FOLDER_NAME, documentsRootId, {
          kind: "archived_employees_root",
        }))
    }

    const docsRootFolders = new Map<string, DriveFileInfo>()
    for (const child of rootChildren) {
      if (!isFolder(child)) continue
      if (child.id === archiveRoot.id) continue
      if (child.name === ARCHIVE_FOLDER_NAME) continue
      if (child.appProperties?.kind === "media_sync_ocr_temp") continue
      if (child.name.startsWith("_service_")) continue
      docsRootFolders.set(folderKey(child.name), child)
    }

    const medicalChildren = await listChildren(drive, medicalRootId)
    const medicalByName = new Map<string, DriveFileInfo>()
    for (const child of medicalChildren) {
      if (isFolder(child)) continue
      const key = folderKey(child.name)
      if (!medicalByName.has(key)) medicalByName.set(key, child)
    }

    const ocr = createOcrSession(drive, documentsRootId, log)
    const ctx: SyncContext = {
      drive,
      documentsRootId,
      medicalRootId,
      archiveRoot,
      docsRootFolders,
      medicalByName,
      ocr,
      summary,
      log,
      warn,
      pageTimeoutMs: options.pageTimeoutMs,
    }

    try {
      await mapWithConcurrency(batch, concurrency, async (employee) => {
        summary.processedEmployees++
        try {
          await processEmployeeDocuments(employee, ctx)
        } catch (error) {
          const message = `Документы ${employee.nickname}: непредвиденная ошибка (${errorMessage(error)})`
          summary.errors.push(message)
          warn(`[employee-media-sync] ${message}`)
        }
        try {
          await processMedicalCard(employee, ctx)
        } catch (error) {
          const message = `Медкарта ${employee.nickname}: непредвиденная ошибка (${errorMessage(error)})`
          summary.errors.push(message)
          warn(`[employee-media-sync] ${message}`)
        }
      })

      const archiveInactive = options.archiveInactive ?? !finalHasMore
      if (archiveInactive) {
        const activeKeys = new Set(normalizedEmployees.map((employee) => employee.nickname.trim().toLowerCase()))
        await archiveInactiveEmployees(activeKeys, ctx)
      }
    } finally {
      await ocr.cleanup()
    }

    summary.nextOffset = finalNextOffset
    summary.hasMore = finalHasMore
    summary.durationMs = Date.now() - startedAt
    if (supabase) {
      try {
        const nowIso = new Date().toISOString()
        const nextCursor = finalHasMore ? String(finalNextOffset) : "0"
        const { error } = await supabase
          .from("app_settings")
          .upsert({ key: MEDIA_SYNC_CURSOR_KEY, value: nextCursor, updated_at: nowIso }, { onConflict: "key" })
        if (error) throw error
      } catch (error) {
        warn("[employee-media-sync] не удалось сохранить курсор синхронизации:", errorMessage(error))
      }
    }
    log(
      `[employee-media-sync] батч ${offset + 1}–${finalNextOffset} из ${total}: документов загружено=${summary.uploadedDocuments}, в архив=${summary.archivedDocuments}, медкарт загружено=${summary.uploadedMedicalCards}, обновлено=${summary.updatedMedicalCards}, удалено=${summary.removedMedicalCards}, уволенных в архив=${summary.archivedEmployees}, предупреждений=${summary.warnings.length}, ошибок=${summary.errors.length}, ${summary.durationMs}мс`,
    )
    return summary
  } catch (error) {
    const message = `Синхронизация медиа не выполнена: ${errorMessage(error)}`
    summary.errors.push(message)
    summary.durationMs = Date.now() - startedAt
    warn(`[employee-media-sync] ${message}`)
    return summary
  } finally {
    if (heartbeat) clearInterval(heartbeat)
    await releaseSyncLock(supabase, lockToken)
  }
}
