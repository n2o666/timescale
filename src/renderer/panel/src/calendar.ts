import { occurrenceOn } from '../../../shared/repeat'
import type { Schedule } from '../../../shared/types'
import { weekAnchor } from '../../../shared/scheduleWeeks'

export type CalendarView = 'day' | 'week' | 'month'

const pad = (value: number): string => String(value).padStart(2, '0')
export const dateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export const parseDay = (key: string): Date => new Date(`${key}T00:00:00`)

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

function weekStart(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7))
}

export function calendarDays(date: Date, view: CalendarView): Date[] {
  if (view === 'day') return [date]
  const year = date.getFullYear()
  const month = date.getMonth()
  const start = weekStart(view === 'month' ? new Date(year, month, 1) : date)
  const end = view === 'month' ? new Date(year, month + 1, 0) : addDays(start, 6)
  const last = addDays(weekStart(end), 6)
  const days: Date[] = []
  for (let day = start; day <= last; day = addDays(day, 1)) days.push(day)
  return days
}

export function moveCalendar(date: Date, view: CalendarView, direction: number): Date {
  if (view !== 'month') return addDays(date, view === 'week' ? direction * 7 : direction)
  const year = date.getFullYear()
  const month = date.getMonth() + direction
  const lastDay = new Date(year, month + 1, 0).getDate()
  return new Date(year, month, Math.min(date.getDate(), lastDay))
}

export function calendarOccurrence(schedule: Schedule, day: Date): string | null {
  if (dateKey(day) < schedule.time.slice(0, 10)) return null
  return occurrenceOn(schedule, day)
}

/** 周待定事项独立分组；日/月视图也按整周相交，避免周中或跨月漏项。 */
export function pendingWeekGroups(schedules: Schedule[], dates: Date[]): { key: string; end: string; items: Schedule[] }[] {
  const groups = new Map<string, { key: string; end: string; items: Schedule[] }>()
  for (const schedule of schedules) {
    if (schedule.timePrecision !== 'week') continue
    const anchor = weekAnchor(schedule.time)
    if (!anchor) continue
    const key = anchor.slice(0, 10)
    const end = dateKey(addDays(parseDay(key), 6))
    if (dates.length && !dates.some(date => dateKey(date) >= key && dateKey(date) <= end)) continue
    const group = groups.get(key) ?? { key, end, items: [] }
    group.items.push(schedule)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))
}
