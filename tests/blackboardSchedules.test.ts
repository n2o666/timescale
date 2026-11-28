import { describe, expect, it } from 'vitest'
import { ignoredAssignmentKeys, mergeBlackboardSchedules } from '../src/main/schedules/blackboardSchedules'
import type { Schedule } from '../src/shared/types'

const time = '2030-12-08T23:59'
const today = '2030-12-07'
const deadline = { uid: 'sample-1', title: 'Homework 3', time }
const prior = (id: string, done = false): Schedule => ({
  id, title: deadline.title, time, doneOccurrences: done ? [time] : [], remindOffsets: [180, 60], repeat: { type: 'none' }, createdAt: 8
})
const merge = (schedules: Schedule[], entries: Parameters<typeof mergeBlackboardSchedules>[2], ignored: string[] = []) =>
  mergeBlackboardSchedules(schedules, ignored, entries, 'homework-ddl', today, 10)

describe('Blackboard assignment reconciliation', () => {
  it('coalesces earlier imports, keeps completion, and tolerates the feed regenerating its UID', () => {
    const manual = prior('manual')
    const first = merge([manual, prior('blackboard:one'), prior('blackboard:two', true), prior('blackboard:three')], [deadline])
    expect(first.matched).toBe(1)
    expect(first.items).toHaveLength(2)
    expect(first.items[0]).toBe(manual)
    expect(first.items[1]).toMatchObject({ id: 'blackboard:one', doneOccurrences: [time] })
    const retitled = { ...first.items[1], blackboard: { assignment: deadline.title, courseOverride: '数值分析' } }
    const second = merge([manual, retitled], [{ ...deadline, uid: 'sample-rotated' }])
    expect(second.items).toHaveLength(2)
    expect(second.items[1]).toMatchObject({ id: 'blackboard:one', title: '数值分析 · Homework 3', doneOccurrences: [time] })
  })

  it('does not coalesce different known courses sharing a title and deadline', () => {
    const first = merge([], [{ ...deadline, course: '工程数学' }, { ...deadline, uid: 'other', course: '数值分析' }])
    const second = merge(first.items, [{ ...deadline, uid: 'rotated-a', course: '工程数学' }, { ...deadline, uid: 'rotated-b', course: '数值分析' }])
    expect(second.items.map((item) => item.id)).toEqual(first.items.map((item) => item.id))
    expect(second.items.map((item) => item.title)).toEqual(['工程数学 · Homework 3', '数值分析 · Homework 3'])
  })

  it('migrates prefixed legacy rows and follows an available stable item identifier across reschedules', () => {
    const earlier = { ...prior('blackboard:legacy', true), title: '[课程一] Homework 3' }
    const source = { ...deadline, course: '课程一', courseId: 'course-1', itemKey: 'course-1/item-a' }
    const first = merge([earlier], [{ ...source, previousTitle: earlier.title }])
    const movedTime = '2030-12-09T16:00'
    const second = merge(first.items, [{ ...source, uid: 'rotated', time: movedTime }])
    expect(second.items).toHaveLength(1)
    expect(second.items[0]).toMatchObject({ id: earlier.id, time: movedTime, doneOccurrences: [movedTime] })
  })

  it('keeps a manually removed assignment out when its UID changes', () => {
    const [removed] = merge([], [deadline]).items
    expect(merge([], [{ ...deadline, uid: 'rotated' }], ignoredAssignmentKeys(removed)).items).toEqual([])
  })
})
