import { describe, expect, it } from 'vitest'
import { DEFAULT_SCHEDULE_TAGS, getScheduleTags, scheduleTag, tagStyle, validateScheduleTags } from '../src/shared/scheduleTags'

describe('日程属性', () => {
  it('旧设置和缺失属性的日程回退普通日程，默认值不共享可变对象', () => {
    const tags = getScheduleTags()
    tags[0].name = '已修改'
    expect(getScheduleTags()[0].name).toBe('普通日程')
    expect(scheduleTag(getScheduleTags()).id).toBe('general')
    expect(scheduleTag(getScheduleTags(), 'unknown').id).toBe('general')
  })
  it('属性按稳定 id 关联，改名和换色不会改变日程归属', () => {
    const tags = getScheduleTags()
    tags[1] = { ...tags[1], name: '组会', color: '#e5f1e9' }
    const saved = validateScheduleTags(tags)
    expect(scheduleTag(saved, 'meeting')).toEqual({ id: 'meeting', name: '组会', color: '#E5F1E9' })
  })
  it('自定义属性可持久化并去掉名称两端空白', () => {
    const tags = validateScheduleTags([...getScheduleTags(), { id: 'study-1', name: ' 学习 ', color: '#EFE6F8' }])
    expect(getScheduleTags(JSON.parse(JSON.stringify(tags)))).toEqual(tags)
    expect(tags[3].name).toBe('学习')
  })
  it.each([
    { id: 'meeting', name: '重复 id', color: '#FFFFFF' },
    { id: 'new', name: '会议', color: '#FFFFFF' },
    { id: 'new', name: ' ', color: '#FFFFFF' },
    { id: 'new', name: '字'.repeat(21), color: '#FFFFFF' },
    { id: 'new', name: '学习', color: 'url(unsafe)' },
    { id: '<bad>', name: '学习', color: '#FFFFFF' }
  ])('拒绝无效属性：%j', (tag) => {
    expect(() => validateScheduleTags([...getScheduleTags(), tag])).toThrow()
  })
  it('保留默认属性并限制总数，异常导入不影响默认可用性', () => {
    expect(() => validateScheduleTags(DEFAULT_SCHEDULE_TAGS.slice(1))).toThrow()
    expect(() => validateScheduleTags(Array.from({ length: 41 }, (_, i) => ({ id: `t${i}`, name: `属性${i}`, color: '#FFFFFF' })))).toThrow()
    expect(getScheduleTags(null)).toEqual(DEFAULT_SCHEDULE_TAGS)
  })
  it('按底色亮度选择文字，支持深色与浅色的自定义底色', () => {
    expect(tagStyle({ id: 'test', name: '测试', color: '#000000' }).color).toBe('#FFFFFF')
    expect(tagStyle({ id: 'test', name: '测试', color: '#FFFFFF' }).color).toBe('#1D2935')
  })
})
