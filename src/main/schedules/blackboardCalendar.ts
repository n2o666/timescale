const BLACKBOARD_ORIGIN = 'https://bb.sustech.edu.cn'

export function blackboardCalendarUrl(input: string): string {
  const url = URL.parse(input.trim().replace(/^webcal:/i, 'https:'))
  if (!url || url.origin !== BLACKBOARD_ORIGIN || url.username || url.password || url.hash || url.pathname === '/') {
    throw new Error('请粘贴南科大 Blackboard 日程表生成的外部日历链接。')
  }
  return url.href
}

type Deadline = { uid: string; title: string; time: string; allDay?: true; course?: string; courseId?: string; itemKey?: string; previousTitle?: string }
type CalendarEntry = Deadline | { uid: string; cancelled: true }
type Property = { params: string; value: string }

const HOMEWORK = /作业|習題|习题|实验\s*(?:[一二三四五六七八九十\d]+|报告|提交)|(?:^|[^a-z0-9])(?:homework|assignment|problem[ _-]*set|hw|pset|lab[ _-]*(?:report|\d))(?=$|[^a-z])/i
const ASSIGNMENT_URL = /^https?:\/\/bb\.sustech\.edu\.cn\/webapps\/assignment\//i
const text = (value: string): string => value.replace(/\\([nN,;\\])/g, (_m, char: string) => /n/i.test(char) ? '\n' : char)
const clean = (value: string): string => value.replace(/\s+/g, ' ').trim().slice(0, 200)
const COURSE_FIELD = /^X-(?:(?:BLACKBOARD|BB|LEARN)-)?(?:COURSE|CALENDAR)-NAME$/
const COURSE_LABEL = /^(?:course(?:\s+name)?|calendar(?:\s+name)?|课程(?:名称)?|日[程历]表?)\s*[:：]\s*(.+)$/im

function assignmentDetails(event: Map<string, Property>): Pick<Deadline, 'title' | 'course' | 'courseId' | 'itemKey' | 'previousTitle'> {
  const summary = clean(text(event.get('SUMMARY')?.value ?? ''))
  const description = text(event.get('DESCRIPTION')?.value ?? '')
  const field = [...event.entries()].find(([name]) => COURSE_FIELD.test(name))?.[1].value
  const url = URL.parse(event.get('URL')?.value ?? '', BLACKBOARD_ORIGIN)
  const campusUrl = url?.hostname === 'bb.sustech.edu.cn' && /^https?:$/.test(url.protocol) ? url : undefined
  const courseId = campusUrl?.searchParams.get('course_id') ?? event.get('X-BLACKBOARD-COURSE-ID')?.value
  const contentId = campusUrl?.searchParams.get('content_id') ?? campusUrl?.searchParams.get('gradebook_id')
  const itemKey = courseId && contentId ? `${courseId}/${contentId}` : undefined
  const labeled = COURSE_LABEL.exec(description)?.[1]
  const prefixed = /^(?:\[([^\]]+)\]|【([^】]+)】)\s+(.+)$/.exec(summary)
  const courseCode = /^([A-Z]{2,}[ -]?\d{2,})[_ ]+((?:HW|LAB|PSET|HOMEWORK|ASSIGNMENT)\b.*|(?:HW|LAB|PSET)\d.*)$/i.exec(summary)
  const course = clean(field ? text(field) : labeled ?? prefixed?.[1] ?? prefixed?.[2] ?? courseCode?.[1] ?? '')
  const title = prefixed?.[3] ?? courseCode?.[2] ?? summary
  return { title, ...(course && { course }), ...(courseId && { courseId }), ...(itemKey && { itemKey }), ...(title !== summary && { previousTitle: summary }) }
}

function formatMinute(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone
  }).format(date).replace(' ', 'T')
}

function readDate({ params, value }: Property): Pick<Deadline, 'time' | 'allDay'> | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value)
  if (!match) return
  const [, year, month, day, hour, minute, second, utc] = match
  const wallTime = `${year}-${month}-${day}T${hour ?? '00'}:${minute ?? '00'}`
  const iso = `${wallTime}:${second ?? '00'}`
  const check = new Date(`${iso}Z`)
  if (!Number.isFinite(+check) || !check.toISOString().startsWith(iso)) return
  if (!hour) return { time: wallTime, allDay: true }
  if (utc) return { time: formatMinute(check) }

  // Blackboard 浮动时刻按学校时区解释；TZID 则按订阅明确指定的时区换算。
  const tzid = /;TZID=(?:"([^"]+)"|([^;]+))/i.exec(params)
  const zone = tzid?.[1] ?? tzid?.[2] ?? 'Asia/Shanghai'
  try {
    const target = Date.parse(`${wallTime}Z`)
    let instant = target
    for (let i = 0; i < 3; i++) {
      const wall = formatMinute(new Date(instant), zone)
      if (wall === wallTime) return { time: formatMinute(new Date(instant)) }
      instant += target - Date.parse(`${wall}Z`)
    }
  } catch { /* 无法识别的 TZID 不导入，避免错误的截止时间。 */ }
}

export function readBlackboardDeadlines(body: string): CalendarEntry[] {
  const lines = body.trim().replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(Boolean)
  const invalid = '链接返回的内容不是完整的 Blackboard 日历，请检查外部日历链接。'
  if (lines[0]?.toUpperCase() !== 'BEGIN:VCALENDAR' || lines.at(-1)?.toUpperCase() !== 'END:VCALENDAR') throw new Error(invalid)

  const stack: string[] = []
  const entries = new Map<string, CalendarEntry>()
  let event = new Map<string, Property>()
  for (const [index, line] of lines.entries()) {
    const property = /^([A-Z\d-]+)((?:;[^:"]*(?:"[^"]*"[^:"]*)*)?):(.*)$/i.exec(line)
    if (!property) throw new Error(invalid)
    const [, key, params, rawValue] = property
    const name = key.toUpperCase()
    const value = rawValue.trim()
    if (name === 'BEGIN') {
      if (!stack.length && index !== 0) throw new Error(invalid)
      stack.push(value.toUpperCase())
      if (stack.length === 2) event = new Map()
    } else if (name === 'END') {
      const kind = stack.pop()
      if (kind !== value.toUpperCase()) throw new Error(invalid)
      if (!stack.length && index !== lines.length - 1) throw new Error(invalid)
      if (stack.length !== 1 || (kind !== 'VEVENT' && kind !== 'VTODO')) continue
      const uid = event.get('UID')?.value
      if (!uid || event.has('RRULE') || event.has('RDATE') || event.has('RECURRENCE-ID')) continue
      if (event.get('STATUS')?.value.toUpperCase() === 'CANCELLED') {
        entries.set(uid, { uid, cancelled: true })
        continue
      }
      const details = assignmentDetails(event)
      const { title } = details
      const category = text(event.get('CATEGORIES')?.value ?? '')
      const due = event.get('DUE')
      const date = due ?? (kind === 'VEVENT' ? event.get('DTSTART') : undefined)
      if (!title || !date || !(due || HOMEWORK.test(title) || HOMEWORK.test(category) || ASSIGNMENT_URL.test(event.get('URL')?.value ?? ''))) continue
      const when = readDate(date)
      if (when) entries.set(uid, { uid, ...details, ...when })
    } else if (stack.length === 2) {
      event.set(name, { params, value })
    }
  }
  if (stack.length) throw new Error(invalid)
  return [...entries.values()]
}

export type BlackboardCalendarEntry = ReturnType<typeof readBlackboardDeadlines>[number]
