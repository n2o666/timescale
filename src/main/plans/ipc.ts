/**
 * 计划模块 IPC 注册：今日任务 / 勾选回写 / 强制刷新 / 打开源文件。
 * 由 src/main/index.ts 在 app ready 后调用；顺带启动工作区文件监听。
 */
import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import type { PlanTask } from '@shared/types'
import { ensureFresh, openSource, refreshPlans, startPlansWatcher, togglePlanTask } from './index'
import { getPlanSnapshot } from './snapshot'
import { celebrate } from '../bus'
import { setSnapshotRefresher } from '../scheduler'

export function registerPlansIpc(): void {
  // 晨报/周报生成前兜底刷新快照用（注册期注入，避免 scheduler ↔ plans 循环 import）
  setSnapshotRefresher(() => ensureFresh())
  ipcMain.handle(IPC.PlansGetToday, async () => {
    await ensureFresh()
    return getPlanSnapshot()
  })
  ipcMain.handle(IPC.PlansToggle, async (_e, task: PlanTask) => {
    // 渲染层（PlansView）把勾选后的目标状态放在 task.done 传来；
    // 旧状态从当前快照里查同一 id 的任务（查不到按未完成处理）
    const prevDone =
      getPlanSnapshot()
        .workspaces.flatMap((w) => w.tasks)
        .find((t) => t.id === task?.id)?.done ?? false
    const ok = await togglePlanTask(task)
    // 回写成功且由未完成变为完成：桌宠庆祝（取消完成不庆祝）
    if (ok && !prevDone && task?.done) celebrate()
    return ok
  })
  ipcMain.handle(IPC.PlansRefresh, () => refreshPlans())
  ipcMain.handle(IPC.PlansOpenSource, (_e, path: string) => openSource(path))

  startPlansWatcher()
}
