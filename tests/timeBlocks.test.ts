import { describe, expect, it } from 'vitest'
import { adjustBlock, firstFreeSlot, getTimeBlockPresets, occupiedMinutes, overlaps, resolveLayers, validateTimeBlock, validateTimeBlockPresets } from '../src/shared/timeBlocks'
import { layoutRanges, layoutTimeline, scheduleSegments } from '../src/renderer/panel/src/timePlanning'
import { parseDay } from '../src/renderer/panel/src/calendar'
import type { Schedule, TimeBlock } from '../src/shared/types'

const block: TimeBlock = { id: 'sample', title: '阅读', date: '2030-12-08', startMinute: 540, endMinute: 600, notes: '整理三条笔记\n保留 <文本>', color: '#6B96C5', createdAt: 1 }
const schedule: Schedule = { id: 'meeting', title: '讨论', time: '2030-12-08T23:30', endTime: '2030-12-09T01:00', repeat: { type: 'none' }, remindOffsets: [], doneOccurrences: [], createdAt: 0 }

describe('自由时间计划', () => {
  it('旧设置提供默认模板，删除全部模板后保留空列表，并校验自定义模板', () => {
    const original = getTimeBlockPresets()
    expect(original.length).toBeGreaterThan(0)
    expect(getTimeBlockPresets([])).toEqual([])
    const custom = { id: 'custom-preset', title: ' 自定义阅读 ', duration: 35, color: '#aa3399' }
    expect(getTimeBlockPresets([custom])).toEqual([{ ...custom, title: '自定义阅读' }])
    expect(() => validateTimeBlockPresets([custom, custom])).toThrow()
    expect(() => validateTimeBlockPresets([{ ...custom, duration: 5 }])).toThrow()
    expect(getTimeBlockPresets([{ ...custom, color: 'red' }])).toEqual(original)
  })

  it('校验真实日期、范围、备注和颜色；接受精确分钟及当天 24:00', () => {
    expect(validateTimeBlock({ ...block, title: ' 阅读 ', startMinute: 541, endMinute: 1440, extra: '丢弃' })).toEqual({ ...block, startMinute: 541, endMinute: 1440 })
    for (const patch of [
      { date: '2030-02-30' }, { date: '2030-13-01' }, { startMinute: -1 }, { startMinute: 599 },
      { endMinute: 1441 }, { endMinute: 500 }, { endMinute: NaN }, { startMinute: 540.5 },
      { title: ' ' }, { title: 'x'.repeat(101) }, { notes: 'x'.repeat(10001) }, { color: 'red' }, { id: '../file' }
    ]) expect(() => validateTimeBlock({ ...block, ...patch })).toThrow()
    expect(validateTimeBlock({ ...block, date: '2032-02-29' }).date).toBe('2032-02-29')
  })

  it('移动吸附并保留时长；边缘钳制且最短 15 分钟', () => {
    expect(adjustBlock(541, 602, 20, 'move')).toEqual({ start: 555, end: 616 })
    expect(adjustBlock(1380, 1440, 120, 'move')).toEqual({ start: 1380, end: 1440 })
    expect(adjustBlock(0, 60, -100, 'move')).toEqual({ start: 0, end: 60 })
    expect(adjustBlock(540, 600, 200, 'start')).toEqual({ start: 585, end: 600 })
    expect(adjustBlock(540, 600, -200, 'end')).toEqual({ start: 540, end: 555 })
    expect(adjustBlock(540, 600, 2000, 'end')).toEqual({ start: 540, end: 1440 })
  })

  it('空档跳过重叠和相邻时段，不重复统计占用；空档不足返回 null', () => {
    const ranges = [{ start: 540, end: 600 }, { start: 570, end: 630 }, { start: 630, end: 660 }]
    expect(occupiedMinutes(ranges)).toBe(120)
    expect(occupiedMinutes(ranges, 570, 645)).toBe(75)
    expect(firstFreeSlot(ranges, 60)).toBe(660)
    expect(firstFreeSlot([{ start: 0, end: 1440 }], 30)).toBeNull()
    expect(firstFreeSlot([{ start: 545, end: 601 }], 30)).toBe(615)
    expect(firstFreeSlot([], 60, 1300, 1320)).toBeNull()
    expect(overlaps({ start: 540, end: 600 }, { start: 600, end: 660 })).toBe(false)
  })

  it('自动模式随当前内容切换，明确选择保持原样', () => {
    expect(resolveLayers('auto', false, false)).toBe('schedules')
    expect(resolveLayers('auto', true, false)).toBe('schedules')
    expect(resolveLayers('auto', false, true)).toBe('plans')
    expect(resolveLayers('auto', true, true)).toBe('both')
    expect(resolveLayers('plans', true, false)).toBe('plans')
    expect(resolveLayers('none', true, true)).toBe('none')
  })

  it('日程跨午夜分段，重复日程保持时长，全天不占钟点', () => {
    expect(scheduleSegments([schedule], parseDay('2030-12-08'))).toMatchObject([{ start: 1410, end: 1440 }])
    expect(scheduleSegments([schedule], parseDay('2030-12-09'))).toMatchObject([{ start: 0, end: 60 }])
    expect(scheduleSegments([schedule], parseDay('2030-12-10'))).toEqual([])
    expect(scheduleSegments([{ ...schedule, repeat: { type: 'daily' } }], parseDay('2030-12-10'))).toMatchObject([{ start: 0, end: 60 }, { start: 1410, end: 1440 }])
    expect(scheduleSegments([{ ...schedule, allDay: true }], parseDay('2030-12-08'))).toEqual([])
    expect(scheduleSegments([{ ...schedule, endTime: undefined }], parseDay('2030-12-08'))).toMatchObject([{ start: 1410, end: 1440 }])
  })

  it('链式重叠分列避免遮挡，独立时段恢复整列宽度', () => {
    expect(layoutRanges([{ start: 0, end: 60 }, { start: 30, end: 90 }, { start: 60, end: 120 }, { start: 120, end: 150 }])).toEqual([
      { start: 0, end: 60, column: 0, columns: 2 }, { start: 30, end: 90, column: 1, columns: 2 },
      { start: 60, end: 120, column: 0, columns: 2 }, { start: 120, end: 150, column: 0, columns: 1 }
    ])
  })

  it('三类安排共用列，仅重叠时分列', () => {
    const meeting = { ...schedule, time: '2030-12-08T08:00', endTime: '2030-12-08T08:30' }
    const classTime = { ...schedule, id: 'class', time: '2030-12-08T09:30', endTime: '2030-12-08T10:30',
      timetable: { name: '测试课表', room: 'A101', week: 1 } }
    const segments = scheduleSegments([meeting, classTime], parseDay(block.date))
    const laidOut = layoutTimeline(segments, [block])
    expect(laidOut.map(({ key, column, columns }) => [key, column, columns])).toEqual([
      ['meeting|2030-12-08T08:00', 0, 1], ['plan:sample', 0, 2], ['class|2030-12-08T09:30', 1, 2]
    ])
  })
})
