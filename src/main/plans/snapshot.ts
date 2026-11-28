/**
 * 计划快照存取。写入方：src/main/plans 的刷新逻辑（适配器计算后 set）；
 * 读取方：scheduler（晨间播报）与 PlansGetToday IPC。
 */
import type { PlanSnapshot } from '@shared/types'

let snapshot: PlanSnapshot = { workspaces: [], updatedAt: 0 }

export function getPlanSnapshot(): PlanSnapshot {
  return snapshot
}

export function setPlanSnapshot(s: PlanSnapshot): void {
  snapshot = s
}
