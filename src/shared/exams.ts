import { occurrenceOn, upcomingOccurrences } from './repeat'
import { EXAM_TAG_ID } from './scheduleTags'
import type { ExamDetails, Schedule } from './types'

export const EXAM_WINDOW_DAYS = 14
export const EMPTY_EXAM: ExamDetails = {
  room: '', seat: '', departure: '', supplies: '', scope: '', preparationReminder: '', departureReminder: false, tasks: []
}

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DAY_MS = 86_400_000
const pad = (value: number): string => String(value).padStart(2, '0')
const dayKey = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const shiftDay = (date: Date, days: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export function isExam(schedule: Schedule): boolean {
  return schedule.tagId === EXAM_TAG_ID && !schedule.blackboard && !schedule.timetable
}

export function validExamDate(date: unknown): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = new Date(`${date}T00:00`)
  return Number.isFinite(+parsed) && dayKey(parsed) === date
}

export function examTiming(schedule: Schedule, raw: unknown): Pick<Schedule, 'time' | 'endTime' | 'allDay' | 'timePrecision'> {
  if (!raw || typeof raw !== 'object') throw new Error('考试时间无效')
  const { date, start, endTime } = raw as Record<string, unknown>
  if (date === '' && schedule.timePrecision === 'week') return { time: schedule.time, timePrecision: 'week' }
  if (!validExamDate(date)) throw new Error('请选择有效的考试日期')
  if (start === '') return { time: `${date}T00:00`, allDay: true }
  if (typeof start !== 'string' || !CLOCK.test(start)) throw new Error('请选择有效的开考时间')
  const time = `${date}T${start}`
  if (endTime === '') return { time }
  if (typeof endTime !== 'string' || endTime.length !== 16 || endTime[10] !== 'T' ||
      !validExamDate(endTime.slice(0, 10)) || !CLOCK.test(endTime.slice(11))) throw new Error('请选择有效的结束时间')
  if (endTime <= time) throw new Error('结束时间需晚于开考时间')
  return { time, endTime }
}

export function validateExamDetails(raw: unknown): ExamDetails {
  if (!raw || typeof raw !== 'object') throw new Error('考试详情无效')
  const value = raw as Record<string, unknown>
  const field = (key: string, size: number): string => {
    const text = value[key] ?? ''
    if (typeof text !== 'string' || text.length > size) throw new Error('考试详情格式无效或超过字数限制')
    return text.trim()
  }
  const departure = field('departure', 5)
  const preparationReminder = field('preparationReminder', 5)
  if ((departure && !CLOCK.test(departure)) || (preparationReminder && !CLOCK.test(preparationReminder))) throw new Error('提醒时间无效')
  const entries = value.tasks ?? []
  if (!Array.isArray(entries) || entries.length > 100) throw new Error('每场考试最多记录 100 项复习任务')
  const ids = new Set<string>()
  const tasks = entries.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new Error('复习任务格式无效')
    const { id, title, done } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !/^[\w-]{1,60}$/.test(id) || ids.has(id) ||
      typeof title !== 'string' || !title.trim() || title.length > 100 || typeof done !== 'boolean') throw new Error('复习任务格式无效')
    ids.add(id)
    return { id, title: title.trim(), done }
  })
  return { room: field('room', 100), seat: field('seat', 60), supplies: field('supplies', 500), scope: field('scope', 2000),
    departure, preparationReminder, departureReminder: Boolean(departure) && value.departureReminder === true, tasks }
}

export interface ExamOccurrence {
  schedule: Schedule
  time: string
  end?: number
  days: number
}

export function examOccurrences(schedules: Schedule[], now: Date): ExamOccurrence[] {
  const today = dayKey(now)
  return schedules.filter(isExam).flatMap((schedule) => {
    const duration = schedule.endTime ? Date.parse(schedule.endTime) - Date.parse(schedule.time) : 0
    const occurrences: ExamOccurrence[] = []
    for (const time of upcomingOccurrences(schedule, now, 64)) {
      if (time.slice(0, 10) < today || !Number.isFinite(Date.parse(time)) || schedule.doneOccurrences.includes(time)) continue
      const days = (Date.parse(time.slice(0, 10)) - Date.parse(today)) / DAY_MS
      occurrences.push({ schedule, time, days, end: duration > 0 ? Date.parse(time) + duration : undefined })
      if (days >= EXAM_WINDOW_DAYS) break
    }
    return occurrences
  }).sort((a, b) => a.days - b.days || Number(Boolean(a.schedule.allDay)) - Number(Boolean(b.schedule.allDay)) || a.time.localeCompare(b.time))
}

export function examMinutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours && `${hours} 小时`, (rest || !hours) && `${rest} 分钟`].filter(Boolean).join(' ')
}

export function examSlotText(exam: ExamOccurrence): string {
  if (exam.schedule.allDay) return '时间待定'
  const start = exam.time.slice(11)
  if (exam.end === undefined) return start
  const end = new Date(exam.end)
  const day = dayKey(end)
  const endClock = `${pad(end.getHours())}:${pad(end.getMinutes())}`
  return `${start}–${day === exam.time.slice(0, 10) ? '' : `${end.getMonth() + 1}月${end.getDate()}日 `}${endClock}`
}

export function examReminderCandidates(schedule: Schedule, now: Date): { kind: 'prepare' | 'departure'; occurrence: string; at: number; until: number }[] {
  const exam = schedule.exam
  if (!isExam(schedule) || !exam || (!exam.preparationReminder && !exam.departureReminder)) return []
  return [now, shiftDay(now, 1)].flatMap((day) => {
    const occurrence = occurrenceOn(schedule, day)
    if (!occurrence || occurrence < schedule.time || schedule.doneOccurrences.includes(occurrence)) return []
    const date = occurrence.slice(0, 10)
    const until = Date.parse(schedule.allDay ? `${dayKey(shiftDay(day, 1))}T00:00` : occurrence)
    const reminders: ReturnType<typeof examReminderCandidates> = []
    if (exam.preparationReminder) {
      const yesterday = dayKey(shiftDay(day, -1))
      reminders.push({ kind: 'prepare', occurrence, at: Date.parse(`${yesterday}T${exam.preparationReminder}`), until })
    }
    if (exam.departureReminder && exam.departure) {
      reminders.push({ kind: 'departure', occurrence, at: Date.parse(`${date}T${exam.departure}`), until })
    }
    return reminders
  })
}
