export type UserRole =
  | "Тех. Администратор"
  | "Администратор"
  | "Руководство"
  | "Заместитель"
  | "Старший Состав"
  | "ЦдУД"
  | "ПТО"

export type UserGender = "male" | "female"

export function getAssignedRoles(role: UserRole, storedSecondaryRole?: string): UserRole[] {
  const assigned = new Set<UserRole>([role])
  if (storedSecondaryRole === "Тех. Администратор") assigned.add("Тех. Администратор")
  try {
    const bundle = JSON.parse(storedSecondaryRole ?? "null") as { roles?: unknown }
    if (Array.isArray(bundle?.roles)) {
      for (const value of bundle.roles) {
        if (typeof value === "string" && (ALL_ROLES as string[]).includes(value)) assigned.add(value as UserRole)
      }
    }
  } catch {
    // Legacy secondary-role values are plain strings.
  }
  return [...assigned]
}

export function hasAssignedRole(role: UserRole, storedSecondaryRole: string | undefined, target: UserRole): boolean {
  return getAssignedRoles(role, storedSecondaryRole).includes(target)
}

export function getLegacySecondaryRole(storedSecondaryRole?: string): "Тех. Администратор" | "РЖД" | undefined {
  if (storedSecondaryRole === "Тех. Администратор" || storedSecondaryRole === "РЖД") return storedSecondaryRole
  try {
    const bundle = JSON.parse(storedSecondaryRole ?? "null") as { secondaryRole?: unknown }
    return bundle.secondaryRole === "Тех. Администратор" || bundle.secondaryRole === "РЖД" ? bundle.secondaryRole : undefined
  } catch {
    return undefined
  }
}

export const ALL_ROLES: UserRole[] = [
  "Руководство",
  "Администратор",
  "Заместитель",
  "Старший Состав",
  "ЦдУД",
  "ПТО",
  "Тех. Администратор",
]

/** Роли, которые можно назначать при создании пользователя (без тех.админа как основной) */
export const ASSIGNABLE_ROLES: UserRole[] = [
  "Администратор",
  "Руководство",
  "Заместитель",
  "Старший Состав",
  "ЦдУД",
  "ПТО",
]

export const ROLE_RANK: Record<UserRole, number> = {
  "Тех. Администратор": 10,
  Руководство: 9,
  Администратор: 9.5,
  Заместитель: 8,
  "Старший Состав": 7,
  ЦдУД: 5,
  ПТО: 3,
}

export function getEffectiveUserRole(user: {
  role: string
  roles?: UserRole[]
  secondaryRole?: string
}): UserRole {
  const assignedRoles = [...new Set([
    ...getAssignedRoles(user.role as UserRole, user.secondaryRole),
    ...(user.roles ?? []),
  ])]
  const nonTechnicalRoles = assignedRoles.filter((role) => role !== "Тех. Администратор")
  const candidates = nonTechnicalRoles.length > 0 ? nonTechnicalRoles : assignedRoles
  return candidates.sort((left, right) => ROLE_RANK[right] - ROLE_RANK[left])[0] ?? (user.role as UserRole)
}

export const DEFAULT_REPORT_TAGS: Record<UserRole, string> = {
  Администратор: "[N/A]",
  Руководство: "[N/A]",
  Заместитель: "[N/A]",
  "Старший Состав": "[N/A]",
  ЦдУД: "[N/A]",
  ПТО: "[N/A]",
  "Тех. Администратор": "[N/A]",
}

/**
 * Служебный тег в докладах — теперь выставляется автоматически по должности
 * и не может быть изменён вручную пользователем (см. settings-modal.tsx).
 */
export const POSITION_REPORT_TAGS: Record<string, string> = {
  "Тех. Администратор": "[HOST]",
  "ГСЗФ": "[Ц]",
  "ПГСЗФ": "[Ц]",
  "Главный следящий за РЖД": "[Ц] [РЖД]",
  "Помощник Главного Следящего": "[Ц] [РЖД]",
  "Начальник Депо": "[ТЧ]",
  "Первый Заместитель Начальника Депо": "[ТЧЗ-1]",
  "Заместитель Начальника Депо по эксплуатации": "[ТЧЗЭ]",
  "Заместитель Начальника Депо по кадровой работе": "[ТЧЗК]",
  "Начальник ЦдУД": "[ДГПд]",
  "Начальник ПТО": "[ДГПт]",
  "Начальник ЭО": "[ЦКАДР]",
  "Заместитель Начальника ЦдУД": "[ТЧМИ]",
  "Заместитель Начальника ПТО": "[ТЧМИ]",
  "Заместитель Начальника ЭО": "[ТЧМИ]",
  "Старший поездной диспетчер": "[ДНЦ-С]",
  "Поездной диспетчер": "[ДНЦ]",
  "Дежурный по станции": "[ДСП]",
  "Машинист первого класса": "[ТЧМ-1КМ]",
  "Машинист второго класса": "[ТЧМ-2КМ]",
  "Машинист третьего класса": "[ТЧМ-3КМ]",
  "Помощник машиниста": "[ТЧМП]",
  "Монтёр пути": "[ПЧ]",
  "Слесарь-электрик": "[ТЧР]",
}

// Position hierarchy rank (lower number = higher rank), imported lazily to avoid circular deps
// Keys match positionHierarchy in positions.ts
export const POSITION_RANK: Record<string, number> = {
  "Тех. Администратор": 999,
  "ГСЗФ": 2,
  "ПГСЗФ": 3,
  "Главный следящий за РЖД": 4,
  "Помощник Главного Следящего": 5,
  "Начальник Депо": 6,
  "Первый Заместитель Начальника Депо": 7,
  "Заместитель Начальника Депо по эксплуатации": 8,
  "Заместитель Начальника Депо по кадровой работе": 9,
  "Начальник ЭО": 10,
  "Начальник ЦдУД": 11,
  "Начальник ПТО": 12,
  "Заместитель Начальника ЭО": 13,
  "Заместитель Начальника ЦдУД": 14,
  "Заместитель Начальника ПТО": 15,
  "Старший поездной диспетчер": 16,
  "Поездной диспетчер": 17,
  "Дежурный по станции": 18,
  "Машинист первого класса": 19,
  "Машинист второго класса": 20,
  "Машинист третьего класса": 21,
  "Помощник машиниста": 22,
  "Монтёр пути": 23,
  "Слесарь-электрик": 24,
}

export function sortUsersByRole<T extends {
  role: string
  position?: string
  roles?: UserRole[]
  secondaryRole?: string
}>(users: T[]): T[] {
  return [...users].sort((a, b) => {
    const rankA = ROLE_RANK[getEffectiveUserRole(a)] ?? 0
    const rankB = ROLE_RANK[getEffectiveUserRole(b)] ?? 0
    if (rankB !== rankA) return rankB - rankA
    // При одинаковой роли — сортируем по должности
    const posA = POSITION_RANK[a.position ?? ""] ?? 999
    const posB = POSITION_RANK[b.position ?? ""] ?? 999
    return posA - posB
  })
}

/** Список должностей доступных для каждой роли */
export const POSITIONS_BY_ROLE: Record<UserRole, string[]> = {
  "Тех. Администратор": ["Тех. Администратор"],
  Администратор: [
    "ГСЗФ",
    "ПГСЗФ",
    "Главный следящий за РЖД",
    "Помощник Главного Следящего",
  ],
  "Руководство": ["Начальник Депо"],
  "Заместитель": [
    "Первый Заместитель Начальника Депо",
    "Заместитель Начальника Депо по кадровой работе",
    "Заместитель Начальника Депо по эксплуатации",
  ],
  "Старший Состав": [
    "Начальник ЦдУД",
    "Начальник ПТО",
    "Начальник ЭО",
    "Заместитель Начальника ЦдУД",
    "Заместитель Начальника ПТО",
    "Заместитель Начальника ЭО",
  ],
  "ЦдУД": [
    "Старший поездной диспетчер",
    "Поездной диспетчер",
    "Дежурный по станции",
    "Машинист первого класса",
    "Машинист второго класса",
    "Машинист третьего класса",
    "Помощник машиниста",
  ],
  "ПТО": [
    "Монтёр пути",
    "Слесарь-электрик",
  ],
}

/** Миграция: старая должность → роль */
export function normalizeStoredRole(value: string): UserRole {
  const trimmed = value.replace(/^\[.*?\]\s*/, "").trim()
  if ((ALL_ROLES as string[]).includes(trimmed)) {
    return trimmed as UserRole
  }

  const legacyMap: Record<string, UserRole> = {
    "Тех. Администратор": "Тех. Администратор",
    ГСЗФ: "Администратор",
    ПГСЗФ: "Администратор",
    "Главный следящий за РЖД": "Администратор",
    "Помощник Главного Следящего": "Администратор",
    "Генеральный Директор РЖД": "Администратор",
    "Зам. Ген. Директора РЖД": "Администратор",
    "Начальник Депо": "Руководство",
    "Первый Заместитель Начальника Депо": "Заместитель",
    "Заместитель Начальника Депо по работе с составом": "Заместитель",
    "Заместитель Начальника Депо по эксплуатации": "Заместитель",
    "Заместитель Начальника Депо по кадровой работе": "Заместитель",
    "Начальник ЦдУД": "Старший Состав",
    "Начальник ПТО": "Старший Состав",
    "Начальник ЭО": "Старший Состав",
    "Заместитель Начальника ЦдУД": "Старший Состав",
    "Заместитель Начальника ПТО": "Старший Состав",
    "Заместитель Начальника ЭО": "Старший Состав",
    // Прежнее название должности — для записей, созданных до переименования
    "Машинист-инструктор/Зам.Нач.ЦдУД": "Старший Состав",
    "Машинист-инструктор/Зам.Нач.ПТО": "Старший Состав",
    "Машинист-инструктор/Зам.Нач.ЭО": "Старший Состав",
    "Старший поездной диспетчер": "ЦдУД",
    "Поездной диспетчер": "ЦдУД",
    "Оператор при поездном диспетчере": "ЦдУД",
    "Дежурный по станции": "ЦдУД",
    "Машинист первого класса": "ЦдУД",
    "Машинист второго класса": "ЦдУД",
    "Машинист третьего класса": "ЦдУД",
    "Помощник машиниста": "ЦдУД",
    "Монтёр пути": "ПТО",
    "Слесарь-электрик": "ПТО",
  }

  return legacyMap[trimmed] ?? "ЦдУД"
}
