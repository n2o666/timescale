/**
 * 日程模块 IPC：NL 解析 / CRUD / 完成 toggle。
 * 注册完顺带 startScheduler()（src/main/index.ts 只调这里，不直接碰调度器）。
 */
import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import type { RepeatType, Schedule } from '@shared/types'
import { parseSchedule } from './nlParser'
import { listSchedules, removeSchedule, upsertSchedule, listTimeBlocks, upsertTimeBlock, removeTimeBlock, listTimetables } from './store'
import { startScheduler } from '../scheduler'
import { celebrate, sendPanel } from '../bus'
import { loadSettings } from '../store/settings'
import { getScheduleTags, scheduleTag } from '@shared/scheduleTags'
import { registerBlackboardIpc } from './blackboard'
import { registerTimetableIpc } from './timetableIpc'
import { timetableSchedules } from './timetable'

const RE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const REPEAT_TYPES: RepeatType[] = ['none', 'daily', 'weekly', 'weekdays']
/** 提醒偏移上限 7 天（分钟） */
const MAX_OFFSET = 7 * 24 * 60

const pad = (n: number): string => String(n).padStart(2, '0')

/** 任意可解析时刻 → 本地 'YYYY-MM-DDTHH:mm'（snoozedUntil 的统一存储格式） */
function fmtLocalMinute(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 渲染层传来的字段不可信，入库前收敛成合法 Schedule；不合法返回 null */
function sanitize(raw: unknown): Schedule | null {
  if (typeof raw !== 'object' || raw === null) return null
  const input = raw as Partial<Schedule>
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title || typeof input.time !== 'string' || !RE_TIME.test(input.time)) return null

  const offsets = Array.isArray(input.remindOffsets)
    ? [...new Set(input.remindOffsets.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_OFFSET))]
    : []
  const type = REPEAT_TYPES.includes(input.repeat?.type as RepeatType) ? (input.repeat?.type as RepeatType) : 'none'
  const byDayRaw = input.repeat?.byDay
  const byDay = typeof byDayRaw === 'number' && Number.isInteger(byDayRaw) && byDayRaw >= 1 && byDayRaw <= 7 ? byDayRaw : undefined
  const doneOccurrences = Array.isArray(input.doneOccurrences) ? input.doneOccurrences.filter((k) => typeof k === 'string') : []
  const item: Schedule = {
    id: typeof input.id === 'string' ? input.id : '',
    title,
    tagId: scheduleTag(getScheduleTags(loadSettings().scheduleTags), input.tagId).id,
    time: input.time,
    remindOffsets: offsets,
    repeat: type === 'weekly' ? { type, byDay } : { type },
    doneOccurrences,
    createdAt: typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) ? input.createdAt : Date.now()
  }
  // 全天日程：钟点归一到 00:00（渲染层表单可能带残留时刻），时间段与全天互斥
  if (input.allDay === true) {
    item.allDay = true
    item.time = `${item.time.slice(0, 10)}T00:00`
  }
  // 时间段终点：格式合法且晚于开始时刻才保留（编辑改了开始时间导致终点失效时静默丢弃，不拦整次保存）；全天无时间段
  if (!item.allDay && typeof input.endTime === 'string' && RE_TIME.test(input.endTime) && input.endTime > input.time) {
    item.endTime = input.endTime
  }
  // 贪睡时刻：接受本地 'YYYY-MM-DDTHH:mm' 与完整 ISO 串，统一归一化成本地分钟格式，
  // 防止脏格式进调度器（渲染层贪睡按钮发的是 ISO 串，旧实现会被这里悄悄丢弃）
  if (typeof input.snoozedUntil === 'string' && !Number.isNaN(Date.parse(input.snoozedUntil))) {
    item.snoozedUntil = fmtLocalMinute(new Date(input.snoozedUntil))
  }
  return item
}

export function registerScheduleIpc(): void {
  ipcMain.handle(IPC.TimeBlocksList, () => listTimeBlocks())
  ipcMain.handle(IPC.TimeBlocksUpsert, (_e, raw: unknown) => {
    upsertTimeBlock(raw)
    sendPanel({ type: 'timeBlocksChanged' })
  })
  ipcMain.handle(IPC.TimeBlocksDelete, (_e, id: unknown) => {
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('计划标识无效')
    removeTimeBlock(id)
    sendPanel({ type: 'timeBlocksChanged' })
  })
  ipcMain.handle(IPC.SchedulesParse, (_e, text: unknown) => parseSchedule(typeof text === 'string' ? text : ''))

  ipcMain.handle(IPC.SchedulesList, () => [...listSchedules(), ...timetableSchedules(listTimetables())])

  ipcMain.handle(IPC.SchedulesUpsert, (_e, raw: unknown) => {
    const item = sanitize(raw)
    if (!item) throw new Error('日程字段不合法：需要非空 title 和 YYYY-MM-DDTHH:mm 格式的 time')
    if (item.id.startsWith('timetable:')) throw new Error('请在课表管理中更新课程。')
    const prev = item.id ? listSchedules().find((x) => x.id === item.id) : undefined
    if (item.id.startsWith('blackboard:')) {
      if (!prev || !item.snoozedUntil || prev.time !== item.time) return
      upsertSchedule({ ...prev, snoozedUntil: fmtLocalMinute(new Date(Date.now() + (loadSettings().reminder.snoozeMinutes ?? 10) * 60_000)) })
      sendPanel({ type: 'schedulesChanged' })
      return
    }
    // 贪睡时长以设置为准（settings.reminder.snoozeMinutes，缺省 10 分钟）：
    // 渲染层按钮只表达「要贪睡」，由主进程在「原无贪睡 → 现带来」时重算延后时刻，
    // 渲染层写死的分钟数（若与设置不同）在这里被纠正。
    if (item.snoozedUntil) {
      if (!prev?.snoozedUntil) {
        const minutes = loadSettings().reminder.snoozeMinutes ?? 10
        item.snoozedUntil = fmtLocalMinute(new Date(Date.now() + minutes * 60_000))
      }
    }
    upsertSchedule(item)
    sendPanel({ type: 'schedulesChanged' })
  })

  ipcMain.handle(IPC.SchedulesDelete, (_e, id: unknown) => {
    if (typeof id === 'string' && id) {
      removeSchedule(id)
      sendPanel({ type: 'schedulesChanged' })
    }
  })

  // toggle 该 occurrence 在 doneOccurrences 里的进出，返回完成后的状态
  ipcMain.handle(IPC.SchedulesToggleDone, (_e, payload: unknown) => {
    const { id, occurrenceKey } = (payload ?? {}) as { id?: unknown; occurrenceKey?: unknown }
    if (typeof id !== 'string' || typeof occurrenceKey !== 'string') return false
    const item = listSchedules().find((x) => x.id === id)
    if (!item || (id.startsWith('blackboard:') && item.time !== occurrenceKey)) return false
    const nowDone = !item.doneOccurrences.includes(occurrenceKey)
    const doneOccurrences = nowDone ? [...item.doneOccurrences, occurrenceKey] : item.doneOccurrences.filter((key) => key !== occurrenceKey)
    upsertSchedule({ ...item, doneOccurrences })
    sendPanel({ type: 'schedulesChanged' })
    // 由未完成变为完成：桌宠庆祝（取消完成不庆祝）
    if (nowDone) celebrate()
    return nowDone
  })

  registerBlackboardIpc()
  registerTimetableIpc()
  startScheduler()
}
