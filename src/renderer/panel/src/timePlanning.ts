import type { Schedule, TimeBlock } from '@shared/types'
import type { MinuteRange } from '@shared/timeBlocks'
import { addDays, calendarOccurrence, dateKey } from './calendar'

export interface ScheduleSegment extends MinuteRange { key: string; schedule: Schedule; occurrence: string }
const wallMinute = (time: string): number => {
  const d = new Date(time)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 60000
}

/** 不带结束时间的定时日程按 30 分钟估算；跨午夜与重复日程沿用原时长。 */
export function scheduleSegments(schedules: Schedule[], day: Date): ScheduleSegment[] {
  const start = wallMinute(`${dateKey(day)}T00:00`)
  return schedules.flatMap((schedule) => {
    if (schedule.allDay) return []
    const duration = schedule.endTime ? wallMinute(schedule.endTime) - wallMinute(schedule.time) : 30
    if (!Number.isFinite(duration) || duration <= 0) return []
    const segments: ScheduleSegment[] = []
    const add = (occurrence: string): void => {
      const offset = wallMinute(occurrence) - start
      if (offset < 1440 && offset + duration > 0) segments.push({ key: `${schedule.id}|${occurrence}`, schedule, occurrence,
        start: Math.max(0, offset), end: Math.min(1440, offset + duration) })
    }
    if (schedule.repeat.type === 'none') add(schedule.time)
    else for (let i = Math.ceil(duration / 1440); i >= 0; i--) {
      const occurrence = calendarOccurrence(schedule, addDays(day, -i))
      if (occurrence) add(occurrence)
    }
    return segments
  })
}

export function layoutTimeline(schedules: ScheduleSegment[], plans: TimeBlock[]) {
  return layoutRanges([
    ...schedules,
    ...plans.map(block => ({ key: `plan:${block.id}`, start: block.startMinute, end: block.endMinute, block }))
  ])
}

/** 重叠块临时分列，链式重叠使用同一列宽，避免后面的块盖住前面的操作区。 */
export function layoutRanges<T extends MinuteRange>(items: T[]): (T & { column: number; columns: number })[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const result: (T & { column: number; columns: number })[] = []
  let cluster: typeof result = []
  let ends: number[] = []
  let clusterEnd = -1
  const flush = (): void => { for (const item of cluster) item.columns = ends.length }
  for (const item of sorted) {
    if (item.start >= clusterEnd) { flush(); cluster = []; ends = [] }
    let column = ends.findIndex((end) => end <= item.start)
    if (column < 0) column = ends.length
    ends[column] = item.end
    const placed = { ...item, column, columns: 1 }
    cluster.push(placed)
    result.push(placed)
    clusterEnd = Math.max(clusterEnd, item.end)
  }
  flush()
  return result
}
