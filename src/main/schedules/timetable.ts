import type { Schedule, TimetableInfo } from '../../shared/types'

export interface Course {
  title: string
  room: string
  weekday: number
  start: string
  end: string
  weeks: number[]
}

export type Timetable = Omit<TimetableInfo, 'count'> & { courses: Course[] }

const times: Readonly<Record<string, readonly [string, string]>> = {
  '1-2': ['08:00', '09:50'],
  '3-4': ['10:20', '12:10'],
  '5-6': ['14:00', '15:50'],
  '7-8': ['16:20', '18:10'],
  '9-10': ['19:00', '20:50'],
  '11-11': ['21:00', '21:50']
}
const weekday = /^(?:星期|周)([一二三四五六日天])$/
const asText = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const normalize = (text: string): string => text.normalize('NFKC').replace(/[–—－~～至]/g, '-').replace(/、/g, ',')
const period = (text: string): string | undefined => {
  const match = /^(?:第\s*)?(\d+)\s*(?:-\s*(\d+)\s*)?节$/.exec(text.trim())
  return match ? `${Number(match[1])}-${Number(match[2] ?? match[1])}` : undefined
}

function parseWeeks(spec: string, parity: string): number[] {
  const weeks = new Set<number>()
  for (const part of spec.split(',')) {
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part.trim())
    const first = Number(m?.[1])
    const last = Number(m?.[2] ?? m?.[1])
    if (!m || first < 1 || last > 53 || last < first) throw new Error('课表有无法识别的教学周次。')
    for (let week = first; week <= last; week++) {
      if (!parity || week % 2 === Number(parity === '单')) weeks.add(week)
    }
  }
  if (!weeks.size) throw new Error('课表周次和单双周条件没有交集。')
  return [...weeks].sort((a, b) => a - b)
}

export function parseTimetable(rows: unknown[][]): Course[] | null {
  const heading = rows.findIndex(row => new Set(row.map(v => weekday.exec(asText(v))?.[1]).filter(v => v && '一二三四五'.includes(v))).size === 5)
  if (heading < 0) return null
  if (rows.length > 200) throw new Error('课表超过 200 行，请导出单个学期的学生课表。')
  const columns = rows[heading].map((value, index) => ({ index, day: '一二三四五'.indexOf(weekday.exec(asText(value))?.[1] ?? '？') }))
    .filter(column => column.day >= 0)
  const periodColumn = rows.slice(heading + 1).find(row => row.some(value => period(normalize(asText(value)))))
    ?.findIndex(value => !!period(normalize(asText(value))))
  const courses = new Map<string, Course>()
  let rowPeriod: string | undefined
  for (const row of rows.slice(heading + 1)) {
    if (periodColumn === undefined) break
    const label = asText(row[periodColumn])
    if (label) rowPeriod = period(normalize(label))
    for (const column of columns) {
      const cell = asText(row[column.index])
      if (!cell || /^[-—–]+$/.test(cell)) continue
      if (!rowPeriod) {
        // Export footnotes can be wider than the grid, but a course still carries its week marker.
        if (!/周\s*[\]］】]/.test(cell)) continue
      }
      const lines = cell.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      let title = ''
      for (const line of lines) {
        if (!title && !/^[\[［]/.test(line)) {
          title = line.slice(0, 300)
          continue
        }
        const match = /^\[([\d,\s-]+?)\s*([单双]?)周\]\s*\[([^\]]*)\]\s*(?:\[([^\]]+)\])?$/.exec(normalize(line))
        if (!match) {
          if (/周\s*[\]］】]/.test(line) || !/^[\[［]/.test(line)) throw new Error('课表有无法识别的课程记录。请使用包含周次、教室和节次的学生课表导出。')
          continue
        }
        const slot = match[4] ? period(match[4]) : rowPeriod
        const hours = slot ? times[slot] : undefined
        if (!title || !hours) throw new Error('有课程的名称或节次无法识别，请检查课表。')
        const room = (line.match(/[\[［][^\]］]+周[\]］]\s*[\[［]([^\]］]*)/)?.[1] ?? match[3]).trim().slice(0, 200)
        const weeks = parseWeeks(match[1], match[2])
        const key = JSON.stringify([column.day, slot, title, room])
        const old = courses.get(key)
        if (old) old.weeks = [...new Set([...old.weeks, ...weeks])].sort((a, b) => a - b)
        else courses.set(key, { weekday: column.day + 1, title, room, start: hours[0], end: hours[1], weeks })
        title = ''
      }
      if (title) throw new Error('有课程缺少教学周次，无法确定上课日期。')
    }
  }
  return [...courses.values()]
}

export function isMonday(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value && date.getUTCDay() === 1 && date.getUTCFullYear() >= 1900 && date.getUTCFullYear() <= 9998
}

export function timetableSchedules(tables: Timetable[]): Schedule[] {
  return tables.flatMap(table => {
    if (!table.enabled || !isMonday(table.firstMonday) || !Array.isArray(table.courses)) return []
    const first = Date.parse(table.firstMonday)
    return table.courses.flatMap((course, index) => {
      if (!course || !Array.isArray(course.weeks) || !Number.isInteger(course.weekday) || course.weekday < 1 || course.weekday > 5 ||
        typeof course.title !== 'string' || typeof course.room !== 'string' || !Object.values(times).some(([start, end]) => course.start === start && course.end === end)) return []
      return course.weeks.filter(week => Number.isInteger(week) && week >= 1 && week <= 53).map(week => {
        const day = new Date(first + ((week - 1) * 7 + course.weekday - 1) * 86400000).toISOString().slice(0, 10)
        return {
          id: `timetable:${table.id}:${index}:${week}`, title: course.title, time: `${day}T${course.start}`, endTime: `${day}T${course.end}`,
          timetable: { name: table.name, room: course.room, week },
          remindOffsets: [], repeat: { type: 'none' }, doneOccurrences: [], createdAt: 0
        }
      })
    })
  })
}
