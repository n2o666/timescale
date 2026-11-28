/**
 * generic_markdown 适配器测试：全部在系统临时目录构造，跑完即删，不碰真实工作区。
 * 适配器只依赖 node fs/path（无 electron import），vitest 直接跑（同 tests/adapters.test.ts 的做法）。
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractPathDate, genericMarkdownAdapter, globToRegExp, pickTodayFiles, resolveMarkdownTasks } from '../src/main/plans/adapters/genericMarkdown'
import { detectAdapter } from '../src/main/plans/adapters/registry'

const TODO_MD = [
  '# 今日待办',
  '',
  '- [ ] 买牛奶',
  '普通正文行不是任务',
  '- [x] 已完成的事不该出现',
  '  - [ ] 缩进的子任务',
  '- [] 格式不对不是任务',
  ''
].join('\n')

const DEEP_MD = ['# 笔记', '', '- [ ] 深层任务A', '- [ ] 深层任务B', ''].join('\n')

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'generic-md-'))
  writeFileSync(join(dir, 'todo.md'), TODO_MD, 'utf-8')
  mkdirSync(join(dir, 'notes', 'sub'), { recursive: true })
  writeFileSync(join(dir, 'notes', 'sub', 'deep.md'), DEEP_MD, 'utf-8')
  // 应被跳过的目录与文件
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'pkg', 'x.md'), '- [ ] 依赖里的假任务\n', 'utf-8')
  mkdirSync(join(dir, '.zcode'), { recursive: true })
  writeFileSync(join(dir, '.zcode', 'y.md'), '- [ ] 会话产物假任务\n', 'utf-8')
  writeFileSync(join(dir, 'readme.txt'), '- [ ] 不是 markdown\n', 'utf-8')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('globToRegExp', () => {
  it('* 不跨目录，** 跨目录且含零层', () => {
    expect(globToRegExp('*.md').test('todo.md')).toBe(true)
    expect(globToRegExp('*.md').test('notes/sub/deep.md')).toBe(false)
    expect(globToRegExp('notes/*.md').test('notes/a.md')).toBe(true)
    expect(globToRegExp('notes/*.md').test('notes/sub/a.md')).toBe(false)
    expect(globToRegExp('**/*.md').test('todo.md')).toBe(true)
    expect(globToRegExp('**/*.md').test('notes/sub/a.md')).toBe(true)
    expect(globToRegExp('plans/**/*.md').test('plans/a/b.md')).toBe(true)
    // 其余字符按字面量：'a.md' 不匹配 'ab.md'
    expect(globToRegExp('a.md').test('ab.md')).toBe(false)
  })
})

describe('resolveMarkdownTasks / getTodayTasks', () => {
  it('缺省递归全部 .md，跳过 node_modules 与点开头目录，只收未勾选行', async () => {
    const tasks = await resolveMarkdownTasks(dir)
    const titles = tasks.map((t) => t.title)
    expect(titles).toContain('买牛奶')
    expect(titles).toContain('缩进的子任务')
    expect(titles).toContain('深层任务A')
    expect(titles).toContain('深层任务B')
    expect(titles).not.toContain('已完成的事不该出现')
    expect(titles).not.toContain('依赖里的假任务')
    expect(titles).not.toContain('会话产物假任务')
    expect(titles).not.toContain('不是 markdown')
    expect(titles).not.toContain('格式不对不是任务')
    // 全部任务 done=false，且行号指向真实的 `- [ ]` 行
    for (const t of tasks) {
      expect(t.done).toBe(false)
      const line = readFileSync(t.sourceFile, 'utf-8').split('\n')[t.line - 1]
      expect(line.trim()).toMatch(/^- \[ \] /)
    }
    // 根文件第 3 行 = 「买牛奶」
    const milk = tasks.find((t) => t.title === '买牛奶')!
    expect(milk.sourceFile).toBe(join(dir, 'todo.md'))
    expect(milk.line).toBe(3)
  })

  it('filePattern 生效：notes/**/*.md 只收子目录，*.md 只收根层', async () => {
    const onlyDeep = await resolveMarkdownTasks(dir, 'notes/**/*.md')
    expect(onlyDeep.map((t) => t.title)).toEqual(['深层任务A', '深层任务B'])
    const onlyRoot = await genericMarkdownAdapter.getTodayTasks(dir, { filePattern: '*.md' })
    expect(onlyRoot.map((t) => t.title)).toEqual(['买牛奶', '缩进的子任务'])
  })

  it('detect：含 .md 即命中；auto 探测在无特征目录兜底到 generic_markdown', async () => {
    expect(await genericMarkdownAdapter.detect(dir)).toBe(true)
    expect(await detectAdapter(dir)).toBe('generic_markdown')
    const empty = mkdtempSync(join(tmpdir(), 'generic-md-empty-'))
    try {
      expect(await genericMarkdownAdapter.detect(empty)).toBe(false)
      expect(await detectAdapter(empty)).toBe('auto')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

describe('toggle 回写', () => {
  it('完成：整行从文件删除（幂等）；正文行永不误删', async () => {
    const tasks = await resolveMarkdownTasks(dir)
    const milk = tasks.find((t) => t.title === '买牛奶')!
    const before = readFileSync(milk.sourceFile, 'utf-8')

    // 完成 = 整行删除（用户要求完成内容自动删除，不留 [x] 记录）
    expect(await genericMarkdownAdapter.toggle({ sourceFile: milk.sourceFile, line: milk.line, done: true })).toBe(true)
    const afterText = readFileSync(milk.sourceFile, 'utf-8')
    expect(afterText).not.toContain('买牛奶')
    // 其余行原样保留（普通正文行/已完成行）
    expect(afterText).toContain('普通正文行不是任务')
    expect(afterText.split('\n').length).toBe(before.split('\n').length - 1)

    // 完成后再对同一行号操作：行已不存在 → 幂等成功，文件不再变化
    expect(await genericMarkdownAdapter.toggle({ sourceFile: milk.sourceFile, line: milk.line, done: true })).toBe(true)
    expect(readFileSync(milk.sourceFile, 'utf-8')).toBe(afterText)

    // 刷新：完成的任务从清单里消失
    const after = await resolveMarkdownTasks(dir)
    expect(after.find((t) => t.title === '买牛奶')).toBeUndefined()
  })

  it('非复选框行（正文/滑入的行）：done=true 幂等跳过且不误删', async () => {
    const before = readFileSync(join(dir, 'todo.md'), 'utf-8')
    expect(await genericMarkdownAdapter.toggle({ sourceFile: join(dir, 'todo.md'), line: 4, done: true })).toBe(true)
    expect(readFileSync(join(dir, 'todo.md'), 'utf-8')).toBe(before)
  })
})

describe('日期感知：文件/文件夹名带日期时只取今天（无今天取最近一天）', () => {
  const mk = (todayM: number, todayD: number): string => {
    const d = mkdtempSync(join(tmpdir(), 'generic-md-date-'))
    // 复刻周计划型工作区结构：周文件夹带日期范围，日文件带 _MMDD_，另有无日期的参考资料
    const week = join(d, '01_每周计划', `Week01_${todayM - 1 < 10 ? '0' : ''}${todayM - 1 === 0 ? 12 : todayM - 1}${String(todayD).padStart(2, '0')}-${String(todayD + 4).padStart(2, '0')}`)
    mkdirSync(week, { recursive: true })
    writeFileSync(join(week, `Day01-1_${String(todayM).padStart(2, '0')}${String(todayD - 2).padStart(2, '0')}_周一.md`), '- [ ] 两天前的任务\n', 'utf-8')
    writeFileSync(join(week, `Day01-3_${String(todayM).padStart(2, '0')}${String(todayD).padStart(2, '0')}_周三.md`), '- [ ] 今天任务A\n- [ ] 今天任务B\n', 'utf-8')
    mkdirSync(join(d, '03_参考资料'), { recursive: true })
    writeFileSync(join(d, '03_参考资料', '阅读方法.md'), '- [ ] 参考资料里的任务\n', 'utf-8')
    writeFileSync(join(d, '00_总纲.md'), '- [ ] 总纲任务\n', 'utf-8')
    return d
  }

  it('extractPathDate：文件名紧凑日期优先，Day01-1 不误判', () => {
    expect(extractPathDate('Day01-3_1014_周三.md', '01_每周计划/Week01_1012-1018/Day01-3_1014_周三.md')).toEqual({ month: 10, day: 14 })
    expect(extractPathDate('Day01-1.md', 'x/Day01-1.md')).toBeNull()
    expect(extractPathDate('2026-10-14.md', 'plan/2026-10-14.md')).toEqual({ month: 10, day: 14 })
    expect(extractPathDate('10月14日复盘.md', 'x/10月14日复盘.md')).toEqual({ month: 10, day: 14 })
    expect(extractPathDate('a2026b.md', 'x/a2026b.md')).toBeNull() // 年份 20 月越界拒绝
  })

  it('今天有计划文件：只显示今天的，参考资料/总纲/历史日全部排除', async () => {
    const now = new Date()
    const d = mk(now.getMonth() + 1, now.getDate())
    try {
      const tasks = await resolveMarkdownTasks(d)
      expect(tasks.map((t) => t.title)).toEqual(['今天任务A', '今天任务B'])
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it('今天没有文件：取最近一天（前天）', async () => {
    const now = new Date()
    const d = mk(now.getMonth() + 1, now.getDate())
    // 删掉今天的文件，只剩前天的
    const weekDir = join(d, '01_每周计划')
    const weekName = readdirSync(weekDir)[0]
    for (const f of readdirSync(join(weekDir, weekName))) {
      if (f.includes(String(now.getDate()).padStart(2, '0'))) rmSync(join(weekDir, weekName, f))
    }
    try {
      const tasks = await resolveMarkdownTasks(d)
      expect(tasks.map((t) => t.title)).toEqual(['两天前的任务'])
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it('整棵树无日期：保持原行为显示全部', async () => {
    const d = mkdtempSync(join(tmpdir(), 'generic-md-nodate-'))
    writeFileSync(join(d, '总纲.md'), '- [ ] A\n', 'utf-8')
    writeFileSync(join(d, '清单.md'), '- [ ] B\n', 'utf-8')
    try {
      expect((await resolveMarkdownTasks(d)).length).toBe(2)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
})
