/** 实际透明窗口/快捷键回归：合成 profile，验证旧表面在 show 时被遮住，不占用全局热键。 */
const { app, protocol, net, ipcMain, globalShortcut } = require('electron')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const root = join(__dirname, '..')
const testRoot = join(root, 'private/assets/_raw/window-show-regression')
fs.mkdirSync(testRoot, { recursive: true })
app.setPath('userData', testRoot)
app.disableHardwareAcceleration()
app.setLoginItemSettings = () => {}
protocol.registerSchemesAsPrivileged([{ scheme: 'skin', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
const settings = {
  version: 1, pet: { scale: 1, x: 40, y: 40 }, workspaces: [], theme: 'dark',
  general: { autostart: false, hotkeys: { togglePet: 'Alt+Q', quickAdd: 'Alt+N' } },
  reminder: { advanceMinutes: [], morningBriefing: { enabled: false, time: '08:30' }, wechat: { channel: 'off' } }
}
fs.writeFileSync(join(testRoot, 'settings.json'), JSON.stringify(settings))
fs.writeFileSync(join(testRoot, 'schedules.json'), JSON.stringify({ version: 1, items: [] }))
const actions = new Map()
globalShortcut.register = (key, action) => { actions.set(key, action); return true }
globalShortcut.unregister = key => actions.delete(key)
globalShortcut.unregisterAll = () => actions.clear()
buildSync({
  stdin: { contents: `
    export { registerIpc, getPanelWindow, setPanelOpener } from './src/main/ipc';
    export { createPetWindow } from './src/main/windows/petWindow';
    export { createPanelWindow } from './src/main/windows/panelWindow';
    export { applyHotkeys } from './src/main/hotkeys';
    export { registerScheduleIpc } from './src/main/schedules';
  `, resolveDir: root },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external',
  alias: { '@shared': join(root, 'src/shared') },
  define: { __dirname: JSON.stringify(join(root, 'out/main')) },
  outfile: join(testRoot, 'main.cjs')
})
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check) {
  const deadline = Date.now() + 15000
  while (!(await check())) { assert(Date.now() < deadline, 'Timed out'); await pause(20) }
}
const revealed = win => win && win.isVisible() && !win.isMinimized() && win.getOpacity() === 1
app.whenReady().then(async () => {
  protocol.handle('skin', request => {
    const url = new URL(request.url)
    return net.fetch(pathToFileURL(join(root, 'private/resources/skins', url.host, url.pathname)).href)
  })
  const main = require(join(testRoot, 'main.cjs'))
  main.registerIpc()
  main.registerScheduleIpc()
  ipcMain.handle('plans:get-today', () => ({ workspaces: [], updatedAt: 0 }))
  ipcMain.handle('stats:get-weekly', () => null)
  ipcMain.handle('pomodoro:get', () => ({ phase: 'idle', endsAt: null, cycles: 0, workMinutes: 25, breakMinutes: 5 }))
  ipcMain.handle('app:get-version', () => 'test')
  const counts = { maskedShows: 0, captures: 0, reveals: 0 }
  let holdNextFrame = false
  let releaseFrame
  function observe(win, name) {
    win.setOpacity = () => { throw new Error('Native opacity must not be changed') }
    win.on('show', () => { assert.equal(win.getOpacity(), 1); counts.maskedShows++ })
    win.webContents.capturePage = () => { throw new Error('Display must not depend on screenshots') }
    const evaluate = win.webContents.executeJavaScript.bind(win.webContents)
    win.webContents.executeJavaScript = async (code, ...args) => {
      const preparing = code.includes('requestAnimationFrame')
      if (preparing && holdNextFrame) { holdNextFrame = false; await new Promise(resolve => { releaseFrame = resolve }) }
      if (preparing && process.argv.includes('--stalled')) {
        const visibility = code.includes("visibility = 'visible'") ? 'visible' : 'hidden'
        await evaluate(`document.documentElement.style.visibility = '${visibility}'`)
        return new Promise(() => {})
      }
      const result = await evaluate(code, ...args)
      if (preparing && code.includes("visibility = 'visible'")) counts.reveals++
      return result
    }
  }
  const pet = main.createPetWindow()
  observe(pet, 'pet')
  let panel
  main.setPanelOpener(() => { panel = main.createPanelWindow(); observe(panel, 'panel') })
  main.applyHotkeys(settings)
  await waitFor(() => revealed(pet))
  assert(!pet.isFocused(), 'Pet does not steal focus')
  assert(await pet.webContents.executeJavaScript('document.querySelector("#pet-img").naturalHeight > 0'))
  for (let i = 0; i < 3; i++) {
    actions.get('Alt+Q')()
    await waitFor(() => !pet.isVisible()); assert.equal(pet.getOpacity(), 1)
    actions.get('Alt+Q')()
    await waitFor(() => revealed(pet))
    assert(!pet.isFocused())
  }
  actions.get('Alt+Q')()
  actions.get('Alt+Q')()
  actions.get('Alt+Q')()
  await pause(100)
  assert(!pet.isVisible() && pet.getOpacity() === 1, 'Rapid toggle cannot resurrect pet')

  actions.get('Alt+N')()
  actions.get('Alt+N')() // 两次按键：显示请求立即被隐藏请求取消。
  await pause(150)
  assert(panel && !panel.isVisible() && panel.getOpacity() === 1)
  actions.get('Alt+N')()
  await waitFor(() => revealed(panel))
  await waitFor(() => panel.webContents.executeJavaScript('document.activeElement === document.querySelector(".quick-input")'))
  assert(await panel.webContents.executeJavaScript('!!document.querySelector(".window.dark")'))
  const before = panel.getSize()
  panel.setSize(before[0] + 40, before[1] + 20)
  assert(Math.abs(panel.getSize()[0] - before[0] - 40) <= 2)
  assert(panel.isResizable())
  for (let i = 0; i < 3; i++) {
    actions.get('Alt+N')()
    await waitFor(() => !panel.isVisible()); assert.equal(panel.getOpacity(), 1, 'Same panel key hides')
    actions.get('Alt+N')()
    await waitFor(() => revealed(panel))
  }
  actions.get('Alt+N')() // hide
  holdNextFrame = true
  actions.get('Alt+N')() // native show at opacity=0; hold fresh frame
  await waitFor(() => !!releaseFrame)
  actions.get('Alt+N')() // cancel while original native window is warming
  await waitFor(() => !panel.isVisible()); assert.equal(panel.getOpacity(), 1)
  releaseFrame()
  await pause(100)
  await waitFor(() => !panel.isVisible()); assert.equal(panel.getOpacity(), 1)
  actions.get('Alt+N')()
  await waitFor(() => revealed(panel))
  panel.minimize()
  await waitFor(() => panel.isMinimized())
  actions.get('Alt+N')()
  await waitFor(() => revealed(panel) && panel.isFocused())
  console.log('PASS: bounded startup/repaint, renderer content visibility without native opacity, symmetric shortcuts, cancellation, focus and resize', counts)
  pet.destroy()
  panel.destroy()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
