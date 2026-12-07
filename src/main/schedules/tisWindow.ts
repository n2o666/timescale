import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'

export const TIS = 'https://tis.sustech.edu.cn'
const CAS = 'https://cas.sustech.edu.cn'
export const origin = (url: string): string | undefined => URL.canParse(url) ? new URL(url).origin : undefined
const schoolPage = (url: string): boolean => [TIS, CAS].includes(origin(url) ?? '')

export function createTisWindow(parent: BrowserWindow, title: string, menu?: Electron.Menu) {
  const login = session.fromPartition(`tis-${randomUUID()}`)
  login.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  login.setPermissionCheckHandler(() => false)
  const webPreferences: Electron.WebPreferences = { session: login, sandbox: true, contextIsolation: true, nodeIntegration: false }
  const win = new BrowserWindow({ parent, width: 1060, height: 740, title, autoHideMenuBar: !menu, webPreferences })
  const windows = new Set<BrowserWindow>()
  const contents = new Set<Electron.WebContents>()

  function restrict(window: BrowserWindow): void {
    const page = window.webContents
    windows.add(window)
    contents.add(page)
    if (menu) window.setMenu(menu)
    window.on('page-title-updated', event => event.preventDefault())
    window.on('closed', () => { windows.delete(window); contents.delete(page) })
    page.on('will-navigate', (event, url) => { if (!schoolPage(url)) event.preventDefault() })
    page.on('will-redirect', (event, url, _sameDocument, mainFrame) => { if (mainFrame && !schoolPage(url)) event.preventDefault() })
    page.setWindowOpenHandler(({ url }) => schoolPage(url) || url === 'about:blank'
      ? { action: 'allow', overrideBrowserWindowOptions: { parent: win, title, autoHideMenuBar: !menu, webPreferences } }
      : { action: 'deny' })
    page.on('did-create-window', restrict)
  }

  restrict(win)
  return { win, login, contents, dispose: () => {
    for (const window of windows) if (!window.isDestroyed()) window.destroy()
    void login.clearStorageData().catch(() => {})
  } }
}
