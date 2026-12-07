import { app, type BrowserWindow } from 'electron'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'

import { createTisWindow, origin, TIS } from './tisWindow'

export async function importTisDownload<T>(
  parent: BrowserWindow, maxBytes: number, read: (path: string, name: string) => Promise<T>
): Promise<T | null> {
  const { win, login, contents, dispose } = createTisWindow(parent, '南科大 TIS · 登录后前往课表并导出 XLSX')
  return new Promise((resolve, reject) => {
    let done = false
    let transferring = false
    let activeItem: Electron.DownloadItem | undefined
    let folder = ''
    let file = ''

    function finish(error?: Error, result: T | null = null): void {
      if (done) return
      done = true
      login.removeListener('will-download', download)
      parent.removeListener('closed', cancel)
      activeItem?.cancel()
      if (!transferring && folder) void rmdir(folder).catch(() => {})
      dispose()
      if (error) reject(error)
      else resolve(result)
    }
    const cancel = (): void => finish()
    function download(event: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents): void {
      const urls = item.getURLChain()
      if (!contents.has(source) || transferring || !urls.length || !urls.every(url => origin(url) === TIS)) {
        event.preventDefault()
        return
      }
      const name = item.getFilename()
      if (extname(name).toLowerCase() !== '.xlsx') { event.preventDefault(); return }
      if (item.getTotalBytes() > maxBytes) {
        event.preventDefault()
        finish(new Error('TIS 导出的 XLSX 超过 4 MB，请在课表页选择单个学期导出。'))
        return
      }
      // will-download 必须同步指定保存位置，避免弹出第二个保存对话框。
      transferring = true
      activeItem = item
      item.setSavePath(file)
      item.on('updated', () => { if (item.getReceivedBytes() > maxBytes) item.cancel() })
      item.once('done', (_event, status) => {
        activeItem = undefined
        void (async () => {
          try {
            if (done) return
            if (status !== 'completed') throw new Error('TIS 课表下载未完成，请重试。')
            const result = await read(file, name)
            finish(undefined, result)
          } catch (error) {
            finish(error instanceof Error ? error : new Error('无法导入 TIS 课表。'))
          } finally {
            await unlink(file).catch(() => {})
            await rmdir(folder).catch(() => {})
          }
        })()
      })
    }

    win.once('closed', cancel)
    parent.once('closed', cancel)
    // 每次登录会话都只驻留内存；下载到应用数据内独立目录并在解析后清理。
    void (async () => {
      folder = await mkdtemp(join(app.getPath('userData'), 'tis-import-'))
      if (done) { await rmdir(folder); return }
      file = join(folder, 'export.xlsx')
      login.on('will-download', download)
      await win.loadURL(TIS)
    })().catch(() => {
      finish(new Error('无法打开南科大 TIS，请检查网络后重试，或选择已导出的 XLSX。'))
    })
  })
}
