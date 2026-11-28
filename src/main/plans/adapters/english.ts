/**
 * english 适配器：英语学习工作区。
 * 定位：文件夹 `Day(N)_M.D学习任务` 匹配今天月日（文件夹名无年份，跨年时按与今天最近
 * 的日期解释）；读其中 `今日学习任务.md`，`### ① xxx（25 min）` 子标题下的 `- [ ]` 为任务。
 * 回写：同一行 `[ ]` ↔ `[x]`。
 */
import { basename, join } from 'path'
import type { PlanAdapter, RawTask } from './registry'
import { fileExists, joinLines, listDir, readUtf8, splitLines, toggleCheckboxLine, writeUtf8 } from './util'

const DIR_RE = /^Day(\d+)_(\d{1,2})\.(\d{1,2})学习任务$/
const TASK_RE = /^\s*- \[( |x|X)\]\s*(.*)$/
const SECTION_RE = /^###\s+(.+)$/
const DURATION_RE = /(\d+(?:\.\d+)?)\s*min/

interface Candidate {
  name: string
  path: string
  day: number
  month: number
  date: number
}

async function findCandidates(dir: string): Promise<Candidate[]> {
  const out: Candidate[] = []
  for (const name of await listDir(dir)) {
    const m = name.match(DIR_RE)
    const month = m ? Number(m[2]) : 0
    const date = m ? Number(m[3]) : 0
    if (!m || month < 1 || month > 12 || date < 1 || date > 31) continue
    out.push({ name, path: join(dir, name), day: Number(m[1]), month, date })
  }
  return out
}

/** 精确匹配今天月日；没有则取与今天距离最近的一天（跨年时在去年/今年/明年三个候选年份里取最近） */
function pickTodayDir(candidates: Candidate[], now: Date): Candidate | null {
  if (candidates.length === 0) return null
  const thisMonth = now.getMonth() + 1
  const thisDate = now.getDate()
  const exact = candidates.filter((c) => c.month === thisMonth && c.date === thisDate)
  if (exact.length > 0) return exact.reduce((a, b) => (b.day > a.day ? b : a))
  const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), thisDate)
  let best: Candidate | null = null
  let bestDist = Number.POSITIVE_INFINITY
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]
  for (const c of candidates) {
    for (const y of years) {
      const dist = Math.abs(Date.UTC(y, c.month - 1, c.date) - todayMs)
      if (dist < bestDist || (dist === bestDist && best && c.day > best.day)) {
        best = c
        bestDist = dist
      }
    }
  }
  return best
}

export const englishAdapter: PlanAdapter = {
  id: 'english',
  name: '英语学习',
  detect: async (dir: string) => (await findCandidates(dir)).length > 0,

  async getTodayTasks(dir: string): Promise<RawTask[]> {
    const wsName = basename(dir)
    const today = pickTodayDir(await findCandidates(dir), new Date())
    if (!today) return []
    const file = join(today.path, '今日学习任务.md')
    if (!(await fileExists(file))) {
      throw new Error(`english 适配器（${wsName}）：${today.name} 里找不到 今日学习任务.md`)
    }
    const lines = splitLines(await readUtf8(file))
    const tasks: RawTask[] = []
    let section: string | null = null
    let duration: string | undefined
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].replace(/\r$/, '')
      if (/^##(?!#)\s/.test(raw)) {
        // 退回一级大节（如「## 自检清单」）：其下的勾选行是自检项，不算计划任务
        section = null
        duration = undefined
        continue
      }
      const h3 = raw.match(SECTION_RE)
      if (h3) {
        section = h3[1].trim()
        const d = section.match(DURATION_RE)
        duration = d ? `${d[1]} min` : undefined
        continue
      }
      const t = raw.match(TASK_RE)
      if (!t || section === null) continue
      tasks.push({
        title: t[2].trim(),
        section,
        duration,
        done: t[1].toLowerCase() === 'x',
        sourceFile: file,
        line: i + 1
      })
    }
    return tasks
  },

  async toggle({ sourceFile, line, done }: { sourceFile: string; line: number; done: boolean }): Promise<boolean> {
    const lines = splitLines(await readUtf8(sourceFile))
    const raw = lines[line - 1]
    if (raw === undefined) throw new Error(`english 适配器：${basename(sourceFile)} 没有第 ${line} 行`)
    const next = toggleCheckboxLine(raw, done)
    if (next === null) throw new Error(`english 适配器：第 ${line} 行不是复选框任务行`)
    if (next !== raw) {
      lines[line - 1] = next
      await writeUtf8(sourceFile, joinLines(lines))
    }
    return true
  }
}
