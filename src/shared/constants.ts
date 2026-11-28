/** 布局常量：主进程各处共用，避免魔法数字漂移 */
export const PET_W = 360
export const PET_H = 500

/** 拖动时窗口允许超出工作区边缘的最小可见余量(px) */
export const DRAG_VISIBLE_MARGIN = 80

/**
 * 默认工作区：空列表，首次启动后请在设置页添加自己的计划目录。
 * 路径支持两种写法：绝对路径原样使用；相对路径相对当前用户 ~/Desktop 解析
 * （主进程 plans.resolveWorkspacePath）。仓库不含任何机器专属路径。
 */
import type { WorkspaceConfig } from './types'

export const DEFAULT_WORKSPACES: WorkspaceConfig[] = []
