/**
 * 适配器共用的文件与行级工具。
 * 约束：全部 utf-8 读写；行号一律 1 基（与编辑器行号一致，供回写定位）；
 * splitLines 保留每行行尾的 \r，joinLines 还原后可做到未修改行逐字节不变。
 */
import { readFile, readdir, writeFile } from 'fs/promises'

export async function readUtf8(path: string): Promise<string> {
  return readFile(path, 'utf-8')
}

export async function writeUtf8(path: string, content: string): Promise<void> {
  await writeFile(path, content, 'utf-8')
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path)
    return true
  } catch {
    return false
  }
}

/** 列目录；目录不存在或不可读返回 []（detect/getTodayTasks 据此走「找不到」分支而非抛异常） */
export async function listDir(path: string): Promise<string[]> {
  try {
    const names = await readdir(path)
    // .zcode/ 是 ZCode 会话产物，不是用户计划；点开头目录一律跳过
    return names.filter((n) => !n.startsWith('.'))
  } catch {
    return []
  }
}

export function splitLines(text: string): string[] {
  return text.split('\n')
}

export function joinLines(lines: string[]): string {
  return lines.join('\n')
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * 把复选框行设为目标状态（'- [ ]' ↔ '- [x]'）。
 * 返回 null 表示该行不是复选框行；已是目标状态时原样返回（调用方据此跳过写入）。
 */
export function toggleCheckboxLine(raw: string, done: boolean): string | null {
  const hasCr = raw.endsWith('\r')
  const body = hasCr ? raw.slice(0, -1) : raw
  const m = body.match(/^(\s*)- \[( |x|X)\](.*)$/)
  if (!m) return null
  const next = `${m[1]}- [${done ? 'x' : ' '}]${m[3]}`
  if (next === body) return raw
  return next + (hasCr ? '\r' : '')
}

/** markdown 表格行 → 去空白单元格数组；非 '|' 开头的行返回 null */
export function tableCells(raw: string): string[] | null {
  const body = raw.replace(/\r$/, '')
  if (!body.trimStart().startsWith('|')) return null
  return body
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim())
}

/** 用原始 split 保留件做单元格级替换：只改第 cellIndex 个单元格，其余部分逐字节保持 */
export function replaceCell(raw: string, cellIndex: number, value: string): string {
  const hasCr = raw.endsWith('\r')
  const parts = (hasCr ? raw.slice(0, -1) : raw).split('|')
  // parts[0] 是首个 '|' 前的空串，cells[k] 对应 parts[k + 1]
  parts[cellIndex + 1] = ` ${value} `
  return parts.join('|') + (hasCr ? '\r' : '')
}
