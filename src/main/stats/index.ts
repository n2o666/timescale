/**
 * 统计：最近 7 天完成分布与连续打卡天数，以及晨报/周报用的聚合纯函数。
 * 全部纯函数（数据入参、结果出参、不碰文件/electron），方便单测；
 * IPC 层（./ipc.ts）负责喂 listSchedules()。
 */
import type { Schedule, WeeklyStats } from '@shared/types'

const pad = (n: number): string => String(n).padStart(2, '0')

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 汇总近 7 天（含今天，旧→新）完成统计：
 * - 每天 schedulesDone = 所有 schedule.doneOccurrences 中 occurrence 前缀日期等于该天的个数
 * - streak：从今天往前数（今天为 0 则从昨天开始数）连续「当天完成数 > 0」的天数
 */
export function weeklyStats(items: Schedule[], now: Date): WeeklyStats {
  const perDay = new Map<string, number>()
  for (let i = 6; i >= 0; i--) {
    perDay.set(dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)), 0)
  }
  for (const s of items) {
    for (const occ of s.doneOccurrences) {
      const key = occ.slice(0, 10)
      const cur = perDay.get(key)
      if (cur !== undefined) perDay.set(key, cur + 1)
    }
  }

  const days: WeeklyStats['days'] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const key = dateKey(d)
    days.push({ date: key, weekday: d.getDay(), schedulesDone: perDay.get(key) ?? 0 })
  }

  // streak：今天没打卡就从昨天开始数；遇到 0 天即断
  const startOffset = (perDay.get(dateKey(now)) ?? 0) > 0 ? 0 : 1
  let streak = 0
  for (let i = startOffset; i < 7; i++) {
    const key = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))
    if ((perDay.get(key) ?? 0) > 0) streak++
    else break
  }

  return { days, streak }
}

/** 本日历周（周一~今天）完成的日程数：doneOccurrences 日期键 ≥ 本周一即计入 */
export function weekDoneCount(items: Schedule[], now: Date): number {
  const dow = now.getDay() === 0 ? 7 : now.getDay() // 周一=1 ... 周日=7
  const mondayKey = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dow - 1)))
  let n = 0
  for (const s of items) {
    for (const occ of s.doneOccurrences) {
      if (occ.slice(0, 10) >= mondayKey) n++
    }
  }
  return n
}

/** occurrence 键的时间部分（'HH:mm'）；不合法返回 null */
const OCC_TIME_RE = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})$/

/**
 * 本周（周一~今天）完成明细：按日程标题聚合完成次数，降序，只含 >0 的。
 * 同名日程合并计数（如两条「健身」算一个标题）。
 */
export function weeklyDoneBreakdown(items: Schedule[], now: Date): { title: string; count: number }[] {
  const dow = now.getDay() === 0 ? 7 : now.getDay()
  const mondayKey = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dow - 1)))
  const perTitle = new Map<string, number>()
  for (const s of items) {
    let n = 0
    for (const occ of s.doneOccurrences) {
      if (occ.slice(0, 10) >= mondayKey) n++
    }
    if (n > 0) perTitle.set(s.title, (perTitle.get(s.title) ?? 0) + n)
  }
  return [...perTitle.entries()]
    .map(([title, count]) => ({ title, count }))
    .sort((a, b) => b.count - a.count)
}

/**
 * 周报用「接下来一周」固定安排预告：重复日程 →「每天/工作日/每周X HH:mm 标题」。
 * 去重后最多 4 条（weekly 的 byDay 缺省按首次发生时间的星期算，与 todayOccurrence 同规则）。
 */
export function upcomingRecurring(items: Schedule[]): string[] {
  const wd = '一二三四五六日'
  const out: string[] = []
  const seen = new Set<string>()
  for (const s of items) {
    if (s.timePrecision === 'week') continue
    const m = s.time.match(OCC_TIME_RE)
    if (!m) continue
    const hm = m[1]
    let text: string | null = null
    if (s.repeat.type === 'daily') text = `每天 ${hm} ${s.title}`
    else if (s.repeat.type === 'weekdays') text = `工作日 ${hm} ${s.title}`
    else if (s.repeat.type === 'weekly') {
      const byDay = s.repeat.byDay ?? (new Date(s.time).getDay() || 7)
      text = `每周${wd[byDay - 1]} ${hm} ${s.title}`
    }
    if (text && !seen.has(text)) {
      seen.add(text)
      out.push(text)
    }
    if (out.length >= 4) break
  }
  return out
}

/** 周报用「接下来一周」一次性日程预告：未来 7 天内的非重复日程，按时间升序最多 4 条，格式 '10.21 14:00 标题' */
export function upcomingOneOffs(items: Schedule[], now: Date): string[] {
  const endMs = now.getTime() + 7 * 86_400_000
  const hits: { at: string; text: string }[] = []
  for (const s of items) {
    if (s.timePrecision === 'week') continue
    if (s.repeat.type !== 'none') continue
    if (!OCC_TIME_RE.test(s.time)) continue
    const t = Date.parse(s.time)
    if (!Number.isFinite(t) || t <= now.getTime() || t > endMs) continue
    hits.push({ at: s.time, text: `${s.time.slice(5, 10).replace('-', '.')} ${s.time.slice(11, 16)} ${s.title}` })
  }
  return hits
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, 4)
    .map((x) => x.text)
}

/** 本日历周范围标签（周一~周日），如 '10.12–10.18' */
export function weekRangeLabel(now: Date): string {
  const dow = now.getDay() === 0 ? 7 : now.getDay()
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dow - 1))
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
  const f = (d: Date): string => `${d.getMonth() + 1}.${d.getDate()}`
  return `${f(monday)}–${f(sunday)}`
}
