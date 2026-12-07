/** 周待定事项以周一零点归档；只接受真实的本地日期与时刻。 */
export function weekAnchor(time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time)) return null
  const date = new Date(time)
  if (!Number.isFinite(date.getTime()) || date.getFullYear() !== Number(time.slice(0, 4)) ||
    date.getMonth() + 1 !== Number(time.slice(5, 7)) || date.getDate() !== Number(time.slice(8, 10)) ||
    Number(time.slice(11, 13)) > 23 || Number(time.slice(14, 16)) > 59) return null
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00`
}
