import type { ScheduleTag } from './types'

export const GENERAL_TAG_ID = 'general'
export const EXAM_TAG_ID = 'exam'
export const HOMEWORK_TAG: ScheduleTag = { id: 'homework-ddl', name: '作业 DDL', color: '#FFF1CE' }
export const DEFAULT_SCHEDULE_TAGS: ScheduleTag[] = [
  { id: GENERAL_TAG_ID, name: '普通日程', color: '#EAEFF2' },
  { id: 'meeting', name: '会议', color: '#E3ECFC' },
  { id: EXAM_TAG_ID, name: '考试', color: '#FCE8DF' }
]
export const TAG_COLORS = ['#EAEFF2', '#E3ECFC', '#FCE8DF', '#E5F1E9', '#EFE6F8', '#FFF1CE', '#F8E3ED', '#DFF1F2']

export function validateScheduleTags(raw: unknown): ScheduleTag[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 40) throw new Error('属性数量应为 1–40 个')
  const ids = new Set<string>()
  const names = new Set<string>()
  const tags = raw.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('属性格式不正确')
    const t = value as Partial<ScheduleTag>
    if (typeof t.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(t.id) || ids.has(t.id)) throw new Error('属性标识无效或重复')
    const name = typeof t.name === 'string' ? t.name.trim() : ''
    if (!name || name.length > 20 || names.has(name.toLocaleLowerCase())) throw new Error('属性名称需为 1–20 个字符，且不能重复')
    if (typeof t.color !== 'string' || !/^#[\da-fA-F]{6}$/.test(t.color)) throw new Error('请选择有效的属性底色')
    ids.add(t.id)
    names.add(name.toLocaleLowerCase())
    return { id: t.id, name, color: t.color.toUpperCase() }
  })
  if (!ids.has(GENERAL_TAG_ID)) throw new Error('请保留默认属性')
  return tags
}

export function getScheduleTags(raw?: unknown): ScheduleTag[] {
  if (raw !== undefined) {
    try { return validateScheduleTags(raw) } catch { /* 旧设置或导入数据异常时使用默认属性。 */ }
  }
  return DEFAULT_SCHEDULE_TAGS.map((t) => ({ ...t }))
}

export function scheduleTag(tags: ScheduleTag[], id?: string): ScheduleTag {
  return tags.find((t) => t.id === id) ?? tags.find((t) => t.id === GENERAL_TAG_ID) ?? DEFAULT_SCHEDULE_TAGS[0]
}

export function tagStyle(tag: ScheduleTag): { backgroundColor: string; color: string; '--tag-color': string } {
  const rgb = [1, 3, 5].map((i) => {
    const v = parseInt(tag.color.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
  return { '--tag-color': tag.color, backgroundColor: tag.color, color: luminance > 0.223 ? '#1D2935' : '#FFFFFF' }
}
