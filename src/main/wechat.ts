/**
 * 微信推送外壳：https 发送 + 设置页测试通道（electron 依赖集中在此，纯函数在 wechatCore.ts）。
 * 失败只返回结果不打断调度：推送是尽力而为的副通道，本机冒泡/系统通知兜底才是主路径。
 */
import { request as httpsRequest } from 'https'
import { IPC } from '@shared/ipc'
import { ipcMain } from 'electron'
import { buildRequest, parseResponse, type WechatRequest, type WechatResult } from './wechatCore'
import { loadSettings } from './store/settings'

const TIMEOUT_MS = 10_000

function post(channel: Parameters<typeof buildRequest>[0], req: WechatRequest): Promise<WechatResult> {
  return new Promise((resolve) => {
    const u = new URL(req.url)
    const r = httpsRequest(
      {
        method: 'POST',
        hostname: u.hostname,
        path: u.pathname + u.search,
        headers: req.headers,
        timeout: TIMEOUT_MS
      },
      (res) => {
        let body = ''
        res.on('data', (c: Buffer) => (body += c.toString('utf-8')))
        res.on('end', () => resolve(parseResponse(channel, res.statusCode ?? 0, body)))
      }
    )
    r.on('timeout', () => {
      r.destroy(new Error('请求超时'))
    })
    r.on('error', (err) => resolve({ ok: false, error: err.message }))
    r.write(req.body)
    r.end()
  })
}

/** 发送一条推送；未配置/失败时返回结果，调度器里 fire-and-forget 只记日志 */
export async function sendWechat(title: string, text: string): Promise<WechatResult> {
  const cfg = loadSettings().reminder.wechat
  if (!cfg || cfg.channel === 'off') return { ok: false, error: '未启用微信推送' }
  const req = buildRequest(cfg.channel, cfg, title, text)
  if (!req) return { ok: false, error: '凭据未填完整' }
  return post(cfg.channel, req)
}

/** 测试消息（设置页按钮） */
export async function sendTestWechat(): Promise<WechatResult> {
  return sendWechat('timescale · 微信推送测试', '收到这条说明通道配置成功，日程提前提醒会推到这里。')
}

export function registerWechatIpc(): void {
  ipcMain.handle(IPC.WechatTestSend, () => sendTestWechat())
}
