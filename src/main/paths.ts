import { join, resolve } from 'path'
import { app } from 'electron'

/** dev 与打包后资源根路径在此统一解析，其他模块一律经本文件取路径 */
const isDev = !app.isPackaged

export function skinRoot(): string {
  return isDev ? resolve(__dirname, '../../private/resources/skins') : join(process.resourcesPath, 'skins')
}

/** 用户导入皮肤根目录（userData 下，可写）；与内置 skinRoot() 共同构成 skin:// 的查找范围 */
export function userSkinsRoot(): string {
  return join(app.getPath('userData'), 'skins')
}

export function trayIconPath(): string {
  return isDev ? resolve(__dirname, '../../private/resources/icon.png') : join(process.resourcesPath, 'icon.png')
}
