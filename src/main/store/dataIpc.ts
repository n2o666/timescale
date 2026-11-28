/**
 * 数据导出/导入 + 应用版本 IPC（照 plans/ipc.ts 的注册模式，由 src/main/index.ts 调用）。
 * - DataExport：选目录 → 把 settings.json / schedules.json（存在才拷）复制过去 → 返回目录；取消 null
 * - DataImport：选目录 → 读两个 json 并校验 → 覆盖 userData 文件 → true；无效 false；取消 null。
 *   导入后内存缓存不动，重启生效（渲染层负责提示重启）。
 * - AppGetVersion：package.json version（app.getVersion()）
 */
import { app, dialog, ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import { copyFileSync, existsSync, readFileSync } from 'fs'
import { join } from 'path'

const DATA_FILES = ['settings.json', 'schedules.json']

async function pickDirectory(create: boolean): Promise<string | null> {
  const r = await dialog.showOpenDialog({
    title: create ? '选择导出目录' : '选择导入目录（需含 settings.json 与 schedules.json）',
    properties: create ? ['openDirectory', 'createDirectory'] : ['openDirectory']
  })
  if (r.canceled || r.filePaths.length === 0) return null
  return r.filePaths[0]
}

export function registerDataIpc(): void {
  ipcMain.handle(IPC.DataExport, async () => {
    const dir = await pickDirectory(true)
    if (!dir) return null
    try {
      for (const name of DATA_FILES) {
        const src = join(app.getPath('userData'), name)
        if (existsSync(src)) copyFileSync(src, join(dir, name))
      }
      return dir
    } catch {
      return null
    }
  })

  ipcMain.handle(IPC.DataImport, async () => {
    const dir = await pickDirectory(false)
    if (!dir) return null
    try {
      const settings = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8')) as unknown
      const schedules = JSON.parse(readFileSync(join(dir, 'schedules.json'), 'utf-8')) as unknown
      // 最小结构校验：settings 是对象；schedules 是 { items: [...] } 形状
      if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return false
      if (typeof schedules !== 'object' || schedules === null) return false
      if (!Array.isArray((schedules as { items?: unknown }).items)) return false
      for (const name of DATA_FILES) {
        copyFileSync(join(dir, name), join(app.getPath('userData'), name))
      }
      return true
    } catch {
      return false // 文件缺失 / JSON 解析失败 / 校验不过
    }
  })

  ipcMain.handle(IPC.AppGetVersion, () => app.getVersion())
}
