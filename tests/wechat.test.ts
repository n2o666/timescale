/** 微信推送：payload 组装与响应解析的纯函数测试（不发真实网络请求） */
import { describe, expect, it } from 'vitest'
import { buildMorningBriefing, buildRequest, buildWeeklyReport, parseResponse } from '../src/main/wechatCore'
import type { AppSettings } from '../src/shared/types'

type Wechat = NonNullable<AppSettings['reminder']['wechat']>

const base: Wechat = { channel: 'off' }

describe('buildRequest', () => {
  it('wxpusher：JSON payload 含 appToken/uids/summary', () => {
    const creds = { ...base, channel: 'wxpusher' as const, wxpusherToken: 'ATxxx', wxpusherUid: 'UIDabc' }
    const r = buildRequest('wxpusher', creds, '⏰ 提醒：开会', '09:30 快到点了')
    expect(r).not.toBeNull()
    expect(r!.url).toBe('https://wxpusher.zjiecode.com/api/send/message')
    const body = JSON.parse(r!.body) as Record<string, unknown>
    expect(body.appToken).toBe('ATxxx')
    expect(body.uids).toEqual(['UIDabc'])
    expect(body.content).toBe('⏰ 提醒：开会\n09:30 快到点了')
    expect(r!.headers['Content-Type']).toContain('application/json')
  })

  it('serverchan：form 编码到 SendKey 专属路径', () => {
    const creds = { ...base, channel: 'serverchan' as const, serverchanKey: 'SCT123' }
    const r = buildRequest('serverchan', creds, '标题', '内容')
    expect(r!.url).toBe('https://sctapi.ftqq.com/SCT123.send')
    expect(r!.body).toContain('title=')
    expect(decodeURIComponent(r!.body)).toContain('desp=内容')
  })

  it('wecom：校验 qyapi 域名并组 text 消息', () => {
    const creds = { ...base, channel: 'wecom' as const, wecomWebhook: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k' }
    const r = buildRequest('wecom', creds, '标题', '内容')
    expect(r!.url).toContain('qyapi.weixin.qq.com')
    expect(JSON.parse(r!.body)).toEqual({ msgtype: 'text', text: { content: '标题\n内容' } })
    // 非 qyapi 域名拒绝（防 SSRF 误配）
    expect(buildRequest('wecom', { ...creds, wecomWebhook: 'https://evil.example.com/x' }, 't', '')).toBeNull()
  })

  it('凭据缺失返回 null；off 通道返回 null', () => {
    expect(buildRequest('wxpusher', { ...base, channel: 'wxpusher' as const }, 't', '')).toBeNull()
    expect(buildRequest('serverchan', { ...base, channel: 'serverchan' as const }, 't', '')).toBeNull()
    expect(buildRequest('wecom', { ...base, channel: 'wecom' as const }, 't', '')).toBeNull()
    expect(buildRequest('off', base, 't', '')).toBeNull()
  })
})

describe('parseResponse', () => {
  it('各通道成功码', () => {
    expect(parseResponse('wxpusher', 200, '{"code":1000,"msg":"ok"}')).toEqual({ ok: true })
    expect(parseResponse('serverchan', 200, '{"code":0}')).toEqual({ ok: true })
    expect(parseResponse('wecom', 200, '{"errcode":0,"errmsg":"ok"}')).toEqual({ ok: true })
  })

  it('业务失败带出服务端 message；HTTP 错误与坏 JSON', () => {
    const wx = parseResponse('wxpusher', 200, '{"code":400,"msg":"token错误"}')
    expect(wx.ok).toBe(false)
    expect(wx.error).toContain('token错误')
    expect(parseResponse('wecom', 200, '{"errcode":93000,"errmsg":"invalid webhook"}').error).toContain('invalid webhook')
    expect(parseResponse('serverchan', 403, '').ok).toBe(false)
    expect(parseResponse('serverchan', 200, 'not-json').ok).toBe(false)
  })
})

describe('buildMorningBriefing', () => {
  it('有日程有计划：日程逐条列出、计划按工作区分组抽样，标题带日期', () => {
    const r = buildMorningBriefing({
      dateLabel: '10月19日 周一',
      schedules: [
        { time: '09:00', title: '组会' },
        { time: '21:00', title: '健身' }
      ],
      plans: [
        { name: '工作区甲', pending: 2, samples: ['听力真题（25 min）', '背单词 50 个'] },
        { name: '工作区乙', pending: 5, samples: ['🔴 阅读精读'] }
      ]
    })
    expect(r.title).toContain('今日播报')
    expect(r.title).toContain('10月19日 周一')
    expect(r.text).toContain('📅 今日日程 2 项')
    expect(r.text).toContain('09:00 组会')
    expect(r.text).toContain('21:00 健身')
    expect(r.text).toContain('📝 今日计划 7 项待办')
    expect(r.text).toContain('· 工作区甲 2 项：听力真题（25 min）、背单词 50 个')
    // pending > samples 时补「等」表示还有更多
    expect(r.text).toContain('· 工作区乙 5 项：🔴 阅读精读 等')
  })

  it('无日程：给出自由支配文案；计划全空：给完成庆祝', () => {
    const r = buildMorningBriefing({ dateLabel: '10月20日 周二', schedules: [], plans: [] })
    expect(r.text).toContain('今天没有日程安排')
    expect(r.text).toContain('计划已全部完成')
    // 全空也没有抽样时的「等」
    expect(r.text).not.toContain('等')
  })

  it('工作区超过 4 个：截断并提示剩余数量', () => {
    const plans = [1, 2, 3, 4, 5, 6].map((i) => ({ name: `工作区${i}`, pending: 1, samples: ['任务'] }))
    const r = buildMorningBriefing({ dateLabel: 'x', schedules: [], plans })
    expect(r.text).toContain('另有 2 个工作区的计划')
    expect(r.text).not.toContain('工作区6')
  })
})

describe('buildWeeklyReport', () => {
  const days = [0, 1, 2, 3, 0, 2, 5].map((schedulesDone, i) => ({
    date: `2026-10-${9 + i}`,
    weekday: (i + 4) % 7,
    schedulesDone
  }))

  it('含本周完成数/连续打卡/完成明细/逐日分布/各工作区待办/下周预告', () => {
    const r = buildWeeklyReport({
      weekRange: '10.12–10.18',
      weekDone: 6,
      streak: 3,
      days,
      topDone: [
        { title: '健身', count: 3 },
        { title: '晨读', count: 2 }
      ],
      workspaces: [
        { name: '工作区乙', pending: 112, core: 30 },
        { name: '工作区甲', pending: 3 }
      ],
      upcoming: ['每天 07:30 晨读', '每周一 21:00 健身']
    })
    expect(r.title).toContain('本周报告')
    expect(r.title).toContain('10.12–10.18')
    expect(r.text).toContain('本周完成日程 6 项')
    expect(r.text).toContain('连续打卡 3 天')
    expect(r.text).toContain('健身 ×3 · 晨读 ×2')
    expect(r.text).toContain('周')
    expect(r.text).toContain('📚 计划待办 115 项')
    expect(r.text).toContain('· 工作区乙 剩 112 项（核心 30）')
    expect(r.text).toContain('· 工作区甲 剩 3 项')
    expect(r.text).toContain('· 每天 07:30 晨读')
    expect(r.text).toContain('· 每周一 21:00 健身')
  })

  it('零打卡给鼓励语；无明细不出现 ×0 行', () => {
    const r = buildWeeklyReport({
      weekRange: '10.12–10.18',
      weekDone: 0,
      streak: 0,
      days,
      topDone: [],
      workspaces: [{ name: '工作区乙', pending: 5 }],
      upcoming: []
    })
    expect(r.text).toContain('从今天起')
    expect(r.text).not.toContain('连续打卡')
    expect(r.text).not.toContain('×')
    expect(r.text).toContain('📚 计划待办 5 项')
    expect(r.text).not.toContain('接下来一周')
  })

  it('计划全部完成：给庆祝文案', () => {
    const r = buildWeeklyReport({
      weekRange: '10.12–10.18',
      weekDone: 3,
      streak: 2,
      days,
      topDone: [{ title: '健身', count: 3 }],
      workspaces: [],
      upcoming: []
    })
    expect(r.text).toContain('📚 计划全部完成')
  })
})
