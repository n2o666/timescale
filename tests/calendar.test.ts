import { expect, it } from 'vitest'
import { calendarDays, calendarOccurrence, dateKey, moveCalendar, parseDay } from '../src/renderer/panel/src/calendar'
import type { Schedule } from '../src/shared/types'

it('starts weeks on Monday and fills the first and last rows of the month', () => {
  const day = parseDay('2026-11-01')
  expect(calendarDays(day, 'week').map(dateKey)).toEqual([
    '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'
  ])
  const month = calendarDays(day, 'month').map(dateKey)
  expect(month).toHaveLength(42)
  expect(month.at(0)).toBe('2026-10-26')
  expect(month.at(-1)).toBe('2026-12-06')
})

it('keeps the selected date in range when moving between periods', () => {
  const date = parseDay('2028-01-31')
  expect(dateKey(moveCalendar(date, 'month', 1))).toBe('2028-02-29')
  expect(dateKey(moveCalendar(date, 'week', 1))).toBe('2028-02-07')
  expect(dateKey(moveCalendar(date, 'day', 1))).toBe('2028-02-01')
})

it('shows historical occurrences from the first matching day onwards', () => {
  const schedule: Schedule = {
    id: 'recurring', title: '工作日安排', time: '2026-11-05T09:00', repeat: { type: 'weekdays' },
    doneOccurrences: ['2026-11-06T09:00'], remindOffsets: [], createdAt: 0
  }
  expect(calendarOccurrence(schedule, parseDay('2026-11-04'))).toBeNull()
  expect(calendarOccurrence(schedule, parseDay('2026-11-06'))).toBe('2026-11-06T09:00')
  expect(calendarOccurrence(schedule, parseDay('2026-11-07'))).toBeNull()
  expect(calendarOccurrence(schedule, parseDay('2026-11-09'))).toBe('2026-11-09T09:00')
})
