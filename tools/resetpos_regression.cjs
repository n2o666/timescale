/** 回归：设置页「恢复到屏幕右下角」。真实 IPC/存储 + 真实面板按钮。
 *  覆盖：重置真正清除 x/y 并把桌宠挪到默认右下角且立绘可见；
 *  大小滑块不再误触挪窗；重复重置幂等。
 *  npm run build 后 node_modules/.bin/electron tools/resetpos_regression.cjs
 *  夹具只写 private/assets/_raw/resetpos-regression，不碰用户数据。
 */
const { app, BrowserWindow, protocol, ipcMain, net, screen } = require('electron')
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const root = join(__dirname, '..')
const testRoot = join(root, 'private', 'assets', '_raw', 'resetpos-regression')
const profile = join(testRoot, 'profile')
const PET_W = 360
const PET_H = 500
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.disableHardwareAcceleration()
app.setLoginItemSettings = () => {} // 测试不改系统开机启动项。
protocol.registerSchemesAsPrivileged([{ scheme: 'skin', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 模拟「桌宠已被拖到别处并记忆」：settings.json 带非默认 x/y
const SAVED_X = 500
const SAVED_Y = 260
fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({
  version: 1, pet: { scale: 1, x: SAVED_X, y: SAVED_Y, skinId: 'timescale' }, workspaces: [], theme: 'light',
  general: { autostart: false, hotkeys: { togglePet: '', quickAdd: '' } },
  reminder: { morningBriefing: { enabled: false, time: '08:30' }, advanceMinutes: [], snoozeMinutes: 10, wechat: { channel: 'off' } }
}))

buildSync({
  stdin: { contents: `
    export { registerIpc, setPetWindow, setPanelWindow } from './src/main/ipc';
    export { createPetWindow } from './src/main/windows/petWindow';
  `, resolveDir: root },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external',
  alias: { '@shared': join(root, 'src', 'shared') },
  outfile: join(testRoot, 'main.cjs')
})

app.whenReady().then(async () => {
  const log = (...a) => console.log('[resetpos]', ...a)
  const wa = screen.getPrimaryDisplay().workAreaSize
  const expected = { x: wa.width - PET_W - 48, y: wa.height - PET_H }
  log('primary workArea:', JSON.stringify(wa), 'expected default corner:', JSON.stringify(expected))
  const main = require(join(testRoot, 'main.cjs'))
  main.registerIpc()
  protocol.handle('skin', (request) => {
    const url = new URL(request.url)
    return net.fetch(pathToFileURL(join(root, 'private', 'resources', 'skins', url.host, url.pathname)).href)
  })
  ipcMain.handle('plans:get-today', () => ({ workspaces: [], updatedAt: 0 }))
  ipcMain.handle('stats:get-weekly', () => null)
  ipcMain.handle('pomodoro:get', () => ({ phase: 'idle', endsAt: null, cycles: 0, workMinutes: 25, breakMinutes: 5 }))
  ipcMain.handle('app:get-version', () => '0.13.0')

  const pet = main.createPetWindow()
  const panel = new BrowserWindow({
    show: false, width: 960, height: 760, frame: false,
    webPreferences: { preload: join(root, 'out', 'preload', 'index.js'), sandbox: false, offscreen: true, backgroundThrottling: false }
  })
  main.setPetWindow(pet)
  main.setPanelWindow(panel)
  const evaluate = (win, code) => win.webContents.executeJavaScript(code)
  const waitFor = async (win, code) => {
    for (let i = 0; i < 50; i++) {
      if (await evaluate(win, code)) return
      await pause(80)
    }
    throw new Error(`Timed out: ${code}`)
  }
  const settingsOnDisk = () => JSON.parse(fs.readFileSync(join(profile, 'settings.json'), 'utf-8'))
  const spriteOk = () => evaluate(pet, `(() => { const el = document.querySelector('#pet-img'); return !!el && el.naturalHeight > 0 })()`)

  try {
    await pet.loadFile(join(root, 'out', 'renderer', 'pet', 'index.html'))
    await panel.loadFile(join(root, 'out', 'renderer', 'panel', 'index.html'))
    log('step: pages loaded')
    await waitFor(pet, `document.querySelector('#pet-img')?.naturalHeight > 0`)
    await waitFor(panel, `!!document.querySelector('.sidebar .tab')`)
    log('step: renderers ready, tabs:', await evaluate(panel, `[...document.querySelectorAll('.sidebar .tab')].map(e => e.textContent.trim()).join('|')`))
    await evaluate(panel, `[...document.querySelectorAll('.sidebar .tab')].find(e => e.textContent.includes('设置')).click()`)
    await waitFor(panel, `!!document.querySelector('input[type=range]')`) // 设置页 v-if="s" 等设置加载后才渲染
    log('step: settings tab ready')

    // 起点：窗口按记忆位置 (500,260) 落位
    assert.equal(pet.getContentBounds().x, SAVED_X, '起点：窗口在记忆位置 x')
    assert.equal(pet.getContentBounds().y, SAVED_Y, '起点：窗口在记忆位置 y')
    assert(await spriteOk(), '起点：立绘已加载')

    // 1) 大小滑块（真实 UI input 事件）不得挪窗，也不得丢位置记忆
    await evaluate(panel, `(() => {
      const el = document.querySelector('input[type=range]');
      el.value = '1.4'; el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await pause(600)
    assert.equal(pet.getContentBounds().x, SAVED_X, '滑块不挪窗 x')
    assert.equal(pet.getContentBounds().y, SAVED_Y, '滑块不挪窗 y')
    assert.deepEqual(
      (({ scale, x, y }) => ({ scale, x, y }))(settingsOnDisk().pet),
      { scale: 1.4, x: SAVED_X, y: SAVED_Y },
      '滑块后位置记忆与缩放同步落盘'
    )

    // 2) 点「恢复到屏幕右下角」：x/y 真正清除（重启后不再回旧位），窗口落到默认右下角
    const resetBtn = `[...document.querySelectorAll('button')].find(e => e.textContent.includes('恢复到屏幕右下角'))`
    await waitFor(panel, `!!${resetBtn}`)
    await evaluate(panel, `${resetBtn}.click()`)
    await pause(600)
    const b = pet.getContentBounds()
    log('window bounds after reset:', JSON.stringify(b))
    assert.equal(settingsOnDisk().pet.x, undefined, '重置后 settings.json 无 x')
    assert.equal(settingsOnDisk().pet.y, undefined, '重置后 settings.json 无 y')
    assert.equal(settingsOnDisk().pet.scale, 1.4, '重置保留缩放')
    assert.equal(await evaluate(panel, `(async () => (await window.api.settings.get()).pet.x)()`), undefined, '面板读回的设置无 x')
    assert.ok(Math.abs(b.x - expected.x) <= 1 && Math.abs(b.y - expected.y) <= 1, `窗口落在默认右下角: ${JSON.stringify(b)} ~ ${JSON.stringify(expected)}`)
    // 无边框窗外框比内容大 2px（系统隐形边框），允许 1px 出界；立绘区完全在工作区内
    assert.ok(b.x >= -1 && b.y >= -1 && b.x + b.width <= wa.width + 1 && b.y + b.height <= wa.height + 1, `窗口在工作区内（立绘可见）: ${JSON.stringify(b)} wa=${JSON.stringify(wa)}`)
    assert(await spriteOk(), '重置后立绘仍然渲染')
    await pet.webContents.capturePage().then((img) => fs.writeFileSync(join(testRoot, 'pet-after-reset.png'), img.toPNG()))

    // 3) 重复重置幂等
    await evaluate(panel, `${resetBtn}.click()`)
    await pause(600)
    assert.equal(settingsOnDisk().pet.x, undefined, '重复重置后仍无 x')
    const b2 = pet.getContentBounds()
    assert.ok(Math.abs(b2.x - expected.x) <= 1 && Math.abs(b2.y - expected.y) <= 1, '重复重置位置不变')

    console.log('PASS: reset clears x/y, keeps scale, moves pet to visible default corner; scale slider keeps position; reset is idempotent')
    app.exit(0)
  } catch (error) {
    console.error('FAIL', error)
    app.exit(1)
  }
}).catch((error) => { console.error(error); app.exit(1) })
