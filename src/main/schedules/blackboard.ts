import { app, ipcMain, safeStorage } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '@shared/ipc'
import { getScheduleTags, HOMEWORK_TAG, validateScheduleTags } from '@shared/scheduleTags'
import type { BlackboardStatus } from '@shared/types'
import { sendPanel, sendPet } from '../bus'
import { loadSettings, saveSettings } from '../store/settings'
import { blackboardCalendarUrl, readBlackboardDeadlines } from './blackboardCalendar'
import { setBlackboardCourse, syncBlackboardSchedules } from './store'

const SYNC_INTERVAL = 30 * 60_000
const MAX_CALENDAR_BYTES = 4 * 1024 * 1024
const connectionFile = (): string => join(app.getPath('userData'), 'blackboard-subscription.bin')
let feedUrl: string | undefined
let active: Promise<void> | undefined
let result: Omit<BlackboardStatus, 'connected' | 'syncing'> = {}

function status(): BlackboardStatus {
  return { connected: !!feedUrl, syncing: !!active, ...result }
}

async function downloadCalendar(url: string): Promise<string> {
  try {
    const response = await fetch(url, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'text/calendar, */*;q=0.1' }
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new Error()
    }
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > MAX_CALENDAR_BYTES) throw new Error()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, size).toString('utf8')
  } catch {
    throw new Error('无法读取 Blackboard 订阅。请检查网络和外部日历链接。')
  }
}

function homeworkTagId(): string {
  const settings = loadSettings()
  const tags = getScheduleTags(settings.scheduleTags)
  const tag = tags.find((item) => item.id === HOMEWORK_TAG.id || /^作业\s*ddl$/i.test(item.name))
  if (tag) return tag.id
  const scheduleTags = validateScheduleTags([...tags, HOMEWORK_TAG])
  saveSettings({ ...settings, scheduleTags })
  sendPanel({ type: 'settingsChanged' })
  sendPet({ type: 'settingsChanged' })
  return HOMEWORK_TAG.id
}

async function sync(rawUrl?: unknown): Promise<BlackboardStatus> {
  if (rawUrl === undefined && active) {
    await active
    return status()
  }
  while (active) await active
  active = (async () => {
    const url = typeof rawUrl === 'string' ? blackboardCalendarUrl(rawUrl) : feedUrl
    if (!url) return
    const newConnection = url !== feedUrl
    if (newConnection && !safeStorage.isEncryptionAvailable()) throw new Error('系统凭据加密暂不可用，无法保存订阅。')
    const entries = readBlackboardDeadlines(await downloadCalendar(url))
    const today = new Date().toLocaleDateString('sv-SE')
    const imported = syncBlackboardSchedules(entries, homeworkTagId(), today)
    if (newConnection) {
      const target = connectionFile()
      const temporary = `${target}.tmp`
      try {
        mkdirSync(app.getPath('userData'), { recursive: true })
        writeFileSync(temporary, safeStorage.encryptString(url))
        renameSync(temporary, target)
      } catch {
        throw new Error('无法保存 Blackboard 订阅，请重试。')
      }
      feedUrl = url
    }
    result = { lastSyncAt: Date.now(), imported }
    sendPanel({ type: 'schedulesChanged' })
  })().catch((error: unknown) => {
    // 网络和链接错误在源头转换，文件系统错误不向面板回显本机路径。
    const message = error instanceof Error && !('code' in error) ? error.message : '无法写入本机日程，请重试。'
    result = { ...result, error: message }
  }).finally(() => {
    active = undefined
    sendPanel({ type: 'blackboardChanged' })
  })
  sendPanel({ type: 'blackboardChanged' })
  await active
  return status()
}

export function registerBlackboardIpc(): void {
  ipcMain.handle(IPC.BlackboardStatus, status)
  ipcMain.handle(IPC.BlackboardSync, (_event, url: unknown) => sync(url))
  ipcMain.handle(IPC.BlackboardSetCourse, (_event, id: unknown, course: unknown) => {
    if (typeof id !== 'string' || typeof course !== 'string' || course.length > 200) throw new Error('课程名称最多 200 个字符。')
    setBlackboardCourse(id, course.replace(/\s+/g, ' ').trim())
    sendPanel({ type: 'schedulesChanged' })
  })
  ipcMain.handle(IPC.BlackboardDisconnect, async () => {
    while (active) await active
    try {
      rmSync(connectionFile(), { force: true })
      feedUrl = undefined
      result = {}
    } catch {
      result = { ...result, error: '无法移除本机保存的订阅，请重试。' }
    }
    sendPanel({ type: 'blackboardChanged' })
    return status()
  })

  try {
    feedUrl = blackboardCalendarUrl(safeStorage.decryptString(readFileSync(connectionFile())))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result = { error: '无法读取保存的订阅，请重新粘贴外部日历链接。' }
  }
  const refresh = (): void => { if (feedUrl && !active) void sync() }
  refresh()
  const timer = setInterval(refresh, SYNC_INTERVAL)
  app.once('will-quit', () => clearInterval(timer))
}
