/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/// <reference lib="dom.asynciterable" />

export interface TisTableRead {
  headerFound: boolean
  rows: string[][]
}

// Serialized into the TIS frame. Keep helpers inside this function and only return exam columns.
export function inspectTisExamTable(origin: string): TisTableRead {
  const result: TisTableRead = { headerFound: false, rows: [] }
  if (globalThis.origin !== origin || !document.body) return result
  const host = window.frameElement
  if (host && (!host.getClientRects().length || getComputedStyle(host).visibility === 'hidden' || host.closest('[hidden], [aria-hidden=true]'))) return result

  const labels = [['课程代码', '课程编号', '课程号'], ['课程名称'], ['考试类型', '考试类别'], ['考试时间'], ['场地信息', '考试地点', '考场']]
  const headerIndex = (text: string): number => {
    const title = text.normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF▲▼↕↑↓]/g, '')
      .replace(/(?:点击|切换为)?(?:升序|降序|取消排序).*$/, '')
    return labels.findIndex(names => names.includes(title))
  }
  const textOf = (element: Element): string => (element instanceof HTMLElement ? element.innerText : element.textContent ?? '').trim()
  const valueOf = (element: Element): string => textOf(element).slice(0, 240)
  const bounds = (element: Element): DOMRect | null => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible' ? rect : null
  }
  const dateText = /\d{1,2}\s*月\s*\d{1,2}\s*日/

  // A plain table can be read by column number, including Bootstrap's separately rendered header.
  for (const table of document.querySelectorAll('table')) {
    const header = [...(table.tHead?.rows ?? [table.rows[0]])].find(row => row && bounds(row) &&
      new Set([...row.cells].map(cell => headerIndex(textOf(cell))).filter(index => index >= 0)).size === labels.length)
    if (!header) continue
    result.headerFound = true
    const indices = labels.map((_, label) => [...header.cells].findIndex(cell => headerIndex(textOf(cell)) === label))
    const container = table.closest('.fixed-table-header')?.parentElement
    const body = container?.querySelector<HTMLTableElement>('.fixed-table-body table') ?? table
    const rows = [...body.tBodies].flatMap(section => [...section.rows])
    const matching: string[][] = []
    for (const row of rows) {
      if (row === header || row.cells.length !== header.cells.length || !bounds(row)) continue
      matching.push(indices.map(index => valueOf(row.cells[index])))
      if (matching.length > 200) break
    }
    if (matching.length > result.rows.length) result.rows = matching
  }

  // Virtual grids and fixed columns may render headers and rows in different DOM trees.
  // Match the displayed header positions to sibling cells on the same row.
  const headers: { label: number; node: Element; x: number; top: number; bottom: number }[] = []
  const dates: { node: Element; y: number }[] = []
  const dateSeed = /\d{1,2}\s*月|\d{1,2}[:：]\d{2}/
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const node = current.parentElement
    const text = current.textContent ?? ''
    if (!node || !text.trim()) continue
    const label = headerIndex(text)
    if (label < 0 && !dateSeed.test(text)) continue
    const range = document.createRange()
    range.selectNodeContents(current)
    const box = range.getBoundingClientRect()
    if (!box.width || !box.height || !bounds(node)) continue
    if (label >= 0) headers.push({ label, node, x: box.left + box.width / 2, top: box.top, bottom: box.bottom })
    else dates.push({ node, y: box.top + box.height / 2 })
  }

  for (const first of headers.filter(header => header.label === 0)) {
    const columns = [first]
    for (let label = 1; label < labels.length; label++) {
      const next = headers.find(header => header.label === label && header.x > columns.at(-1)!.x &&
        header.top < first.bottom + 3 && header.bottom > first.top - 3)
      if (!next) break
      columns.push(next)
    }
    if (columns.length !== labels.length) continue
    result.headerFound = true
    let wrapper = first.node
    while (wrapper.parentElement && !columns.every(header => wrapper.contains(header.node))) wrapper = wrapper.parentElement
    const encountered = new Set<Element>()
    for (let root: Element | null = wrapper; root; root = root.parentElement) {
      const matching: { row: string[]; y: number }[] = []
      for (const date of dates) {
        if (date.y <= first.bottom || !root.contains(date.node)) continue
        for (let row: Element | null = date.node; row && row !== root; row = row.parentElement) {
          if (encountered.has(row)) break
          if (row.childElementCount < labels.length) continue
          const cells = [...row.children].flatMap(cell => {
            const rect = bounds(cell)
            return rect && rect.top <= date.y && rect.bottom >= date.y ? [{ cell, rect }] : []
          })
          const selected = columns.map(header => cells.find(({ rect }) => rect.left <= header.x && header.x < rect.right)?.cell)
          if (selected.some(cell => !cell) || new Set(selected).size !== labels.length || !selected[3]?.contains(date.node)) continue
          const values = selected.map(cell => valueOf(cell!))
          if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(values[0]) || !values[1] || !values[2] || !dateText.test(values[3])) continue
          encountered.add(row)
          matching.push({ row: values, y: date.y })
          break
        }
        if (matching.length > 200) break
      }
      if (matching.length) {
        if (matching.length > result.rows.length) result.rows = matching.sort((a, b) => a.y - b.y).map(entry => entry.row)
        break
      }
    }
  }
  return result
}
