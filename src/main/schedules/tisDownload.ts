import { app, BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'

const TIS = 'https://tis.sustech.edu.cn'
const CAS = 'https://cas.sustech.edu.cn'
const origin = (url: string): string | undefined => URL.canParse(url) ? new URL(url).origin : undefined
const schoolPage = (url: string): boolean => [TIS, CAS].includes(origin(url) ?? '')

export async function importTisDownload<T>(
  parent: BrowserWindow, maxBytes: number, read: (path: string, name: string) => Promise<T>
): Promise<T | null> {
  const login = session.fromPartition(`tis-${randomUUID()}`)
  login.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  login.setPermissionCheckHandler(() => false)
  const webPreferences: Electron.WebPreferences = { session: login, sandbox: true, contextIsolation: true, nodeIntegration: false }
  const win = new BrowserWindow({
    parent, width: 1060, height: 740, autoHideMenuBar: true,
    title: '南科大 TIS · 登录后前往课表并导出 XLSX', webPreferences
  })
  return new Promise((resolve, reject) => {
    const contents = new Set<Electron.WebContents>()
    const popups = new Set<BrowserWindow>()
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
      for (const popup of popups) if (!popup.isDestroyed()) popup.destroy()
      if (!win.isDestroyed()) win.destroy()
      void login.clearStorageData().catch(() => {})
      if (error) reject(error)
      else resolve(result)
    }
    const cancel = (): void => finish()
    function restrict(window: BrowserWindow): void {
      const page = window.webContents
      contents.add(page)
      window.on('page-title-updated', event => event.preventDefault())
      window.on('closed', () => { contents.delete(page); popups.delete(window) })
      page.on('will-navigate', (event, url) => { if (!schoolPage(url)) event.preventDefault() })
      page.on('will-redirect', (event, url, _sameDocument, mainFrame) => { if (mainFrame && !schoolPage(url)) event.preventDefault() })
      page.setWindowOpenHandler(({ url }) => schoolPage(url) || url === 'about:blank'
        ? { action: 'allow', overrideBrowserWindowOptions: { parent: win, autoHideMenuBar: true, webPreferences } }
        : { action: 'deny' })
      page.on('did-create-window', popup => { popups.add(popup); restrict(popup) })
    }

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

    restrict(win)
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
