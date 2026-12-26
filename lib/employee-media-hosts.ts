import type { drive_v3 } from "googleapis"

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"
const DEFAULT_PAGE_TIMEOUT_MS = 25_000
const DEFAULT_IMAGE_TIMEOUT_MS = 30_000
const MAX_IMAGE_BYTES = 30 * 1024 * 1024
const MAX_LIST_ITEMS = 100

export class MediaHostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MediaHostError"
  }
}

export interface DownloadedImage {
  buffer: Buffer
  mimeType: string
  extension: string
}

export interface RemoteImage {
  /** Stable identifier of the remote file (changes when the source file is replaced). */
  sourceKey: string
  filename?: string
  download: () => Promise<DownloadedImage>
}

export interface RemoteImageListing {
  host: string
  items: RemoteImage[]
}

export interface ListRemoteImagesOptions {
  drive?: drive_v3.Drive
  pageTimeoutMs?: number
  imageTimeoutMs?: number
}

function normalizeText(value: string): string {
  return value.trim()
}

export function isImageFilename(name: string): boolean {
  return /\.(?:png|jpe?g|webp|gif|bmp|avif|heic|heif)(?:$|[?#])/i.test(name.trim())
}

function isImageMime(value: unknown): boolean {
  return typeof value === "string" && value.toLowerCase().startsWith("image/")
}

function extensionFromMimeType(mimeType: string): string {
  const mime = mimeType.toLowerCase().split(";")[0].trim()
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
    case "image/avif":
      return ".avif"
    case "image/heic":
      return ".heic"
    case "image/heif":
      return ".heif"
    default:
      return ""
  }
}

function detectImageType(buffer: Buffer, contentType?: string | null): { mimeType: string; extension: string } | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mimeType: "image/png", extension: ".png" }
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: ".jpg" }
  }
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString("ascii").match(/^GIF8[79]a$/)) {
    return { mimeType: "image/gif", extension: ".gif" }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: ".webp" }
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { mimeType: "image/bmp", extension: ".bmp" }
  }
  const declared = (contentType ?? "").split(";")[0].trim().toLowerCase()
  if (declared.startsWith("image/")) {
    return { mimeType: declared, extension: extensionFromMimeType(declared) }
  }
  return null
}

function buildDownloadedImage(buffer: Buffer, contentType?: string | null): DownloadedImage {
  if (buffer.length === 0) throw new MediaHostError("Получен пустой файл изображения")
  if (buffer.length > MAX_IMAGE_BYTES) throw new MediaHostError("Файл изображения слишком большой")
  const detected = detectImageType(buffer, contentType)
  if (!detected) throw new MediaHostError("Ответ хостинга не является изображением")
  return { buffer, mimeType: detected.mimeType, extension: detected.extension }
}

function defaultHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "User-Agent": BROWSER_USER_AGENT,
    "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
    ...extra,
  }
}

async function fetchText(url: string, options?: { headers?: Record<string, string>; timeoutMs?: number }): Promise<string> {
  const response = await fetch(url, {
    headers: defaultHeaders({
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      ...options?.headers,
    }),
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new MediaHostError(`Хостинг вернул HTTP ${response.status}`)
  }
  return await response.text()
}

async function fetchJson<T = any>(url: string, options?: { headers?: Record<string, string>; timeoutMs?: number }): Promise<T> {
  const response = await fetch(url, {
    headers: defaultHeaders({
      Accept: "application/json,text/plain,*/*;q=0.8",
      ...options?.headers,
    }),
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS),
  })
  if (!response.ok) {
    let detail = ""
    try {
      const text = await response.text()
      detail = text.slice(0, 180)
    } catch {
      // ignore response body errors
    }
    throw new MediaHostError(`Хостинг вернул HTTP ${response.status}${detail ? `: ${detail}` : ""}`)
  }
  return (await response.json()) as T
}

async function fetchImageFromUrl(
  url: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; attempts?: number },
): Promise<DownloadedImage> {
  const attempts = Math.max(1, options?.attempts ?? 2)
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: defaultHeaders({
          Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
          ...options?.headers,
        }),
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS),
      })
      if (!response.ok) {
        const error = new MediaHostError(`Не удалось скачать изображение: HTTP ${response.status}`)
        if (response.status >= 500 && attempt < attempts) {
          lastError = error
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
          continue
        }
        throw error
      }
      const declaredLength = Number(response.headers.get("content-length") ?? "")
      if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
        throw new MediaHostError("Файл изображения слишком большой")
      }
      const buffer = Buffer.from(await response.arrayBuffer())
      return buildDownloadedImage(buffer, response.headers.get("content-type"))
    } catch (error) {
      lastError = error
      const nonRetryable =
        error instanceof MediaHostError &&
        (/HTTP 4\d\d/.test(error.message) || error.message.includes("слишком большой") || error.message.includes("не является изображением"))
      if (attempt >= attempts || nonRetryable) throw error
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
    }
  }
  throw lastError
}

/**
 * Reads a page while tolerating hosts that send headers/first chunks and then stall
 * the response stream. Returns whatever text arrived before the deadline.
 */
async function fetchTextWithPartialFallback(
  url: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; idleTimeoutMs?: number },
): Promise<{ text: string; partial: boolean }> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS
  const maxBytes = options?.maxBytes ?? 4 * 1024 * 1024
  const idleTimeoutMs = options?.idleTimeoutMs ?? 1_500
  const response = await fetch(url, {
    headers: defaultHeaders({
      Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      ...options?.headers,
    }),
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    throw new MediaHostError(`Хостинг вернул HTTP ${response.status}`)
  }
  if (!response.body) {
    return { text: await response.text(), partial: false }
  }

  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let totalBytes = 0
  let partial = false
  const deadline = Date.now() + timeoutMs

  try {
    while (true) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        partial = true
        break
      }
      // Some hosts send the useful HTML immediately and then keep the stream open.
      // Once data has arrived, stop waiting after a short idle period.
      const waitMs = totalBytes > 0 ? Math.min(remaining, idleTimeoutMs) : remaining
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeoutPromise = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), waitMs)
      })
      const result = await Promise.race([reader.read(), timeoutPromise])
      if (timer) clearTimeout(timer)
      if (result === "timeout") {
        partial = true
        break
      }
      if (result.done) break
      const chunk = Buffer.from(result.value)
      chunks.push(chunk)
      totalBytes += chunk.length
      if (totalBytes >= maxBytes) {
        partial = true
        break
      }
    }
  } catch {
    partial = true
  } finally {
    if (partial) {
      await reader.cancel().catch(() => undefined)
    }
  }

  return { text: Buffer.concat(chunks).toString("utf8"), partial }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
}

function decodeUrlForHash(url: string): string {
  try {
    return decodeURIComponent(url)
  } catch {
    return url
  }
}

function filenameFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    const raw = parsed.pathname.split("/").filter(Boolean).pop()
    return raw ? decodeUrlForHash(raw) : undefined
  } catch {
    return undefined
  }
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const normalized = normalizeText(value)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

// ─── Google Drive ─────────────────────────────────────────────────────────────

async function listDriveFolderImages(
  drive: drive_v3.Drive,
  folderId: string,
  host: string,
  acc: RemoteImage[],
  depth: number,
): Promise<void> {
  if (depth > 4 || acc.length >= MAX_LIST_ITEMS) return
  let pageToken: string | undefined
  do {
    const response = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id,name,mimeType,size,md5Checksum,modifiedTime,shortcutDetails)",
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    })
    const files = response.data.files ?? []
    for (const file of files) {
      if (acc.length >= MAX_LIST_ITEMS) break
      if (!file.id) continue
      if (file.mimeType === "application/vnd.google-apps.folder") {
        await listDriveFolderImages(drive, file.id, host, acc, depth + 1)
        continue
      }
      if (file.mimeType === "application/vnd.google-apps.shortcut" && file.shortcutDetails?.targetId) {
        const target = await drive.files.get({
          fileId: file.shortcutDetails.targetId,
          fields: "id,name,mimeType,size,md5Checksum,modifiedTime",
          supportsAllDrives: true,
        })
        const targetFile = target.data
        if (targetFile.mimeType === "application/vnd.google-apps.folder" && targetFile.id) {
          await listDriveFolderImages(drive, targetFile.id, host, acc, depth + 1)
        } else if (targetFile.id && (isImageMime(targetFile.mimeType) || isImageFilename(targetFile.name ?? ""))) {
          acc.push(buildDriveRemoteImage(drive, targetFile))
        }
        continue
      }
      if (!isImageMime(file.mimeType) && !isImageFilename(file.name ?? "")) continue
      acc.push(buildDriveRemoteImage(drive, file))
    }
    pageToken = response.data.nextPageToken ?? undefined
  } while (pageToken && acc.length < MAX_LIST_ITEMS)
}

function buildDriveRemoteImage(
  drive: drive_v3.Drive,
  file: { id?: string | null; name?: string | null; mimeType?: string | null; size?: string | null; md5Checksum?: string | null; modifiedTime?: string | null },
): RemoteImage {
  const fileId = String(file.id)
  const identity = file.md5Checksum || file.modifiedTime || file.size || ""
  return {
    sourceKey: `gdrive:${fileId}:${identity}`,
    filename: file.name ?? undefined,
    download: async () => {
      const response = await drive.files.get(
        { fileId, alt: "media", supportsAllDrives: true },
        { responseType: "arraybuffer" },
      )
      const buffer = Buffer.from(response.data as ArrayBuffer)
      const mimeType = typeof response.headers?.["content-type"] === "string" ? response.headers["content-type"] : file.mimeType
      return buildDownloadedImage(buffer, mimeType)
    },
  }
}

async function listGoogleDriveImages(url: string, drive: drive_v3.Drive | undefined): Promise<RemoteImageListing> {
  if (!drive) throw new MediaHostError("Google Drive клиент не настроен")
  const parsed = new URL(url)
  let folderId: string | null = null
  let fileId: string | null = null

  const folderMatch = parsed.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/)
  if (folderMatch) folderId = folderMatch[1]
  const fileMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/)
  if (fileMatch) fileId = fileMatch[1]
  if (!folderId && !fileId) {
    const queryId = parsed.searchParams.get("id")
    if (queryId) fileId = queryId
  }
  if (!folderId && !fileId) {
    throw new MediaHostError("Не удалось определить ID папки или файла Google Drive")
  }

  const items: RemoteImage[] = []
  if (folderId) {
    await listDriveFolderImages(drive, folderId, "google-drive", items, 0)
    return { host: "google-drive", items }
  }

  let metadata: any
  try {
    const response = await drive.files.get({
      fileId: fileId!,
      fields: "id,name,mimeType,size,md5Checksum,modifiedTime,shortcutDetails",
      supportsAllDrives: true,
    })
    metadata = response.data
  } catch (error: any) {
    const status = error?.response?.status ?? error?.code
    throw new MediaHostError(
      status === 404 || status === 403
        ? "Ссылка Google Drive недоступна (нет доступа или файл удалён)"
        : `Ошибка Google Drive: ${error?.message ?? "неизвестная ошибка"}`,
    )
  }

  if (metadata.mimeType === "application/vnd.google-apps.folder" && metadata.id) {
    await listDriveFolderImages(drive, metadata.id, "google-drive", items, 0)
    return { host: "google-drive", items }
  }
  if (metadata.mimeType === "application/vnd.google-apps.shortcut" && metadata.shortcutDetails?.targetId) {
    const target = await drive.files.get({
      fileId: metadata.shortcutDetails.targetId,
      fields: "id,name,mimeType,size,md5Checksum,modifiedTime",
      supportsAllDrives: true,
    })
    if (target.data.mimeType === "application/vnd.google-apps.folder" && target.data.id) {
      await listDriveFolderImages(drive, target.data.id, "google-drive", items, 0)
    } else if (isImageMime(target.data.mimeType) || isImageFilename(target.data.name ?? "")) {
      items.push(buildDriveRemoteImage(drive, target.data))
    }
    return { host: "google-drive", items }
  }
  if (isImageMime(metadata.mimeType) || isImageFilename(metadata.name ?? "")) {
    items.push(buildDriveRemoteImage(drive, metadata))
  }
  return { host: "google-drive", items }
}

// ─── Yandex Disk ──────────────────────────────────────────────────────────────

interface YandexResource {
  path?: string
  name?: string
  type?: string
  size?: number
  modified?: string
  mime_type?: string
  md5?: string
  sha256?: string
  file?: string
  media_type?: string
  _embedded?: { items?: YandexResource[]; total?: number }
}

function buildYandexRemoteImage(publicKey: string, item: YandexResource): RemoteImage {
  const itemPath = item.path ?? "/"
  const identity = item.sha256 || item.md5 || `${item.size ?? ""}:${item.modified ?? ""}`
  const sourceKey = `yandex:${itemPath}:${identity}`
  const directHref = typeof item.file === "string" ? item.file : ""
  return {
    sourceKey,
    filename: item.name ?? undefined,
    download: async () => {
      const resolveHref = async () => {
        const apiUrl = new URL("https://cloud-api.yandex.net/v1/disk/public/resources/download")
        apiUrl.searchParams.set("public_key", publicKey)
        apiUrl.searchParams.set("path", itemPath)
        const data = await fetchJson<{ href?: string }>(apiUrl.toString())
        if (!data.href) throw new MediaHostError("Яндекс Диск не вернул ссылку на скачивание")
        return data.href
      }

      let href = directHref
      try {
        if (!href) href = await resolveHref()
        return await fetchImageFromUrl(href)
      } catch (firstError) {
        try {
          const freshHref = await resolveHref()
          return await fetchImageFromUrl(freshHref)
        } catch {
          throw firstError
        }
      }
    },
  }
}

async function listYandexFolder(
  publicKey: string,
  folderPath: string,
  depth: number,
  acc: RemoteImage[],
): Promise<void> {
  if (depth > 4 || acc.length >= MAX_LIST_ITEMS) return
  const limit = 200
  let offset = 0
  for (let page = 0; page < 25 && acc.length < MAX_LIST_ITEMS; page++) {
    const apiUrl = new URL("https://cloud-api.yandex.net/v1/disk/public/resources")
    apiUrl.searchParams.set("public_key", publicKey)
    if (folderPath) apiUrl.searchParams.set("path", folderPath)
    apiUrl.searchParams.set("limit", String(limit))
    apiUrl.searchParams.set("offset", String(offset))
    const data = await fetchJson<YandexResource>(apiUrl.toString())
    const items = Array.isArray(data._embedded?.items) ? data._embedded.items! : []
    for (const item of items) {
      if (acc.length >= MAX_LIST_ITEMS) break
      if (item.type === "dir") {
        if (item.path) await listYandexFolder(publicKey, item.path, depth + 1, acc)
        continue
      }
      if (item.type !== "file") continue
      if (!isImageMime(item.mime_type) && !isImageFilename(item.name ?? "")) continue
      acc.push(buildYandexRemoteImage(publicKey, item))
    }
    const total = Number(data._embedded?.total ?? NaN)
    offset += items.length
    if (items.length === 0 || items.length < limit) break
    if (Number.isFinite(total) && offset >= total) break
  }
}

async function listYandexImages(url: string): Promise<RemoteImageListing> {
  const publicKey = url.trim()
  const parsed = new URL(publicKey)
  const path = parsed.pathname
  const isFolderLink = /\/d\/[^/]+/i.test(path)
  if (isFolderLink) {
    const items: RemoteImage[] = []
    await listYandexFolder(publicKey, "", 0, items)
    return { host: "yandex-disk", items }
  }

  const apiUrl = new URL("https://cloud-api.yandex.net/v1/disk/public/resources")
  apiUrl.searchParams.set("public_key", publicKey)
  const data = await fetchJson<YandexResource>(apiUrl.toString())
  const items: RemoteImage[] = []
  if (data.type === "file") {
    if (isImageMime(data.mime_type) || isImageFilename(data.name ?? "") || data.media_type === "image") {
      items.push(buildYandexRemoteImage(publicKey, data))
    }
  } else if (data.type === "dir") {
    await listYandexFolder(publicKey, data.path ?? "", 0, items)
  }
  return { host: "yandex-disk", items }
}

// ─── Pixsafe ──────────────────────────────────────────────────────────────────

async function listPixsafeImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const html = await fetchText(pageUrl)
  const primary = [...html.matchAll(/data-src="([^"]+)"/gi)].map((match) => decodeHtmlEntities(match[1]))
  const fallback = [...html.matchAll(/data-fallback-src="([^"]+)"/gi)].map((match) => decodeHtmlEntities(match[1]))
  const generic = [...html.matchAll(/https:\/\/cdn\.pixsafe\.online\/pixsafe\/albums\/[^\s"'<>]+/gi)].map((match) =>
    decodeHtmlEntities(match[0]),
  )
  const urls = uniqueStrings([...primary, ...fallback, ...generic]).filter((item) =>
    /^https?:\/\//i.test(item) && item.includes("cdn.pixsafe.online"),
  )
  const items: RemoteImage[] = urls.map((imageUrl) => {
    const key = imageUrl.split("?")[0]
    return {
      sourceKey: `pixsafe:${key}`,
      filename: filenameFromUrl(key),
      download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
    }
  })
  return { host: "pixsafe", items }
}

// ─── Imgur ────────────────────────────────────────────────────────────────────

function extractBalancedJsonObject(text: string, startIndex: number): string | null {
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = startIndex; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === "\\") {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === "{") {
      depth++
    } else if (char === "}") {
      depth--
      if (depth === 0) return text.slice(startIndex, index + 1)
    }
  }
  return null
}

function extractImgurImageUrls(html: string): string[] {
  const normalized = decodeHtmlEntities(html).replace(/\\\//g, "/").replace(/\\u002[fF]/g, "/")
  const found = [...normalized.matchAll(/https:\/\/i\.imgur\.com\/[A-Za-z0-9]+\.(?:png|jpe?g|webp|gif)/gi)].map(
    (match) => match[0],
  )
  return uniqueStrings(found)
}

async function listImgurImages(url: string): Promise<RemoteImageListing> {
  const parsed = new URL(url)
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "")
  const path = parsed.pathname
  const directMatch = host === "i.imgur.com" ? path.match(/^\/([A-Za-z0-9]+\.(?:png|jpe?g|webp|gif))/i) : null
  if (directMatch) {
    const imageUrl = `https://i.imgur.com/${directMatch[1]}`
    return {
      host: "imgur",
      items: [
        {
          sourceKey: `imgur:${directMatch[1]}`,
          filename: directMatch[1],
          download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: "https://imgur.com/" } }),
        },
      ],
    }
  }

  const albumMatch = path.match(/^\/(?:a|gallery|t)\/([A-Za-z0-9]+)/i)
  const singleMatch = !albumMatch ? path.match(/^\/([A-Za-z0-9]+)\/?$/i) : null
  const albumId = albumMatch?.[1] ?? singleMatch?.[1]
  if (!albumId) throw new MediaHostError("Не удалось определить ID альбома Imgur")

  const embedCandidates = albumMatch
    ? [
        `https://imgur.com/a/${albumId}/embed?pub=true`,
        `https://imgur.com/gallery/${albumId}/embed?pub=true`,
      ]
    : [`https://imgur.com/${albumId}/embed?pub=true`]

  let html = ""
  let embedUrl = embedCandidates[0]
  for (const candidate of embedCandidates) {
    try {
      const text = await fetchText(candidate, { headers: { Referer: url } })
      if (text.trim()) {
        html = text
        embedUrl = candidate
        if (text.includes("var images") || text.includes("i.imgur.com")) break
      }
    } catch {
      // try next candidate
    }
  }
  if (!html) {
    try {
      html = await fetchText(url, { headers: { Referer: "https://imgur.com/" } })
      embedUrl = url
    } catch {
      throw new MediaHostError("Не удалось получить страницу Imgur")
    }
  }

  const urls: string[] = []
  const markerIndex = html.indexOf("var images")
  if (markerIndex >= 0) {
    const braceIndex = html.indexOf("{", markerIndex)
    if (braceIndex >= 0) {
      const jsonText = extractBalancedJsonObject(html, braceIndex)
      if (jsonText) {
        try {
          const data = JSON.parse(jsonText)
          const images = Array.isArray(data?.images) ? data.images : []
          for (const image of images) {
            if (!image || typeof image !== "object") continue
            const hash = typeof image.hash === "string" ? image.hash : ""
            let ext = typeof image.ext === "string" ? image.ext : ""
            if (!hash) continue
            if (ext && !ext.startsWith(".")) ext = `.${ext}`
            if (!ext) ext = ".jpg"
            urls.push(`https://i.imgur.com/${hash}${ext}`)
          }
        } catch {
          // fall back to regex extraction below
        }
      }
    }
  }
  if (urls.length === 0) {
    urls.push(...extractImgurImageUrls(html))
  }
  const uniqueUrls = uniqueStrings(urls)
  const items: RemoteImage[] = uniqueUrls.map((imageUrl) => ({
    sourceKey: `imgur:${imageUrl.replace(/^https?:\/\/i\.imgur\.com\//i, "")}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: embedUrl } }),
  }))
  return { host: "imgur", items }
}

// ─── Fotora ───────────────────────────────────────────────────────────────────

async function listFotoraImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const html = await fetchText(pageUrl)
  const hrefs = [...html.matchAll(/href="(https?:\/\/s\.fotora\.ru\/[^"]+)"/gi)].map((match) =>
    decodeHtmlEntities(match[1]),
  )
  const generic = [...html.matchAll(/https?:\/\/s\.fotora\.ru\/[A-Za-z0-9_-]+\.[a-z0-9]+/gi)].map((match) => match[0])
  const urls = uniqueStrings([...hrefs, ...decodeHtmlEntities(generic.join("\n")).split(/\s+/)]).filter((item) =>
    /^https:\/\/s\.fotora\.ru\//i.test(item) && isImageFilename(item),
  )
  const items: RemoteImage[] = urls.map((imageUrl) => ({
    sourceKey: `fotora:${imageUrl.split("?")[0]}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host: "fotora", items }
}

// ─── ImgChest ─────────────────────────────────────────────────────────────────

function extractImgchestImageUrls(html: string): string[] {
  const normalized = decodeHtmlEntities(html)
    .replace(/\\\//g, "/")
    .replace(/\\u002[fF]/g, "/")
  const found = [
    ...normalized.matchAll(
      /https?:\/\/(?:cdn|i)\.imgchest\.com\/(?:files\/)?[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)/gi,
    ),
  ].map((match) => match[0])
  return uniqueStrings(found)
}

async function listImgchestImages(url: string, options?: ListRemoteImagesOptions): Promise<RemoteImageListing> {
  const parsed = new URL(url)
  const match = parsed.pathname.match(/\/p\/([A-Za-z0-9]+)/i)
  if (!match) throw new MediaHostError("Не удалось определить ID публикации ImgChest")
  const postId = match[1]
  let urls: string[] = []

  const token = process.env.IMGCHEST_API_KEY?.trim()
  if (token) {
    try {
      const data = await fetchJson<any>(`https://api.imgchest.com/v1/post/${postId}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      })
      const images = Array.isArray(data?.data?.images) ? data.data.images : []
      urls = images
        .map((image: any) => (typeof image?.link === "string" ? image.link : ""))
        .filter((link: string) => Boolean(link))
    } catch {
      // fall back to public page
    }
  }

  if (urls.length === 0) {
    let lastError: unknown
    for (let attempt = 0; attempt < 2 && urls.length === 0; attempt++) {
      try {
        const page = await fetchTextWithPartialFallback(`https://imgchest.com/p/${postId}`, {
          timeoutMs: options?.pageTimeoutMs ?? 12_000,
        })
        urls = extractImgchestImageUrls(page.text)
      } catch (error) {
        lastError = error
      }
    }
    if (urls.length === 0) {
      const detail = lastError instanceof Error ? ` (${lastError.message})` : ""
      throw new MediaHostError(`На странице ImgChest не найдены изображения${detail}`)
    }
  }

  const items: RemoteImage[] = uniqueStrings(urls).map((imageUrl) => ({
    sourceKey: `imgchest:${imageUrl.split("?")[0]}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: `https://imgchest.com/p/${postId}` } }),
  }))
  return { host: "imgchest", items }
}

// ─── FastPic ──────────────────────────────────────────────────────────────────

function createCookieJar() {
  const cookies = new Map<string, string>()
  return {
    update(response: Response) {
      const headers = response.headers as Headers & { getSetCookie?: () => string[] }
      const setCookies =
        typeof headers.getSetCookie === "function"
          ? headers.getSetCookie()
          : [headers.get("set-cookie")].filter((value): value is string => Boolean(value))
      for (const cookie of setCookies) {
        const pair = cookie.split(";", 1)[0]
        const separator = pair.indexOf("=")
        if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
      }
    },
    header(): string {
      return [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; ")
    },
  }
}

async function resolveFastpicImageUrl(item: { view?: string; big?: string }): Promise<{ imageUrl: string; referer: string; cookie: string }> {
  const viewUrl = item.view || item.big
  if (!viewUrl) throw new MediaHostError("FastPic не вернул ссылку на страницу изображения")
  const jar = createCookieJar()
  let response = await fetch(viewUrl, {
    headers: defaultHeaders({ Accept: "text/html,*/*;q=0.8" }),
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(DEFAULT_PAGE_TIMEOUT_MS),
  })
  jar.update(response)
  let html = await response.text()
  if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
    const location = new URL(response.headers.get("location")!, viewUrl).toString()
    response = await fetch(location, {
      headers: defaultHeaders({ Referer: viewUrl, Cookie: jar.header(), Accept: "text/html,*/*;q=0.8" }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(DEFAULT_PAGE_TIMEOUT_MS),
    })
    jar.update(response)
    html = await response.text()
  }

  const next = html.match(/href="(https:\/\/fastpic\.org\/view\/[^"]+\.html\?[^"]+)"/)?.[1]?.replace(/&amp;/g, "&")
  if (!next) {
    const direct = html.match(/https:\/\/i\d+\.fastpic\.org\/big\/[^"'\s<>]+/)?.[0]?.replace(/&amp;/g, "&")
    if (direct) return { imageUrl: direct, referer: viewUrl, cookie: jar.header() }
    throw new MediaHostError("FastPic: не найдена ссылка на полноразмерное изображение")
  }

  response = await fetch(next, {
    headers: defaultHeaders({ Referer: viewUrl, Cookie: jar.header(), Accept: "text/html,*/*;q=0.8" }),
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(DEFAULT_PAGE_TIMEOUT_MS),
  })
  jar.update(response)
  html = await response.text()
  const imageUrl = html.match(/https:\/\/i\d+\.fastpic\.org\/big\/[^"'\s<>]+/)?.[0]?.replace(/&amp;/g, "&")
  if (!imageUrl) throw new MediaHostError("FastPic: не найдена ссылка на изображение")
  return { imageUrl, referer: next, cookie: jar.header() }
}

async function listFastpicImages(url: string): Promise<RemoteImageListing> {
  const parsed = new URL(url)
  const match = parsed.pathname.match(/\/album\/([A-Za-z0-9_-]+)/i)
  const albumHash = match?.[1] ?? parsed.searchParams.get("hash")
  if (!albumHash) throw new MediaHostError("Не удалось определить ID альбома FastPic")
  const data = await fetchJson<{ items?: any[] }>(`https://fastpic.org/api/album/view?hash=${encodeURIComponent(albumHash)}`, {
    headers: { Accept: "application/json", Referer: url },
  })
  const rawItems = Array.isArray(data.items) ? data.items : []
  const items: RemoteImage[] = rawItems
    .filter((item) => item && (item.view || item.big))
    .map((item) => ({
      sourceKey: `fastpic:${item.hash ?? item.view}:${item.size ?? ""}:${item.ext ?? ""}`,
      filename: typeof item.name === "string" ? item.name : undefined,
      download: async () => {
        const resolved = await resolveFastpicImageUrl(item)
        return fetchImageFromUrl(resolved.imageUrl, {
          headers: {
            Referer: resolved.referer,
            ...(resolved.cookie ? { Cookie: resolved.cookie } : {}),
          },
        })
      },
    }))
  return { host: "fastpic", items }
}

// ─── Shared helpers for page-based hosts ──────────────────────────────────────

function stripQuery(url: string): string {
  return url.split("#")[0].split("?")[0]
}

function decodeEmbeddedHtml(html: string): string {
  return decodeHtmlEntities(html).replace(/\\\//g, "/").replace(/\\u002[fF]/g, "/")
}

function extractImageUrls(html: string, pattern: RegExp): string[] {
  return uniqueStrings([...decodeEmbeddedHtml(html).matchAll(pattern)].map((match) => match[0]))
}

async function buildDirectImageListing(
  host: string,
  kind: string,
  imageUrl: string,
  referer?: string,
): Promise<RemoteImageListing> {
  const key = stripQuery(imageUrl)
  return {
    host,
    items: [
      {
        sourceKey: `${kind}:${key}`,
        filename: filenameFromUrl(key),
        download: () => fetchImageFromUrl(imageUrl, { headers: referer ? { Referer: referer } : undefined }),
      },
    ],
  }
}

// ─── Yapx ─────────────────────────────────────────────────────────────────────

async function listYapxImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const parsed = new URL(pageUrl)
  if (isImageFilename(parsed.pathname)) {
    return await buildDirectImageListing("yapx", "yapx", pageUrl, "https://yapx.ru/")
  }

  const html = await fetchText(pageUrl)
  const normalized = decodeEmbeddedHtml(html)
  // Album photos carry a download link; other <img> tags on the page are recommendations.
  const downloadUrls = [...normalized.matchAll(/data-download-url="(https?:\/\/i\.yapx\.(?:ru|cc)\/[^"?#]+)/gi)].map(
    (match) => match[1],
  )
  const fallbackUrls = [
    ...normalized.matchAll(/https?:\/\/i\.yapx\.(?:ru|cc)\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif|bmp)/gi),
  ].map((match) => match[0])
  const candidates = downloadUrls.length > 0 ? downloadUrls : fallbackUrls

  const paths = new Set(candidates.map((item) => stripQuery(item)))
  const urls = [...paths].filter((item) => {
    // Generated previews end with `b` or `s`; drop them when the full-size file exists too.
    if (!/[A-Za-z0-9_-]+[bs]\.[a-z0-9]+$/i.test(item)) return true
    const base = item.replace(/([A-Za-z0-9_-]+)[bs](\.[a-z0-9]+)$/i, "$1$2")
    return base === item || !paths.has(base)
  })
  if (urls.length === 0) throw new MediaHostError("На странице Yapx не найдены изображения")

  const items: RemoteImage[] = urls.map((imageUrl) => ({
    sourceKey: `yapx:${imageUrl}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host: "yapx", items }
}

// ─── ImgBox ───────────────────────────────────────────────────────────────────

async function listImgboxImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const parsed = new URL(pageUrl)
  if (isImageFilename(parsed.pathname)) {
    return await buildDirectImageListing("imgbox", "imgbox", pageUrl, "https://imgbox.com/")
  }

  const html = await fetchText(pageUrl)
  const normalized = decodeEmbeddedHtml(html)
  const byId = new Map<string, string>()
  const pattern =
    /https?:\/\/(?:images|thumbs)(\d*)\.imgbox\.com\/([a-z0-9]{2})\/([a-z0-9]{2})\/([A-Za-z0-9]+)_(?:o|t|b|s)\.(png|jpe?g|gif|webp)/gi
  for (const match of normalized.matchAll(pattern)) {
    const [, subdomainNumber, folderA, folderB, imageId, extension] = match
    if (!imageId || byId.has(imageId)) continue
    // Thumbnails share the path of the original; swap the subdomain and suffix to get full size.
    byId.set(
      imageId,
      `https://images${subdomainNumber}.imgbox.com/${folderA}/${folderB}/${imageId}_o.${extension}`,
    )
  }
  if (byId.size === 0) throw new MediaHostError("На странице ImgBox не найдены изображения")

  const items: RemoteImage[] = [...byId.entries()].map(([imageId, imageUrl]) => ({
    sourceKey: `imgbox:${imageId}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host: "imgbox", items }
}

// ─── ImgBB ────────────────────────────────────────────────────────────────────

async function listImgbbImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const parsed = new URL(pageUrl)
  if (isImageFilename(parsed.pathname)) {
    return await buildDirectImageListing("imgbb", "imgbb", pageUrl, "https://ibb.co/")
  }

  const html = await fetchText(pageUrl)
  const urls = extractImageUrls(
    html,
    /https?:\/\/i\.ibb\.co\/[A-Za-z0-9]+\/[^"'\s<>\\]+\.(?:png|jpe?g|gif|webp|bmp|avif)/gi,
  )
  const byId = new Map<string, string>()
  for (const imageUrl of urls) {
    const key = stripQuery(imageUrl)
    const imageId = key.match(/i\.ibb\.co\/([A-Za-z0-9]+)\//)?.[1] ?? key
    if (!byId.has(imageId)) byId.set(imageId, key)
  }
  if (byId.size === 0) throw new MediaHostError("На странице ImgBB не найдены изображения")

  const items: RemoteImage[] = [...byId.entries()].map(([imageId, imageUrl]) => ({
    sourceKey: `imgbb:${imageId}`,
    filename: filenameFromUrl(imageUrl),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host: "imgbb", items }
}

// ─── Postimages ───────────────────────────────────────────────────────────────

async function listPostimagesImages(url: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const parsed = new URL(pageUrl)
  if (isImageFilename(parsed.pathname)) {
    return await buildDirectImageListing("postimages", "postimages", pageUrl, "https://postimages.org/")
  }

  const html = await fetchText(pageUrl)
  const urls = extractImageUrls(
    html,
    /https?:\/\/i\.postimg\.(?:cc|org)\/[A-Za-z0-9]+\/[^"'\s<>\\]+\.(?:png|jpe?g|gif|webp|bmp|avif)/gi,
  )
  const byId = new Map<string, string>()
  for (const imageUrl of urls) {
    const key = stripQuery(imageUrl)
    const imageId = key.match(/i\.postimg\.(?:cc|org)\/([A-Za-z0-9]+)\//)?.[1] ?? key
    if (!byId.has(imageId)) byId.set(imageId, key)
  }
  if (byId.size === 0) {
    const metaImage = extractMetaImageUrl(html)
    if (metaImage && !looksLikeUiImage(metaImage)) {
      byId.set(stripQuery(metaImage), metaImage)
    }
  }
  if (byId.size === 0) throw new MediaHostError("На странице Postimages не найдены изображения")

  const items: RemoteImage[] = [...byId.entries()].map(([, imageUrl]) => ({
    sourceKey: `postimages:${stripQuery(imageUrl)}`,
    filename: filenameFromUrl(stripQuery(imageUrl)),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host: "postimages", items }
}

// ─── Generic page fallback ────────────────────────────────────────────────────

const UI_IMAGE_PATTERN =
  /(?:^|[/_.-])(?:logo|icon|favicon|avatar|sprite|banner|emoji|smile|badge|button|placeholder|spinner|loader|pixel|tracking)(?:[/_.-]|$)/i

function looksLikeUiImage(imageUrl: string): boolean {
  try {
    const parsed = new URL(imageUrl)
    if (parsed.hostname === "mc.yandex.ru" || parsed.hostname === "www.google-analytics.com") return true
    return UI_IMAGE_PATTERN.test(parsed.pathname)
  } catch {
    return true
  }
}

function extractMetaImageUrl(html: string): string | null {
  const normalized = decodeEmbeddedHtml(html)
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:image(?::url|:secure_url)?|twitter:image(?::src)?)["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image(?::url|:secure_url)?|twitter:image(?::src)?)["']/i,
  ]
  for (const pattern of patterns) {
    const match = normalized.match(pattern)
    if (match?.[1] && /^https?:\/\//i.test(match[1])) return decodeHtmlEntities(match[1])
  }
  return null
}

async function listGenericPageImages(url: string, host: string): Promise<RemoteImageListing> {
  const pageUrl = url.trim()
  const { text } = await fetchTextWithPartialFallback(pageUrl, { timeoutMs: DEFAULT_PAGE_TIMEOUT_MS })
  const normalized = decodeEmbeddedHtml(text)
  const found: string[] = []
  const metaImage = extractMetaImageUrl(text)
  if (metaImage) found.push(metaImage)
  for (const match of normalized.matchAll(
    /(?:src|data-src|href|content)=["'](https?:\/\/[^"']+\.(?:png|jpe?g|webp|gif|bmp|avif)(?:\?[^"']*)?)["']/gi,
  )) {
    found.push(match[1])
  }
  const urls = uniqueStrings(found)
    .filter((item) => /^https?:\/\//i.test(item) && isImageFilename(stripQuery(item)) && !looksLikeUiImage(item))
    .slice(0, MAX_LIST_ITEMS)
  if (urls.length === 0) throw new MediaHostError(`Хостинг ${host} не поддерживается`)

  const items: RemoteImage[] = urls.map((imageUrl) => ({
    sourceKey: `web:${stripQuery(imageUrl)}`,
    filename: filenameFromUrl(stripQuery(imageUrl)),
    download: () => fetchImageFromUrl(imageUrl, { headers: { Referer: pageUrl } }),
  }))
  return { host, items }
}

// ─── Dispatcher ───────────────────────────────────────────────────────────────

export async function listRemoteImages(
  rawUrl: string,
  options?: ListRemoteImagesOptions,
): Promise<RemoteImageListing> {
  const url = rawUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new MediaHostError("Некорректная ссылка")
  }
  if (!/^https?:$/i.test(parsed.protocol)) throw new MediaHostError("Поддерживаются только HTTP(S)-ссылки")
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "")

  if (host === "drive.google.com" || host === "docs.google.com") {
    return await listGoogleDriveImages(url, options?.drive)
  }
  if (
    host === "disk.yandex.ru" ||
    host === "disk.yandex.com" ||
    host === "disk.yandex.by" ||
    host === "disk.yandex.kz" ||
    host === "yadi.sk" ||
    (host === "yandex.ru" && parsed.pathname.startsWith("/disk"))
  ) {
    return await listYandexImages(url)
  }
  if (host === "pixsafe.online") {
    return await listPixsafeImages(url)
  }
  if (host === "imgur.com" || host === "m.imgur.com" || host === "i.imgur.com") {
    return await listImgurImages(url)
  }
  if (host === "fotora.ru" || host === "s.fotora.ru") {
    if (host === "s.fotora.ru" && isImageFilename(parsed.pathname)) {
      return {
        host: "fotora",
        items: [
          {
            sourceKey: `fotora:${url.split("?")[0]}`,
            filename: filenameFromUrl(url),
            download: () => fetchImageFromUrl(url, { headers: { Referer: "https://fotora.ru/" } }),
          },
        ],
      }
    }
    return await listFotoraImages(url)
  }
  if (host === "imgchest.com" || host === "api.imgchest.com") {
    return await listImgchestImages(url, options)
  }
  if (host === "fastpic.org" || host === "fastpic.ru") {
    return await listFastpicImages(url)
  }
  if (host === "yapx.ru" || host === "i.yapx.ru" || host === "i.yapx.cc") {
    return await listYapxImages(url)
  }
  if (host === "imgbox.com" || host === "m.imgbox.com" || /^(?:images|thumbs)\d*\.imgbox\.com$/.test(host)) {
    return await listImgboxImages(url)
  }
  if (host === "imgbb.com" || host === "ibb.co" || host === "i.ibb.co") {
    return await listImgbbImages(url)
  }
  if (host === "postimages.org" || host === "postimg.cc" || host === "i.postimg.cc" || host === "i.postimg.org") {
    return await listPostimagesImages(url)
  }
  if (isImageFilename(parsed.pathname)) {
    return {
      host,
      items: [
        {
          sourceKey: `direct:${url}`,
          filename: filenameFromUrl(url),
          download: () => fetchImageFromUrl(url),
        },
      ],
    }
  }
  // Unknown host: try to read image links straight from the page (albums and single-image pages).
  return await listGenericPageImages(url, host)
}

export { detectImageType }
