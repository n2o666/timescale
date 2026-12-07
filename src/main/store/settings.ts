import { app } from 'electron'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { DEFAULT_WORKSPACES } from '@shared/constants'
import type { AppSettings } from '@shared/types'
import { getScheduleTags } from '@shared/scheduleTags'
import { getTimeBlockPresets } from '@shared/timeBlocks'
import { restoreLatest } from './backup'

const DEFAULT_DND = { enabled: false, from: '23:00', to: '07:00' }

const DEFAULT_HOTKEYS = { togglePet: 'Alt+Q', quickAdd: 'Alt+N' }

const DEFAULTS: AppSettings = {
  version: 1,
  scheduleTags: getScheduleTags(),
  timeBlockPresets: getTimeBlockPresets(),
  pet: { scale: 1, skinId: 'timescale' },
  reminder: {
    morningBriefing: { enabled: true, time: '08:30' },
    advanceMinutes: [15],
    /** 冒泡贪睡按钮的延后分钟数 */
    snoozeMinutes: 10,
    /** 勿扰时段（默认关闭；时段内不弹日程/计划冒泡） */
    dnd: { ...DEFAULT_DND },
    /** 冒泡被忽略 5 分钟后系统通知兜底；0 = 关闭 */
    notifyFallbackMinutes: 5,
    /** 微信推送：默认关闭，设置页选通道并填凭据后生效 */
    wechat: { channel: 'off' as const }
  },
  general: {
    autostart: false,
    /** 全局快捷键（Electron accelerator 串；'' = 禁用），设置页可自定义 */
    hotkeys: { ...DEFAULT_HOTKEYS }
  },
  workspaces: DEFAULT_WORKSPACES.map((w) => ({ ...w }))
}

let cache: AppSettings | null = null

function file(): string {
  return join(app.getPath('userData'), 'settings.json')
}

/** 文件内容 → 完整设置（缺省字段补默认值；workspaces 为空时回落默认工作区） */
function merge(raw: Partial<AppSettings>): AppSettings {
  return {
    ...DEFAULTS,
    ...raw,
    scheduleTags: getScheduleTags(raw.scheduleTags),
    timeBlockPresets: getTimeBlockPresets(raw.timeBlockPresets),
    pet: { ...DEFAULTS.pet, ...raw.pet },
    reminder: {
      ...DEFAULTS.reminder,
      ...raw.reminder,
      morningBriefing: { ...DEFAULTS.reminder.morningBriefing, ...raw.reminder?.morningBriefing },
      // dnd 深一层补齐，防止旧文件里只写了部分字段（如只有 enabled）时 from/to 缺失
      dnd: { ...DEFAULT_DND, ...raw.reminder?.dnd },
      // wechat 深合并：channel 必填由缺省兜底（spread 放后面保住必填类型），凭据按用户文件保留；weekly 逐层补齐
      wechat: {
        channel: 'off' as const,
        ...raw.reminder?.wechat,
        weekly: { enabled: true, time: '21:00', ...raw.reminder?.wechat?.weekly }
      }
    },
    // 旧版本可能已把空数组固化进配置文件：空则回落默认工作区
    workspaces: raw.workspaces?.length ? raw.workspaces : DEFAULTS.workspaces,
    // general/hotkeys 深合并：旧文件只有 {autostart} 时不能丢掉 hotkeys 缺省键
    general: {
      ...DEFAULTS.general,
      ...raw.general,
      hotkeys: { ...DEFAULT_HOTKEYS, ...raw.general?.hotkeys }
    }
  }
}

export function loadSettings(): AppSettings {
  if (cache) return cache
  try {
    cache = merge(JSON.parse(readFileSync(file(), 'utf-8')) as Partial<AppSettings>)
  } catch {
    // 坏文件/不存在：先尝试从最近备份恢复再重读一次；仍失败才走默认值
    if (restoreLatest('settings.json')) {
      try {
        cache = merge(JSON.parse(readFileSync(file(), 'utf-8')) as Partial<AppSettings>)
        console.warn('[settings] settings.json 无法解析，已从最近备份恢复')
        return cache
      } catch {
        /* 备份也坏：走默认值 */
      }
    }
    cache = structuredClone(DEFAULTS)
  }
  return cache
}

export function saveSettings(next: AppSettings): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(), JSON.stringify(next, null, 2), 'utf-8')
  cache = next
}
