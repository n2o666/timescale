import { randomUUID } from 'node:crypto'
import { EMPTY_EXAM, isExam } from '../../shared/exams'
import { EXAM_TAG_ID } from '../../shared/scheduleTags'
import type { Schedule, TisExamEntry, TisExamImportResult, TisExamPreview, TisExamSource } from '../../shared/types'

const DAY = 86_400_000
const WEEKDAYS = '一二三四五六日'
const clean = (value: unknown): string => typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : ''
const courseName = (value: string): string => clean(value).replace(/^\[(?:本|研)\]\s*/, '')
const dateKey = (value: number): string => new Date(value).toISOString().slice(0, 10)

export function parseTisExams(rows: unknown[], now = new Date()): TisExamPreview {
  if (rows.length > 200) throw new Error('当前页面超过 200 条考试，请选择单个学期后重试。')
  const bySemester = new Map<number, Map<string, TisExamEntry>>()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 5) continue
    const [code, name, kind, date, location] = row.map(clean)
    const courseCode = code.toUpperCase()
    const title = courseName(name)
    const room = location.slice(0, 100)
    const match = /^(?:第\s*)?(\d{1,2})\s*周\s*(?:星期|周)([一二三四五六日天])\s*(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})日\s*((?:[01]?\d|2[0-3]):[0-5]\d)\s*[-–—~至]\s*((?:[01]?\d|2[0-3]):[0-5]\d)$/.exec(date)
    if (!match || !/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(courseCode) || !title || title.length > 180 || !kind || kind.length > 40) continue
    const [, weekText, dayText, explicitYear, monthText, dateText, from, to] = match
    const week = Number(weekText)
    const day = WEEKDAYS.indexOf(dayText === '天' ? '日' : dayText)
    const start = from.padStart(5, '0')
    const end = to.padStart(5, '0')
    if (week < 1 || week > 53 || end <= start) continue
    const month = Number(monthText)
    const monthDay = Number(dateText)
    const year = now.getFullYear()
    const years = explicitYear ? [Number(explicitYear)] : Array.from({ length: 13 }, (_, index) => year - 6 + index)
    for (const candidate of years) {
      if (candidate < 1900 || candidate > 9998) continue
      const date = new Date(Date.UTC(candidate, month - 1, monthDay))
      if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== monthDay || (date.getUTCDay() + 6) % 7 !== day) continue
      const monday = +date - ((week - 1) * 7 + day) * DAY
      const dateText = dateKey(+date)
      const entry = { courseCode, title, kind, time: `${dateText}T${start}`, endTime: `${dateText}T${end}`, room }
      const identity = JSON.stringify([courseCode, kind, week, day, start, end])
      const entries = bySemester.get(monday) ?? new Map<string, TisExamEntry>()
      entries.set(identity, entry)
      bySemester.set(monday, entries)
    }
  }
  if (!bySemester.size) throw new Error('没有找到带日期和起止时间的已排期考试。')
  const size = Math.max(...[...bySemester.values()].map(entries => entries.size))
  const terms = [...bySemester].filter(([, entries]) => entries.size === size).map(([monday, entries]) => ({
    firstMonday: dateKey(monday), entries: [...entries.values()].sort((a, b) => a.time.localeCompare(b.time))
  })).sort((a, b) => Math.abs(Date.parse(a.entries[0].time) - +now) - Math.abs(Date.parse(b.entries[0].time) - +now))
  return { terms, skipped: rows.length - size }
}

const groupKey = (entry: Pick<TisExamSource, 'courseCode' | 'kind'>): string => JSON.stringify([entry.courseCode, entry.kind])
const comparableTitle = (text: string, kind: string): string => {
  const title = courseName(text).replace(/\s+/g, '')
  return title.endsWith(kind) ? title.slice(0, -kind.length) : title.replace(/考试$/, '')
}

export function mergeTisExams(previous: Schedule[], firstMonday: string, entries: TisExamEntry[], now: number): { items: Schedule[]; result: TisExamImportResult } {
  const items = [...previous]
  const result = { added: 0, updated: 0, unchanged: 0, skipped: 0 }
  const linked = previous.filter(item => item.tisExam?.firstMonday === firstMonday)
  const used = new Set<string>()
  const matches = new Map<TisExamEntry, Schedule>()
  for (const entry of entries) {
    const exact = linked.find(item => !used.has(item.id) && groupKey(item.tisExam!) === groupKey(entry) && item.time === entry.time)
    if (exact) {
      matches.set(entry, exact)
      used.add(exact.id)
    }
  }
  const unmatched = entries.filter(entry => !matches.has(entry))
  for (const entry of entries) {
    const key = groupKey(entry)
    let old = matches.get(entry)
    if (!old) {
      const sources = linked.filter(item => !used.has(item.id) && groupKey(item.tisExam!) === key)
      if (sources.length) {
        if (sources.length !== 1 || unmatched.filter(item => groupKey(item) === key).length !== 1) {
          result.skipped++
          continue
        }
        old = sources[0]
      } else {
        const manual = previous.filter(item => !used.has(item.id) && !item.tisExam && isExam(item) && item.repeat.type === 'none' &&
          (item.time === entry.time || (item.allDay && item.time.slice(0, 10) === entry.time.slice(0, 10))) &&
          comparableTitle(item.title, entry.kind) === comparableTitle(entry.title, entry.kind))
        if (manual.length > 1) { result.skipped++; continue }
        old = manual[0]
      }
    }
    const room = entry.room || old?.exam?.room || ''
    const tisExam = { firstMonday, courseCode: entry.courseCode, kind: entry.kind }
    if (!old) {
      items.push({ id: randomUUID(), title: entry.title, tagId: EXAM_TAG_ID, time: entry.time, endTime: entry.endTime, tisExam,
        exam: { ...EMPTY_EXAM, room }, remindOffsets: [180, 60], repeat: { type: 'none' }, doneOccurrences: [], createdAt: now })
      result.added++
      continue
    }
    used.add(old.id)
    if (old.tisExam && old.tagId === EXAM_TAG_ID && old.time === entry.time && old.endTime === entry.endTime &&
        !old.allDay && !old.timePrecision && old.exam?.room === room) {
      result.unchanged++
      continue
    }
    const moved = old.time !== entry.time
    items[items.indexOf(old)] = { ...old, tagId: EXAM_TAG_ID, tisExam, time: entry.time, endTime: entry.endTime,
      allDay: undefined, timePrecision: undefined, snoozedUntil: moved ? undefined : old.snoozedUntil,
      exam: { ...EMPTY_EXAM, ...old.exam, room },
      remindOffsets: old.allDay && !old.remindOffsets.length ? [180, 60] : old.remindOffsets,
      doneOccurrences: moved ? old.doneOccurrences.map(time => time === old.time ? entry.time : time) : old.doneOccurrences }
    result.updated++
  }
  return { items, result }
}
