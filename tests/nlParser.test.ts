import { describe, expect, it } from 'vitest'
import { parseSchedule } from '../src/main/schedules/nlParser'

// 固定“现在”：2026-09-29 10:00（周二），解析器必须接受注入的 now
const now = new Date('2026-09-29T10:00:00')

describe('parseSchedule 中文日程解析', () => {
  it('明早9点：快捷组合 + 显式钟点', () => {
    const d = parseSchedule('明早9点和小王开会', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('和小王开会')
    expect(d.time).toBe('2026-09-30T09:00')
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('明天 09-30 09:00')
  })

  it('明天下午3点半：下午时段 +12', () => {
    const d = parseSchedule('明天下午3点半开项目会', now)
    expect(d.title).toBe('开项目会')
    expect(d.time).toBe('2026-09-30T15:30')
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('明天 09-30 15:30')
  })

  it('今晚8点：晚上时段 +12', () => {
    const d = parseSchedule('今晚8点健身', now)
    expect(d.title).toBe('健身')
    expect(d.time).toBe('2026-09-29T20:00')
    expect(d.timeText).toBe('今天 09-29 20:00')
  })

  it('明晚7点：快捷日 + 晚上时段', () => {
    const d = parseSchedule('明晚7点和小李吃饭', now)
    expect(d.title).toBe('和小李吃饭')
    expect(d.time).toBe('2026-09-30T19:00')
  })

  it('今晚无钟点：默认晚 19 点，仍算高置信度', () => {
    const d = parseSchedule('今晚交周报', now)
    expect(d.title).toBe('交周报')
    expect(d.time).toBe('2026-09-29T19:00')
    expect(d.confidence).toBe('high')
  })

  it('后天上午10点：上午时段不加 12', () => {
    const d = parseSchedule('后天上午10点组会', now)
    expect(d.title).toBe('组会')
    expect(d.time).toBe('2026-10-01T10:00')
    expect(d.timeText).toBe('后天 10-01 10:00')
  })

  it('大后天无钟点：全天日程（高置信度，不定时提醒）', () => {
    const d = parseSchedule('大后天收拾行李', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('收拾行李')
    expect(d.time).toBe('2026-10-02T00:00')
    expect(d.allDay).toBe(true)
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('大后天 10-02 全天')
  })

  it('周X：本周三（明天）', () => {
    const d = parseSchedule('周三下午4点例会', now)
    expect(d.title).toBe('例会')
    expect(d.time).toBe('2026-09-30T16:00')
  })

  it('下周X：全天日程（下周一）', () => {
    const d = parseSchedule('下周一提交论文初稿', now)
    expect(d.confidence).toBe('high')
    expect(d.time).toBe('2026-10-05T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('周一 10-05 全天')
  })

  it('下周三9点：下周日历周 + 钟点', () => {
    const d = parseSchedule('下周三9点开会', now)
    expect(d.time).toBe('2026-10-07T09:00')
    expect(d.confidence).toBe('high')
  })

  it('礼拜X：礼拜五晚上8点半', () => {
    const d = parseSchedule('礼拜五晚上8点半聚餐', now)
    expect(d.title).toBe('聚餐')
    expect(d.time).toBe('2026-10-02T20:30')
    // 10-02 距今恰好 3 天，落在 大后天 的相对词范围内
    expect(d.timeText).toBe('大后天 10-02 20:30')
  })

  it('周日：本周日（10-04）全天', () => {
    const d = parseSchedule('周日睡懒觉', now)
    expect(d.title).toBe('睡懒觉')
    expect(d.time).toBe('2026-10-04T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('周日 10-04 全天')
  })

  it('这周三/本周三：前缀被消费，全天日程', () => {
    const a = parseSchedule('这周三交周报', now)
    expect(a.title).toBe('交周报')
    expect(a.time).toBe('2026-09-30T00:00')
    expect(a.allDay).toBe(true)
    expect(a.timeText).toBe('明天 09-30 全天')
    const b = parseSchedule('本周五下午整理房间', now)
    expect(b.title).toBe('整理房间')
    expect(b.time).toBe('2026-10-02T00:00')
    expect(b.allDay).toBe(true)
    // 10-02 距今恰好 3 天，相对词 大后天 优先于 周五
    expect(b.timeText).toBe('大后天 10-02 全天')
  })

  it('M月N日：10月1日9点', () => {
    const d = parseSchedule('10月1日9点看升旗', now)
    expect(d.title).toBe('看升旗')
    expect(d.time).toBe('2026-10-01T09:00')
    expect(d.timeText).toBe('后天 10-01 09:00')
  })

  it('N号：只补日期不补钟点 → 全天日程（9-30 恰为明天，优先用相对词）', () => {
    const d = parseSchedule('30号交房租', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('交房租')
    expect(d.time).toBe('2026-09-30T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('明天 09-30 全天')
  })

  it('月底：当月最后一天（9月30日）全天', () => {
    const d = parseSchedule('月底盘点库存', now)
    expect(d.title).toBe('盘点库存')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('明天 09-30 全天')
  })

  it('冒号时刻已过：日期缺省时顺延到明天', () => {
    const d = parseSchedule('3:45取快递', now)
    expect(d.title).toBe('取快递')
    expect(d.time).toBe('2026-09-30T03:45')
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('明天 09-30 03:45')
  })

  it('15时30分：24 小时制直取', () => {
    const d = parseSchedule('15时30分部门会议', now)
    expect(d.title).toBe('部门会议')
    expect(d.time).toBe('2026-09-29T15:30')
    expect(d.timeText).toBe('今天 09-29 15:30')
  })

  it('虚词清理：提醒我/我/要 开头结尾被剥掉', () => {
    const d = parseSchedule('提醒我明天上午9点吃药', now)
    expect(d.title).toBe('吃药')
    expect(d.time).toBe('2026-09-30T09:00')
  })

  it('一刻/45分 两种分钟写法', () => {
    const a = parseSchedule('明天下午3点一刻下午茶', now)
    expect(a.title).toBe('下午茶')
    expect(a.time).toBe('2026-09-30T15:15')
    const b = parseSchedule('明天下午3点45分取样品', now)
    expect(b.title).toBe('取样品')
    expect(b.time).toBe('2026-09-30T15:45')
  })

  it('时段词 + 冒号 24 小时制：下午3:45 → 15:45', () => {
    const d = parseSchedule('明天下午3:45评审', now)
    expect(d.title).toBe('评审')
    expect(d.time).toBe('2026-09-30T15:45')
  })

  it('中午12点保持正午，中午1点为 13 点', () => {
    const a = parseSchedule('中午12点和客户吃饭', now)
    expect(a.title).toBe('和客户吃饭')
    expect(a.time).toBe('2026-09-29T12:00')
    const b = parseSchedule('中午1点找老师签字', now)
    expect(b.time).toBe('2026-09-29T13:00')
    expect(b.title).toBe('找老师签字')
  })

  it('只剩时间词、标题为空 → ok=false', () => {
    const d = parseSchedule('明天下午3点', now)
    expect(d.ok).toBe(false)
    expect(d.title).toBe('')
    expect(d.time).toBe('2026-09-30T15:00')
  })

  it('只有日期没有钟点：全天日程（我明天要交报告）', () => {
    const d = parseSchedule('我明天要交报告', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('交报告')
    expect(d.time).toBe('2026-09-30T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('明天 09-30 全天')
  })

  it('纯文本无任何时间词：兜底 timeText', () => {
    const d = parseSchedule('记得买牛奶', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('买牛奶')
    expect(d.time).toBeUndefined()
    expect(d.confidence).toBe('low')
    expect(d.timeText).toBe('未能识别时间，请在下方补充')
  })

  it('点分日期 10.24：识别为 10月24日全天', () => {
    const d = parseSchedule('10.24 交报告', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('交报告')
    expect(d.time).toBe('2026-10-24T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('周六 10-24 全天')
  })

  it('点分日期 + 时段钟点：10.24下午3点', () => {
    const d = parseSchedule('10.24下午3点组会', now)
    expect(d.title).toBe('组会')
    expect(d.time).toBe('2026-10-24T15:00')
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('周六 10-24 15:00')
  })

  it('斜杠不是日期分隔符：10/24、2026/11/02 不识别为日期（易误判为比例/分数）', () => {
    const a = parseSchedule('10/24 交报告', now)
    expect(a.time).toBeUndefined()
    expect(a.confidence).toBe('low')
    expect(a.title).toContain('交报告')
    expect(a.timeText).toBe('未能识别时间，请在下方补充')
    const b = parseSchedule('2026/11/02 提交论文', now)
    expect(b.time).toBeUndefined()
    expect(b.title).toContain('提交论文')
  })

  it('M月N 省略日/号后缀：10月24 全天', () => {
    const d = parseSchedule('10月24 提交报告', now)
    expect(d.title).toBe('提交报告')
    expect(d.time).toBe('2026-10-24T00:00')
    expect(d.allDay).toBe(true)
    expect(d.timeText).toBe('周六 10-24 全天')
  })

  it('完整年份三种分隔符：2026-11-02 / 2026.11.2，显式年份不跨年顺延', () => {
    const a = parseSchedule('2026-11-02 提交论文', now)
    expect(a.time).toBe('2026-11-02T00:00')
    expect(a.allDay).toBe(true)
    expect(a.timeText).toBe('周一 11-02 全天')
    const b = parseSchedule('2026.11.2下午2点评审', now)
    expect(b.title).toBe('评审')
    expect(b.time).toBe('2026-11-02T14:00')
    // 已过的显式年份日期保持原样（2025-09-01 已过去，不挪到 2026）
    const c = parseSchedule('2025-09-01 回顾', now)
    expect(c.time).toBe('2025-09-01T00:00')
    expect(c.allDay).toBe(true)
    expect(c.timeText).toBe('周一 09-01 全天')
  })

  it('相对时长：45分钟后 / 两小时后 / 半小时后', () => {
    const a = parseSchedule('45分钟后取快递', now)
    expect(a.title).toBe('取快递')
    expect(a.time).toBe('2026-09-29T10:45')
    expect(a.confidence).toBe('high')
    expect(a.timeText).toBe('今天 09-29 10:45')
    const b = parseSchedule('两小时后吃药', now)
    expect(b.time).toBe('2026-09-29T12:00')
    const c = parseSchedule('半小时后休息一下', now)
    expect(c.title).toBe('休息')
    expect(c.time).toBe('2026-09-29T10:30')
  })

  it('相对时长：一个半小时后 / 10.5小时后（小数不被误拆成日期）', () => {
    const a = parseSchedule('一个半小时后交初稿', now)
    expect(a.title).toBe('交初稿')
    expect(a.time).toBe('2026-09-29T11:30')
    const b = parseSchedule('10.5小时后取样品', now)
    expect(b.title).toBe('取样品')
    expect(b.time).toBe('2026-09-29T20:30')
  })

  it('非法日期 13月40日：不消费文本，标题完整保留', () => {
    const d = parseSchedule('13月40日开部门会', now)
    expect(d.ok).toBe(true)
    expect(d.title).toContain('开部门会')
    expect(d.time).toBeUndefined()
    expect(d.confidence).toBe('low')
    expect(d.timeText).toBe('未能识别时间，请在下方补充')
  })

  // ---- 时间段（X点到Y点）----

  it('时间段：明天上午十点到十二点（汉字钟点 + 终点省时段词）', () => {
    const d = parseSchedule('明天上午十点到十二点开会', now)
    expect(d.ok).toBe(true)
    expect(d.title).toBe('开会')
    expect(d.time).toBe('2026-09-30T10:00')
    expect(d.endTime).toBe('2026-09-30T12:00')
    expect(d.confidence).toBe('high')
    expect(d.timeText).toBe('明天 09-30 10:00-12:00')
  })

  it('时间段：晚上8点到10点半（终点继承起点时段 +12）', () => {
    const d = parseSchedule('晚上8点到10点半健身', now)
    expect(d.title).toBe('健身')
    expect(d.time).toBe('2026-09-29T20:00')
    expect(d.endTime).toBe('2026-09-29T22:30')
    expect(d.timeText).toBe('今天 09-29 20:00-22:30')
  })

  it('时间段：终点自带时段词（上午10点到下午2点）', () => {
    const d = parseSchedule('明天上午10点到下午2点值班', now)
    expect(d.title).toBe('值班')
    expect(d.time).toBe('2026-09-30T10:00')
    expect(d.endTime).toBe('2026-09-30T14:00')
  })

  it('时间段：跨零点折算次日（晚上11点到凌晨1点）', () => {
    const d = parseSchedule('晚上11点到凌晨1点值班', now)
    expect(d.time).toBe('2026-09-29T23:00')
    expect(d.endTime).toBe('2026-09-30T01:00')
    expect(d.timeText).toBe('今天 09-29 23:00-次日01:00')
  })

  it('时间段：冒号区间（9:00-11:00，短横线分隔；无日期且已过则与单时刻一样顺延明天）', () => {
    const d = parseSchedule('9:00-11:00 例会', now)
    expect(d.title).toBe('例会')
    expect(d.time).toBe('2026-09-30T09:00')
    expect(d.endTime).toBe('2026-09-30T11:00')
    expect(d.timeText).toBe('明天 09-30 09:00-11:00')
  })

  it('时间段：冒号 + 到（下午3:30到5点评审）', () => {
    const d = parseSchedule('明天下午3:30到5点评审', now)
    expect(d.title).toBe('评审')
    expect(d.time).toBe('2026-09-30T15:30')
    expect(d.endTime).toBe('2026-09-30T17:00')
  })

  it('时间段：结合周X 日期（周日下午2点到5点自习）', () => {
    const d = parseSchedule('周日下午2点到5点自习', now)
    expect(d.title).toBe('自习')
    expect(d.time).toBe('2026-10-04T14:00')
    expect(d.endTime).toBe('2026-10-04T17:00')
  })

  it('「到」后无钟点：不按时间段消费，回退单时刻（明早9点到公司开会）', () => {
    const d = parseSchedule('明早9点到公司开会', now)
    expect(d.time).toBe('2026-09-30T09:00')
    expect(d.endTime).toBeUndefined()
    expect(d.title).toBe('到公司开会')
  })

  it('起止钟点写法相同：视为笔误，回退单时刻（下午3点到3点）', () => {
    const d = parseSchedule('明天下午3点到3点待着', now)
    expect(d.time).toBe('2026-09-30T15:00')
    expect(d.endTime).toBeUndefined()
    expect(d.title).toContain('待着')
  })
})
