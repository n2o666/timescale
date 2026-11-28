import { app } from 'electron'

export function applyAutostart(openAtLogin: boolean, repair = false): void {
  if (process.platform !== 'win32') {
    if (process.platform === 'darwin') app.setLoginItemSettings({ openAtLogin })
    return
  }
  // 便携启动器解包到临时目录，登录项应指向用户双击的 EXE。
  const path = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
  const args = app.isPackaged ? [] : [app.getAppPath()]
  const options = { path, args }
  // 正常启动时只修复旧路径，保留 Windows 对同一路径的启停状态。
  if (repair && app.getLoginItemSettings(options).openAtLogin) return
  app.setLoginItemSettings({ ...options, openAtLogin })
  if (app.getLoginItemSettings(options).openAtLogin !== openAtLogin) {
    throw new Error('无法更新 Windows 启动项，请重试。')
  }
}
