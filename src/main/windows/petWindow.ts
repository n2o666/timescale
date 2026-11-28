import { app, BrowserWindow, screen } from 'electron'
import { join } from 'path'
import { writeFile } from 'fs'
import { PET_H, PET_W } from '@shared/constants'
import { defaultPetPosition } from '@shared/petSettings'
import { loadSettings } from '../store/settings'
import { setPetWindow } from '../ipc'
import { prepareWindow, showWindow } from './presentation'

/** (x,y) 是否落在某个显示器的 bounds 内（拔掉副屏/改分辨率后记忆位置会飞出屏幕） */
function isOnAnyDisplay(x: number, y: number): boolean {
  return screen.getAllDisplays().some((d) => {
    const b = d.bounds
    return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height
  })
}

export function createPetWindow(): BrowserWindow {
  const s = loadSettings()
  const wa = screen.getPrimaryDisplay().workAreaSize
  // 记忆位置不在任何当前显示器内时重置主屏右下角默认位
  const savedOk = s.pet.x !== undefined && s.pet.y !== undefined && isOnAnyDisplay(s.pet.x, s.pet.y)
  const { x, y } = savedOk ? s.pet : defaultPetPosition(wa)

  const win = new BrowserWindow({
    title: 'timescale',
    width: PET_W,
    height: PET_H,
    x,
    y,
    frame: false,
    show: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    maximizable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 隐藏期间保持渲染，唤出前由 presentation 提交完整新帧。
      backgroundThrottling: false
    }
  })
  prepareWindow(win, true)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setIgnoreMouseEvents(true, { forward: true })
  setPetWindow(win)

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pet/index.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/pet/index.html'))
  }

  win.on('closed', () => setPetWindow(null))
  void showWindow(win, false)

  // 调试辅助：PET_CAPTURE=<png路径> 时截图；截图模式跑完必须退出整个应用，
  // 否则常驻设计会让 electron 进程变僵尸，占住单实例锁导致后续启动秒退
  if (process.env.PET_CAPTURE) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage()
        writeFile(process.env.PET_CAPTURE!, img.toPNG(), () => {
          win.close()
          // 同时设 PANEL_CAPTURE 时等面板截完（3s 后弹窗 + 1.5s 截图）再退
          setTimeout(() => app.quit(), process.env.PANEL_CAPTURE ? 6500 : 300)
        })
      }, 1800)
    })
  }
  return win
}
