/**
 * 计划模块入口：快照刷新 / 勾选回写 / 源文件打开 / 工作区文件监听。
 * 写入方：PlansIpc 与文件监听；读取方：scheduler（晨间播报）与面板计划页。
 */
import { shell } from 'electron'
import { basename, isAbsolute, join, relative } from 'path'
import { homedir } from 'os'
import { IPC } from '@shared/ipc'
import type { PlanSnapshot, PlanTask } from '@shared/types'
import { getPetWindow } from '../ipc'
import { isPaused } from '../scheduler'
import { loadSettings } from '../store/settings'
import { detectAdapter, getAdapter } from './adapters/registry'
import { getPlanSnapshot, setPlanSnapshot } from './snapshot'
import { errorMessage } from './adapters/util'

/**
 * 工作区路径解析：绝对路径原样使用；相对路径相对当前用户 ~/Desktop 解析
 * （constants.ts 的 DEFAULT_WORKSPACES 即按此约定存相对路径，仓库里不出现机器专属绝对路径）。
 */
export function resolveWorkspacePath(p: string): string {
  if (!p || isAbsolute(p)) return p
  return join(homedir(), 'Desktop', p)
}

/** 逐个工作区跑适配器，组装快照；单个工作区失败只记 error，不影响其他 */
export async function refreshPlans(): Promise<PlanSnapshot> {
  const { workspaces } = loadSettings()
  const entries = await Promise.all(
    workspaces.map(async (ws): Promise<PlanSnapshot['workspaces'][number]> => {
      const wsPath = resolveWorkspacePath(ws.path)
      const name = basename(wsPath)
      try {
        const id = ws.adapter === 'auto' ? await detectAdapter(wsPath) : ws.adapter
        if (id === 'auto') throw new Error('未识别出工作区类型（缺少特征文件/文件夹）')
        const adapter = getAdapter(id)
        const raw = await adapter.getTodayTasks(wsPath, ws.rules)
        const tasks: PlanTask[] = raw.map((t) => ({
          // id 里的相对路径统一成正斜杠，避免 Windows 反斜杠让 id 不稳定
          id: `${adapter.id}#${relative(wsPath, t.sourceFile).replace(/\\/g, '/')}#${t.line}`,
          workspace: name,
          workspacePath: wsPath,
          adapter: adapter.id,
          title: t.title,
          section: t.section,
          duration: t.duration,
          priority: t.priority,
          done: t.done,
          sourceFile: t.sourceFile,
          line: t.line
        }))
        return { name, path: wsPath, adapter: id, tasks }
      } catch (e) {
        return { name, path: wsPath, adapter: ws.adapter, tasks: [], error: `${name}：${errorMessage(e)}` }
      }
    })
  )
  const snapshot: PlanSnapshot = { workspaces: entries, updatedAt: Date.now() }
  setPlanSnapshot(snapshot)
  return snapshot
}

/** 快照超过 maxAgeMs 才重新解析；面板进入/晨间播报等高频读取走这里 */
export async function ensureFresh(maxAgeMs = 60000): Promise<PlanSnapshot> {
  const snapshot = getPlanSnapshot()
  if (Date.now() - snapshot.updatedAt > maxAgeMs) return refreshPlans()
  return snapshot
}

/** 回写勾选状态；成功后重算快照，保证文件与快照一致。失败返回 false（渲染层据此回滚） */
export async function togglePlanTask(task: PlanTask): Promise<boolean> {
  try {
    const ok = await getAdapter(task.adapter).toggle({
      sourceFile: task.sourceFile,
      line: task.line,
      done: task.done
    })
    if (ok) await refreshPlans()
    return ok
  } catch {
    return false
  }
}

export async function openSource(path: string): Promise<void> {
  await shell.openPath(path)
}

// ---------- 工作区文件监听 ----------

type ChokidarModule = typeof import('chokidar')
type ChokidarWatcher = import('chokidar').FSWatcher

let watcher: ChokidarWatcher | null = null
let debounceTimer: NodeJS.Timeout | null = null

// chokidar v5 是纯 ESM 包，而主进程构建产物是 CJS：打包器会把静态/动态 import 编译成
// require()（Electron 33 内置的 Node 20 无法 require ESM）。这里用对打包器不可见的
// 间接层保留运行时原生 import()，从 CJS 里加载 ESM。
const nativeImport = new Function('s', 'return import(s);') as (s: string) => Promise<ChokidarModule>

async function notifyPlansChanged(): Promise<void> {
  try {
    await refreshPlans()
  } catch {
    return // 刷新失败就不打扰桌宠
  }
  // 暂停提醒期间静默刷新快照，但不弹「计划更新啦」
  if (isPaused()) return
  const win = getPetWindow()
  if (win && !win.isDestroyed()) {
    win.webContents.send(IPC.PetBus, { type: 'plansUpdated', text: '计划更新啦' })
  }
}

export function startPlansWatcher(): void {
  if (watcher) return
  const dirs = loadSettings()
    .workspaces.map((w) => resolveWorkspacePath(w.path))
    .filter((p) => p.length > 0)
  if (dirs.length === 0) return
  nativeImport('chokidar')
    .then((mod) => {
      watcher = mod.watch(dirs, {
        // .zcode/ 是 ZCode 会话产物不是用户计划；depth 6 覆盖 计划/DayXX_*/ 的层级
        ignored: /(^|[/\\])\.zcode([/\\]|$)|node_modules/,
        ignoreInitial: true,
        depth: 6,
        awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 }
      })
      watcher.on('all', () => {
        // 编辑器保存常触发一串事件，防抖 2s 后只刷新一次
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          void notifyPlansChanged()
        }, 2000)
      })
    })
    .catch(() => {
      // chokidar 加载失败（如运行环境不支持）：计划功能退化为手动刷新，不阻塞主进程
    })
}

export function stopPlansWatcher(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  void watcher?.close()
  watcher = null
}

/** 工作区列表变化后调用：按新列表重挂监听（设置页添加/删除工作区免重启生效） */
export function restartPlansWatcher(): void {
  stopPlansWatcher()
  startPlansWatcher()
}
