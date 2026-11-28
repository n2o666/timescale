import { createHash } from 'node:crypto'
import type { BlackboardAssignment, Schedule } from '@shared/types'
import type { BlackboardCalendarEntry } from './blackboardCalendar'

type Deadline = Extract<BlackboardCalendarEntry, { title: string }>
type AssignmentSlot = Pick<Deadline, 'title' | 'time' | 'allDay' | 'course' | 'courseId' | 'itemKey'>
const normalize = (value: string): string => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const hash = (value: string): string => createHash('sha256').update(value).digest('hex')
const uidId = (uid: string): string => `blackboard:${hash(uid)}`
const slot = (event: AssignmentSlot): string => JSON.stringify([normalize(event.title), event.time, !!event.allDay])
const courseKey = (event: AssignmentSlot): string => event.courseId ?? normalize(event.course ?? '')

function assignmentSlot(schedule: Schedule): AssignmentSlot {
  return { ...schedule.blackboard, time: schedule.time, allDay: schedule.allDay || undefined, title: schedule.blackboard?.assignment ?? schedule.title }
}

function slotKey(event: AssignmentSlot, course: string): string {
  return `slot:${hash(JSON.stringify([course, slot(event)]))}`
}

export function ignoredAssignmentKeys(schedule: Schedule): string[] {
  const event = assignmentSlot(schedule)
  return [schedule.id, ...(schedule.blackboard?.uidId ? [schedule.blackboard.uidId] : []), slotKey(event, courseKey(event)), ...(event.itemKey ? [`item:${hash(event.itemKey)}`] : [])]
}

function sameSlot(left: AssignmentSlot, right: Deadline): boolean {
  return slot(left) === slot(right) || (!!right.previousTitle && slot(left) === slot({ ...right, title: right.previousTitle }))
}

function sameAssignment(left: AssignmentSlot, right: Deadline, unambiguous: boolean): boolean {
  if (left.itemKey && right.itemKey) return left.itemKey === right.itemKey
  if (!sameSlot(left, right)) return false
  if (!courseKey(left) || !courseKey(right)) return unambiguous
  if (left.courseId && right.courseId) return left.courseId === right.courseId
  if (left.course && right.course) return normalize(left.course) === normalize(right.course)
  return unambiguous
}

export function blackboardTitle(source: BlackboardAssignment): string {
  const course = source.courseOverride || source.course
  return course ? `${course} · ${source.assignment}` : source.assignment
}

export function mergeBlackboardSchedules(
  schedules: Schedule[], ignoredKeys: string[], entries: BlackboardCalendarEntry[], tagId: string, today: string, now: number
): { items: Schedule[]; matched: number } {
  const items = new Map(schedules.map((item) => [item.id, item]))
  const ignored = new Set(ignoredKeys)
  const knownCourses = new Map<string, string>()
  for (const item of schedules) {
    const source = item.blackboard
    const course = source?.courseOverride ?? source?.course
    if (source?.courseId && course) knownCourses.set(source.courseId, course)
  }
  const slots = new Map<string, Deadline[]>()
  for (const entry of entries) {
    if ('cancelled' in entry) continue
    const key = slot(entry)
    const matches = slots.get(key) ?? []
    matches.push(entry)
    slots.set(key, matches)
    if (entry.courseId && entry.course) knownCourses.set(entry.courseId, entry.course)
  }

  const matched = new Set<string>()
  for (const entry of entries) {
    const remoteId = uidId(entry.uid)
    const direct = (item: Schedule): boolean => item.id === remoteId || item.blackboard?.uidId === remoteId
    if ('cancelled' in entry) {
      for (const item of items.values()) {
        if (direct(item) && !item.doneOccurrences.includes(item.time)) items.delete(item.id)
      }
      continue
    }

    const local = [...items.values()].filter((item) => item.id.startsWith('blackboard:')).map((item) => ({ item, event: assignmentSlot(item) }))
    const peers = [...(slots.get(slot(entry)) ?? []), ...local.filter(({ event }) => sameSlot(event, entry)).map(({ event }) => event)]
    const unambiguous = new Set(peers.map(courseKey).filter(Boolean)).size <= 1 && new Set(peers.map((peer) => peer.itemKey).filter(Boolean)).size <= 1
    const candidates = local.filter(({ item, event }) => direct(item) || sameAssignment(event, entry, unambiguous)).map(({ item }) => item)
    const existing = candidates[0]
    if (ignored.has(remoteId) || ignored.has(slotKey(entry, courseKey(entry))) ||
      (unambiguous && ignored.has(slotKey(entry, ''))) || (entry.itemKey && ignored.has(`item:${hash(entry.itemKey)}`))) continue
    if (!existing && entry.time.slice(0, 10) < today) continue

    const courseId = entry.courseId ?? candidates.find((item) => item.blackboard?.courseId)?.blackboard?.courseId
    const source: BlackboardAssignment = {
      assignment: entry.title,
      course: entry.course ?? (courseId ? knownCourses.get(courseId) : undefined) ?? candidates.find((item) => item.blackboard?.course)?.blackboard?.course,
      courseId,
      courseOverride: candidates.find((item) => item.blackboard?.courseOverride)?.blackboard?.courseOverride,
      itemKey: entry.itemKey ?? candidates.find((item) => item.blackboard?.itemKey)?.blackboard?.itemKey,
      uidId: remoteId === existing?.id || !existing ? undefined : remoteId
    }
    const id = existing?.id ?? remoteId
    const done = candidates.some((item) => item.doneOccurrences.includes(item.time))
    const sameTime = existing?.time === entry.time && existing?.allDay === entry.allDay
    items.set(id, {
      id, blackboard: source, title: blackboardTitle(source), time: entry.time, allDay: entry.allDay,
      tagId: existing?.tagId ?? tagId,
      remindOffsets: entry.allDay ? [] : existing?.remindOffsets.length ? existing.remindOffsets : [180, 60],
      repeat: { type: 'none' },
      doneOccurrences: done ? [entry.time] : [],
      snoozedUntil: sameTime && !done ? existing?.snoozedUntil : undefined,
      createdAt: existing?.createdAt ?? now
    })
    for (const duplicate of candidates.slice(1)) {
      items.delete(duplicate.id)
      matched.delete(duplicate.id)
    }
    matched.add(id)
  }
  return { items: [...items.values()], matched: matched.size }
}
