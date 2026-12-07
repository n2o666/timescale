import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  phase: 'work', panel: { webContents: {} }, changed: undefined as undefined | ((state: any) => void)
}))
let app: EventEmitter
let windows: TestWindow[]

class TestWindow extends EventEmitter {
  visible = false
  destroyed = false
  webContents = { send: vi.fn(), isLoadingMainFrame: () => false }
  setAlwaysOnTop = vi.fn()
  moveTop = vi.fn()
  focus = vi.fn()
  loadURL = vi.fn(async () => {})
  loadFile = vi.fn(async () => {})
  showInactive = vi.fn(() => { this.visible = true })
  hide = vi.fn(() => { this.visible = false })
  hookWindowMessage = vi.fn()
  isVisible = (): boolean => this.visible
  isDestroyed = (): boolean => this.destroyed
  isMinimized = (): boolean => false
  isFocused = (): boolean => false
  destroy = (): void => { this.destroyed = true; this.emit('closed') }
  constructor(_options?: unknown) { super(); windows.push(this); app.emit('browser-window-created', {}, this) }
  static getFocusedWindow(): null { return null }
}

vi.mock('electron', () => ({
  get app() { return app }, get BrowserWindow() { return TestWindow },
  ipcMain: { handle: (key: string, callback: (...args: any[]) => any) => mocks.handlers.set(key, callback) },
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) }
}))
vi.mock('../src/main/bus', () => ({ sendPanel: vi.fn() }))
vi.mock('../src/main/ipc', () => ({ getPanelWindow: () => mocks.panel, openPanel: vi.fn(async () => true) }))
vi.mock('../src/main/pomodoro/index', () => ({
  getPomodoroState: () => ({ phase: mocks.phase }),
  onPomodoroStateChanged: (callback: (state: any) => void) => { mocks.changed = callback }
}))

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  mocks.handlers.clear()
  mocks.phase = 'work'
  mocks.changed = undefined
  app = new EventEmitter()
  windows = []
  const { registerPomodoroFloat } = await import('../src/main/pomodoro/floatWindow')
  registerPomodoroFloat()
})
afterEach(() => { app.emit('before-quit'); vi.useRealTimers() })

const show = (): Promise<void> => mocks.handlers.get('pomodoro:show-float')!({ sender: mocks.panel.webContents })

it('显示和再次请求已显示的悬浮钟时恢复置顶，不激活或重复显示窗口', async () => {
  await show()
  const win = windows[0]
  expect(win.isVisible()).toBe(true)
  expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'screen-saver')
  expect(win.moveTop).toHaveBeenCalledTimes(1)
  win.setAlwaysOnTop.mockClear()
  await show()
  expect(windows).toHaveLength(1)
  expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
  expect(win.moveTop).toHaveBeenCalledTimes(2)
  expect(win.showInactive).toHaveBeenCalledTimes(1)
  expect(win.focus).not.toHaveBeenCalled()
})

it('失去焦点时抬升仍可见的悬浮钟；关闭或隐藏后不重新冒出', async () => {
  await show()
  const win = windows[0]
  win.moveTop.mockClear()
  win.emit('blur')
  expect(win.moveTop).toHaveBeenCalledTimes(1)
  expect(win.focus).not.toHaveBeenCalled()
  mocks.handlers.get('pomodoro:hide-float')!({ sender: win.webContents })
  win.emit('blur')
  expect(win.isVisible()).toBe(false)
  expect(win.moveTop).toHaveBeenCalledTimes(1)
  win.destroy()
  win.emit('blur')
  expect(win.moveTop).toHaveBeenCalledTimes(1)
})

it('切到后台时即使悬浮钟已显示仍恢复层级；结束计时后保持隐藏', async () => {
  await show()
  const win = windows[0]
  win.moveTop.mockClear()
  app.emit('browser-window-blur', {}, mocks.panel)
  await vi.advanceTimersByTimeAsync(150)
  expect(win.moveTop).toHaveBeenCalledTimes(1)
  mocks.phase = 'idle'
  mocks.changed!({ phase: 'idle' })
  win.emit('blur')
  expect(win.isVisible()).toBe(false)
  expect(win.moveTop).toHaveBeenCalledTimes(1)
  await show()
  expect(win.isVisible()).toBe(false)
})
