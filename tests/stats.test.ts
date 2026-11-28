/**
 * weeklyStats 纯函数直测：不碰 electron / 文件。
 * 键格式沿用主进程约定：occurrence = 'YYYY-MM-DDTHH:mm'，日期前缀 = 前 10 位。
 */
import { describe, expect, it } from 'vitest'
import {
  weekDoneCount,
  weekRangeLabel,
  weeklyDoneBreakdown,
  weeklyStats,
  upcomingOneOffs,
  upcomingRecurring
} from '../src/main/stats/index'
import type { Schedule } from '../src/shared/types'

function sched(doneOccurrences: string[], id = 's1', patch: Partial<Schedule> = {}): Schedule {
  return {
    id,
    title: '测试日程',
    time: '2026-10-06T09:00',
    remindOffsets: [15],
    repeat: { type: 'none' },
    doneOccurrences,
    createdAt: 0,
    ...patch
  }
}

/** 以 now 为锚构造某天的 occurrence 键 */
function occOf(base: Date, dayOffset: number, hhmm = '09:00'): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${hhmm}`
}

describe('weeklyStats', () => {
  it('空数据：7 天全 0，streak 为 0，且恒为 7 项旧→新', () => {
    const now = new Date(2026, 9, 6, 12, 0) // 2026-10-06 周二
    const r = weeklyStats([], now)
    expect(r.days).toHaveLength(7)
    expect(r.days.map((d) => d.date)).toEqual([
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04',
      '2026-10-05',
      '2026-10-06'
    ])
    expect(r.days.every((d) => d.schedulesDone === 0)).toBe(true)
    expect(r.streak).toBe(0)
    // 旧→新：最后一项是今天；weekday 0=周日（2026-10-04 是周日，位于 days[4]）
    expect(r.days[6].date).toBe('2026-10-06')
    expect(r.days[6].weekday).toBe(2)
    expect(r.days[4].weekday).toBe(0)
  })

  it('7 天分布：occurrence 按日期前缀归天，多条日程同日累加，窗口外不计', () => {
    const now = new Date(2026, 9, 6, 18, 0)
    const items = [
      sched([occOf(now, 0, '08:00'), occOf(now, 0, '21:00')]), // 今天两条
      sched([occOf(now, -1, '07:00')]), // 昨天一条
      sched([occOf(now, -1, '12:00'), occOf(now, -6, '12:00')], 's2'), // 昨天一条 + 6 天前一条（窗口首日）
      sched([occOf(now, -7, '12:00')], 's3') // 7 天前：窗口外，不计
    ]
    const r = weeklyStats(items, now)
    // 09-30 一条；昨天两条（s1 的 + s2 的）；今天两条
    expect(r.days.map((d) => d.schedulesDone)).toEqual([1, 0, 0, 0, 0, 2, 2])
  })

  it('streak：今天有完成则从今天往前连数', () => {
    const now = new Date(2026, 9, 6, 20, 0)
    const items = [sched([occOf(now, 0), occOf(now, -1), occOf(now, -2), occOf(now, -4)])]
    // 今 1 昨 1 前天 1 大前天 0 断
    expect(weeklyStats(items, now).streak).toBe(3)
  })

  it('streak：今天为 0 则从昨天开始数（今天不做不完断签）', () => {
    const now = new Date(2026, 9, 6, 23, 30)
    const items = [sched([occOf(now, -1), occOf(now, -2), occOf(now, -3), occOf(now, -5)])]
    // 今天 0、昨 1 前天 1 大前天 1、再往前 0 断
    expect(weeklyStats(items, now).streak).toBe(3)
  })

  it('streak：今天和昨天都没有完成则为 0', () => {
    const now = new Date(2026, 9, 6, 10, 0)
    const items = [sched([occOf(now, -2), occOf(now, -3)])]
    expect(weeklyStats(items, now).streak).toBe(0)
  })

  it('occurrence 落在窗口边界：恰好 6 天前计入，7 天前不计', () => {
    const now = new Date(2026, 9, 6, 12, 0)
    expect(weeklyStats([sched([occOf(now, -6)])], now).days[0].schedulesDone).toBe(1)
    expect(weeklyStats([sched([occOf(now, -7)])], now).days[0].schedulesDone).toBe(0)
  })
})

describe('weekDoneCount 本日历周计数', () => {
  it('只统计本周一及以后的完成（周日上周的不算）', () => {
    // 2026-10-14 是周三；本周一 = 10-12
    const now = new Date('2026-10-14T12:00:00')
    const items = [
      sched([occOf(now, -3), occOf(now, -2), occOf(now, -1), occOf(now, 0)]) // 周日/周一/周二/周三
    ]
    expect(weekDoneCount(items, now)).toBe(3)
  })

  it('空数据为 0', () => {
    expect(weekDoneCount([], new Date('2026-10-14T12:00:00'))).toBe(0)
  })
})

describe('weeklyDoneBreakdown 本周完成明细', () => {
  it('按标题聚合次数、降序，只含 >0；周界与 weekDoneCount 一致', () => {
    // 2026-10-14 周三；本周一 = 10-12
    const now = new Date('2026-10-14T12:00:00')
    const items = [
      sched([occOf(now, -2), occOf(now, -1), occOf(now, -3)], 's1', { title: '健身' }), // 周一/周二各 1 + 上周日 1
      sched([occOf(now, 0)], 's2', { title: '晨读' }),
      sched([occOf(now, -1), occOf(now, 0)], 's3', { title: '健身' }), // 同名合并
      sched([], 's4', { title: '从没完成' })
    ]
    expect(weeklyDoneBreakdown(items, now)).toEqual([
      { title: '健身', count: 4 },
      { title: '晨读', count: 1 }
    ])
  })

  it('空数据为空数组', () => {
    expect(weeklyDoneBreakdown([], new Date('2026-10-14T12:00:00'))).toEqual([])
  })
})

describe('upcomingRecurring 固定安排预告', () => {
  it('daily/weekdays/weekly 各自的描述，weekly 缺 byDay 按首次发生时间', () => {
    const items = [
      sched([], 's1', { title: '晨读', time: '2026-10-06T07:30', repeat: { type: 'daily' } }),
      sched([], 's2', { title: '站会', time: '2026-10-06T09:00', repeat: { type: 'weekdays' } }),
      sched([], 's3', { title: '健身', time: '2026-09-28T21:00', repeat: { type: 'weekly', byDay: 1 } }), // 每周一
      sched([], 's4', { title: '复盘', time: '2026-10-04T20:00', repeat: { type: 'weekly' } }) // 周日发生 → 每周日
    ]
    expect(upcomingRecurring(items)).toEqual(['每天 07:30 晨读', '工作日 09:00 站会', '每周一 21:00 健身', '每周日 20:00 复盘'])
  })

  it('一次性日程与非法时间不出现；最多 4 条', () => {
    const items = [
      sched([], 's1', { title: '一次性', time: '2026-10-20T14:00', repeat: { type: 'none' } }),
      sched([], 's2', { title: '坏时间', time: 'not-a-time', repeat: { type: 'daily' } })
    ]
    expect(upcomingRecurring(items)).toEqual([])
    const many = [1, 2, 3, 4, 5].map((i) =>
      sched([], `d${i}`, { title: `每${i}`, time: `2026-10-0${i + 1}T08:0${i}`, repeat: { type: 'daily' } })
    )
    expect(upcomingRecurring(many)).toHaveLength(4)
  })
})

describe('upcomingOneOffs 未来 7 天一次性日程', () => {
  const now = new Date('2026-10-19T10:00:00')

  it('只含未来 7 天内的一次性日程，升序，格式 M.DD HH:mm 标题', () => {
    const items = [
      sched([], 's1', { title: '和导师汇报', time: '2026-10-21T14:00' }),
      sched([], 's2', { title: '刚过去的', time: '2026-10-19T09:00' }), // 已过
      sched([], 's3', { title: '8天后', time: '2026-10-27T10:00' }), // 窗口外
      sched([], 's4', { title: '重复的', time: '2026-10-22T09:00', repeat: { type: 'daily' } }),
      sched([], 's5', { title: '明早', time: '2026-10-20T07:00' })
    ]
    expect(upcomingOneOffs(items, now)).toEqual(['10.20 07:00 明早', '10.21 14:00 和导师汇报'])
  })
})

describe('weekRangeLabel 周范围标签', () => {
  it('周中与周日都给出周一~周日', () => {
    expect(weekRangeLabel(new Date('2026-10-14T12:00:00'))).toBe('10.12–10.18') // 周三
    expect(weekRangeLabel(new Date('2026-10-18T21:00:00'))).toBe('10.12–10.18') // 周日
    // 跨月：2026-11-01 是周日 → 本周 10.26–11.01
    expect(weekRangeLabel(new Date('2026-11-01T21:00:00'))).toBe('10.26–11.1')
  })
})
