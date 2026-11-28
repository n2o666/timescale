import { app, dialog, globalShortcut, protocol } from 'electron'
import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { applyAutostart } from './autostart'
import { registerSkinProtocol } from './protocols/skin'
import { registerIpc, setPanelOpener, setSettingsAppliedHook } from './ipc'
import { applyHotkeys, registerHotkeyIpc, unregisterAllHotkeys } from './hotkeys'
import { loadSettings } from './store/settings'
import { registerScheduleIpc } from './schedules'
import { registerPlansIpc } from './plans/ipc'
import { registerSkinsIpc } from './skins/ipc'
import { registerStatsIpc } from './stats/ipc'
import { registerPomodoroIpc } from './pomodoro/ipc'
import { registerDataIpc } from './store/dataIpc'
import { registerWechatIpc } from './wechat'
import { backupOnBoot } from './store/backup'
import { createPetWindow } from './windows/petWindow'
import { createPanelWindow } from './windows/panelWindow'
import { createTray } from './tray'

// 改名后继续沿用旧数据目录；显式设置的隔离测试目录优先。
if (app.getPath('userData') === join(app.getPath('appData'), app.getName())) {
  app.setPath('userData', join(app.getPath('appData'), 'desktop-agent'))
}
app.setName('timescale')

// 崩溃日志最早挂上：任何主进程未捕获异常先落盘 userData/crash.log 再退出
process.on('uncaughtException', (err) => {
  try {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'crash.log'), `${new Date().toISOString()}\n${err.stack ?? String(err)}\n\n`)
  } catch {
    /* 日志失败也要继续退出流程 */
  }
  // 无人值守截图模式不弹系统对话框（会卡住自动化）
  if (!process.env.PANEL_CAPTURE && !process.env.PET_CAPTURE) {
    dialog.showErrorBox('timescale 遇到错误', '已记录日志，应用将退出')
  }
  app.exit(1)
})

// Windows 系统通知要带 AppUserModelID 才能归到应用名下（须在发第一条通知前设置）
app.setAppUserModelId('com.timescale.app')

// 必须在 app ready 之前注册：supportFetchAPI 让渲染层能 fetch('skin://...') 拿皮肤清单
protocol.registerSchemesAsPrivileged([
  { scheme: 'skin', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])
// 调试用：PET_CDP=端口 时开放远程调试协议（配合自动化测试驱动渲染层）
if (process.env.PET_CDP) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.PET_CDP)
}

/** 全局热键按 settings.general.hotkeys 注册（可在设置页自定义，'' = 禁用） */
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  // 透明窗口在部分显卡驱动上会出现 GPU 合成瓦片故障（桌面上显示为白色矩形块），
  // 桌宠窗口小、动效轻，直接走软件渲染最稳
  app.disableHardwareAcceleration()

  app.whenReady().then(() => {
    registerSkinProtocol()
    registerIpc()
    registerScheduleIpc()
    registerPlansIpc()
    registerSkinsIpc()
    registerStatsIpc()
    registerPomodoroIpc()
    registerDataIpc()
    registerWechatIpc()
    setPanelOpener(() => void createPanelWindow())
    createPetWindow()
    createTray()
    // 快捷键：设置变更经 SettingsSet 的 hook 自动重挂；状态查询走 HotkeysStatus
    registerHotkeyIpc()
    setSettingsAppliedHook(applyHotkeys)
    const settings = loadSettings()
    applyHotkeys(settings)
    if (app.isPackaged && process.platform === 'win32' && settings.general?.autostart) {
      try { applyAutostart(true, true) }
      catch (error) { console.warn('Unable to repair login item:', error) }
    }
    // 启动备份关键 json（异步，不挡首帧）
    setTimeout(backupOnBoot, 0)
    // 无人值守截图验证用：PANEL_CAPTURE 设置时 3 秒后自动弹一次面板
    if (process.env.PANEL_CAPTURE) {
      setTimeout(() => createPanelWindow(), 3000)
    }
  })

  app.on('will-quit', () => {
    unregisterAllHotkeys()
  })

  // 桌宠常驻托盘：窗口全关也不退出，只能从托盘菜单退出
  app.on('window-all-closed', () => {})
}
