import { describe, expect, it } from 'vitest'
import { occurrenceOn, upcomingOccurrences } from '../src/shared/repeat'
import type { Schedule } from '../src/shared/types'

// 固定“现在”：2026-09-29（周二）10:00
const now = new Date('2026-09-29T10:00:00')

const make = (over: Partial<Schedule>): Schedule => ({
  id: 's1',
  title: '测试',
  time: '2026-09-01T09:00',
  remindOffsets: [],
  repeat: { type: 'none' },
  doneOccurrences: [],
  createdAt: 0,
  ...over
})

describe('occurrenceOn：某天是否发生', () => {
  it('none 仅首次日期那天匹配', () => {
    const s = make({ time: '2026-09-01T09:00' })
    expect(occurrenceOn(s, new Date('2026-09-01T08:00'))).toBe('2026-09-01T09:00')
    expect(occurrenceOn(s, new Date('2026-09-02T08:00'))).toBeNull()
  })
  it('daily 每天发生，钟点沿用首次', () => {
    const s = make({ repeat: { type: 'daily' } })
    expect(occurrenceOn(s, new Date('2026-10-05T22:00'))).toBe('2026-10-05T09:00')
  })
  it('weekly 按 byDay（缺省取首次日期的星期）', () => {
    // 2026-09-01 是周二 → byDay 缺省 2
    const s = make({ repeat: { type: 'weekly' } })
    expect(occurrenceOn(s, new Date('2026-10-06T08:00'))).not.toBeNull() // 周二
    expect(occurrenceOn(s, new Date('2026-10-07T08:00'))).toBeNull() // 周三
    const byFriday = make({ time: '2026-09-04T20:00', repeat: { type: 'weekly', byDay: 5 } })
    expect(occurrenceOn(byFriday, new Date('2026-10-02T08:00'))).not.toBeNull() // 周五
  })
  it('weekdays 周末不发生', () => {
    const s = make({ repeat: { type: 'weekdays' } })
    expect(occurrenceOn(s, new Date('2026-10-02T08:00'))).not.toBeNull() // 周五
    expect(occurrenceOn(s, new Date('2026-10-03T08:00'))).toBeNull() // 周六
  })
  it('time 格式非法返回 null', () => {
    expect(occurrenceOn(make({ time: 'bad' }), now)).toBeNull()
  })
})

describe('upcomingOccurrences：列表展开', () => {
  it('none 原样返回首个时刻，即使已过去', () => {
    expect(upcomingOccurrences(make({ time: '2026-09-01T09:00' }), now)).toEqual(['2026-09-01T09:00'])
  })
  it('daily 从今天起展开当前+下一周期，钟点沿用首次', () => {
    const s = make({ time: '2026-09-01T09:00', repeat: { type: 'daily' } })
    expect(upcomingOccurrences(s, now, 2)).toEqual(['2026-09-29T09:00', '2026-09-30T09:00'])
  })
  it('首次日期在未来：从首次日期起展开', () => {
    const s = make({ time: '2026-10-10T08:30', repeat: { type: 'daily' } })
    expect(upcomingOccurrences(s, now, 2)).toEqual(['2026-10-10T08:30', '2026-10-11T08:30'])
  })
  it('weekly：今天不匹配时跳到下一个匹配日（周二的每周五任务）', () => {
    const s = make({ time: '2026-09-04T20:00', repeat: { type: 'weekly', byDay: 5 } })
    expect(upcomingOccurrences(s, now, 2)).toEqual(['2026-10-02T20:00', '2026-10-09T20:00'])
  })
  it('weekdays：周五开始时当前+下一周期跳过周末', () => {
    const s = make({ time: '2026-10-02T09:00', repeat: { type: 'weekdays' } })
    expect(upcomingOccurrences(s, new Date('2026-10-02T10:00'), 2)).toEqual(['2026-10-02T09:00', '2026-10-05T09:00'])
  })
  it('全天日程同样展开（钟点 00:00）', () => {
    const s = make({ time: '2026-09-01T00:00', allDay: true, repeat: { type: 'daily' } })
    expect(upcomingOccurrences(s, now, 2)).toEqual(['2026-09-29T00:00', '2026-09-30T00:00'])
  })
  it('count 只取所需个数', () => {
    const s = make({ time: '2026-09-01T09:00', repeat: { type: 'daily' } })
    expect(upcomingOccurrences(s, now, 1)).toEqual(['2026-09-29T09:00'])
  })
})
