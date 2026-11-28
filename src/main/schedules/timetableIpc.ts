import { BrowserWindow, dialog, ipcMain } from 'electron'
import { open } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, extname } from 'node:path'
import readExcelFile from 'read-excel-file/node'
import { IPC } from '@shared/ipc'
import type { TimetableInfo, TimetablePreview } from '@shared/types'
import { sendPanel } from '../bus'
import { listTimetables, saveTimetable } from './store'
import { isMonday, parseTimetable, type Course } from './timetable'
import { importTisDownload } from './tisDownload'

const MAX_FILE_BYTES = 4 * 1024 * 1024
const countLessons = (courses: Course[]): number => courses.reduce((total, course) => total + (Array.isArray(course?.weeks) ? course.weeks.length : 0), 0)
const summaries = (): TimetableInfo[] => listTimetables().map(({ id, name, enabled, firstMonday, courses }) => ({
  id, name, enabled, firstMonday, count: countLessons(courses)
}))

async function readWorkbook(path: string): ReturnType<typeof readExcelFile> {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('请选取 4 MB 以内的 XLSX 课表。')
    const buffer = await file.readFile()
    if (buffer.length > MAX_FILE_BYTES) throw new Error('请选取 4 MB 以内的 XLSX 课表。')
    try { return await readExcelFile(buffer) }
    catch { throw new Error('无法读取此 XLSX，请确认文件可在 Excel 中打开且未加密。') }
  } finally {
    await file.close()
  }
}

export function registerTimetableIpc(): void {
  const drafts = new WeakMap<Electron.WebContents, Course[]>()
  const picking = new WeakSet<Electron.WebContents>()
  ipcMain.handle(IPC.TimetablesList, summaries)
  async function preview(sender: Electron.WebContents, fromTis: boolean): Promise<TimetablePreview | null> {
    if (picking.has(sender)) return null
    drafts.delete(sender)
    picking.add(sender)
    try {
      async function parse(path: string, name: string): Promise<TimetablePreview> {
        if (extname(name).toLowerCase() !== '.xlsx') throw new Error('请选择 .xlsx 文件。')
        const sheets = await readWorkbook(path)
        let courses: Course[] | null = null
        for (const { data } of sheets) {
          courses = parseTimetable(data)
          if (courses?.length) break
        }
        if (!courses?.length) throw new Error('没有找到可导入的周一到周五课程，请选取学校导出的学生课表。')
        drafts.set(sender, courses)
        return {
          fileName: name, courseCount: new Set(courses.map(course => course.title)).size,
          lessonCount: countLessons(courses), lastWeek: Math.max(...courses.map(course => Math.max(...course.weeks)))
        }
      }
      const parent = BrowserWindow.fromWebContents(sender)
      if (fromTis) return parent ? await importTisDownload(parent, MAX_FILE_BYTES, parse) : null
      const options: Electron.OpenDialogOptions = {
        title: '选择学生课表', properties: ['openFile'], filters: [{ name: 'Excel 课表', extensions: ['xlsx'] }]
      }
      const result = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options))
      const path = result.filePaths[0]
      return result.canceled || !path ? null : await parse(path, basename(path))
    } finally {
      picking.delete(sender)
    }
  }
  ipcMain.handle(IPC.TimetablesPick, ({ sender }) => preview(sender, false))
  ipcMain.handle(IPC.TimetablesTis, ({ sender }) => preview(sender, true))
  ipcMain.handle(IPC.TimetablesSave, ({ sender }, input: unknown) => {
    const courses = drafts.get(sender)
    if (!courses || picking.has(sender)) throw new Error('请先选择课表文件。')
    const { name, firstMonday, replaceId } = (input ?? {}) as Record<string, unknown>
    if (typeof replaceId !== 'string' || !isMonday(firstMonday)) throw new Error('请选择第 1 周的周一。')
    const replaced = replaceId ? listTimetables().find(table => table.id === replaceId) : undefined
    if (replaceId && !replaced) throw new Error('找不到要覆盖的旧课表。')
    const title = replaced?.name ?? (typeof name === 'string' ? name.trim() : '')
    if (!title || title.length > 60) throw new Error('请输入 1–60 字的课表名称。')
    saveTimetable({ id: replaced?.id ?? randomUUID(), name: title, firstMonday, courses, enabled: replaced?.enabled ?? true })
    drafts.delete(sender)
    sendPanel({ type: 'schedulesChanged' })
    return summaries()
  })
  ipcMain.handle(IPC.TimetablesToggle, (_event, id: unknown, enabled: unknown) => {
    const table = listTimetables().find(item => item.id === id)
    if (!table || typeof enabled !== 'boolean') throw new Error('找不到要切换的课表。')
    saveTimetable({ ...table, enabled })
    sendPanel({ type: 'schedulesChanged' })
    return summaries()
  })
}
