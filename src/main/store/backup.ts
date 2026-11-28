/**
 * 数据安全：userData 关键 json 的启动备份与坏文件恢复。
 * - backupOnBoot()：app ready 后异步调用，把 settings.json / schedules.json（存在才拷）
 *   复制到 userData/backups/<YYYY-MM-DD>/，backups 只保留最近 7 个日期子目录
 * - restoreLatest(name)：settings/schedules 的 load() catch 里自救——从最新日期备份
 *   恢复该文件，恢复成功由调用方重读一次；仍失败才走各自的降级
 */
import { app } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'

const KEEP_DIRS = 7
const BACKED_UP = ['settings.json', 'schedules.json']

const pad = (n: number): string => String(n).padStart(2, '0')

function backupsRoot(): string {
  return join(app.getPath('userData'), 'backups')
}

/** 已排序（旧→新）的备份日期子目录名 */
function sortedBackupDirs(): string[] {
  try {
    return readdirSync(backupsRoot())
      .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n))
      .sort()
  } catch {
    return []
  }
}

/** 启动备份：当天目录（已存在则覆盖同名文件），随后清掉超出保留数的老目录。任何失败静默（备份失败不影响启动） */
export function backupOnBoot(): void {
  try {
    const now = new Date()
    const dir = join(backupsRoot(), `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
    mkdirSync(dir, { recursive: true })
    for (const name of BACKED_UP) {
      const src = join(app.getPath('userData'), name)
      if (existsSync(src)) copyFileSync(src, join(dir, name))
    }
    const dirs = sortedBackupDirs()
    for (const d of dirs.slice(0, Math.max(0, dirs.length - KEEP_DIRS))) {
      rmSync(join(backupsRoot(), d), { recursive: true, force: true })
    }
  } catch {
    /* 备份失败不影响启动 */
  }
}

/** 从最新日期备份恢复 name 到 userData；找到并拷贝成功返回 true */
export function restoreLatest(name: string): boolean {
  try {
    const dirs = sortedBackupDirs()
    for (let i = dirs.length - 1; i >= 0; i--) {
      const src = join(backupsRoot(), dirs[i], name)
      if (existsSync(src)) {
        copyFileSync(src, join(app.getPath('userData'), name))
        return true
      }
    }
  } catch {
    /* 恢复失败走调用方降级 */
  }
  return false
}
