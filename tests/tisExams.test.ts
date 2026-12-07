import { describe, expect, it } from 'vitest'
import { mergeTisExams, parseTisExams, planTisExams, tisExamKey } from '../src/main/schedules/tisExams'
import { EMPTY_EXAM } from '../src/shared/exams'
import type { Schedule, TisExamEntry } from '../src/shared/types'

const now = new Date('2026-12-07T09:00')
const firstMonday = '2026-09-07'
const rows = [
  ['DEMO101', '[本]合成课程甲', '期末考试', '16周 星期六 12月26日\n16:30-18:30', '合成楼 101'],
  ['DEMO102', '[本]合成课程乙', '期末考试', '17周 星期二 12月29日\n14:00-16:00', '合成楼 102'],
  ['DEMO103', '[本]合成课程丙', '期末考试', '18周 星期三 1月06日\n16:30-18:30', '合成楼 103']
]

describe('TIS 考试导入', () => {
  it('用周次和星期确定同一学期，并把 1 月解析到下一年', () => {
    const preview = parseTisExams(rows, now)
    expect(preview.terms[0].firstMonday).toBe(firstMonday)
    expect(preview.terms[0].entries.map(entry => entry.time)).toEqual(['2026-12-26T16:30', '2026-12-29T14:00', '2027-01-06T16:30'])
    expect(preview.terms[0].entries[0]).toMatchObject({ title: '合成课程甲', endTime: '2026-12-26T18:30', room: '合成楼 101' })
    expect(preview.skipped).toBe(0)
  })

  it('跳过缺日期、日期无效和与同学期周次冲突的行', () => {
    const preview = parseTisExams([...rows,
      ['DEMO104', '没有日期', '期末考试', '待安排', ''],
      ['DEMO105', '日期冲突', '期末考试', '15周 星期六 12月26日 16:30-18:30', ''],
      ['DEMO106', '日期无效', '期末考试', '15周 星期一 2月30日 16:30-18:30', '']
    ], now)
    expect(preview.terms[0].entries).toHaveLength(3)
    expect(preview.skipped).toBe(3)
  })

  it('确认后添加或更新考试页面字段并保留本地座位、任务和提醒', () => {
    const term = parseTisExams(rows, now).terms[0]
    const entry = term.entries[0]
    const manual: Schedule = { id: 'manual', title: '合成课程甲期末考试', tagId: 'exam', time: entry.time, remindOffsets: [35], repeat: { type: 'none' },
      doneOccurrences: [], createdAt: 1, exam: { ...EMPTY_EXAM, seat: '18', supplies: '证件', preparationReminder: '20:00',
        tasks: [{ id: 'task', title: '做题', done: false }] } }
    const imported = mergeTisExams([manual], firstMonday, term.entries, +now)
    expect(imported.result).toEqual({ added: 2, updated: 1, unchanged: 0, skipped: 0 })
    expect(imported.items[0]).toMatchObject({ id: 'manual', time: entry.time, exam: { seat: '18', room: entry.room, preparationReminder: '20:00', tasks: manual.exam!.tasks } })
    const later = { ...entry, time: '2026-12-27T09:30', endTime: '2026-12-27T11:30', room: '合成楼 201' }
    const refreshed = mergeTisExams(imported.items, firstMonday, [later, ...term.entries.slice(1)], +now)
    expect(refreshed.result).toEqual({ added: 0, updated: 1, unchanged: 2, skipped: 0 })
    expect(refreshed.items[0]).toMatchObject({ id: 'manual', title: manual.title, time: later.time, remindOffsets: [35], exam: { seat: '18', room: later.room, tasks: manual.exam!.tasks } })
    expect(mergeTisExams(refreshed.items, firstMonday, [later], +now).result.unchanged).toBe(1)
    expect(mergeTisExams(refreshed.items, '2027-09-06', [{ ...entry, time: '2027-12-26T16:30', endTime: '2027-12-26T18:30' }], +now).result.added).toBe(1)
  })

  it('同课程同考试类型有多场且无法确定具体哪场时不覆盖也不重复添加', () => {
    const sample = parseTisExams(rows, now).terms[0].entries[0]
    const examAt = (day: string): TisExamEntry => ({ ...sample, time: `${day}T16:30`, endTime: `${day}T18:30` })
    const previous = mergeTisExams([], firstMonday, [sample, examAt('2026-12-27')], +now)
    const refresh = mergeTisExams(previous.items, firstMonday, [examAt('2026-12-28'), examAt('2026-12-29')], +now)
    expect(refresh.result).toEqual({ added: 0, updated: 0, unchanged: 0, skipped: 2 })
    expect(refresh.items).toEqual(previous.items)
  })

  it('同一 TIS 开考时间跨预览学期能复用，已删除的日期不会重新创建', () => {
    const entry = parseTisExams(rows, now).terms[0].entries[0]
    const imported = mergeTisExams([], firstMonday, [entry], +now).items[0]
    expect(planTisExams([imported], '2026-08-31', [entry]).map(plan => plan.action)).toEqual(['unchanged'])
    expect(planTisExams([imported], firstMonday, [{ ...entry, kind: '02/期末' }])[0].action).toBe('unchanged')
    expect(planTisExams([{ ...imported, time: '2026-12-26T16:00' }], '2026-08-31', [entry])[0].action).toBe('update')
    const key = tisExamKey(imported.tisExam!, imported.tisExam!.time!)
    expect(planTisExams([], firstMonday, [entry], [key])[0].action).toBe('deleted')
    expect(mergeTisExams([], firstMonday, [entry], +now, [key]).items).toEqual([])
    expect(planTisExams([imported], firstMonday, [entry], [key])[0].action).toBe('unchanged')
  })

  it('并入时间重叠且标题明确的手动考试，只保存已勾选的场次', () => {
    const { entries } = parseTisExams(rows, now).terms[0]
    const manual: Schedule = { id: 'manual', title: '合成课程甲（期末）', tagId: 'exam', time: '2026-12-26T16:00', endTime: '2026-12-26T18:00',
      remindOffsets: [35], repeat: { type: 'none' }, doneOccurrences: [], createdAt: 1 }
    expect(planTisExams([manual], firstMonday, entries).map(plan => plan.action)).toEqual(['update', 'add', 'add'])
    const saved = mergeTisExams([manual], firstMonday, entries, +now, [], new Set([0, 2]))
    expect(saved.items.map(item => item.tisExam?.courseCode)).toEqual(['DEMO101', 'DEMO103'])
    expect(saved.items[0].remindOffsets).toEqual([35])
    expect(planTisExams([manual, { ...manual, id: 'duplicate' }], firstMonday, entries)[0].action).toBe('ambiguous')
  })
})
