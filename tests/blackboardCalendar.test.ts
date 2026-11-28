import { describe, expect, it } from 'vitest'
import { blackboardCalendarUrl, readBlackboardDeadlines } from '../src/main/schedules/blackboardCalendar'

const calendar = (...components: string[]): string => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...components, 'END:VCALENDAR'].join('\r\n')
const event = (...properties: string[]): string => ['BEGIN:VEVENT', ...properties, 'END:VEVENT'].join('\r\n')
const localMinute = (iso: string): string => {
  const date = new Date(iso)
  return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

describe('Blackboard calendar subscription', () => {
  it('accepts a campus webcal link and rejects insecure or unrelated origins', () => {
    expect(blackboardCalendarUrl(' webcal://bb.sustech.edu.cn/calendar/example.ics '))
      .toBe('https://bb.sustech.edu.cn/calendar/example.ics')
    for (const url of [
      'https://bb.sustech.edu.cn.example.org/calendar', 'http://bb.sustech.edu.cn/calendar',
      'https://example.org@bb.sustech.edu.cn/calendar', 'https://bb.sustech.edu.cn:8443/calendar'
    ]) expect(() => blackboardCalendarUrl(url)).toThrow('外部日历链接')
  })

  it('recognizes assignments using title, category or explicit due date and preserves local time', () => {
    expect(readBlackboardDeadlines(calendar(
      event('UID:lab', 'SUMMARY:Lab4\\, 信号\r\n 与系统', 'DTSTART:20300201T155900Z'),
      event('UID:hw', 'SUMMARY:COURSE_HW2', 'DTSTART;TZID="Asia/Shanghai":20300202T001500'),
      event('UID:cn', 'SUMMARY:第四次作业', 'DTSTART:20300202T001500'),
      event('UID:all-day', 'SUMMARY:单元三', 'CATEGORIES:Assignment', 'DTSTART;VALUE=DATE:20300203'),
      'BEGIN:VTODO\r\nUID:todo\r\nSUMMARY:章节三\r\nDUE:20300204T010000Z\r\nEND:VTODO',
      event('UID:other', 'SUMMARY:课程说明会', 'DTSTART:20300205T155900Z'),
      event('UID:invalid-date', 'SUMMARY:Homework 3', 'DTSTART:20300230T155900Z'),
      event('UID:weekly', 'SUMMARY:Homework clinic', 'DTSTART:20300206T155900Z', 'RRULE:FREQ=WEEKLY')
    ))).toEqual([
      { uid: 'lab', title: 'Lab4, 信号与系统', time: localMinute('2030-02-01T15:59:00Z') },
      { uid: 'hw', title: 'COURSE_HW2', time: localMinute('2030-02-01T16:15:00Z') },
      { uid: 'cn', title: '第四次作业', time: localMinute('2030-02-01T16:15:00Z') },
      { uid: 'all-day', title: '单元三', time: '2030-02-03T00:00', allDay: true },
      { uid: 'todo', title: '章节三', time: localMinute('2030-02-04T01:00:00Z') }
    ])
  })

  it('recognizes explicit cancellations and rejects login pages and incomplete calendars', () => {
    expect(readBlackboardDeadlines(calendar(event('UID:lab', 'STATUS:CANCELLED')))).toEqual([{ uid: 'lab', cancelled: true }])
    for (const body of ['<html>Sign in</html>', calendar('BEGIN:VEVENT', 'UID:lab'), `${calendar()}\r\n${calendar()}`]) {
      expect(() => readBlackboardDeadlines(body)).toThrow('不是完整的 Blackboard 日历')
    }
  })

  it('extracts available course details while leaving a title-only feed unlabelled', () => {
    const date = 'DTSTART;TZID=Asia/Shanghai:20300129T235900'
    expect(readBlackboardDeadlines(calendar(
      event('UID:bare', 'DTSTAMP:20300129T011200Z', date, 'SUMMARY:Homework 2'),
      event('UID:details', date, 'SUMMARY:Worksheet 3', 'DESCRIPTION:Due soon\\n课程：工程数学',
        'URL:https://bb.sustech.edu.cn/webapps/assignment/example?course_id=course-a&content_id=item-a'),
      event('UID:prefix', date, 'SUMMARY:[数值分析] Homework 2'),
      event('UID:field', date, 'SUMMARY:Lab 1', 'X-BLACKBOARD-CALENDAR-NAME:合成课程')
    ))).toMatchObject([
      { title: 'Homework 2' },
      { title: 'Worksheet 3', course: '工程数学', courseId: 'course-a', itemKey: 'course-a/item-a' },
      { title: 'Homework 2', course: '数值分析', previousTitle: '[数值分析] Homework 2' },
      { title: 'Lab 1', course: '合成课程' }
    ])
    const [bare] = readBlackboardDeadlines(calendar(event('UID:bare', date, 'SUMMARY:Homework 2')))
    expect(bare).not.toHaveProperty('course')
  })
})
