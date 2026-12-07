/**
 * schedules.json 持久化：userData 下单文件 + 内存缓存，读写风格与 store/settings.ts 一致。
 * 结构 { version: 1, items: Schedule[] }；schema 只增不改，坏文件降级为空列表不崩主进程。
 */
import { app } from 'electron'
import { randomUUID } from 'crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Schedule, TimeBlock, TisExamEntry, TisExamImportResult } from '@shared/types'
import { validateTimeBlock } from '@shared/timeBlocks'
import { validateExamDetails } from '@shared/exams'
import { restoreLatest } from '../store/backup'
import type { BlackboardCalendarEntry } from './blackboardCalendar'
import { blackboardTitle, ignoredAssignmentKeys, mergeBlackboardSchedules } from './blackboardSchedules'
import type { Timetable } from './timetable'
import { mergeTisExams, planTisExams, tisExamKey } from './tisExams'

interface ScheduleFile {
  version: 1
  items: Schedule[]
  timeBlocks?: TimeBlock[]
  timetables?: Timetable[]
  ignoredBlackboardIds?: string[]
  ignoredTisExamKeys?: string[]
}

let cache: ScheduleFile | null = null

function file(): string {
  return join(app.getPath('userData'), 'schedules.json')
}

function parse(raw: string): ScheduleFile {
  const parsed = JSON.parse(raw) as Partial<ScheduleFile>
  return {
    version: 1,
    items: Array.isArray(parsed.items) ? parsed.items.map((item) => {
      if (!item?.exam) return item
      try { return { ...item, exam: validateExamDetails(item.exam) } }
      catch { return { ...item, exam: undefined } }
    }) : [],
    timeBlocks: Array.isArray(parsed.timeBlocks) ? parsed.timeBlocks.flatMap((block) => {
      try { return [validateTimeBlock(block)] } catch { return [] }
    }) : [],
    timetables: Array.isArray(parsed.timetables) ? parsed.timetables.filter(table => table && typeof table.id === 'string' && typeof table.name === 'string' && Array.isArray(table.courses)) : [],
    ignoredBlackboardIds: Array.isArray(parsed.ignoredBlackboardIds) ? parsed.ignoredBlackboardIds : undefined,
    ignoredTisExamKeys: Array.isArray(parsed.ignoredTisExamKeys) ? parsed.ignoredTisExamKeys.filter(key => typeof key === 'string') : undefined
  }
}

function load(): ScheduleFile {
  if (cache) return cache
  try {
    cache = parse(readFileSync(file(), 'utf-8'))
  } catch {
    // 坏文件：先尝试从最近备份恢复再重读一次；仍失败才降级为空列表
    if (restoreLatest('schedules.json')) {
      try {
        cache = parse(readFileSync(file(), 'utf-8'))
        console.warn('[schedules] schedules.json 无法解析，已从最近备份恢复')
        return cache
      } catch {
        /* 备份也坏：走降级 */
      }
    }
    cache = { version: 1, items: [] }
  }
  return cache
}

function save(next: ScheduleFile): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const target = file()
  const temporary = `${target}.tmp`
  writeFileSync(temporary, JSON.stringify(next, null, 2), 'utf-8')
  renameSync(temporary, target)
  cache = next
}

export function listSchedules(): Schedule[] {
  return load().items
}

export function previewTisExams(firstMonday: string, entries: TisExamEntry[]): TisExamEntry[] {
  const store = load()
  return planTisExams(store.items, firstMonday, entries, store.ignoredTisExamKeys).map(({ entry, action }) => ({ ...entry, action }))
}

export function saveTisExams(firstMonday: string, entries: TisExamEntry[], selected?: ReadonlySet<number>): TisExamImportResult {
  const store = load()
  const { items, result } = mergeTisExams(store.items, firstMonday, entries, Date.now(), store.ignoredTisExamKeys, selected)
  if (result.added || result.updated) save({ ...store, items })
  return result
}

export function listTimetables(): Timetable[] {
  return load().timetables ?? []
}

export function saveTimetable(table: Timetable): void {
  const store = load()
  const previous = store.timetables ?? []
  const timetables = previous.some(item => item.id === table.id)
    ? previous.map(item => item.id === table.id ? table : item)
    : [...previous, table]
  save({ ...store, timetables })
}

export function listTimeBlocks(): TimeBlock[] {
  return load().timeBlocks ?? []
}

export function upsertTimeBlock(raw: unknown): void {
  const block = validateTimeBlock(raw)
  const store = load()
  const blocks = store.timeBlocks ?? []
  const previous = blocks.find((item) => item.id === block.id)
  const item = { ...block, createdAt: previous?.createdAt ?? block.createdAt }
  save({ ...store, timeBlocks: previous ? blocks.map((b) => b.id === item.id ? item : b) : [...blocks, item] })
}

export function removeTimeBlock(id: string): void {
  const store = load()
  save({ ...store, timeBlocks: (store.timeBlocks ?? []).filter((block) => block.id !== id) })
}

/** 存在同 id 则整条覆盖，否则新增；id/createdAt 缺失时补齐（id 用 crypto.randomUUID()） */
export function upsertSchedule(s: Schedule): Schedule {
  const store = load()
  const item: Schedule = {
    ...s,
    id: s.id || randomUUID(),
    createdAt: s.createdAt || Date.now()
  }
  const items = [...store.items]
  const i = items.findIndex((x) => x.id === item.id)
  if (i >= 0) items[i] = item
  else items.push(item)
  save({ ...store, items })
  return item
}

export function removeSchedule(id: string): void {
  const store = load()
  const removed = store.items.find((item) => item.id === id)
  if (!removed) return
  const items = store.items.filter((x) => x.id !== id)
  const ignoredBlackboardIds = id.startsWith('blackboard:')
    ? [...new Set([...(store.ignoredBlackboardIds ?? []), ...ignoredAssignmentKeys(removed)])]
    : store.ignoredBlackboardIds
  const ignoredTisExamKeys = removed.tisExam
    ? [...new Set([...(store.ignoredTisExamKeys ?? []), tisExamKey(removed.tisExam, removed.tisExam.time ?? removed.time)])]
    : store.ignoredTisExamKeys
  save({ ...store, items, ignoredBlackboardIds, ignoredTisExamKeys })
}

export function syncBlackboardSchedules(entries: BlackboardCalendarEntry[], tagId: string, today: string): number {
  const store = load()
  const { items, matched } = mergeBlackboardSchedules(store.items, store.ignoredBlackboardIds ?? [], entries, tagId, today, Date.now())
  if (JSON.stringify(items) !== JSON.stringify(store.items)) save({ ...store, items })
  return matched
}

export function setBlackboardCourse(id: string, course: string): void {
  const item = listSchedules().find((schedule) => schedule.id === id && schedule.id.startsWith('blackboard:'))
  if (!item) throw new Error('找不到这条 Blackboard 作业，请刷新后重试。')
  const blackboard = { ...(item.blackboard ?? { assignment: item.title }), courseOverride: course || undefined }
  upsertSchedule({ ...item, blackboard, title: blackboardTitle(blackboard) })
}
