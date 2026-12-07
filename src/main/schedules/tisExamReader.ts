import { BrowserWindow, dialog, Menu } from 'electron'
import { createTisWindow, TIS } from './tisWindow'
import { inspectTisExamTable, type TisTableRead } from './tisExamTable'

const READ_TIS_EXAM_TABLE = `(${inspectTisExamTable.toString()})(${JSON.stringify(TIS)})`

export function readTisExamTable(parent: BrowserWindow): Promise<unknown[] | null> {
  return new Promise((resolve, reject) => {
    const menu = Menu.buildFromTemplate([{ label: '读取当前页考试', accelerator: 'CommandOrControl+Enter', click: (_item, window) => {
      void readPage(window instanceof BrowserWindow ? window : win).catch(() => {
        finish(null, new Error('无法读取考试结果，请在 TIS 重新查询后重试。'))
      })
    } }])
    const { win, login, contents, dispose } = createTisWindow(parent, '南科大 TIS · 登录后打开个人考试查询', menu)
    let finished = false
    let reading = false
    const cancel = (): void => finish(null)
    function finish(rows: unknown[] | null, error?: Error): void {
      if (finished) return
      finished = true
      parent.removeListener('closed', cancel)
      dispose()
      if (error) reject(error)
      else resolve(rows)
    }
    async function readPage(window: BrowserWindow): Promise<void> {
      if (finished || reading || window.isDestroyed() || !contents.has(window.webContents)) return
      reading = true
      try {
        const frames = window.webContents.mainFrame.framesInSubtree.filter(frame => !frame.detached && frame.origin === TIS)
        let headerFound = false
        for (const frame of frames) {
          const table = await frame.executeJavaScript(READ_TIS_EXAM_TABLE).catch(() => null) as TisTableRead | null
          if (finished) return
          if (!table || frame.detached || frame.origin !== TIS) continue
          headerFound ||= table.headerFound === true
          if (Array.isArray(table.rows) && table.rows.length) {
            finish(table.rows)
            return
          }
        }
        if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info',
          message: headerFound ? '已找到考试表头，未读取到有效场次' : '未识别到个人考试查询表格',
          detail: headerFound ? '请确认查询结果仍在当前标签页，并且考试时间列显示有日期的场次。' : '请切换到「个人考试查询」标签，选好学期并点击查询，再点窗口顶部的「读取当前页考试」。' })
      } finally { reading = false }
    }
    login.on('will-download', event => event.preventDefault())
    win.once('closed', cancel)
    parent.once('closed', cancel)
    void win.loadURL(TIS).catch(() => finish(null, new Error('无法打开南科大 TIS，请检查网络后重试。')))
  })
}
