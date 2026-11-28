/**
 * 微信推送纯函数核心：payload 组装与响应解析（无 electron 依赖，单测直跑）。
 * 三个通道（都免费）：
 *  - wxpusher   关注「WxPusher」服务号收推送；appToken + UID
 *  - serverchan Server酱（sct.ftqq.com 微信扫码拿 SendKey），经服务号送达
 *  - wecom      企业微信群机器人 Webhook（消息在企业微信 App 里）
 */
import type { AppSettings } from '@shared/types'

export type WechatChannel = NonNullable<AppSettings['reminder']['wechat']>['channel']
export type WechatCreds = NonNullable<AppSettings['reminder']['wechat']>

export interface WechatRequest {
  url: string
  body: string
  headers: Record<string, string>
}

export interface WechatResult {
  ok: boolean
  error?: string
}

/** 按通道构造推送请求；凭据缺失返回 null（调用方记日志） */
export function buildRequest(channel: WechatChannel, creds: WechatCreds, title: string, text: string): WechatRequest | null {
  const content = text ? `${title}\n${text}` : title
  switch (channel) {
    case 'wxpusher': {
      if (!creds.wxpusherToken || !creds.wxpusherUid) return null
      return {
        url: 'https://wxpusher.zjiecode.com/api/send/message',
        body: JSON.stringify({
          appToken: creds.wxpusherToken,
          content,
          summary: title.slice(0, 99),
          contentType: 1,
          uids: [creds.wxpusherUid]
        }),
        headers: { 'Content-Type': 'application/json' }
      }
    }
    case 'serverchan': {
      if (!creds.serverchanKey) return null
      const params = new URLSearchParams({ title, desp: text || title })
      return {
        url: `https://sctapi.ftqq.com/${encodeURIComponent(creds.serverchanKey)}.send`,
        body: params.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      }
    }
    case 'wecom': {
      if (!creds.wecomWebhook || !/^https:\/\/qyapi\.weixin\.qq\.com\//.test(creds.wecomWebhook)) return null
      return {
        url: creds.wecomWebhook,
        body: JSON.stringify({ msgtype: 'text', text: { content } }),
        headers: { 'Content-Type': 'application/json' }
      }
    }
    default:
      return null
  }
}

/** 各通道响应体里的成功判定（错误时尽量带出服务端 message） */
export function parseResponse(channel: WechatChannel, statusCode: number, body: string): WechatResult {
  if (statusCode < 200 || statusCode >= 300) {
    return { ok: false, error: `HTTP ${statusCode}` }
  }
  try {
    const d = JSON.parse(body) as Record<string, unknown>
    if (channel === 'wxpusher') {
      // code 1000 = 成功
      return d.code === 1000 ? { ok: true } : { ok: false, error: `code ${d.code} ${String(d.msg ?? '')}` }
    }
    if (channel === 'serverchan') {
      return d.code === 0 ? { ok: true } : { ok: false, error: `code ${d.code} ${String(d.message ?? '')}` }
    }
    if (channel === 'wecom') {
      return d.errcode === 0 ? { ok: true } : { ok: false, error: `errcode ${d.errcode} ${String(d.errmsg ?? '')}` }
    }
  } catch {
    return { ok: false, error: `响应不是 JSON：${body.slice(0, 80)}` }
  }
  return { ok: false, error: '未知通道' }
}

// ---------- 晨报文案 ----------

export interface MorningBriefingInput {
  /** 人读日期，如 '10月19日 周一' */
  dateLabel: string
  /** 今日未完成日程（已按时间升序） */
  schedules: { /** 'HH:mm' */ time: string; title: string }[]
  /** 今日计划按工作区分组（只含未完成项） */
  plans: {
    name: string
    pending: number
    /** 任务抽样文案（带时长/核心标记，最多 2 条） */
    samples: string[]
  }[]
}

/** 晨报文案：标题 + 正文（纯函数，单测覆盖）。日程逐条列出、计划按工作区分组抽样 */
export function buildMorningBriefing(input: MorningBriefingInput): { title: string; text: string } {
  const lines: string[] = []
  if (input.schedules.length > 0) {
    lines.push(`📅 今日日程 ${input.schedules.length} 项`)
    for (const s of input.schedules) lines.push(`${s.time} ${s.title}`)
  } else {
    lines.push('📅 今天没有日程安排，时间自由支配～')
  }
  lines.push('')
  const planTotal = input.plans.reduce((n, w) => n + w.pending, 0)
  if (planTotal > 0) {
    lines.push(`📝 今日计划 ${planTotal} 项待办`)
    for (const w of input.plans.slice(0, 4)) {
      const more = w.pending > w.samples.length ? ' 等' : ''
      lines.push(`· ${w.name} ${w.pending} 项：${w.samples.join('、')}${more}`)
    }
    if (input.plans.length > 4) lines.push(`· 另有 ${input.plans.length - 4} 个工作区的计划`)
  } else {
    lines.push('📝 计划已全部完成 🎉 今天轻轻松松')
  }
  return { title: `☀️ timescale · 今日播报（${input.dateLabel}）`, text: lines.join('\n') }
}

// ---------- 周报文案 ----------

export interface WeeklyReportInput {
  /** 本周范围标签，如 '10.12–10.18' */
  weekRange: string
  /** 本周（周一~今天）完成日程数 */
  weekDone: number
  /** 连续打卡天数 */
  streak: number
  /** 近 7 天逐日完成数（weeklyStats().days，旧→新） */
  days: { date: string; weekday: number; schedulesDone: number }[]
  /** 本周完成明细：按日程聚合（标题×次数），降序 */
  topDone: { title: string; count: number }[]
  /** 各工作区当前待办（只含 pending > 0，降序） */
  workspaces: { name: string; pending: number; /** 其中核心任务数 */ core?: number }[]
  /** 接下来一周的固定/一次性日程预告（现成文案） */
  upcoming: string[]
}

/** 周报文案：标题 + 正文（纯函数，单测覆盖）。完成数+明细、逐日分布、各工作区待办、下周预告 */
export function buildWeeklyReport(input: WeeklyReportInput): { title: string; text: string } {
  const wd = '一二三四五六日'
  const bars = input.days
    .map((d) => {
      const label = '周' + wd[d.weekday === 0 ? 6 : d.weekday - 1]
      return `${label}${d.schedulesDone > 0 ? d.schedulesDone : '·'}`
    })
    .join(' ')
  const lines: string[] = []
  const streakText = input.streak > 0 ? `连续打卡 ${input.streak} 天 🔥` : '本周还没开始打卡，从今天起～'
  lines.push(`✅ 本周完成日程 ${input.weekDone} 项 · ${streakText}`)
  if (input.topDone.length > 0) {
    lines.push(input.topDone.slice(0, 4).map((t) => `${t.title} ×${t.count}`).join(' · '))
  }
  lines.push(`📈 ${bars}`)
  const planPending = input.workspaces.reduce((n, w) => n + w.pending, 0)
  lines.push('')
  if (planPending > 0) {
    lines.push(`📚 计划待办 ${planPending} 项`)
    for (const w of input.workspaces.slice(0, 4)) {
      const core = w.core && w.core > 0 ? `（核心 ${w.core}）` : ''
      lines.push(`· ${w.name} 剩 ${w.pending} 项${core}`)
    }
    if (input.workspaces.length > 4) lines.push(`· 另有 ${input.workspaces.length - 4} 个工作区`)
  } else {
    lines.push('📚 计划全部完成 🎉')
  }
  if (input.upcoming.length > 0) {
    lines.push('')
    lines.push('🔜 接下来一周')
    for (const u of input.upcoming) lines.push(`· ${u}`)
  }
  return { title: `📊 timescale · 本周报告（${input.weekRange}）`, text: lines.join('\n') }
}
