/** 独立 Electron 渲染回归：不启动应用、不操作真实鼠标、不读取用户设置。
 * 先 npm run build，再 node_modules/.bin/electron tools/hold_regression.cjs
 */
const { join } = require('node:path')

if (process.type === 'renderer') {
  const { contextBridge } = require('electron')
  const calls = []
  contextBridge.exposeInMainWorld('api', {
    settings: { get: async () => ({ pet: { scale: 1, skinId: 'timescale' }, reminder: { snoozeMinutes: 10 } }) },
    onBus: () => {},
    setClickable: () => {},
    press: () => calls.push('press'),
    dragStart: () => calls.push('start'),
    dragEnd: () => calls.push('end'),
    openPanel: () => calls.push('panel')
  })
  contextBridge.exposeInMainWorld('holdTest', { calls: () => [...calls] })
} else {
  const { app, BrowserWindow, protocol, net } = require('electron')
  const { pathToFileURL } = require('node:url')
  const assert = require('node:assert/strict')
  const root = join(__dirname, '..')
  app.setPath('userData', join(root, 'private', 'assets', '_raw', 'hold-test-profile'))
  app.disableHardwareAcceleration()
  protocol.registerSchemesAsPrivileged([
    { scheme: 'skin', privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  app.whenReady().then(async () => {
    protocol.handle('skin', (request) => {
      const url = new URL(request.url)
      return net.fetch(pathToFileURL(join(root, 'private', 'resources', 'skins', url.host, url.pathname)).href)
    })
    const win = new BrowserWindow({
      show: false, width: 360, height: 500,
      webPreferences: { preload: __filename, sandbox: false, backgroundThrottling: false, offscreen: true }
    })
    const evaluate = (source) => win.webContents.executeJavaScript(source)
    try {
      await win.loadFile(join(root, 'out', 'renderer', 'pet', 'index.html'))
      await pause(500)
      assert(await evaluate(`document.querySelector('#pet-img').naturalHeight > 0`), '皮肤加载成功')
      await evaluate(`{
        const r = document.querySelector('#pet-img').getBoundingClientRect();
        window.point = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, button: 0 };
        window.dispatchEvent(new MouseEvent('mousemove', window.point));
      }`)
      await pause(250)
      const before = await evaluate(`document.querySelector('#pet-img').getBoundingClientRect().y`)
      await evaluate(`document.querySelector('#pet-img').dispatchEvent(new MouseEvent('mousedown', window.point))`)
      await pause(40)
      const held = await evaluate(`document.querySelector('#pet-img').getBoundingClientRect().y`)
      assert(Math.abs(held - before) < 1, `按下无回缩: ${before} -> ${held}`)
      const samples = []
      await pause(320)
      for (let i = 0; i < 12; i++) {
        // 重复 down、mousemove 不得重置长按或触发摸头。
        await evaluate(`document.querySelector('#pet-img').dispatchEvent(new MouseEvent('mousedown', window.point)); window.dispatchEvent(new MouseEvent('mousemove', window.point))`)
        samples.push(await evaluate(`(() => {
          const r = document.querySelector('#pet-img').getBoundingClientRect();
          const s = document.querySelector('.sprite');
          return { x: r.x, y: r.y, drag: !!document.querySelector('.pose-drag'), animation: getComputedStyle(s).animationName, time: s.getAnimations()[0]?.currentTime };
        })()`))
        await pause(80)
      }
      assert(samples.every((s) => s.drag), `长按持续保持拖动态: ${JSON.stringify({ samples, calls: await evaluate('window.holdTest.calls()') })}`)
      assert(samples.every((s) => Math.abs(s.y - held) < 0.1), '摇晃期间纵向位置固定')
      assert(Math.max(...samples.map((s) => s.x)) - Math.min(...samples.map((s) => s.x)) > 5, `左右摇晃生效: ${JSON.stringify(samples)}`)
      assert.deepEqual(await evaluate('window.holdTest.calls()'), ['press', 'start'], '重复按下不会重新开始拖拽')
      await evaluate(`window.dispatchEvent(new MouseEvent('mouseup', window.point))`)
      assert.deepEqual(await evaluate('window.holdTest.calls()'), ['press', 'start', 'end'])
      assert(await evaluate(`!document.querySelector('.sprite.holding')`), '松手后退出长按')
      await evaluate(`document.querySelector('#pet-img').dispatchEvent(new MouseEvent('mousedown', window.point)); window.dispatchEvent(new MouseEvent('mouseup', window.point))`)
      await pause(40)
      assert(await evaluate(`!!document.querySelector('.pose-happy')`), '普通点击开心动画保留')
      console.log('PASS: hold stays at original height, sways horizontally, ignores repeated down, releases, and preserves click animation')
      console.log(JSON.stringify({ before, held, yRange: [Math.min(...samples.map((s) => s.y)), Math.max(...samples.map((s) => s.y))] }))
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  }).catch((error) => { console.error(error); app.exit(1) })
}
