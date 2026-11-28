/**
 * 托盘：显示/隐藏桌宠、打开主面板、暂停提醒 30 分钟（菜单显示剩余分钟）、
 * 开机自启（checkbox，与 settings.general.autostart 同步）、退出。
 * 另挂「系统通知兜底待发」角标：有 pending 兜底时标题显示 ⏰，清空后恢复 ''。
 * 状态轮询用 15s 定时器（兜底 pending 由 scheduler tick 维护，托盘只读，避免循环依赖）。
 */
import { Menu, Tray, app, nativeImage } from 'electron'
import { trayIconPath } from './paths'
import { openPanel, togglePetVisible } from './ipc'
import { hasPendingFallback, isPaused, pausedRemainingMinutes, setPausedUntil } from './scheduler'
import { loadSettings, saveSettings } from './store/settings'

const PAUSE_MINUTES = 30
const POLL_MS = 15_000

let tray: Tray | null = null
let pollTimer: NodeJS.Timeout | null = null
let lastTitle = ''
let lastPauseLabel = ''

function buildMenu(pauseLabel: string): Menu {
  return Menu.buildFromTemplate([
    { label: '显示 / 隐藏桌宠', click: () => togglePetVisible() },
    { label: '打开主面板', click: () => openPanel() },
    { type: 'separator' },
    {
      // 暂停期间再点一次 = 从现在重新计 30 分钟
      label: pauseLabel,
      click: () => {
        setPausedUntil(Date.now() + PAUSE_MINUTES * 60_000)
        refreshTrayState()
      }
    },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked })
        // 同步进设置文件，设置页与托盘两处开关保持一致
        const s = loadSettings()
        saveSettings({ ...s, general: { ...s.general, autostart: item.checked } })
      }
    },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ])
}

/** 兜底角标与暂停剩余分钟都可能随时变化：变了才重建菜单/改标题 */
function refreshTrayState(): void {
  if (!tray || tray.isDestroyed()) return
  const title = hasPendingFallback() ? ' ⏰' : ''
  if (title !== lastTitle) {
    tray.setTitle(title)
    lastTitle = title
  }
  const label = isPaused() ? `暂停提醒中 · 剩余 ${pausedRemainingMinutes()} 分钟` : `暂停提醒 ${PAUSE_MINUTES} 分钟`
  if (label !== lastPauseLabel) {
    tray.setContextMenu(buildMenu(label))
    lastPauseLabel = label
  }
}

export function createTray(): Tray | null {
  const icon = nativeImage.createFromPath(trayIconPath())
  if (icon.isEmpty()) return null
  tray = new Tray(icon.resize({ width: 24, height: 24 }))
  tray.setToolTip(`timescale v${app.getVersion()}`)
  tray.on('balloon-click', () => void openPanel())
  lastPauseLabel = ''
  lastTitle = ''
  refreshTrayState()
  if (!pollTimer) pollTimer = setInterval(refreshTrayState, POLL_MS)
  return tray
}

export function showTrayBalloon(title: string, content: string): boolean {
  if (process.platform !== 'win32' || !tray || tray.isDestroyed()) return false
  tray.displayBalloon({ title, content, iconType: 'info', respectQuietTime: true })
  return true
}

export function stopTrayPolling(): void {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
}
