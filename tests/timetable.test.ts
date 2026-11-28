import { describe, expect, it } from 'vitest'
import { isMonday, parseTimetable, timetableSchedules } from '../src/main/schedules/timetable'

const header = ['时间', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
const course = (title: string, weeks: string, period = '3-4节', room = '教学楼101') =>
  `${title}\n[示例教师]\n[示例班级]\n[${weeks}][${room}][${period}]`

describe('XLSX 学生课表', () => {
  it('解析合并布局、跳周、单双周和多个课程，去重并忽略周末', () => {
    const row = ['第3-4节', course('实验 A', '1,3,7-9单周') + '\n' + course('实验 B', '2-8双周'), '', '', '', '', '周末内容不读']
    const courses = parseTimetable([['合成课表'], [], header, row, [], row, ['第11节', '', '', '', '', course('夜课', '2周', '11节')]])!
    expect(courses.map(c => c.weeks)).toEqual([[1, 3, 7, 9], [2, 4, 6, 8], [2]])
    const table = { id: 'sample', name: '测试课表', firstMonday: '2026-09-07', enabled: true, courses }
    const events = timetableSchedules([table])
    expect(events).toHaveLength(9)
    expect(events.find(e => e.title === '实验 B')).toMatchObject({ time: '2026-09-14T10:20', endTime: '2026-09-14T12:10', timetable: { room: '教学楼101', week: 2 } })
    expect(events.find(e => e.title === '夜课')).toMatchObject({ time: '2026-09-18T21:00', endTime: '2026-09-18T21:50' })
    expect(timetableSchedules([{ ...table, enabled: false }])).toEqual([])
  })

  it('拒绝坏周次和未知节次，避免覆盖成错误课表', () => {
    expect(parseTimetable([['其他表格']])).toBeNull()
    expect(() => parseTimetable([header, ['第3-4节', course('缺少首周', '0-2周')]])).toThrow(/周次/)
    expect(() => parseTimetable([header, ['第3-4节', course('未知节次', '1周', '12节')]])).toThrow(/节次/)
    expect(isMonday('2026-09-07')).toBe(true)
    expect(isMonday('2026-09-08')).toBe(false)
    expect(isMonday('2026-02-30')).toBe(false)
  })
})
