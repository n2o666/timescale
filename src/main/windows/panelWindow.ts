import { app, BrowserWindow } from 'electron'
import { appendFileSync } from 'fs'
import { join } from 'path'
import { setPanelWindow } from '../ipc'
import { prepareWindow, showWindow } from './presentation'

export function createPanelWindow(): BrowserWindow {
  const win = new BrowserWindow({
    title: 'timescale',
    width: 960,
    height: 660,
    frame: false,
    transparent: true,
    resizable: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  prepareWindow(win)
  // 渲染层 console 汇聚到 userData/renderer.log（诊断无终端场景的前端问题）
  win.webContents.on('console-message', (_e, _level, message) => {
    try {
      appendFileSync(join(app.getPath('userData'), 'renderer.log'), `${new Date().toISOString()} ${message}\n`)
    } catch {
      /* 日志失败不影响功能 */
    }
  })
  setPanelWindow(win)

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/panel/index.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/panel/index.html'))
  }
  win.on('closed', () => setPanelWindow(null))
  void showWindow(win, true)

  // 调试辅助：PANEL_CAPTURE=<png路径> 时自动开面板并截图（配合 src/main/index.ts 的定时创建）
  if (process.env.PANEL_CAPTURE) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage()
        const { writeFile } = await import('fs')
        writeFile(process.env.PANEL_CAPTURE!, img.toPNG(), () => {})
        win.close()
        // 单独跑面板截图时由这里负责退出；同时设 PET_CAPTURE 时由 petWindow 统一退
        if (!process.env.PET_CAPTURE) app.quit()
      }, 1500)
    })
  }
  return win
}
