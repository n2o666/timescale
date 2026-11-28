/** 皮肤模块 IPC 注册：列表 / 导入（对话框+去背景）/ 删除 / 启用。由 src/main/index.ts 在 app ready 后调用 */
import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import { importSkin, listSkins, removeSkin, setActiveSkin } from './store'

export function registerSkinsIpc(): void {
  ipcMain.handle(IPC.SkinsList, () => listSkins())
  ipcMain.handle(IPC.SkinsImport, () => importSkin())
  ipcMain.handle(IPC.SkinsRemove, (_e, id: string) => removeSkin(id))
  ipcMain.handle(IPC.SkinsSetActive, (_e, id: string) => setActiveSkin(id))
}
