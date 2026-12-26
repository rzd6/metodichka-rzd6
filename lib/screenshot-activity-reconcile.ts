export const INTERFACTION_ACTIVITY_TYPE = "Межфракционное мероприятие"
const DEFAULT_INTERFACTION_TITLE = "Совместное мероприятие"
const SUB_ACTIVITY_GAP_MINUTES = 45

export interface TimelineScreenshot {
  capturedDate: string | null
  capturedTime: string | null
  activityType: string
  activityTitle: string
  groupId: string
  chatExcerpt: string | null
  issues: string[]
  expectedShots?: number | null
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").toLowerCase().replace(/ё/g, "е")
}

function timeKey(item: TimelineScreenshot): string | null {
  if (!item.capturedDate || !item.capturedTime) return null
  return `${item.capturedDate}T${item.capturedTime}`
}

function toMinutes(key: string): number {
  const [datePart, timePart] = key.split("T")
  const [year, month, day] = datePart.split("-").map(Number)
  const [hours, minutes] = timePart.split(":").map(Number)
  return Math.floor(Date.UTC(year, month - 1, day, hours, minutes) / 60_000)
}

function mentionsInterfaction(text: string): boolean {
  return /межфракцион/.test(text) || /совместн[а-яё]*[\s\S]{0,24}(?:мероприят|\bмп\b)/.test(text)
}

function isInterfactionStartText(text: string): boolean {
  return mentionsInterfaction(text) && /(?:сейчас|начина|старт|начн|будет|пройд|проход)/.test(text)
}

function isInterfactionEndText(text: string): boolean {
  return mentionsInterfaction(text) && /(?:на этом|заверш|оконч)/.test(text)
}

function isInterfactionFrame(item: TimelineScreenshot): boolean {
  if (normalizeText(item.activityType).includes("межфракцион")) return true
  return mentionsInterfaction(normalizeText(item.chatExcerpt)) || mentionsInterfaction(normalizeText(item.activityTitle))
}

function isSubActivityFrame(item: TimelineScreenshot): boolean {
  const text = `${normalizeText(item.activityType)} ${normalizeText(item.activityTitle)} ${normalizeText(item.chatExcerpt)}`
  return /(?:лекци|лекц|трениров|экскурс|инструктаж|викторин|конкурс|опрос|собеседовани|зачет|экзамен|показ|презентац|демонстрац|ознаком|обучен)/.test(text)
}

function pickEventTitle(frames: TimelineScreenshot[]): string {
  const usable = frames
    .map((frame) => ({ frame, title: frame.activityTitle?.trim() ?? "" }))
    .filter(
      (entry) =>
        entry.title.length > 0 &&
        !/^название лекции не найдено$/i.test(entry.title) &&
        entry.title.toLowerCase() !== DEFAULT_INTERFACTION_TITLE.toLowerCase(),
    )
  const fromStart = usable.find((entry) => isInterfactionStartText(normalizeText(entry.frame.chatExcerpt)))
  if (fromStart) return fromStart.title
  const counts = new Map<string, number>()
  for (const entry of usable) counts.set(entry.title, (counts.get(entry.title) ?? 0) + 1)
  const best = [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0]
  return best ?? DEFAULT_INTERFACTION_TITLE
}

interface InterfactionEvent {
  id: string
  frames: TimelineScreenshot[]
  startMinutes: number | null
  endMinutes: number | null
  hasStartAnnouncement: boolean
  hasEndAnnouncement: boolean
  title: string
}

/**
 * Groups screenshots of an inter-faction event by time and pulls in frames that happened
 * while the event was running (e.g. a lecture held inside it). The model can mislabel an
 * inner lecture as a standalone activity, so the time span decided here wins.
 */
export function reconcileInterfactionActivities<T extends TimelineScreenshot>(items: T[]): T[] {
  if (items.length === 0) return items

  const framesByGroup = new Map<string, T[]>()
  for (const item of items) {
    if (!isInterfactionFrame(item)) continue
    const list = framesByGroup.get(item.groupId) ?? []
    list.push(item)
    framesByGroup.set(item.groupId, list)
  }
  if (framesByGroup.size === 0) return items

  const buildEvent = (groupId: string, frames: T[]): InterfactionEvent => {
    const timed = frames.filter((frame) => timeKey(frame) !== null)
    const times = timed.map((frame) => toMinutes(timeKey(frame)!)).sort((left, right) => left - right)
    const startFrame = timed.find((frame) => isInterfactionStartText(normalizeText(frame.chatExcerpt)))
    const endFrame = [...timed].reverse().find((frame) => isInterfactionEndText(normalizeText(frame.chatExcerpt)))
    return {
      id: groupId,
      frames: [...frames],
      startMinutes: startFrame ? toMinutes(timeKey(startFrame)!) : times[0] ?? null,
      endMinutes: endFrame ? toMinutes(timeKey(endFrame)!) : times[times.length - 1] ?? null,
      hasStartAnnouncement: Boolean(startFrame),
      hasEndAnnouncement: Boolean(endFrame),
      title: pickEventTitle(frames),
    }
  }

  const rawEvents = [...framesByGroup.entries()].map(([groupId, frames]) => buildEvent(groupId, frames))
  const events: InterfactionEvent[] = []
  const sortedForMerge = [...rawEvents].sort((left, right) => {
    const leftStart = left.startMinutes ?? Number.MAX_SAFE_INTEGER
    const rightStart = right.startMinutes ?? Number.MAX_SAFE_INTEGER
    return leftStart - rightStart
  })
  for (const event of sortedForMerge) {
    const current = events[events.length - 1]
    const canMerge =
      Boolean(current) &&
      current.endMinutes !== null &&
      event.startMinutes !== null &&
      // Overlapping frames without a new start announcement, or the tail-end frame
      // (e.g. "На этом совместное мероприятие завершено") split into another group.
      ((event.startMinutes <= current.endMinutes && !event.hasStartAnnouncement) ||
        (!current.hasEndAnnouncement &&
          !event.hasStartAnnouncement &&
          event.startMinutes - current.endMinutes <= SUB_ACTIVITY_GAP_MINUTES))
    if (canMerge && current) {
      current.frames.push(...event.frames)
      if (event.endMinutes !== null) current.endMinutes = Math.max(current.endMinutes!, event.endMinutes)
      current.hasEndAnnouncement = current.hasEndAnnouncement || event.hasEndAnnouncement
      if (event.hasStartAnnouncement && !current.hasStartAnnouncement) {
        current.hasStartAnnouncement = true
        current.title = event.title
      }
      continue
    }
    events.push(event)
  }

  const eventFrameSet = new Set<TimelineScreenshot>()
  for (const event of events) for (const frame of event.frames) eventFrameSet.add(frame)

  const ordered = items
    .map((item, index) => ({ item, index, key: timeKey(item) }))
    .filter((entry): entry is { item: T; index: number; key: string } => entry.key !== null)
    .sort((left, right) => toMinutes(left.key) - toMinutes(right.key) || left.index - right.index)

  const assignments = new Map<T, InterfactionEvent>()
  // Frames of merged groups must follow the representative event (shared groupId and title).
  for (const event of events) for (const frame of event.frames) assignments.set(frame as T, event)

  for (const event of events) {
    if (event.startMinutes === null) continue
    const spanEnd = event.endMinutes ?? event.startMinutes
    const eventFrames = new Set<TimelineScreenshot>(event.frames)
    const closedByEndAnnouncement = event.hasEndAnnouncement
    let connectedUntil = spanEnd

    for (const { item: frame } of ordered) {
      const minutes = toMinutes(timeKey(frame)!)
      if (minutes < event.startMinutes) continue

      if (eventFrames.has(frame)) {
        connectedUntil = Math.max(connectedUntil, minutes)
        continue
      }

      const belongsToOtherEvent = events.some(
        (candidate) => candidate !== event && candidate.frames.includes(frame),
      )
      if (belongsToOtherEvent) continue

      if (closedByEndAnnouncement) {
        if (minutes <= spanEnd) assignments.set(frame, event)
        continue
      }

      // No explicit completion phrase yet: absorb everything inside the observed span.
      if (minutes <= spanEnd) {
        assignments.set(frame, event)
        connectedUntil = Math.max(connectedUntil, minutes)
        continue
      }

      // Then keep pulling in sub-activities (lecture, tour, briefing…) that directly follow
      // the event until another activity starts or the event's end announcement appears.
      if (isSubActivityFrame(frame) && minutes - connectedUntil <= SUB_ACTIVITY_GAP_MINUTES) {
        assignments.set(frame, event)
        connectedUntil = minutes
        if (isInterfactionEndText(normalizeText(frame.chatExcerpt))) break
        continue
      }
      break
    }
  }

  if (assignments.size === 0) return items

  return items.map((item) => {
    const event = assignments.get(item)
    if (!event) return item
    const reconciled: TimelineScreenshot & { expectedShots?: number | null } = {
      ...item,
      groupId: event.id,
      activityType: INTERFACTION_ACTIVITY_TYPE,
      activityTitle: event.title,
    }
    if (item.expectedShots !== undefined) reconciled.expectedShots = 3
    return reconciled as T
  })
}
