/**
 * 全局快捷键：按 settings.general.hotkeys 动态注册，设置变更时重挂。
 * accelerator 串由渲染层录制生成（见 SettingsView），'' 表示禁用该键；
 * 注册失败（被其他程序占用/两键配置相同）时对应状态为 false，
 * 状态经 HotkeysStatus 通道供设置页查询与标红提示。
 */
import { globalShortcut, ipcMain } from 'electron'
import { IPC, type PanelBusMessage } from '@shared/ipc'
import type { AppSettings } from '@shared/types'
import { getPanelWindow, togglePanelVisible, togglePetVisible } from './ipc'
import { loadSettings } from './store/settings'

type HotkeyName = 'togglePet' | 'quickAdd'

/** 各键当前是否注册成功（false = 禁用或注册失败） */
const status: Record<HotkeyName, boolean> = { togglePet: false, quickAdd: false }

/** 已注册的 accelerator，重挂前先注销 */
let registered: string[] = []

function quickAddAction(): void {
  // 等面板真正准备好再聚焦，避免固定延迟在慢启动时丢事件。
  void togglePanelVisible().then(shown => {
    if (!shown) return
    const panel = getPanelWindow()
    if (panel && !panel.isDestroyed()) {
      panel.webContents.send(IPC.PanelBus, { type: 'quickAdd' } satisfies PanelBusMessage)
    }
  })
}

const ACTIONS: Record<HotkeyName, () => void> = {
  togglePet: () => togglePetVisible(),
  quickAdd: quickAddAction
}

function binding(s: AppSettings, name: HotkeyName): string {
  return s.general?.hotkeys?.[name] ?? (name === 'togglePet' ? 'Alt+Q' : 'Alt+N')
}

/** 按当前设置重挂全部全局快捷键（幂等，可在设置变更后反复调用） */
export function applyHotkeys(s: AppSettings): Record<HotkeyName, boolean> {
  for (const acc of registered) globalShortcut.unregister(acc)
  registered = []

  const seen = new Set<string>()
  for (const name of ['togglePet', 'quickAdd'] as HotkeyName[]) {
    const acc = binding(s, name).trim()
    // 空串 = 用户显式禁用；重复 accelerator 只让第一个生效
    if (!acc || seen.has(acc)) {
      status[name] = false
      continue
    }
    seen.add(acc)
    status[name] = globalShortcut.register(acc, ACTIONS[name])
    if (status[name]) registered.push(acc)
  }
  return { ...status }
}

/** 状态查询通道：invoke 时按最新设置重挂并返回（幂等，永远反映真实注册结果） */
export function registerHotkeyIpc(): void {
  ipcMain.handle(IPC.HotkeysStatus, () => applyHotkeys(loadSettings()))
}

export function unregisterAllHotkeys(): void {
  globalShortcut.unregisterAll()
}
