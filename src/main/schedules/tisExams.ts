import { randomUUID } from 'node:crypto'
import { EMPTY_EXAM, isExam } from '../../shared/exams'
import { EXAM_TAG_ID } from '../../shared/scheduleTags'
import type { Schedule, TisExamAction, TisExamEntry, TisExamImportResult, TisExamPreview, TisExamSource } from '../../shared/types'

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
      const identity = tisExamKey(entry, entry.time)
      const entries = bySemester.get(monday) ?? new Map<string, TisExamEntry>()
      if (room || !entries.has(identity)) entries.set(identity, entry)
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

const normalizedKind = (kind: string): string => clean(kind).replace(/\s/g, '').replace(/^\d+[/.\-]/, '').replace(/^(期中|期末)(?:考试|考)$/, '$1')
const groupKey = (entry: Pick<TisExamSource, 'courseCode' | 'kind'>): string =>
  JSON.stringify([clean(entry.courseCode).toUpperCase(), normalizedKind(entry.kind)])
export const tisExamKey = (entry: Pick<TisExamSource, 'courseCode' | 'kind'>, time: string): string => JSON.stringify([groupKey(entry), time])
const comparableTitle = (text: string, kind: string): string => {
  const title = courseName(text).replace(/[\s()[\]【】·:：]/g, '')
  const label = normalizedKind(kind)
  for (const marker of [label && `${label}考试`, label && `${label}考`, label, '考试']) {
    if (!marker) continue
    if (marker !== '考试' && title.startsWith(marker) && title.length > marker.length) return title.slice(marker.length).replace(/考试$/, '')
    if (title.endsWith(marker) && title.length > marker.length) return title.slice(0, -marker.length)
  }
  return title
}

function sameManualSlot(item: Schedule, entry: TisExamEntry): boolean {
  if (item.time.slice(0, 10) !== entry.time.slice(0, 10)) return false
  return Boolean(item.allDay || item.time === entry.time ||
    (item.endTime && item.time < entry.endTime && entry.time < item.endTime))
}

export function planTisExams(previous: Schedule[], firstMonday: string, entries: TisExamEntry[], ignoredKeys: string[] = []):
  { entry: TisExamEntry; action: TisExamAction; previous?: Schedule }[] {
  const linked = previous.filter((item): item is Schedule & { tisExam: TisExamSource } => Boolean(item.tisExam))
  const ignored = new Set(ignoredKeys)
  const used = new Set<string>()
  const plans = entries.map(entry => ({ entry, action: 'add' as TisExamAction, previous: undefined as Schedule | undefined }))
  const assign = (plan: typeof plans[number], old: Schedule): void => {
    used.add(old.id)
    plan.previous = old
    const entry = plan.entry
    const room = entry.room || old.exam?.room || ''
    plan.action = old.tisExam && old.tagId === EXAM_TAG_ID && old.time === entry.time && old.endTime === entry.endTime &&
      !old.allDay && !old.timePrecision && old.exam?.room === room ? 'unchanged' : 'update'
  }
  for (const plan of plans) {
    const key = tisExamKey(plan.entry, plan.entry.time)
    const exact = linked.filter(item => tisExamKey(item.tisExam, item.tisExam.time ?? item.time) === key)
    if (exact.length > 1 || (exact[0] && used.has(exact[0].id))) plan.action = 'ambiguous'
    else if (exact[0]) assign(plan, exact[0])
    else if (ignored.has(key)) plan.action = 'deleted'
  }
  const unmatched = plans.filter(plan => plan.action === 'add')
  const pendingCounts = new Map<string, number>()
  for (const { entry } of unmatched) pendingCounts.set(groupKey(entry), (pendingCounts.get(groupKey(entry)) ?? 0) + 1)
  const manualMatches = unmatched.map(({ entry }) => previous.filter(item => {
    if (item.tisExam || !isExam(item) || item.repeat.type !== 'none' || !sameManualSlot(item, entry)) return false
    const title = comparableTitle(item.title, entry.kind)
    return title === comparableTitle(entry.title, entry.kind) || title.toUpperCase() === entry.courseCode
  }))
  for (const [index, plan] of unmatched.entries()) {
    const key = groupKey(plan.entry)
    const sources = linked.filter(item => !used.has(item.id) && item.tisExam.firstMonday === firstMonday && groupKey(item.tisExam) === key)
    if (sources.length) {
      if (sources.length === 1 && pendingCounts.get(key) === 1) assign(plan, sources[0])
      else plan.action = 'ambiguous'
      continue
    }
    const manual = manualMatches[index]
    if (manual.length !== 1) {
      if (manual.length > 1) plan.action = 'ambiguous'
    } else if (manualMatches.filter(matches => matches.some(item => item.id === manual[0].id)).length > 1) {
      plan.action = 'ambiguous'
    } else assign(plan, manual[0])
  }
  return plans
}

export function mergeTisExams(previous: Schedule[], firstMonday: string, entries: TisExamEntry[], now: number, ignoredKeys: string[] = [], selected?: ReadonlySet<number>):
  { items: Schedule[]; result: TisExamImportResult } {
  const items = [...previous]
  const result = { added: 0, updated: 0, unchanged: 0, skipped: 0 }
  for (const [index, { entry, action, previous: old }] of planTisExams(previous, firstMonday, entries, ignoredKeys).entries()) {
    if (selected && !selected.has(index)) continue
    if (action === 'unchanged') { result.unchanged++; continue }
    if (action === 'ambiguous' || action === 'deleted') { result.skipped++; continue }
    const room = entry.room || old?.exam?.room || ''
    const tisExam = { firstMonday, courseCode: entry.courseCode, kind: entry.kind, time: entry.time }
    if (!old) {
      items.push({ id: randomUUID(), title: entry.title, tagId: EXAM_TAG_ID, time: entry.time, endTime: entry.endTime, tisExam,
        exam: { ...EMPTY_EXAM, room }, remindOffsets: [180, 60], repeat: { type: 'none' }, doneOccurrences: [], createdAt: now })
      result.added++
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
