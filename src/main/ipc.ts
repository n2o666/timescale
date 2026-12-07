import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { appendFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { PET_H, PET_W } from '@shared/constants'
import { dragPosition, grabOffset } from '@shared/drag'
import { IPC, type PanelBusMessage, type PetBusMessage } from '@shared/ipc'
import { defaultPetPosition, mergePetSettings } from '@shared/petSettings'
import type { AppSettings } from '@shared/types'
import { validateScheduleTags } from '@shared/scheduleTags'
import { validateTimeBlockPresets } from '@shared/timeBlocks'
import { applyAutostart } from './autostart'
import { refreshPlans, restartPlansWatcher } from './plans'
import { loadSettings, saveSettings } from './store/settings'
import { hideWindow, isWindowRequestedVisible, setWindowClickThrough, showWindow } from './windows/presentation'

let dragLogTick = 0

let petWin: BrowserWindow | null = null
let panelWin: BrowserWindow | null = null
/** 由 src/main/index.ts 注入，避免与 panelWindow 相互 import */
let panelOpener: (() => void) | null = null

export const getPetWindow = (): BrowserWindow | null => petWin
export const getPanelWindow = (): BrowserWindow | null => panelWin
export const setPetWindow = (w: BrowserWindow | null): void => {
  petWin = w
}
export const setPanelWindow = (w: BrowserWindow | null): void => {
  panelWin = w
}
export const setPanelOpener = (fn: () => void): void => {
  panelOpener = fn
}
/** 设置保存后的回调（index.ts 注入 applyHotkeys，让全局快捷键即时重挂） */
let settingsAppliedHook: ((s: AppSettings) => void) | null = null
export const setSettingsAppliedHook = (fn: (s: AppSettings) => void): void => {
  settingsAppliedHook = fn
}
export const openPanel = async (): Promise<boolean> => {
  if (!panelWin || panelWin.isDestroyed()) panelOpener?.()
  if (panelWin && !panelWin.isDestroyed()) return showWindow(panelWin, true)
  return false
}
export async function openExams(): Promise<void> {
  if (await openPanel() && panelWin && !panelWin.isDestroyed()) panelWin.webContents.send(IPC.PanelBus, { type: 'showExams' } satisfies PanelBusMessage)
}
/** 主界面快捷键与桌宠相同：再次按下隐藏，最小化时恢复。 */
export const togglePanelVisible = async (): Promise<boolean> => {
  if (panelWin && !panelWin.isDestroyed() && isWindowRequestedVisible(panelWin) && !panelWin.isMinimized()) {
    hideWindow(panelWin)
    return false
  }
  return openPanel()
}
/** 桌宠显隐切换（托盘菜单与全局快捷键共用） */
export const togglePetVisible = (): void => {
  if (!petWin || petWin.isDestroyed()) return
  if (isWindowRequestedVisible(petWin)) {
    hideWindow(petWin)
  } else {
    void showWindow(petWin, false)
  }
}

export function registerIpc(): void {
  // 桌宠窗口平时整体点击穿透，渲染层在指针进入立绘矩形时请求解除
  ipcMain.on(IPC.PetSetClickable, (_e, clickable: boolean) => {
    if (!petWin || petWin.isDestroyed()) return
    setWindowClickThrough(petWin, !clickable)
  })

  // 拖动用「主进程定时器跟随光标」方案：指针移出窗口也不丢拖拽。
  // 按下时在主进程采样光标和窗口，以光标位移驱动窗口位移。
  // 不使用渲染层的投影点：投影/转发事件的 DPI 换算会改变原始抓取关系。
  // 黑匣子 drag.log：press 采样 + 每次拖动的请求/实际窗口位置（回读
  // getContentBounds 可分辨「主进程算错」还是「系统未按请求落位」）。
  let dragTimer: NodeJS.Timeout | null = null
  let pressOffset: { x: number; y: number } | null = null
  let pressCursor: { x: number; y: number } | null = null
  ipcMain.on(IPC.PetPress, (_e, x?: unknown, y?: unknown) => {
    if (!petWin || petWin.isDestroyed()) return
    const cx = typeof x === 'number' && Number.isFinite(x) ? x : PET_W / 2
    const cy = typeof y === 'number' && Number.isFinite(y) ? y : PET_H / 2
    if (dragTimer) return
    pressCursor = screen.getCursorScreenPoint()
    const [wx, wy] = petWin.getPosition()
    pressOffset = grabOffset(pressCursor, { x: wx, y: wy })
    try {
      appendFileSync(
        join(app.getPath('userData'), 'drag.log'),
        `press local=${cx.toFixed(1)},${cy.toFixed(1)} -> offset=${pressOffset.x},${pressOffset.y}\n`
      )
    } catch {
      /* 日志失败不影响功能 */
    }
  })
  ipcMain.on(IPC.PetDragStart, () => {
    if (!petWin || petWin.isDestroyed() || dragTimer || !pressOffset || !pressCursor) return
    const win = petWin
    const offset = pressOffset
    let lastCursor = pressCursor
    pressOffset = null
    pressCursor = null
    dragLogTick = 0
    /** 贴手一步：按当前光标立即落位。首跳若等 16ms 定时器，用户会看到
     *  桌宠从原位「跳」到手上（抓取偏移异常的年代这跳变高达上百像素）。 */
    const follow = (): void => {
      const p = screen.getCursorScreenPoint()
      // 静止长按只播放摇晃，不能因边界钳制或偏移重算移动窗口。
      if (p.x === lastCursor.x && p.y === lastCursor.y) return
      lastCursor = p
      const wa = screen.getDisplayNearestPoint(p).workArea
      // 钳制按立绘可视区：桌宠可达屏幕任意位置（含上半屏），窗口透明冒泡区允许探出屏外
      const { x: nx, y: ny } = dragPosition(p, offset, wa, loadSettings().pet.scale ?? 1)
      win.setPosition(Math.round(nx), Math.round(ny))
      if (dragLogTick % 20 === 0) {
        const b = win.getContentBounds()
        const logLine = `${Date.now()} cursor=${p.x},${p.y} offset=${offset.x},${offset.y} req=${Math.round(nx)},${Math.round(ny)} act=${b.x},${b.y} wa=${wa.x},${wa.y},${wa.width},${wa.height}\n`
        const logFile = join(app.getPath('userData'), 'drag.log')
        try {
          appendFileSync(logFile, logLine)
        } catch {
          writeFileSync(logFile, logLine)
        }
      }
      dragLogTick++
    }
    follow()
    clearInterval(dragTimer!)
    dragTimer = setInterval(follow, 16)
  })

  ipcMain.on(IPC.PetDragEnd, () => {
    clearInterval(dragTimer!)
    dragTimer = null
    pressOffset = null
    pressCursor = null
    if (!petWin || petWin.isDestroyed()) return
    const [x, y] = petWin.getPosition()
    const s = loadSettings()
    saveSettings({ ...s, pet: { ...s.pet, x, y } })
  })

  ipcMain.on(IPC.PetOpenPanel, (_e, destination?: unknown) => destination === 'exams' ? openExams() : openPanel())
  ipcMain.on(IPC.PanelClose, () => {
    if (panelWin && !panelWin.isDestroyed()) hideWindow(panelWin)
  })
  ipcMain.on(IPC.PanelMinimize, () => {
    if (panelWin && !panelWin.isDestroyed()) panelWin.minimize()
  })
  ipcMain.on(IPC.PanelMaximize, () => {
    if (!panelWin || panelWin.isDestroyed()) return
    panelWin.isMaximized() ? panelWin.unmaximize() : panelWin.maximize()
  })

  ipcMain.handle(IPC.SettingsGet, () => loadSettings())
  ipcMain.handle(IPC.SettingsSet, (_e, patch: Partial<AppSettings>) => {
    const cur = loadSettings()
    const next: AppSettings = {
      ...cur,
      ...patch,
      scheduleTags: patch.scheduleTags === undefined ? cur.scheduleTags : validateScheduleTags(patch.scheduleTags),
      timeBlockPresets: patch.timeBlockPresets === undefined ? cur.timeBlockPresets : validateTimeBlockPresets(patch.timeBlockPresets),
      pet: mergePetSettings(cur.pet, patch.pet),
      reminder: {
        ...cur.reminder,
        ...(patch.reminder ?? {}),
        morningBriefing: { ...cur.reminder.morningBriefing, ...(patch.reminder?.morningBriefing ?? {}) },
        // wechat 整体替换（设置页每次传完整对象，含清空凭据的场景）
        wechat: patch.reminder?.wechat ?? cur.reminder.wechat
      },
      // general/hotkeys 深合并：改 autostart 的 patch 不能丢掉 hotkeys，反之亦然
      general: {
        ...cur.general,
        ...(patch.general ?? {}),
        hotkeys: { ...cur.general?.hotkeys, ...(patch.general?.hotkeys ?? {}) }
      },
      workspaces: patch.workspaces ?? cur.workspaces
    }
    const autostart = patch.general?.autostart
    if (typeof autostart === 'boolean') applyAutostart(autostart)
    saveSettings(next)
    petWin?.webContents.send(IPC.PetBus, { type: 'settingsChanged' } satisfies PetBusMessage)
    // 面板主题热切换监听的是 PanelBus（与桌宠总线分开）
    if (panelWin && !panelWin.isDestroyed()) {
      panelWin.webContents.send(IPC.PanelBus, { type: 'settingsChanged' } satisfies PanelBusMessage)
    }
    // 全局快捷键等需要跟随设置即时生效的逻辑（hook 由 index.ts 注入 applyHotkeys）
    settingsAppliedHook?.(next)
    // 工作区列表变化：立即重扫快照 + 按新列表重挂监听（免重启生效）
    if (patch.workspaces) {
      void refreshPlans().catch(() => {})
      restartPlansWatcher()
    }
    // 「恢复右下角」由 pet.resetPosition 显式标记触发。不能用「x/y 缺失」判断：
    // undefined 键过不了 JSON 序列化，「缺失」既分不清删除还是保留（重置不落盘），
    // 还会让不带位置的其他 pet patch（如大小滑块）误触挪窗。
    if (patch.pet?.resetPosition && petWin && !petWin.isDestroyed()) {
      const { x, y } = defaultPetPosition(screen.getPrimaryDisplay().workAreaSize)
      petWin.setPosition(x, y)
      // 位置重置后强制整窗重绘；显隐由 presentation 在显示前准备帧。
      petWin.webContents.invalidate()
    }
    return next
  })
}
