import { BrowserWindow, dialog, Menu } from 'electron'
import { createTisWindow, origin, TIS } from './tisWindow'

// 在 TIS frame 中只读取考试表头对应的五列。隐藏的行和姓名、学号等其他列不会传回主进程。
export const READ_TIS_EXAM_TABLE = String.raw`(() => {
  if (location.origin !== 'https://tis.sustech.edu.cn') return null;
  const labels = [['课程代码', '课程编号'], ['课程名称'], ['考试类型'], ['考试时间'], ['场地信息', '考试地点', '考场']];
  const clean = el => el?.innerText?.trim() ?? '';
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  let result = null;
  for (const table of document.querySelectorAll('table')) {
    const header = table.tHead?.rows[0] ?? table.rows[0];
    if (!header) continue;
    const columns = [...header.cells].map(cell => clean(cell).replace(/[\s▲▼↕]/g, ''));
    const indices = labels.map(names => columns.findIndex(text => names.includes(text)));
    if (indices.includes(-1)) continue;
    const container = table.closest('.fixed-table-header')?.parentElement;
    const bodyTable = container?.querySelector('.fixed-table-body table') ?? table;
    const rows = [...bodyTable.tBodies].flatMap(body => [...body.rows]);
    const values = rows.filter(row => row !== header && visible(row) && row.cells.length > Math.max(...indices));
    const matching = values.slice(0, 201).map(row => indices.map(index => clean(row.cells[index]).slice(0, 240)));
    if (!result || matching.length > result.length) result = matching;
  }
  return result;
})()`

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
        const frames = window.webContents.mainFrame.framesInSubtree.filter(frame => origin(frame.url) === TIS)
        for (const frame of frames) {
          const rows: unknown = await frame.executeJavaScript(READ_TIS_EXAM_TABLE).catch(() => null)
          if (finished) return
          if (Array.isArray(rows) && rows.length && !frame.detached && origin(frame.url) === TIS) {
            finish(rows)
            return
          }
        }
        if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info', message: '当前页面没有可读取的考试记录',
          detail: '请打开「个人考试查询」，选好学期并点击查询，再点窗口顶部的「读取当前页考试」。' })
      } finally { reading = false }
    }
    login.on('will-download', event => event.preventDefault())
    win.once('closed', cancel)
    parent.once('closed', cancel)
    void win.loadURL(TIS).catch(() => finish(null, new Error('无法打开南科大 TIS，请检查网络后重试。')))
  })
}
