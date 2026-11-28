/** npm run build 后用 electron tools/tags_regression.cjs 执行。
 * 真实 IPC/存储 + 离屏 UI；所有夹具和截图只写 private/assets/_raw/tags-regression。
 */
const { app, BrowserWindow, protocol, ipcMain, net } = require('electron')
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const root = join(__dirname, '..')
const testRoot = join(root, 'private', 'assets', '_raw', 'tags-regression')
const profile = join(testRoot, 'profile')
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.disableHardwareAcceleration()
app.setLoginItemSettings = () => {} // 测试不改系统开机启动项。
protocol.registerSchemesAsPrivileged([{ scheme: 'skin', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tomorrow = new Date()
tomorrow.setDate(tomorrow.getDate() + 1)
const pad = (v) => String(v).padStart(2, '0')
const day = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`
const makeSchedule = (id, title, time, tagId) => ({ id, title, time: `${day}T${time}`, tagId, repeat: { type: 'none' }, remindOffsets: [], doneOccurrences: [], createdAt: 1234 })
fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({
  version: 1, pet: { scale: 1 }, workspaces: [], theme: 'light',
  general: { autostart: false, hotkeys: { togglePet: '', quickAdd: '' } },
  reminder: { morningBriefing: { enabled: false, time: '08:30' }, advanceMinutes: [], snoozeMinutes: 10, wechat: { channel: 'off' } }
}))
fs.writeFileSync(join(profile, 'schedules.json'), JSON.stringify({ version: 1, items: [
  makeSchedule('legacy', '整理资料', '09:00'), makeSchedule('meeting', '项目同步会议', '14:00', 'meeting'), makeSchedule('exam', '专业课考试', '16:00', 'exam')
] }))

buildSync({
  stdin: { contents: `
    export { registerIpc, setPetWindow, setPanelWindow } from './src/main/ipc';
    export { registerScheduleIpc } from './src/main/schedules';
  `, resolveDir: root },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external',
  alias: { '@shared': join(root, 'src', 'shared') },
  outfile: join(testRoot, 'main.cjs')
})

app.whenReady().then(async () => {
  const main = require(join(testRoot, 'main.cjs'))
  main.registerIpc()
  main.registerScheduleIpc()
  protocol.handle('skin', (request) => {
    const url = new URL(request.url)
    return net.fetch(pathToFileURL(join(root, 'private', 'resources', 'skins', url.host, url.pathname)).href)
  })
  // 只注册本次 UI 用到的旁支读取接口，避免启动工作区监听、微信、通知与热键。
  ipcMain.handle('plans:get-today', () => ({ workspaces: [], updatedAt: 0 }))
  ipcMain.handle('stats:get-weekly', () => null)
  ipcMain.handle('pomodoro:get', () => ({ phase: 'idle', endsAt: null, cycles: 0, workMinutes: 25, breakMinutes: 5 }))
  ipcMain.handle('app:get-version', () => '0.13.0')
  const makeWindow = (width, height) => new BrowserWindow({ show: false, width, height, frame: false,
    webPreferences: { preload: join(root, 'out', 'preload', 'index.js'), sandbox: false, offscreen: true, backgroundThrottling: false }
  })
  const panel = makeWindow(960, 760)
  const pet = makeWindow(360, 500)
  main.setPanelWindow(panel)
  main.setPetWindow(pet)
  // evaluate 的脚本在页面里抛错时 Electron 只回笼统消息，包一层把真实错误文本带回来。
  // code 可能是表达式，也可能是 {...} 块语句（如宠物窗口的事件派发），分别按表达式/函数体包装
  const evaluate = (win, code) => {
    const guard = `throw new Error('PAGE-ERROR: ' + (e && e.message || String(e)) + ' | code: ' + ${JSON.stringify(code.slice(0, 90))})`
    const wrapped = code.trimStart().startsWith('{')
      ? `(async () => { try { await (async () => { ${code} })() } catch (e) { ${guard} } })()`
      : `(async () => { try { return await (${code}) } catch (e) { ${guard} } })()`
    return win.webContents.executeJavaScript(wrapped)
  }
  const waitFor = async (win, code) => {
    for (let i = 0; i < 50; i++) {
      if (await evaluate(win, code)) return
      await pause(80)
    }
    throw new Error(`Timed out: ${code}`)
  }
  const clickText = (win, selector, text) => evaluate(win, `(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)});
    if (!el) throw new Error('Missing button: ' + ${JSON.stringify(text)}); el.click();
  })()`)
  const fill = (win, selector, value, event = 'input') => evaluate(win, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Missing field: ' + ${JSON.stringify(selector)});
    el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
  })()`)
  const capture = async (win, name) => {
    await evaluate(win, `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
    await pause(80)
    const image = await win.webContents.capturePage()
    fs.writeFileSync(join(testRoot, name), image.toPNG())
  }
  try {
    await panel.loadFile(join(root, 'out', 'renderer', 'panel', 'index.html'))
    await pet.loadFile(join(root, 'out', 'renderer', 'pet', 'index.html'))
    await waitFor(panel, `!!document.querySelector('.sidebar .tab')`)
    await clickText(panel, '.sidebar .tab', '日程')
    await waitFor(panel, `document.querySelectorAll('.event-list .row').length === 3`)
    assert.equal(await evaluate(panel, `document.querySelectorAll('.tag-badge')[0].textContent`), '普通日程')
    await clickText(panel, '.filters .filter', '会议 1')
    assert.equal(await evaluate(panel, `document.querySelectorAll('.event-list .row').length`), 1)
    await clickText(panel, '.filters .filter', '全部 3')
    await capture(panel, 'schedules-light.png')

    await clickText(panel, '.page-header .btn', '管理属性')
    await fill(panel, '.tag-editor input:not([type=color])', '学习')
    await fill(panel, '.custom-color', '#E5F1E9')
    await clickText(panel, '.tag-editor .btn', '添加属性')
    await waitFor(panel, `document.querySelectorAll('.catalog-tag').length === 4`)
    const customId = await evaluate(panel, `(async () => (await window.api.settings.get()).scheduleTags.find(t => t.name === '学习').id)()`)
    assert(customId)

    await clickText(panel, '.page-header .btn', '＋ 新增日程')
    await clickText(panel, '.composer .text-btn', '手动填写')
    await fill(panel, '.form input:not([type])', '完成课后练习')
    await fill(panel, '.form input[type=datetime-local]', `${day}T18:00`)
    await clickText(panel, '.composer .tag-option', '学习')
    await clickText(panel, '.form button[type=submit]', '保存日程')
    await waitFor(panel, `document.querySelectorAll('.event-list .row').length === 4`)
    assert(await evaluate(panel, `(async () => (await window.api.schedules.list()).some(s => s.title === '完成课后练习' && s.tagId === ${JSON.stringify(customId)}))()`))

    await evaluate(panel, `document.querySelector('.row-title').click()`)
    await clickText(panel, '.composer .tag-option', '会议')
    await clickText(panel, '.form button[type=submit]', '保存日程')
    await waitFor(panel, `(async () => (await window.api.schedules.list()).find(s => s.id === 'legacy').tagId === 'meeting')()`)
    assert.equal(await evaluate(panel, `(async () => (await window.api.schedules.list()).find(s => s.id === 'legacy').createdAt)()`), 1234)

    await evaluate(panel, `document.querySelectorAll('.catalog-tag')[1].click()`)
    await fill(panel, '.tag-editor input:not([type=color])', '组会')
    await fill(panel, '.custom-color', '#EFE6F8')
    await clickText(panel, '.tag-editor .btn', '保存修改')
    await waitFor(panel, `[...document.querySelectorAll('.tag-badge')].filter(e => e.textContent === '组会').length === 2`)
    await capture(panel, 'tag-manager.png')
    const duplicateRejected = await evaluate(panel, `(async () => {
      const s = await window.api.settings.get(); const tags = s.scheduleTags.map(t => ({...t})); tags[1].name = tags[0].name;
      try { await window.api.settings.set({ scheduleTags: tags }); return false; } catch { return true; }
    })()`)
    assert(duplicateRejected, '主进程拒绝重复属性名称')

    // 桌宠单击 -> 记一条 -> 选择新属性 -> 保存 -> 面板自动刷新。
    await waitFor(pet, `document.querySelector('#pet-img')?.naturalHeight > 0`)
    await evaluate(pet, `{
      const el = document.querySelector('#pet-img'); const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: r.x+r.width/2, clientY: r.y+r.height/2 }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    }`)
    await waitFor(pet, `!!document.querySelector('.bubble.interactive')`)
    await evaluate(pet, `[...document.querySelectorAll('.bubble button')].find(e => e.textContent.includes('记一条')).click()`)
    await waitFor(pet, `document.querySelectorAll('.quick-add .tag-select option').length === 4`)
    assert(await evaluate(pet, `[...document.querySelectorAll('.quick-add option')].some(e => e.textContent === '组会')`))
    await fill(pet, '.qa-input', '明天晚上7点复习课程')
    await fill(pet, '.quick-add .tag-select', customId, 'change')
    await waitFor(pet, `!document.querySelector('.qa-btn.primary').disabled`)
    await capture(pet, 'pet-quick-add.png')
    await evaluate(pet, `document.querySelector('.qa-btn.primary').click()`)
    await waitFor(panel, `document.querySelectorAll('.event-list .row').length === 5`)
    assert(await evaluate(panel, `(async () => (await window.api.schedules.list()).some(s => s.title.includes('复习课程') && s.tagId === ${JSON.stringify(customId)}))()`))

    await fill(panel, '.quick-input', '明天晚上8点模拟考试')
    await fill(panel, '.quickbar .tag-select', 'exam', 'change')
    await evaluate(panel, `document.querySelector('.quick-save').click()`)
    await waitFor(panel, `!!document.querySelector('.hero')`)
    await clickText(panel, '.sidebar .tab', '日程')
    await waitFor(panel, `document.querySelectorAll('.event-list .row').length === 6`)
    assert(await evaluate(panel, `(async () => (await window.api.schedules.list()).some(s => s.title.includes('模拟考试') && s.tagId === 'exam'))()`))
    await evaluate(panel, `(async () => {
      const date = new Date(); const key = [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
      for (const [id, tagId, time] of [['today-meeting', 'meeting', '22:00'], ['today-exam', 'exam', '23:00']]) {
        await window.api.schedules.upsert({ id, title: '今日测试日程', time: key + 'T' + time, tagId, repeat: { type: 'none' }, remindOffsets: [], doneOccurrences: [], createdAt: Date.now() });
      }
    })()`)
    await clickText(panel, '.sidebar .tab', '今日')
    await waitFor(panel, `document.querySelectorAll('.tag-badge').length === 2`)
    assert(await evaluate(panel, `[...document.querySelectorAll('.tag-badge')].some(e => e.textContent === '组会') && [...document.querySelectorAll('.tag-badge')].some(e => e.textContent === '考试')`))
    await capture(panel, 'today-tags.png')
    await evaluate(panel, `(async () => { await window.api.schedules.remove('today-meeting'); await window.api.schedules.remove('today-exam') })()`)
    await clickText(panel, '.sidebar .tab', '日程')
    await waitFor(panel, `document.querySelectorAll('.event-list .row').length === 6`)
    await capture(panel, 'schedules-final.png')
    await evaluate(panel, `window.api.settings.set({ theme: 'dark' })`)
    await waitFor(panel, `!!document.querySelector('.window.dark')`)
    await capture(panel, 'schedules-dark.png')
    panel.setSize(720, 660)
    await pause(100)
    assert(await evaluate(panel, `document.querySelector('.content').scrollWidth <= document.querySelector('.content').clientWidth`), '窄窗口无水平溢出')
    await capture(panel, 'schedules-narrow.png')
    const saved = JSON.parse(fs.readFileSync(join(profile, 'schedules.json'), 'utf8'))
    assert.equal(saved.items.length, 6)
    assert.equal(JSON.parse(fs.readFileSync(join(profile, 'settings.json'), 'utf8')).scheduleTags.length, 4)
    console.log('PASS: legacy fallback, filtering, tag create/edit/validation, schedule create/edit, pet/panel quick add, cross-window sync, persistence, dark/narrow layouts')
    console.log(`Screenshots: ${testRoot}`)
    app.exit(0)
  } catch (error) {
    console.error(error)
    await capture(panel, 'failure-panel.png')
    await capture(pet, 'failure-pet.png')
    app.exit(1)
  }
}).catch((error) => { console.error(error); app.exit(1) })
