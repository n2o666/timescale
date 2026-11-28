/**
 * 统计模块 IPC 注册：近 7 天完成统计（照 plans/ipc.ts 的注册模式）。
 * 由 src/main/index.ts 在 app ready 后调用。
 */
import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import { listSchedules } from '../schedules/store'
import { weeklyStats } from './index'

export function registerStatsIpc(): void {
  ipcMain.handle(IPC.StatsGetWeekly, () => weeklyStats(listSchedules(), new Date()))
}
