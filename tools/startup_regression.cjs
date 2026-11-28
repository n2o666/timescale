// 启动真正的 out/main 入口，独立 profile，无真实工作区、推送和全局快捷键。
const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const root = join(__dirname, '..')
const profile = join(root, 'private/assets/_raw/startup-regression', process.argv.includes('--stalled') ? 'stalled' : 'normal')
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setLoginItemSettings = () => {}
fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({
  version: 1, pet: { scale: 1 }, workspaces: [], theme: 'dark',
  general: { autostart: false, hotkeys: process.argv.includes('--visual-check') ? { togglePet: 'Alt+Q', quickAdd: 'Alt+N' } : { togglePet: '', quickAdd: '' } },
  reminder: { morningBriefing: { enabled: false }, wechat: { channel: 'off' } }
}))
fs.writeFileSync(join(profile, 'schedules.json'), JSON.stringify({ version: 1, items: [] }))
const windows = []
app.on('browser-window-created', (_event, win) => {
  windows.push(win)
  if (process.argv.includes('--stalled')) {
    const evaluate = win.webContents.executeJavaScript.bind(win.webContents)
    win.webContents.executeJavaScript = (code, ...args) => code.includes('requestAnimationFrame') ? new Promise(() => {}) : evaluate(code, ...args)
  }
})
require(join(root, 'out/main/index.js'))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check) {
  const deadline = Date.now() + 7000
  while (!(await check())) { assert(Date.now() < deadline, 'Actual app startup stayed invisible'); await pause(20) }
}
app.whenReady().then(async () => {
  await waitFor(() => windows.length && windows[0].isVisible() && windows[0].getOpacity() === 1)
  assert(await windows[0].webContents.executeJavaScript('document.querySelector("#pet-img")?.naturalHeight > 0'))
  ipcMain.emit('pet:open-panel', {})
  await waitFor(() => windows.length === 2 && windows[1].isVisible() && windows[1].getOpacity() === 1)
  assert(await windows[1].webContents.executeJavaScript('!!document.querySelector(".window")'))
  assert.equal(BrowserWindow.getAllWindows().length, 2)
  console.log('PASS: actual main entry starts visible pet and panel', process.argv.includes('--stalled') ? '(RAF permanently stalled)' : '(normal)')
  if (process.argv.includes('--visual-check')) {
    windows[0].setTitle('Desktop Agent Acceptance Pet')
    windows[1].setTitle('Desktop Agent Acceptance Panel')
    console.log('VISUAL ACCEPTANCE READY')
    const stop = join(profile, 'stop-inspection')
    if (fs.existsSync(stop)) fs.unlinkSync(stop)
    const poll = setInterval(() => { if (fs.existsSync(stop)) { clearInterval(poll); app.exit(0) } }, 200)
    setTimeout(() => app.exit(0), 600000)
    return
  }
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
