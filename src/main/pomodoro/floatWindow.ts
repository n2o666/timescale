import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { IPC } from '../../shared/ipc'
import { sendPanel } from '../bus'
import { getPanelWindow, openPanel } from '../ipc'
import { getPomodoroState, onPomodoroStateChanged } from './index'

const WIDTH = 228
const HEIGHT = 258
const WM_ACTIVATEAPP = 0x001c

export function registerPomodoroFloat(): void {
  let floating: BrowserWindow | undefined
  let loading: Promise<void> | undefined
  let inBackground = false
  let nativeDeactivated = false
  let pinned = false
  let dismissed = false
  let timeout: ReturnType<typeof setTimeout> | undefined

  function raise(): void {
    if (!floating || floating.isDestroyed() || !floating.isVisible()) return
    // 与桌宠使用同一置顶层级；切换应用后抬升窗口但不抢输入焦点。
    floating.setAlwaysOnTop(true, 'screen-saver')
    floating.moveTop()
  }

  async function show(): Promise<void> {
    if (!floating) {
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      const win = new BrowserWindow({
        width: WIDTH, height: HEIGHT, x: area.x + area.width - WIDTH - 20, y: area.y + 20,
        frame: false, show: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
        alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#141310',
        webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, backgroundThrottling: false }
      })
      floating = win
      win.setAlwaysOnTop(true, 'screen-saver')
      win.on('blur', raise)
      win.on('closed', () => { floating = undefined; loading = undefined })
      const base = process.env.ELECTRON_RENDERER_URL
      loading = base
        ? win.loadURL(`${base}/panel/index.html#pomodoro-float`)
        : win.loadFile(join(__dirname, '../renderer/panel/index.html'), { hash: 'pomodoro-float' })
    }
    const win = floating
    try { await loading }
    catch (error) {
      if (!win.isDestroyed()) win.destroy()
      throw error
    }
    if (win.isDestroyed() || dismissed || (!inBackground && !pinned) || getPomodoroState().phase === 'idle') return
    if (!win.isVisible()) {
      win.webContents.send(IPC.PanelBus, { type: 'settingsChanged' })
      win.showInactive()
    }
    raise()
  }

  function foreground(): void {
    clearTimeout(timeout)
    inBackground = false
    dismissed = false
    if (!pinned) floating?.hide()
  }

  function checkBackground(blurred?: BrowserWindow): void {
    clearTimeout(timeout)
    // Give an in-app focus transfer time to complete. Windows can report the
    // previously active Electron window even after another application activates.
    timeout = setTimeout(() => {
      const focused = BrowserWindow.getFocusedWindow()
      if (!nativeDeactivated && focused && focused !== floating && focused !== blurred && focused.isVisible() && !focused.isMinimized()) return
      if (getPomodoroState().phase === 'idle') return
      if (!inBackground) sendPanel({ type: 'pomodoroBackground' })
      inBackground = true
      if (!dismissed) void show().catch(error => console.warn('Unable to show floating timer:', error))
    }, 150)
  }
  app.on('browser-window-focus', (_event, win) => {
    if (win === floating || win.isMinimized() || nativeDeactivated) return
    foreground()
  })
  app.on('browser-window-blur', (_event, win) => checkBackground(win))
  app.on('browser-window-created', (_event, win) => {
    if (process.platform === 'win32') {
      win.hookWindowMessage(WM_ACTIVATEAPP, active => {
        nativeDeactivated = active.readUInt32LE(0) === 0
        if (nativeDeactivated) checkBackground()
      })
    }
    const panelHidden = (): void => { if (win === getPanelWindow()) checkBackground(win) }
    const panelShown = (): void => { if (win === getPanelWindow() && win.isFocused()) foreground() }
    win.on('minimize', panelHidden)
    win.on('hide', panelHidden)
    win.on('restore', panelShown)
    win.on('show', panelShown)
  })
  onPomodoroStateChanged(state => {
    if (floating && !floating.webContents.isLoadingMainFrame()) floating.webContents.send(IPC.PanelBus, { type: 'pomodoro', state })
    if (state.phase === 'idle') { pinned = false; foreground() }
  })
  ipcMain.handle(IPC.PomodoroShowFloat, async ({ sender }) => {
    if (sender !== getPanelWindow()?.webContents || getPomodoroState().phase === 'idle') return
    pinned = true
    dismissed = false
    try {
      await show()
      sendPanel({ type: 'pomodoroBackground' })
    } catch (error) {
      pinned = false
      throw error
    }
  })
  ipcMain.handle(IPC.PomodoroHideFloat, ({ sender }) => {
    if (sender !== floating?.webContents) return
    pinned = false
    dismissed = true
    floating.hide()
  })
  ipcMain.handle(IPC.PomodoroShowPanel, async ({ sender }) => {
    if (sender !== floating?.webContents) return
    if (await openPanel()) {
      pinned = false
      foreground()
      sendPanel({ type: 'pomodoroShowPanel' })
    }
  })
  app.once('before-quit', () => clearTimeout(timeout))
}
