/**
 * 单元进度适配器（保留兼容 ID npu）：按台账定位任务。
 * 定位：`计划/学习进度记录.md` 的「当前状态区」读 `| 当前进行单元 | DayXX |`（Day 是学习
 * 单元编号，不是日历日）→ `计划/DayXX_*` 文件夹下的 `01_学习任务书.md`。
 * 任务：「单元目标」小节的 `- [ ]` + 「必做任务」表格行（`| n | 任务 | 交付物 |`，跳过表头）。
 * 回写：勾选行同 english；必做任务行在任务书里没有复选框，写回台账当前单元行的
 * 「必做全完成?」☐↔☑——台账没有该单元行时仅前端标记，不落盘。
 */
import { basename, dirname, join } from 'path'
import type { PlanAdapter, RawTask } from './registry'
import {
  fileExists,
  joinLines,
  listDir,
  readUtf8,
  replaceCell,
  splitLines,
  tableCells,
  toggleCheckboxLine,
  writeUtf8
} from './util'

const TASK_BOOK = '01_学习任务书.md'
const LEDGER_NAME = '学习进度记录.md'

async function ledgerPath(dir: string): Promise<string> {
  const p = join(dir, '计划', LEDGER_NAME)
  if (!(await fileExists(p))) throw new Error(`npu 适配器（${basename(dir)}）：找不到 计划/${LEDGER_NAME}`)
  return p
}

/** 读「当前进行单元」行，返回如 'Day01' */
async function readCurrentUnit(ledger: string): Promise<string> {
  for (const raw of splitLines(await readUtf8(ledger))) {
    const m = raw.match(/^\|\s*当前进行单元\s*\|\s*(Day\d+)/)
    if (m) return m[1]
  }
  throw new Error(`npu 适配器（${basename(dirname(ledger))}）：${LEDGER_NAME} 里找不到「当前进行单元」行`)
}

async function findTaskBook(dir: string, unit: string): Promise<string> {
  const planDir = join(dir, '计划')
  // 文件夹名前缀 DayXX 匹配即可，后缀主题名可变
  const folder = (await listDir(planDir)).find((n) => n.startsWith(`${unit}_`) || n === unit)
  const file = folder ? join(planDir, folder, TASK_BOOK) : ''
  if (!folder || !(await fileExists(file))) {
    throw new Error(`npu 适配器（${basename(dir)}）：计划/ 下找不到 ${unit}_*/${TASK_BOOK}`)
  }
  return file
}

/** 台账当前单元行的「必做全完成?」独立 ☐/☑ 单元格 ↔ 目标状态；找不到可翻转的格子时原样返回 */
function flipBallotCell(raw: string, done: boolean): string {
  const hasCr = raw.endsWith('\r')
  const parts = (hasCr ? raw.slice(0, -1) : raw).split('|')
  const want = done ? '☐' : '☑'
  const idx = parts.findIndex((p, i) => i > 0 && p.trim() === want)
  if (idx < 0) return raw
  parts[idx] = done ? ' ☑ ' : ' ☐ '
  return parts.join('|') + (hasCr ? '\r' : '')
}

export const npuAdapter: PlanAdapter = {
  id: 'npu',
  name: '单元学习计划',
  detect: async (dir: string) => fileExists(join(dir, '计划', LEDGER_NAME)),

  async getTodayTasks(dir: string): Promise<RawTask[]> {
    const wsName = basename(dir)
    const unit = await readCurrentUnit(await ledgerPath(dir))
    const book = await findTaskBook(dir, unit)
    const lines = splitLines(await readUtf8(book))
    const tasks: RawTask[] = []
    let heading = ''
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].replace(/\r$/, '')
      const h = raw.match(/^##\s+(.+)$/)
      if (h) {
        heading = h[1].trim()
        continue
      }
      if (heading.includes('单元目标')) {
        const t = raw.match(/^\s*- \[( |x|X)\]\s*(.*)$/)
        if (t) {
          tasks.push({
            title: t[2].trim(),
            section: heading,
            done: t[1].toLowerCase() === 'x',
            sourceFile: book,
            line: i + 1
          })
        }
        continue
      }
      if (heading.includes('必做任务')) {
        const cells = tableCells(raw)
        // 首格为序号才是任务行，天然跳过表头与 `|---|---|` 分隔行
        if (!cells || !/^\d+$/.test(cells[0] ?? '')) continue
        tasks.push({
          title: cells[1] ?? '',
          section: heading,
          priority: 'core',
          done: false,
          sourceFile: book,
          line: i + 1
        })
      }
    }
    return tasks
  },

  async toggle({ sourceFile, line, done }: { sourceFile: string; line: number; done: boolean }): Promise<boolean> {
    const lines = splitLines(await readUtf8(sourceFile))
    const raw = lines[line - 1]
    if (raw === undefined) throw new Error(`npu 适配器：${basename(sourceFile)} 没有第 ${line} 行`)

    const checked = toggleCheckboxLine(raw, done)
    if (checked !== null) {
      if (checked !== raw) {
        lines[line - 1] = checked
        await writeUtf8(sourceFile, joinLines(lines))
      }
      return true
    }

    // 表格行（必做任务）：任务书内无复选框，落盘目标是台账里当前单元那一行。
    // 任务书位于 计划/DayXX_*/ 下，台账就在其父目录（计划/）里
    const ledger = join(dirname(sourceFile), '..', LEDGER_NAME)
    if (!(await fileExists(ledger))) return true // 非标准目录结构：仅前端标记
    const unit = await readCurrentUnit(ledger)
    const ledgerLines = splitLines(await readUtf8(ledger))
    const rowIdx = ledgerLines.findIndex((l) => new RegExp(`^\\|\\s*${unit}\\s*\\|`).test(l.replace(/\r$/, '')))
    if (rowIdx < 0) return true // 台账没有当前单元行（如已进上板期/行被删）：仅前端标记，不落盘
    const next = flipBallotCell(ledgerLines[rowIdx], done)
    if (next !== ledgerLines[rowIdx]) {
      ledgerLines[rowIdx] = next
      await writeUtf8(ledger, joinLines(ledgerLines))
    }
    return true
  }
}
