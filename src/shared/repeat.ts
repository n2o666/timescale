/**
 * 重复日程 occurrence 计算（纯函数，供日程页列表展开用）。
 * occurrence 键 = 'YYYY-MM-DDTHH:mm'（日期平移、钟点沿用首次发生时刻），
 * 与主进程 scheduler / 今日页 occurrenceForToday 的键规则保持一致，
 * 完成/贪睡等按次记录才能跨页面对齐。
 */
import type { Schedule } from './types'

const RE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

const pad = (n: number): string => String(n).padStart(2, '0')

function keyOn(base: Date, hh: string, mm: string): string {
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${hh}:${mm}`
}

/** base 当天该日程的发生键；当天不该发生返回 null（none 仅首次日期那天匹配） */
export function occurrenceOn(s: Schedule, base: Date): string | null {
  if (s.timePrecision === 'week') return null
  if (!RE_TIME.test(s.time)) return null
  const hh = s.time.slice(11, 13)
  const mm = s.time.slice(14, 16)
  const type = s.repeat.type
  if (type === 'none') return s.time.slice(0, 10) === keyOn(base, hh, mm).slice(0, 10) ? s.time : null
  if (type === 'daily') return keyOn(base, hh, mm)
  const weekday = base.getDay() === 0 ? 7 : base.getDay()
  if (type === 'weekdays') return weekday <= 5 ? keyOn(base, hh, mm) : null
  if (type === 'weekly') {
    // byDay 缺省时按首次发生时间（s.time）的星期算
    const byDay = s.repeat.byDay ?? (new Date(s.time).getDay() || 7)
    return weekday === byDay ? keyOn(base, hh, mm) : null
  }
  return null
}

/**
 * 列表展开：从 max(今天, 首次发生日) 起取该日程接下来的 count 个 occurrence。
 * 完成状态不影响展开（已完成的当期照样显示划掉，下一周期照常出现）；
 * 一次性日程原样返回首个时刻；time 格式非法返回空。
 */
export function upcomingOccurrences(s: Schedule, now: Date, count = 2, horizonDays = 62): string[] {
  if (s.timePrecision === 'week') return []
  if (!RE_TIME.test(s.time)) return []
  if (s.repeat.type === 'none') return [s.time]
  const day0 = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const [y, m, d] = s.time.slice(0, 10).split('-').map(Number)
  let cursor = day0(now)
  const first = new Date(y, m - 1, d)
  if (first > cursor) cursor = first
  const out: string[] = []
  for (let i = 0; i <= horizonDays && out.length < count; i++) {
    const occ = occurrenceOn(s, cursor)
    if (occ) out.push(occ)
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1)
  }
  return out
}
