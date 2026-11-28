/**
 * 滚动周计划适配器（周次制，无日历日期）。
 * 定位：`PROGRESS.md` 状态快照读 `| 当前周次 | Wxx |` → `01_学习计划/滚动学习计划.md`
 * 的 `### Wxx 任务清单` 小节表格，行格式 `| # | 任务 | 标记(🔴/🟡) | 预计(1h) | 说明 |`。
 * 回写（按该库自身约定，源表格没有复选框）：
 * - 勾选：向 PROGRESS.md「已完成清单」追加 `- [x] 任务名（完成日期：MM-DD）`（先查重），
 *   并在滚动计划该行任务标题后追加 ` ✅已记录` 标记——解析端据此回显 done，避免重复追加；
 * - 取消勾选：对称移除上述两处。
 */
import { basename, dirname, join } from 'path'
import type { PlanAdapter, RawTask } from './registry'
import { fileExists, joinLines, readUtf8, replaceCell, splitLines, tableCells, writeUtf8 } from './util'

const PROGRESS_NAME = 'PROGRESS.md'
const PLAN_REL = join('01_学习计划', '滚动学习计划.md')
const MARKER = '✅已记录'
const MARKED_TITLE_RE = /\s*✅已记录\s*/g

function todayMmdd(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function readCurrentWeek(dir: string): Promise<string> {
  const progress = join(dir, PROGRESS_NAME)
  if (!(await fileExists(progress))) throw new Error(`project_learning 适配器（${basename(dir)}）：找不到 ${PROGRESS_NAME}`)
  for (const raw of splitLines(await readUtf8(progress))) {
    const m = raw.match(/^\|\s*当前周次\s*\|\s*(W\d+)/)
    if (m) return m[1]
  }
  throw new Error(`project_learning 适配器（${basename(dir)}）：${PROGRESS_NAME} 里找不到「当前周次」行`)
}

export const projectLearningAdapter: PlanAdapter = {
  id: 'project_learning',
  name: '滚动学习计划',
  detect: async (dir: string) => fileExists(join(dir, PROGRESS_NAME)),

  async getTodayTasks(dir: string): Promise<RawTask[]> {
    const wsName = basename(dir)
    const week = await readCurrentWeek(dir)
    const planFile = join(dir, PLAN_REL)
    if (!(await fileExists(planFile))) {
      throw new Error(`project_learning 适配器（${wsName}）：找不到 ${PLAN_REL.replace(/\\/g, '/')}`)
    }
    const lines = splitLines(await readUtf8(planFile))
    const start = lines.findIndex((l) => new RegExp(`^###\\s+${week}\\s*任务清单`).test(l.replace(/\r$/, '')))
    if (start < 0) throw new Error(`project_learning 适配器（${wsName}）：滚动学习计划里找不到「${week} 任务清单」小节`)

    const tasks: RawTask[] = []
    for (let i = start + 1; i < lines.length; i++) {
      const raw = lines[i].replace(/\r$/, '')
      if (/^(#{2,3}\s|---)/.test(raw)) break // 小节结束
      const cells = tableCells(raw)
      if (!cells || !/^\d+$/.test(cells[0] ?? '')) continue // 只认 `| n | ... |` 任务行
      const title = (cells[1] ?? '').replace(MARKED_TITLE_RE, '').trim()
      tasks.push({
        title,
        section: `${week} 任务清单`,
        priority: (cells[2] ?? '').includes('🔴') ? 'core' : (cells[2] ?? '').includes('🟡') ? 'optional' : undefined,
        duration: cells[3] || undefined,
        // 源表格无复选框：done 只由「已完成清单回写 + ✅已记录 标记」体现
        done: (cells[1] ?? '').includes(MARKER),
        sourceFile: planFile,
        line: i + 1
      })
    }
    return tasks
  },

  async toggle({ sourceFile, line, done }: { sourceFile: string; line: number; done: boolean }): Promise<boolean> {
    const lines = splitLines(await readUtf8(sourceFile))
    const raw = lines[line - 1]
    if (raw === undefined) throw new Error(`project_learning 适配器：${basename(sourceFile)} 没有第 ${line} 行`)
    const cells = tableCells(raw)
    if (!cells || !/^\d+$/.test(cells[0] ?? '')) {
      throw new Error(`project_learning 适配器：第 ${line} 行不是计划表格任务行`)
    }
    const title = (cells[1] ?? '').replace(MARKED_TITLE_RE, '').trim()
    if (cells[1]?.includes(MARKER) === done) return true // 已是目标状态，不写

    // 1) 滚动计划行：任务标题后追加/移除 ✅已记录
    lines[line - 1] = replaceCell(raw, 1, done ? `${title} ${MARKER}` : title)
    await writeUtf8(sourceFile, joinLines(lines))

    // 2) PROGRESS.md 已完成清单：追加/移除记录行
    const progress = join(dirname(sourceFile), '..', PROGRESS_NAME)
    if (await fileExists(progress)) {
      await writeUtf8(progress, upsertDoneEntry(await readUtf8(progress), title, done ? `- [x] ${title}（完成日期：${todayMmdd()}）` : null))
    }
    return true
  }
}

/**
 * 向「已完成清单」小节维护一条记录；entry=null 表示移除。
 * 追加前查重（同名单已存在则不动）；移除后若小节没有任何条目，恢复库自带的「（暂无）」占位行。
 */
function upsertDoneEntry(text: string, title: string, entry: string | null): string {
  const lines = splitLines(text)
  const header = lines.findIndex((l) => /^##\s+/.test(l) && l.includes('已完成清单'))
  if (header < 0) return text
  let end = lines.length
  for (let i = header + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i
      break
    }
  }

  let existing = -1
  let placeholder = -1
  for (let i = header + 1; i < end; i++) {
    const body = lines[i].replace(/\r$/, '')
    if (/^- \[x\]\s/.test(body) && body.includes(title)) existing = i
    if (/^- \[\s?\]\s*（暂无）\s*$/.test(body)) placeholder = i
  }

  if (entry === null) {
    if (existing < 0) return text
    lines.splice(existing, 1)
    // 小节清空后恢复占位行，保持该库「已完成清单」格式自描述
    if (!lines.slice(header + 1, end).some((l) => /^- \[.\]/.test(l.replace(/\r$/, '')))) {
      lines.splice(existing, 0, '- [ ] （暂无）')
    }
    return joinLines(lines)
  }

  if (existing >= 0) return text // 查重：已记录过，不重复追加
  if (placeholder >= 0) {
    lines.splice(placeholder, 1, entry)
    return joinLines(lines)
  }
  // 无占位行：插到小节最后一个非空行之后
  let insertAt = header + 1
  for (let i = end - 1; i > header; i--) {
    if (lines[i].trim() !== '') {
      insertAt = i + 1
      break
    }
  }
  lines.splice(insertAt, 0, entry)
  return joinLines(lines)
}
