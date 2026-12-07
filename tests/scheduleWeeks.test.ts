import { expect, it } from 'vitest'
import { weekAnchor } from '../src/shared/scheduleWeeks'
import { parseSchedule } from '../src/main/schedules/nlParser'
import { occurrenceOn, upcomingOccurrences } from '../src/shared/repeat'
import { calendarOccurrence, parseDay, pendingWeekGroups, calendarDays } from '../src/renderer/panel/src/calendar'
import { scheduleSegments } from '../src/renderer/panel/src/timePlanning'
import { upcomingOneOffs, upcomingRecurring } from '../src/main/stats'
import type { Schedule } from '../src/shared/types'

const pending: Schedule = { id: 'pending', title: '整理资料', time: '2026-12-28T00:00', timePrecision: 'week',
  repeat: { type: 'none' }, remindOffsets: [], doneOccurrences: [], createdAt: 1 }

it('以周一归档，处理周日、跨年与非法日期', () => {
  expect(weekAnchor('2027-01-03T21:30')).toBe('2026-12-28T00:00')
  expect(weekAnchor('2027-01-04T00:00')).toBe('2027-01-04T00:00')
  for (const time of ['2026-02-30T00:00', '2026-13-01T00:00', '2026-12-01T24:00', '2026-12-01T00:60', 'bad']) {
    expect(weekAnchor(time)).toBeNull()
  }
})

it('本周、下周、下下周只确定一周，已有具体日期解析仍然生效', () => {
  const now = new Date('2026-12-30T10:00')
  for (const [text, time] of [
    ['本周整理资料', '2026-12-28T00:00'], ['这星期整理资料', '2026-12-28T00:00'],
    ['下周整理资料', '2027-01-04T00:00'], ['下个礼拜整理资料', '2027-01-04T00:00'],
    ['下下周整理资料', '2027-01-11T00:00']
  ]) {
    expect(parseSchedule(text, now)).toMatchObject({ ok: true, title: '整理资料', time, timePrecision: 'week', confidence: 'high' })
    expect(parseSchedule(text, now).timeText).toContain('周内待定')
  }
  expect(parseSchedule('下周一整理资料', now)).toMatchObject({ time: '2027-01-04T00:00', allDay: true })
  expect(parseSchedule('下周三下午3点整理资料', now)).toMatchObject({ time: '2027-01-06T15:00' })
  expect(parseSchedule('下周', now).ok).toBe(false)
})

it('按相对周归档，保留事项里的教学周备注', () => {
  const now = new Date('2026-12-03T10:00')
  expect(parseSchedule('三周后，第十六周：提交UDA', now)).toMatchObject({
    ok: true, title: '第十六周 提交UDA', time: '2026-12-21T00:00', timePrecision: 'week',
    timeText: '2026-12-21 至 2026-12-27 · 周内待定', confidence: 'high'
  })
  expect(parseSchedule('3个星期以后交材料', now)).toMatchObject({ title: '交材料', time: '2026-12-21T00:00', timePrecision: 'week' })
  expect(parseSchedule('十二周后交材料', now)).toMatchObject({ time: '2027-02-22T00:00', timePrecision: 'week' })
  expect(parseSchedule('第十六周三交材料', now).time).toBeUndefined()
})

it('以整周为基准解析下下周及几周后的具体星期', () => {
  const now = new Date('2026-12-06T10:00') // 周日
  expect(parseSchedule('下下周三下午3点开会', now)).toMatchObject({ title: '开会', time: '2026-12-16T15:00' })
  expect(parseSchedule('下下个星期一交材料', now)).toMatchObject({ title: '交材料', time: '2026-12-14T00:00', allDay: true })
  expect(parseSchedule('下下周的周日交材料', now)).toMatchObject({ title: '交材料', time: '2026-12-20T00:00', allDay: true })
  expect(parseSchedule('三周后的周三上午9点开会', now)).toMatchObject({ title: '开会', time: '2026-12-23T09:00' })
})

it('周中、周日及跨月都可找到整周事项，不混入每日发生或占用时间轴', () => {
  const dates = calendarDays(parseDay('2027-01-01'), 'month')
  expect(pendingWeekGroups([pending], dates)).toEqual([{ key: '2026-12-28', end: '2027-01-03', items: [pending] }])
  for (const day of ['2026-12-28', '2026-12-30', '2027-01-03']) {
    expect(pendingWeekGroups([pending], [parseDay(day)])).toHaveLength(1)
    expect(occurrenceOn(pending, parseDay(day))).toBeNull()
    expect(calendarOccurrence(pending, parseDay(day))).toBeNull()
    expect(scheduleSegments([pending], parseDay(day))).toEqual([])
  }
  expect(pendingWeekGroups([pending], [parseDay('2027-01-04')])).toEqual([])
  expect(upcomingOccurrences(pending, parseDay('2026-12-28'))).toEqual([])
  expect(upcomingOneOffs([pending], parseDay('2026-12-27'))).toEqual([])
  expect(upcomingRecurring([{ ...pending, repeat: { type: 'daily' } }])).toEqual([])
})

it('列表保留过去与未来的周事项，普通日程不进入周分组；补上时间后恢复普通日程', () => {
  const future = { ...pending, id: 'future', time: '2027-01-11T00:00' }
  const scheduled = { ...pending, id: 'scheduled', timePrecision: undefined, time: '2026-12-30T15:00' }
  expect(pendingWeekGroups([future, scheduled, pending], []).map(g => g.key)).toEqual(['2026-12-28', '2027-01-11'])
  expect(calendarOccurrence(scheduled, parseDay('2026-12-30'))).toBe('2026-12-30T15:00')
  expect(scheduleSegments([scheduled], parseDay('2026-12-30'))).toMatchObject([{ start: 900, end: 930 }])
})
