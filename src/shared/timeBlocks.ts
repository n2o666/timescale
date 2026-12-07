import type { TimeBlock, TimeBlockPreset } from './types'

export type CalendarLayers = 'auto' | 'schedules' | 'plans' | 'both' | 'none'
export interface MinuteRange { start: number; end: number }
export const MIN_BLOCK_MINUTES = 15
export const SNAP_MINUTES = 15
export const BLOCK_COLORS = ['#6B96C5', '#82AD98', '#B092C8', '#CFAB66', '#C98596']

const DEFAULT_PRESETS: TimeBlockPreset[] = [
  { id: 'focus-study', title: '专注学习', duration: 60, color: BLOCK_COLORS[0] },
  { id: 'reading', title: '阅读', duration: 60, color: BLOCK_COLORS[1] },
  { id: 'review', title: '课程复习', duration: 60, color: BLOCK_COLORS[2] },
  { id: 'practice', title: '练习', duration: 60, color: BLOCK_COLORS[3] },
  { id: 'project-work', title: '项目工作', duration: 60, color: BLOCK_COLORS[4] },
  { id: 'skill-learning', title: '技能学习', duration: 60, color: BLOCK_COLORS[0] },
  { id: 'outdoor-activity', title: '户外运动', duration: 90, color: BLOCK_COLORS[1] },
  { id: 'fitness', title: '体能训练', duration: 60, color: BLOCK_COLORS[3] }
]

export function validateTimeBlockPresets(raw: unknown): TimeBlockPreset[] {
  if (!Array.isArray(raw) || raw.length > 50) throw new Error('最多保存 50 个计划模板')
  const ids = new Set<string>()
  return raw.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('模板格式不正确')
    const { id, title, duration, color } = value as Partial<TimeBlockPreset>
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || ids.has(id)) throw new Error('模板标识无效或重复')
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 100) throw new Error('模板名称需为 1–100 个字符')
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < MIN_BLOCK_MINUTES || duration > 1440) throw new Error('模板时长需为 15–1440 分钟')
    if (typeof color !== 'string' || !/^#[\da-fA-F]{6}$/.test(color)) throw new Error('请选择有效颜色')
    ids.add(id)
    return { id, title: title.trim(), duration, color }
  })
}

export function getTimeBlockPresets(raw?: unknown): TimeBlockPreset[] {
  if (raw !== undefined) {
    try { return validateTimeBlockPresets(raw) } catch { /* 旧设置或导入数据无效时用默认模板。 */ }
  }
  return DEFAULT_PRESETS.map(preset => ({ ...preset }))
}

export function validateTimeBlock(raw: unknown): TimeBlock {
  if (!raw || typeof raw !== 'object') throw new Error('计划格式不正确')
  const b = raw as Partial<TimeBlock>
  if (typeof b.id !== 'string' || !/^[\w-]{1,80}$/.test(b.id)) throw new Error('计划标识无效')
  const title = typeof b.title === 'string' ? b.title.trim() : ''
  if (!title || title.length > 100) throw new Error('计划名称需为 1–100 个字符')
  const date = typeof b.date === 'string' ? b.date : ''
  const parsed = new Date(`${date}T00:00:00`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) ||
    parsed.getFullYear() !== Number(date.slice(0, 4)) || parsed.getMonth() + 1 !== Number(date.slice(5, 7)) || parsed.getDate() !== Number(date.slice(8, 10))) {
    throw new Error('请选择有效日期')
  }
  const { startMinute: start, endMinute: end } = b
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end) ||
    start < 0 || end > 1440 || end - start < MIN_BLOCK_MINUTES) throw new Error('计划需在同一天内，且至少 15 分钟（结束可选 24:00）')
  if (typeof b.notes !== 'string' || b.notes.length > 10000) throw new Error('备注最多 10000 个字符')
  if (typeof b.color !== 'string' || !/^#[\da-fA-F]{6}$/.test(b.color)) throw new Error('请选择有效颜色')
  return { id: b.id, title, date, startMinute: start, endMinute: end, notes: b.notes, color: b.color,
    createdAt: typeof b.createdAt === 'number' && Number.isFinite(b.createdAt) ? b.createdAt : Date.now() }
}

export function clockTime(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

export const overlaps = (a: MinuteRange, b: MinuteRange): boolean => a.start < b.end && b.start < a.end

/** 按墙上钟点吸附，移动保持原时长；调整边缘保持另一端不动。 */
export function adjustBlock(start: number, end: number, delta: number, mode: 'move' | 'start' | 'end'): MinuteRange {
  const snap = (value: number): number => Math.round(value / SNAP_MINUTES) * SNAP_MINUTES
  if (mode === 'start') return { start: Math.max(0, Math.min(end - MIN_BLOCK_MINUTES, snap(start + delta))), end }
  if (mode === 'end') return { start, end: Math.min(1440, Math.max(start + MIN_BLOCK_MINUTES, snap(end + delta))) }
  const nextStart = Math.max(0, Math.min(1440 - (end - start), snap(start + delta)))
  return { start: nextStart, end: nextStart + end - start }
}

export function occupiedMinutes(ranges: MinuteRange[], from = 0, to = 1440): number {
  let cursor = from
  let total = 0
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const start = Math.max(from, cursor, r.start)
    const end = Math.min(to, r.end)
    if (end > start) total += end - start
    cursor = Math.max(cursor, end)
  }
  return total
}

export function firstFreeSlot(ranges: MinuteRange[], duration: number, from = 9 * 60, to = 22 * 60): number | null {
  let start = Math.ceil(from / SNAP_MINUTES) * SNAP_MINUTES
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.end <= start) continue
    if (start + duration <= Math.min(r.start, to)) return start
    start = Math.ceil(r.end / SNAP_MINUTES) * SNAP_MINUTES
  }
  return start + duration <= to ? start : null
}

export function resolveLayers(mode: CalendarLayers, hasSchedules: boolean, hasPlans: boolean): Exclude<CalendarLayers, 'auto'> {
  return mode === 'auto' ? (hasPlans ? (hasSchedules ? 'both' : 'plans') : 'schedules') : mode
}
