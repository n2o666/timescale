import type { BrowserWindow } from 'electron'

type Presentation = {
  ready: Promise<void>; visible: boolean; presented: boolean; revision: number
  clickThrough: boolean; cancel?: () => void
}
const windows = new WeakMap<BrowserWindow, Presentation>()

// 遮挡时 Chromium 可以暂停出帧，等待必须有上限。
const FIRST_LOAD_LIMIT = 1500
const REPAINT_LIMIT = 100

/** 创建后、loadURL/loadFile 前调用。通过渲染内容显隐清理旧表面；不改变原生窗口透明度。 */
export function prepareWindow(win: BrowserWindow, clickThrough = false): void {
  const painted = new Promise<void>(resolve => {
    const done = (): void => {
      clearTimeout(timer)
      win.removeListener('ready-to-show', done)
      win.removeListener('closed', done)
      win.webContents.removeListener('did-finish-load', done)
      resolve()
    }
    const timer = setTimeout(done, FIRST_LOAD_LIMIT)
    win.once('ready-to-show', done)
    win.once('closed', done)
    win.webContents.once('did-finish-load', done)
  })
  const state: Presentation = { ready: painted, visible: false, presented: false, revision: 0, clickThrough }
  windows.set(win, state)
  win.setIgnoreMouseEvents(true, { forward: true })
  win.once('closed', () => { state.visible = false; state.cancel?.() })
}

export function isWindowRequestedVisible(win: BrowserWindow): boolean {
  return windows.get(win)?.visible ?? win.isVisible()
}

export function hideWindow(win: BrowserWindow): void {
  const state = windows.get(win)
  if (state) { state.visible = false; state.presented = false; state.revision++; state.cancel?.() }
  if (win.isDestroyed()) return
  win.setIgnoreMouseEvents(true, { forward: true })
  const revision = state?.revision
  void paintContent(win, false).finally(() => {
    if (!win.isDestroyed() && (!state || (!state.visible && state.revision === revision))) win.hide()
  })
}

/** 隐藏/预热期间记录命中结果，但不让隐藏的窗口拦截鼠标。 */
export function setWindowClickThrough(win: BrowserWindow, enabled: boolean): void {
  const state = windows.get(win)
  if (state) state.clickThrough = enabled
  if (!win.isDestroyed() && (!state || state.presented)) win.setIgnoreMouseEvents(enabled, enabled ? { forward: true } : undefined)
}

export async function showWindow(win: BrowserWindow, focus: boolean): Promise<boolean> {
  const state = windows.get(win)
  state?.cancel?.()
  const revision = state ? ++state.revision : 0
  const aborted = new Promise<void>(resolve => { if (state) state.cancel = resolve })
  if (state) { state.visible = true; await Promise.race([state.ready, aborted]) }
  const cancelled = (): boolean => win.isDestroyed() || !!(state && (!state.visible || revision !== state.revision))
  if (cancelled()) return false
  if (win.isVisible() && !win.isMinimized() && (state?.presented ?? true)) {
    if (focus) win.focus()
    return true
  }
  win.setIgnoreMouseEvents(true, { forward: true })
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.showInactive()
  await Promise.race([paintContent(win, true), aborted])
  if (cancelled()) return false
  if (state) state.presented = true
  const clickThrough = state?.clickThrough ?? !focus
  win.setIgnoreMouseEvents(clickThrough, clickThrough ? { forward: true } : undefined)
  if (focus) win.focus()
  return true
}

/** 在仍可绘制时清空内容再 hide，避免 Windows 保留旧内容供下次 show 闪回。 */
async function paintContent(win: BrowserWindow, visible: boolean): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      win.webContents.executeJavaScript(`new Promise(resolve => { document.documentElement.style.visibility = '${visible ? 'visible' : 'hidden'}'; requestAnimationFrame(() => requestAnimationFrame(() => resolve())); })`),
      new Promise<void>(resolve => { timer = setTimeout(resolve, REPAINT_LIMIT) })
    ])
  } catch (error) {
    if (!win.isDestroyed()) console.warn('Unable to repaint window:', error)
  } finally { clearTimeout(timer) }
}
