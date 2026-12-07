import { describe, expect, it } from 'vitest'
import { EMPTY_EXAM, examOccurrences, examReminderCandidates, examSlotText, examTiming, validateExamDetails } from '../src/shared/exams'
import type { Schedule, TimeBlock } from '../src/shared/types'
import { findExamReviewSlot } from '../src/renderer/panel/src/timePlanning'

function exam(time: string, fields: Partial<Schedule> = {}): Schedule {
  return { id: time, title: '专业课考试', tagId: 'exam', time, repeat: { type: 'none' }, remindOffsets: [], doneOccurrences: [], createdAt: 1, ...fields }
}

describe('考试看板', () => {
  it('列出近期和更晚的考试，排除过去、已完成及未开始的重复日期', () => {
    const now = new Date('2026-12-07T09:00')
    const entries = examOccurrences([
      exam('2026-12-06T08:00'),
      exam('2026-12-07T08:00', { doneOccurrences: ['2026-12-07T08:00'] }),
      exam('2026-12-07T00:00', { allDay: true }),
      exam('2026-12-07T09:30', { endTime: '2026-12-07T11:30' }),
      exam('2026-12-14T14:00', { repeat: { type: 'weekly', byDay: 1 } }),
      exam('2026-12-30T09:30')
    ], now)
    expect(entries.map(x => x.days)).toEqual([0, 0, 7, 14, 23])
    expect(entries.slice(0, 2).map(examSlotText)).toEqual(['09:30–11:30', '时间待定'])
  })

  it('支持跨日考试，拒绝不存在的日期和倒序结束时间', () => {
    const item = exam('2026-12-07T00:00', { timePrecision: 'week' })
    expect(examTiming(item, { date: '', start: '', endTime: '' })).toMatchObject({ time: item.time, timePrecision: 'week' })
    expect(examTiming(item, { date: '2026-12-08', start: '', endTime: '' })).toMatchObject({ time: '2026-12-08T00:00', allDay: true })
    expect(examTiming(item, { date: '2026-12-08', start: '23:00', endTime: '2026-12-09T01:00' })).toMatchObject({ endTime: '2026-12-09T01:00' })
    expect(() => examTiming(item, { date: '2026-02-30', start: '', endTime: '' })).toThrow()
    expect(() => examTiming(item, { date: '2026-12-08', start: '10:00', endTime: '2026-12-08T09:00' })).toThrow()
  })

  it('为同一场考试计算前一晚和当天提醒，完成后停止提醒', () => {
    const item = exam('2026-12-08T09:00', { exam: { ...EMPTY_EXAM, preparationReminder: '20:00', departure: '08:15', departureReminder: true } })
    const candidates = examReminderCandidates(item, new Date('2026-12-07T20:03'))
    expect(candidates.map(({ kind, at, until }) => [kind, at, until])).toEqual([
      ['prepare', +new Date('2026-12-07T20:00'), +new Date(item.time)],
      ['departure', +new Date('2026-12-08T08:15'), +new Date(item.time)]
    ])
    expect(examReminderCandidates({ ...item, doneOccurrences: [item.time] }, new Date('2026-12-08T08:15'))).toEqual([])
    expect(examReminderCandidates({ ...item, allDay: true, time: '2026-12-08T00:00' }, new Date('2026-12-08T08:15'))[1]?.until)
      .toBe(+new Date('2026-12-09T00:00'))
    expect(() => validateExamDetails({ ...EMPTY_EXAM, departure: '24:30' })).toThrow()
  })

  it('复习安排避开已有日程和计划，并在开考前结束', () => {
    const now = new Date('2026-12-07T09:03')
    const appointment = exam('2026-12-07T09:15', { tagId: 'general', endTime: '2026-12-07T10:00' })
    const plan: TimeBlock = { id: 'existing', date: '2026-12-07', startMinute: 600, endMinute: 645, title: '已有计划', notes: '', color: '#6B96C5', createdAt: 1 }
    expect(findExamReviewSlot([appointment], [plan], now, '2026-12-07T12:00')).toEqual({ date: '2026-12-07', startMinute: 645, endMinute: 705 })
    expect(findExamReviewSlot([appointment], [plan], now, '2026-12-07T11:30')).toBeNull()
    expect(findExamReviewSlot([], [], now, '2026-12-07T00:00')).toBeNull()
  })
})
