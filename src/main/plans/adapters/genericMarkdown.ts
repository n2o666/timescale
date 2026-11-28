/**
 * generic_markdown 适配器：任意目录的 markdown 待办清单。
 * 定位：'auto' 探测的兜底——三个专用适配器都不认识、但目录里有 .md 时归它。
 * 任务：递归列出 .md（workspace rules?.filePattern 存在则按它相对匹配），逐行匹配
 * `- [ ] 文本`；只收未勾选行（勾选动作已把该行写成 `- [x]`，刷新后自然从快照消失）。
 * 回写：同一行 `[ ]` ↔ `[x]`（行级替换，未修改行逐字节保持）。
 * filePattern 经 PlanAdapter 的可选 rules 参数传入（注册表接口扩展，专用适配器不感知）。
 */
import { join, relative } from 'path'
import { stat } from 'fs/promises'
import type { WorkspaceConfig } from '@shared/types'
import type { PlanAdapter, RawTask } from './registry'
import { joinLines, listDir, readUtf8, splitLines, toggleCheckboxLine, writeUtf8 } from './util'

/** 解析的行：行首空白 + `- [ ]` + 空格 + 文本 */
const TASK_RE = /^\s*- \[ \] (.+)$/

/**
 * 极简 glob → RegExp：只支持 `*`（不含路径分隔符）与 `**`（跨目录，含零层），
 * 其余字符按字面量转义。匹配对象是相对工作区、统一成正斜杠的路径。
 * 例：'plans' 加单星加 '.md' 只匹配 plans 直下；双星斜杠开头可递归匹配全部（含根层）。
 */
export function globToRegExp(pattern: string): RegExp {
  const p = pattern.replace(/\\/g, '/')
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]
    if (ch === '*') {
      if (p[i + 1] === '*') {
        i++ // 吃掉第二个 '*'
        if (p[i + 1] === '/') i++ // '**/' 连斜杠一起吃，让 '**/*.md' 也能匹配根层文件
        re += '.*'
      } else {
        re += '[^/]*'
      }
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${re}$`)
}

/** 递归收集 base 下的全部 .md 文件；跳过 node_modules 与点开头目录（.zcode 等） */
async function collectMd(dir: string, out: string[]): Promise<void> {
  for (const name of await listDir(dir)) {
    const full = join(dir, name)
    let isDir = false
    try {
      isDir = (await stat(full)).isDirectory()
    } catch {
      continue // 竞态删除/无权限：跳过该条目
    }
    if (isDir) {
      // listDir 已过滤点开头条目，node_modules 在此显式跳过
      if (name === 'node_modules' || name.startsWith('.')) continue
      await collectMd(full, out)
    } else if (name.toLowerCase().endsWith('.md')) {
      out.push(full)
    }
  }
}

export interface PathDate {
  month: number
  day: number
}

const chkDate = (m: number, d: number): PathDate | null =>
  m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { month: m, day: d } : null

/**
 * 从路径片段提取日期（按优先级）：
 *  1. 中文「10月14日/10月14」
 *  2. 完整日期 2026-10-14 / 2026.10.14
 *  3. 四位紧凑 1012（_1012_、-1018 等；前后不能是数字——Day01 只有两个连续数字不会命中，
 *     2026 这类年份因 month=20 越界被拒）
 */
export function extractPathDate(basename: string, relPath: string): PathDate | null {
  const trySeg = (s: string): PathDate | null => {
    let m = s.match(/(\d{1,2})月(\d{1,2})/)
    if (m) return chkDate(Number(m[1]), Number(m[2]))
    m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
    if (m) return chkDate(Number(m[2]), Number(m[3]))
    m = s.match(/(?<![0-9])(\d{2})(\d{2})(?![0-9])/)
    if (m) return chkDate(Number(m[1]), Number(m[2]))
    return null
  }
  // 文件名里的日期优先于文件夹（Week01_1012-1018/Day01-3_1014_周三.md 应取 1014）
  return trySeg(basename) ?? trySeg(relPath)
}

/** 与今天的天数距离（同年近似，跨年场景误差可忽略） */
function dateDistance(d: PathDate, now: Date): number {
  const y = now.getFullYear()
  return Math.abs(Date.UTC(y, d.month - 1, d.day) - Date.UTC(y, now.getMonth(), now.getDate()))
}

/**
 * 从候选文件中挑出「今天」的：任何文件名/文件夹名带日期时，只保留与今天同日的文件；
 * 今天没有计划文件时取日期最近的一天（与 english 适配器的最近日逻辑一致）。
 * 整棵树都没有任何日期 → 保持原行为返回 null（调用方使用全部文件）。
 */
export function pickTodayFiles(files: { abs: string; rel: string }[], now: Date): string[] | null {
  const dated = files
    .map((f) => ({ ...f, date: extractPathDate(f.rel.split('/').pop() ?? f.rel, f.rel) }))
    .filter((f): f is { abs: string; rel: string; date: PathDate } => f.date !== null)
  if (dated.length === 0) return null
  let minDist = Number.POSITIVE_INFINITY
  for (const f of dated) minDist = Math.min(minDist, dateDistance(f.date, now))
  return dated.filter((f) => dateDistance(f.date, now) === minDist).map((f) => f.abs)
}

/** 解析一个工作区目录为任务列表；filePattern 存在时按相对路径（正斜杠）glob 匹配。
 *  文件/文件夹名带日期时自动只取「今天」（无今天取最近一天），其余历史/未来日的不再全量倒出 */
export async function resolveMarkdownTasks(dir: string, filePattern?: string): Promise<RawTask[]> {
  const matcher = filePattern ? globToRegExp(filePattern) : null
  const files: string[] = []
  await collectMd(dir, files)
  let candidates = files.map((abs) => ({ abs, rel: relative(dir, abs).replace(/\\/g, '/') }))
  if (matcher) candidates = candidates.filter((f) => matcher.test(f.rel))
  const todayFiles = pickTodayFiles(candidates, new Date())
  if (todayFiles) candidates = candidates.filter((f) => todayFiles.includes(f.abs))
  const tasks: RawTask[] = []
  for (const f of candidates) {
    const lines = splitLines(await readUtf8(f.abs))
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(TASK_RE)
      if (!m) continue
      tasks.push({ title: m[1].trim(), done: false, sourceFile: f.abs, line: i + 1 })
    }
  }
  return tasks
}

export const genericMarkdownAdapter: PlanAdapter = {
  id: 'generic_markdown',
  name: 'Markdown 清单',
  // 兜底适配器：目录里能找到任意 .md 即视为命中（探测顺序在三个专用适配器之后）
  detect: async (dir: string) => {
    const files: string[] = []
    await collectMd(dir, files)
    return files.length > 0
  },

  getTodayTasks: (dir: string, rules?: WorkspaceConfig['rules']) => resolveMarkdownTasks(dir, rules?.filePattern),

  async toggle({ sourceFile, line, done }: { sourceFile: string; line: number; done: boolean }): Promise<boolean> {
    const lines = splitLines(await readUtf8(sourceFile))
    const raw = lines[line - 1]
    // 行不存在：此前完成时已整行删除，幂等成功
    if (raw === undefined) return true
    if (!done) {
      // 取消完成：仅当行是勾选态时回退为未勾选（面板不会对已删除的行发起）
      const next = toggleCheckboxLine(raw, false)
      if (next === null) throw new Error(`generic_markdown 适配器：第 ${line} 行不是复选框任务行`)
      if (next !== raw) {
        lines[line - 1] = next
        await writeUtf8(sourceFile, joinLines(lines))
      }
      return true
    }
    // 完成 = 整行删除：完成的内容自动从清单文件里消失，不留 [x] 记录（用户要求）。
    // 行号基于上次快照：若删除后其他行滑入该位置（非复选框行），视为目标已删除，幂等跳过；
    // 绝不删除正文行。
    if (toggleCheckboxLine(raw, true) === null) return true
    lines.splice(line - 1, 1)
    await writeUtf8(sourceFile, joinLines(lines))
    return true
  }
}
