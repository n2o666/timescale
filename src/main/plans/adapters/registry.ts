/**
 * 适配器注册表：新增工作区类型 = 加一个适配器文件 + 在此登记。
 * detectAdapter 的识别顺序固定：特征文件越唯一越优先（学习进度记录.md → PROGRESS.md → Day 文件夹）。
 */
import type { WorkspaceAdapterId, WorkspaceConfig } from '@shared/types'
import { englishAdapter } from './english'
import { genericMarkdownAdapter } from './genericMarkdown'
import { npuAdapter } from './npu'
import { projectLearningAdapter } from './projectLearning'

/** 适配器解析出的原始任务（尚未组装 workspace/id 等 PlanTask 字段） */
export interface RawTask {
  title: string
  section?: string
  duration?: string
  priority?: 'core' | 'optional'
  done: boolean
  sourceFile: string
  line: number
}

export interface ToggleTarget {
  sourceFile: string
  line: number
  /** 目标状态（勾选后的状态），不是「当前取反前」的状态 */
  done: boolean
}

export interface PlanAdapter {
  id: Exclude<WorkspaceAdapterId, 'auto'>
  name: string
  /** 特征文件/文件夹存在性判断 */
  detect(dir: string): Promise<boolean>
  /** rules 为工作区可选规则（generic_markdown 的 filePattern 用），专用适配器可忽略 */
  getTodayTasks(dir: string, rules?: WorkspaceConfig['rules']): Promise<RawTask[]>
  /** 回写并返回是否成功；无法落盘但允许前端标记的场景（如 npu 台账缺行）返回 true 且不写文件 */
  toggle(task: ToggleTarget): Promise<boolean>
}

export const ADAPTERS: Record<Exclude<WorkspaceAdapterId, 'auto'>, PlanAdapter> = {
  english: englishAdapter,
  npu: npuAdapter,
  project_learning: projectLearningAdapter,
  generic_markdown: genericMarkdownAdapter
}

// 探测顺序：特征越唯一越优先；generic_markdown 是兜底（任意含 .md 的目录都命中），永远最后
const DETECT_ORDER: PlanAdapter[] = [npuAdapter, projectLearningAdapter, englishAdapter, genericMarkdownAdapter]

export function getAdapter(id: Exclude<WorkspaceAdapterId, 'auto'>): PlanAdapter {
  const adapter = ADAPTERS[id]
  if (!adapter) throw new Error(`未知的工作区适配器：${id}`)
  return adapter
}

/** 识别不出时返回 'auto'（调用方按「未识别的工作区」报错） */
export async function detectAdapter(dir: string): Promise<WorkspaceAdapterId> {
  for (const adapter of DETECT_ORDER) {
    if (await adapter.detect(dir)) return adapter.id
  }
  return 'auto'
}
