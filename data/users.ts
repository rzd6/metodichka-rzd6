import {
  type UserRole,
  type UserGender,
  normalizeStoredRole,
  getAssignedRoles,
  getLegacySecondaryRole,
  getEffectiveUserRole,
  hasAssignedRole,
  sortUsersByRole,
  DEFAULT_REPORT_TAGS,
  POSITION_REPORT_TAGS,
} from "./roles"

export type { UserRole, UserGender } from "./roles"
export { sortUsersByRole, getEffectiveUserRole, ALL_ROLES, ASSIGNABLE_ROLES, POSITIONS_BY_ROLE } from "./roles"

import {
  canAccessConfiguredSection,
  canAccessEducationalBlock,
  getDefaultSectionPermissions,
} from "./access-permissions"

export interface User {
  id: string
  nickname: string
  password: string
  role: UserRole
  roles?: UserRole[]
  createdAt: string
  vkId?: string
  vkAvatar?: string
  avatar?: string
  customAvatar?: string
  secondaryRole?: string
  reportTag?: string
  gender?: UserGender
  /** Должность пользователя (конкретная, в рамках роли) */
  position?: string
  /** Если true — пароль не изменён (равен банковскому счёту из таблицы) */
  isDefaultPassword?: boolean
  medicalCard?: string
  }

let cachedUsers: User[] | null = null
let lastFetchTime = 0
const CACHE_DURATION = 5000

let cachedPermissions = getDefaultSectionPermissions()

export function setCachedSectionPermissions(perms: typeof cachedPermissions) {
  cachedPermissions = perms
}

function rowToUser(row: Record<string, unknown>): User {
  const storedPosition = String(row.position ?? row.role ?? "ЦдУД")
  const role = normalizeStoredRole(storedPosition)
  const storedSecondaryRole = row.secondary_role ? String(row.secondary_role) : undefined
  const roles = getAssignedRoles(role, storedSecondaryRole)
  return {
    id: String(row.id),
    nickname: String(row.username),
    password: String(row.password),
    role,
    roles,
    createdAt: String(row.created_at),
    vkId: row.vk_id ? String(row.vk_id) : undefined,
    vkAvatar: row.vk_avatar && /^https?:\/\//.test(String(row.vk_avatar)) ? String(row.vk_avatar) : undefined,
    avatar: row.avatar && /^https?:\/\//.test(String(row.avatar)) ? String(row.avatar) : undefined,
    customAvatar: row.custom_avatar ? String(row.custom_avatar) : undefined,
    secondaryRole: storedSecondaryRole,
    reportTag: row.report_tag ? String(row.report_tag) : undefined,
    gender: row.gender === "female" ? "female" : "male",
    position: row.position_title
      ? String(row.position_title)
      : storedPosition !== role
        ? storedPosition.replace(/^\[.*?\]\s*/, "").trim()
        : undefined,
    isDefaultPassword: row.is_default_password === true || row.is_default_password === "true",
    medicalCard: row.medical_card ? String(row.medical_card) : undefined,
  }
}

async function apiFetch(path: string, options?: RequestInit) {
  const base = typeof window !== "undefined" ? "" : (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000")
  const res = await fetch(`${base}${path}`, {
    ...options,
    cache: options?.cache ?? "no-store",
    headers: { "Content-Type": "application/json", ...(options?.headers ?? {}) },
  })
  return res.json()
}

async function initializeUsers(forceRefresh = false): Promise<User[]> {
  const now = Date.now()
  if (!forceRefresh && cachedUsers && now - lastFetchTime < CACHE_DURATION) {
    return cachedUsers
  }

  try {
    const { data, error } = await apiFetch("/api/users?hydrate_vk=1")
    if (error || !Array.isArray(data)) return []
    const users = data.map(rowToUser)
    cachedUsers = users
    lastFetchTime = Date.now()
    return users
  } catch {
    return []
  }
}

export function invalidateUserCache() {
  cachedUsers = null
  lastFetchTime = 0
}

export function getUserAvatar(user: Pick<User, "customAvatar" | "vkAvatar" | "avatar"> | null | undefined): string | undefined {
  // When VK is linked, its current profile photo must take precedence over an old custom avatar.
  return user?.vkAvatar || user?.customAvatar || user?.avatar
}

export async function addUser(
  nickname: string,
  password: string,
  role: UserRole,
  vkId?: string
): Promise<User | null> {
  try {
    const { data, error } = await apiFetch("/api/users", {
      method: "POST",
      body: JSON.stringify({
        username: nickname,
        password,
        full_name: `[${role}] ${nickname}`,
        position: role,
        rank: getRankFromRole(role),
        avatar: getAvatarFromRole(role),
        ...(vkId ? { vk_id: vkId } : {}),
      }),
    })

    if (error || !data) return null

    invalidateUserCache()

    if (role === "Руководство" && nickname !== "Admin") {
      await apiFetch("/api/users", {
        method: "DELETE",
        body: JSON.stringify({ username: "Admin" }),
      })
      invalidateUserCache()
    }

    return rowToUser(data)
  } catch {
    return null
  }
}

export async function updateUser(
  id: string,
  updates: Partial<Omit<User, "id" | "createdAt">>
): Promise<User | null> {
  try {
    const body: Record<string, unknown> = { id }
    if (updates.nickname) body.username = updates.nickname
    if (updates.password) {
      body.password = updates.password
      // Clearing the default-password flag when user explicitly sets a new password
      body.is_default_password = false
    }
    if (updates.role) {
      body.position = updates.role
      body.rank = getRankFromRole(updates.role)
      body.avatar = getAvatarFromRole(updates.role)
      body.full_name = `[${updates.role}] ${updates.nickname ?? ""}`
    }
    if (updates.roles) {
      const roles = [...new Set(updates.roles)]
      const dominantRole = getEffectiveUserRole({
        role: updates.role ?? roles[0] ?? "ЦдУД",
        roles,
        secondaryRole: updates.secondaryRole,
      })
      body.position = dominantRole
      body.rank = getRankFromRole(dominantRole)
      body.avatar = getAvatarFromRole(dominantRole)
      body.full_name = `[${dominantRole}] ${updates.nickname ?? ""}`
      body.secondary_role = JSON.stringify({
        version: 1,
        roles,
        secondaryRole: updates.secondaryRole ?? null,
      })
    }
    if ("vkId" in updates) {
      body.vk_id = updates.vkId || null
    }
    if ("vkAvatar" in updates) {
      body.vk_avatar = updates.vkAvatar || null
    }
    if ("customAvatar" in updates) {
      body.custom_avatar = updates.customAvatar || null
    }
    if (!updates.roles && "secondaryRole" in updates) {
      body.secondary_role = updates.secondaryRole || null
    }
    if ("reportTag" in updates) {
      body.report_tag = updates.reportTag || null
    }
    if ("gender" in updates) {
      body.gender = updates.gender || "male"
    }
    if ("position" in updates) {
      body.position_title = updates.position || null
    }

    const { data, error } = await apiFetch("/api/users", {
      method: "PATCH",
      body: JSON.stringify(body),
    })

    if (error || !data) return null
    invalidateUserCache()
    return rowToUser(data)
  } catch {
    return null
  }
}

export async function deleteUser(id: string): Promise<boolean> {
  try {
    await apiFetch("/api/users", {
      method: "DELETE",
      body: JSON.stringify({ id }),
    })
    invalidateUserCache()
    return true
  } catch {
    return false
  }
}

export async function findUserByNickname(nickname: string): Promise<User | undefined> {
  try {
    const { data } = await apiFetch(`/api/users?username=${encodeURIComponent(nickname)}`)
    return data ? rowToUser(data) : undefined
  } catch {
    return undefined
  }
}

export async function findUsersByVkId(vkId: string): Promise<User[]> {
  try {
    const { data } = await apiFetch(`/api/users?vk_id=${encodeURIComponent(vkId)}`)
    const rows = Array.isArray(data) ? data : data ? [data] : []
    return rows.map(rowToUser)
  } catch {
    return []
  }
}

export async function findUserByVkId(vkId: string): Promise<User | null> {
  return (await findUsersByVkId(vkId))[0] ?? null
}

export async function authenticateUser(nickname: string, password: string): Promise<User | null> {
  // Dev test account — never touches the database
  const { DEV_LOGIN, DEV_PASSWORD, makeDevUser } = await import("@/lib/dev-account")
  if (nickname === DEV_LOGIN && password === DEV_PASSWORD) {
    const dev = makeDevUser()
    return {
      id: dev.id,
      nickname: dev.nickname,
      password: "",
      role: dev.role,
      createdAt: "",
      secondaryRole: dev.secondaryRole,
      reportTag: dev.reportTag,
    } as User
  }

  try {
    const { data } = await apiFetch(
      `/api/users?username=${encodeURIComponent(nickname)}&password=${encodeURIComponent(password)}`
    )
    return data ? rowToUser(data) : null
  } catch {
    return null
  }
}

export async function getAllUsers(forceRefresh = false): Promise<User[]> {
  const users = await initializeUsers(forceRefresh)
  // Never expose the dev test account in any user list
  return users.filter((u) => u.id !== "dev-test-account" && u.nickname !== "v0_dev_rzd")
}

function getRankFromRole(role: UserRole): number {
  const rankMap: Record<UserRole, number> = {
    Администратор: 9,
    Руководство: 9,
    Заместитель: 8,
    "Старший Состав": 7,
    ЦдУД: 5,
    ПТО: 3,
    "Тех. Администратор": 10,
  }
  return rankMap[role] || 1
}

function getAvatarFromRole(role: UserRole): string {
  const avatarMap: Record<UserRole, string> = {
    Администратор: "/avatars/management.png",
    Руководство: "/avatars/management.png",
    Заместитель: "/avatars/senior-staff.png",
    "Старший Состав": "/avatars/senior-staff.png",
    ЦдУД: "/avatars/cdud.png",
    ПТО: "/avatars/pto.png",
    "Тех. Администратор": "/avatars/management.png",
  }
  return avatarMap[role] || "/avatars/cdud.png"
}

export function isTechAdmin(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Тех. Администратор")
}

export function getUserRoles(user: Pick<User, "role" | "roles" | "secondaryRole">): UserRole[] {
  return user.roles?.length ? [...new Set([user.role, ...user.roles])] : getAssignedRoles(user.role, user.secondaryRole)
}

export function userHasRole(user: Pick<User, "role" | "roles" | "secondaryRole">, target: UserRole): boolean {
  return getUserRoles(user).includes(target)
}

/**
 * Служебный тег в докладах выставляется автоматически по должности пользователя.
 * Кастомные (произвольные) теги больше не поддерживаются.
 */
export function getEffectiveReportTag(user: Pick<User, "role" | "position">): string {
  if (user.position && POSITION_REPORT_TAGS[user.position]) {
    return POSITION_REPORT_TAGS[user.position]
  }
  return DEFAULT_REPORT_TAGS[user.role] || "[ТЭГ]"
}

export function canManageAllRoles(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || isTechAdmin(role, secondaryRole)
}

export function canManageCdUDAndPTO(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || isTechAdmin(role, secondaryRole)
}

export function canChangeBetweenCdUDAndPTO(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || hasAssignedRole(role, secondaryRole, "Старший Состав") || isTechAdmin(role, secondaryRole)
}

export function canSeePasswords(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || isTechAdmin(role, secondaryRole)
}

function isRZD(secondaryRole?: string): boolean {
  return getLegacySecondaryRole(secondaryRole) === "РЖД"
}

export function canAccessSection(sectionId: string, role: UserRole, secondaryRole?: string): boolean {
  return canAccessConfiguredSection(sectionId, cachedPermissions, role, secondaryRole)
}

export function canAccessManagement(role: UserRole, secondaryRole?: string): boolean {
  return canAccessSection("admin", role, secondaryRole)
}

export function canAccessInterviews(_role: UserRole, _secondaryRole?: string): boolean {
  return true
}

export function canAccessMaintenance(role: UserRole, secondaryRole?: string): boolean {
  if (isTechAdmin(role, secondaryRole)) return true
  return hasAssignedRole(role, secondaryRole, "ЦдУД") || hasAssignedRole(role, secondaryRole, "ПТО")
}

export function canAccessReportGeneration(role: UserRole, secondaryRole?: string): boolean {
  return canAccessSection("report-generation", role, secondaryRole)
}

export function canAccessTrainSchedule(role: UserRole, secondaryRole?: string): boolean {
  return !hasAssignedRole(role, secondaryRole, "ПТО") || isTechAdmin(role, secondaryRole) || hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || hasAssignedRole(role, secondaryRole, "Старший Состав") || hasAssignedRole(role, secondaryRole, "ЦдУД")
}

export function canAccessRpBioCheck(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || isTechAdmin(role, secondaryRole)
}

export function canSeeLeadershipReport(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || isTechAdmin(role, secondaryRole)
}

export function canSeeReprimandReport(_role: UserRole, _secondaryRole?: string): boolean {
  return true
}

export function canSeeCDUDReport(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "ЦдУД") || isTechAdmin(role, secondaryRole)
}

export function canSeePTOReport(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "ПТО") || isTechAdmin(role, secondaryRole)
}

export function canSeeSeniorStaffReport(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Старший Состав") || isTechAdmin(role, secondaryRole)
}

export function canAccessReportCompiler(role: UserRole, secondaryRole?: string): boolean {
  return canAccessSection("report-compiler", role, secondaryRole)
}

export function canAccessEducationalContent(role: UserRole, secondaryRole?: string): boolean {
  return canAccessEducationalBlock(cachedPermissions, role, secondaryRole)
}

export function canAccessOrders(role: UserRole, secondaryRole?: string): boolean {
  return canAccessSection("orders", role, secondaryRole)
}

export function canAccessGovWave(role: UserRole, secondaryRole?: string): boolean {
  return canAccessSection("gov-wave", role, secondaryRole)
}

export function canAccessGoogleSheets(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || hasAssignedRole(role, secondaryRole, "Старший Состав") || isTechAdmin(role, secondaryRole)
}

export function canAccessBugReport(role: UserRole, secondaryRole?: string): boolean {
  return isTechAdmin(role, secondaryRole)
}

export function canAccessAnnouncements(role: UserRole, secondaryRole?: string): boolean {
  return canAccessConfiguredSection("rzd-website", cachedPermissions, role, secondaryRole)
}

export function canPostAsFaction(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || isTechAdmin(role, secondaryRole)
}

export function canManageTrainDB(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || isTechAdmin(role, secondaryRole)
}

export function canClaimShift(_role: UserRole, _secondaryRole?: string): boolean {
  return true
}

export function canDeleteOwnShift(_role: UserRole, _secondaryRole?: string): boolean {
  return true
}

export function canDeleteAnyShift(role: UserRole, secondaryRole?: string): boolean {
  return hasAssignedRole(role, secondaryRole, "Руководство") || hasAssignedRole(role, secondaryRole, "Администратор") || hasAssignedRole(role, secondaryRole, "Заместитель") || isTechAdmin(role, secondaryRole)
}

/** @deprecated используйте sortUsersByRole */
export const sortUsersByPosition = sortUsersByRole
