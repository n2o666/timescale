import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hideWindow, isWindowRequestedVisible, prepareWindow, setWindowClickThrough, showWindow } from '../src/main/windows/presentation'

function fixture(clickThrough = false) {
  const events = new EventEmitter()
  let visible = false, destroyed = false, minimized = false
  const win = Object.assign(events, {
    isDestroyed: () => destroyed, isVisible: () => visible, isMinimized: () => minimized,
    getOpacity: () => 1,
    setOpacity: vi.fn(() => { throw new Error('Native opacity must never be changed') }),
    setIgnoreMouseEvents: vi.fn(), showInactive: vi.fn(() => { visible = true }),
    hide: vi.fn(() => { visible = false }), focus: vi.fn(), restore: vi.fn(() => { minimized = false }),
    webContents: Object.assign(new EventEmitter(), {
      capturePage: vi.fn(() => { throw new Error('Display must not depend on screenshots') }),
      executeJavaScript: vi.fn().mockResolvedValue(undefined)
    })
  })
  const browser = win as unknown as BrowserWindow
  prepareWindow(browser, clickThrough)
  return { win, browser, destroy: () => { destroyed = true; events.emit('closed') }, minimize: () => { minimized = true } }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('内容显隐：不操作原生透明度', () => {
  it('首帧后显示、恢复内容，桌宠不抢焦点', async () => {
    const { win, browser } = fixture(true)
    const shown = showWindow(browser, false)
    expect(win.showInactive).not.toHaveBeenCalled()
    win.emit('ready-to-show')
    expect(await shown).toBe(true)
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(expect.stringContaining("visibility = 'visible'"))
    expect(win.setOpacity).not.toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()
  })
  it('首次显示可被隐藏请求取消', async () => {
    const { win, browser } = fixture()
    const shown = showWindow(browser, true)
    hideWindow(browser)
    expect(await shown).toBe(false)
    win.emit('ready-to-show')
    await vi.waitFor(() => expect(win.hide).toHaveBeenCalled())
    expect(win.showInactive).not.toHaveBeenCalled()
  })
  it('隐藏先清空内容，等绘制完成再隐藏原生窗口', async () => {
    const { win, browser } = fixture()
    win.emit('ready-to-show'); await showWindow(browser, true)
    let painted!: () => void
    win.webContents.executeJavaScript.mockImplementation(() => new Promise(resolve => { painted = () => resolve(undefined) }))
    hideWindow(browser)
    expect(isWindowRequestedVisible(browser)).toBe(false)
    expect(win.webContents.executeJavaScript).toHaveBeenLastCalledWith(expect.stringContaining("visibility = 'hidden'"))
    expect(win.hide).not.toHaveBeenCalled()
    painted()
    await vi.waitFor(() => expect(win.hide).toHaveBeenCalledTimes(1))
    expect(win.setOpacity).not.toHaveBeenCalled()
  })
  it('隐藏尚未完成时重新显示，不会被过期 hide 藏起来', async () => {
    const { win, browser } = fixture()
    win.emit('ready-to-show'); await showWindow(browser, true)
    let hiddenPaint!: () => void
    win.webContents.executeJavaScript.mockImplementationOnce(() => new Promise(resolve => { hiddenPaint = () => resolve(undefined) }))
    hideWindow(browser)
    await showWindow(browser, true)
    hiddenPaint()
    await Promise.resolve(); await Promise.resolve()
    expect(win.hide).not.toHaveBeenCalled()
    expect(isWindowRequestedVisible(browser)).toBe(true)
  })
  it('重复显示只有最新请求成功', async () => {
    const { win, browser } = fixture()
    const a = showWindow(browser, true), b = showWindow(browser, true)
    win.emit('ready-to-show')
    expect(await a).toBe(false); expect(await b).toBe(true)
    expect(win.focus).toHaveBeenCalledTimes(1)
  })
  it('已显示面板只聚焦', async () => {
    const { win, browser } = fixture()
    win.emit('ready-to-show'); await showWindow(browser, true); await showWindow(browser, true)
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.webContents.executeJavaScript).toHaveBeenCalledTimes(1)
  })
  it('最小化恢复保持可见及焦点', async () => {
    const { win, browser, minimize } = fixture()
    win.emit('ready-to-show'); await showWindow(browser, true)
    minimize(); await showWindow(browser, true)
    expect(win.restore).toHaveBeenCalledTimes(1)
    expect(win.focus).toHaveBeenCalledTimes(2)
    expect(win.setOpacity).not.toHaveBeenCalled()
  })
  it('隐藏时只记录点击命中，恢复后应用', async () => {
    const { win, browser } = fixture(true)
    setWindowClickThrough(browser, false)
    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalledWith(false, undefined)
    win.emit('ready-to-show'); await showWindow(browser, false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, undefined)
  })
  it('关闭会取消待显示请求', async () => {
    const { win, browser, destroy } = fixture()
    const shown = showWindow(browser, true); destroy()
    expect(await shown).toBe(false); expect(win.focus).not.toHaveBeenCalled()
  })
  it('首帧和 RAF 永不返回时有界恢复，不依赖截图或原生透明度', async () => {
    vi.useFakeTimers()
    const { win, browser } = fixture()
    win.webContents.executeJavaScript.mockImplementation(() => new Promise(() => {}))
    const shown = showWindow(browser, true)
    await vi.advanceTimersByTimeAsync(1601)
    expect(await shown).toBe(true)
    expect(win.isVisible()).toBe(true)
    expect(win.setOpacity).not.toHaveBeenCalled(); expect(win.webContents.capturePage).not.toHaveBeenCalled()
  })
  it('加载完成可解除等待，重绘错误不锁住窗口', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { win, browser } = fixture()
    win.webContents.executeJavaScript.mockRejectedValue(new Error('renderer unavailable'))
    const shown = showWindow(browser, false)
    win.webContents.emit('did-finish-load')
    expect(await shown).toBe(true); expect(win.isVisible()).toBe(true)
  })
})
