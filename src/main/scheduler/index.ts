/**
 * 提醒调度器：20 秒轮询每个日程的「今日 occurrence」，到点经 PetBus 让桌宠冒泡。
 * - 每类 repeat 每天至多产生一个 occurrence（none 日期不匹配则无）
 * - 已发记录持久化 userData/fired.json（键 = scheduleId|occurrenceKey|offset），重启不重发
 * - 错过补发：now 落在 [remindAt, remindAt+30min] 内仍补发一次（含启动补发）
 * - snoozedUntil 存在时只按贪睡时间提醒，提醒后清除
 * - 晨间播报每日一次（settings.reminder.morningBriefing），推送前兜底刷新计划快照
 *   （刚启动没开过面板时快照为空，不刷会把计划报成 0 项）
 * 三期增强：
 * - 勿扰时段（reminder.dnd）：时段内日程冒泡跳过（fired 照常记录不补弹），晨报不受限
 * - 系统通知兜底：冒泡发出后 N 分钟（reminder.notifyFallbackMinutes，0=关）仍未完成 →
 *   发系统 Notification（同一 occurrence 只兜底一次），点击打开主面板
 * - 暂停提醒（托盘「暂停提醒 30 分钟」）：pausedUntil 之内日程冒泡/晨报/兜底全部跳过
 */
import { Notification, app } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { type PetBusMessage } from '@shared/ipc'
import type { PlanSnapshot, Schedule } from '@shared/types'
import { examReminderCandidates, isExam } from '@shared/exams'
import { openExams, openPanel } from '../ipc'
import { sendPet } from '../bus'
import { listSchedules, upsertSchedule } from '../schedules/store'
import { loadSettings } from '../store/settings'
import { sendWechat } from '../wechat'
import { buildMorningBriefing, buildWeeklyReport } from '../wechatCore'
import { weekDoneCount, weeklyDoneBreakdown, weeklyStats, weekRangeLabel, upcomingOneOffs, upcomingRecurring } from '../stats'
import { getPlanSnapshot } from '../plans/snapshot'

const TICK_MS = 20_000
/** 错过补发窗口：remindAt 后 30 分钟内仍发 */
const CATCHUP_MS = 30 * 60 * 1000

interface FiredFile {
  version: 1
  /** 键 = scheduleId|occurrenceKey|offset（贪睡为 …|snooze） */
  fired: Record<string, true>
  lastBriefingDate?: string
  lastWeeklyReportDate?: string
}

/** 冒泡已发出、等系统通知兜底的条目（内存态，重启即失——重启后冒泡本身会补发） */
interface PendingNotify {
  scheduleId: string
  occurrence: string
  title: string
  timeText: string
  sentAt: number
  exam: boolean
}

let timer: NodeJS.Timeout | null = null
let firstTick: NodeJS.Timeout | null = null

let firedCache: FiredFile | null = null

// ---------- 计划快照兜底刷新（plans 模块注入，避免 scheduler ↔ plans 循环 import） ----------

let snapshotRefresher: (() => Promise<PlanSnapshot>) | null = null

/** plans 模块注册 ensureFresh：晨报/周报生成前调用，防止快照为空或过期 */
export function setSnapshotRefresher(fn: () => Promise<PlanSnapshot>): void {
  snapshotRefresher = fn
}

/** 汇报用快照：过期（或从未刷新过）时先拉一遍适配器；失败回落现有快照 */
async function snapshotForReports(): Promise<PlanSnapshot> {
  try {
    return (await snapshotRefresher?.()) ?? getPlanSnapshot()
  } catch {
    return getPlanSnapshot()
  }
}

// ---------- 暂停提醒（托盘入口） ----------

let pausedUntil = 0

/** 托盘「暂停提醒」：ts 之前日程冒泡/晨报/系统通知兜底全部跳过 */
export function setPausedUntil(ts: number): void {
  pausedUntil = ts
}

export function isPaused(now: number = Date.now()): boolean {
  return now < pausedUntil
}

/** 剩余分钟数（向上取整，0 = 未暂停），托盘菜单标签用 */
export function pausedRemainingMinutes(now: number = Date.now()): number {
  return Math.max(0, Math.ceil((pausedUntil - now) / 60_000))
}

// ---------- 系统通知兜底 ----------

/** 日程及提醒阶段 → 待兜底条目；非空时托盘显示 ⏰ */
const pending = new Map<string, PendingNotify>()
/** 同一提醒阶段只兜底一次，进程内有效。 */
const notifiedFallback = new Set<string>()

/** 托盘据此显示/恢复 ⏰ 标题 */
export function hasPendingFallback(): boolean {
  return pending.size > 0
}

function firedFile(): string {
  return join(app.getPath('userData'), 'fired.json')
}

function loadFired(): FiredFile {
  if (firedCache) return firedCache
  try {
    const raw = JSON.parse(readFileSync(firedFile(), 'utf-8')) as Partial<FiredFile>
    firedCache = {
      version: 1,
      fired: raw.fired ?? {},
      lastBriefingDate: raw.lastBriefingDate,
      lastWeeklyReportDate: raw.lastWeeklyReportDate
    }
  } catch {
    firedCache = { version: 1, fired: {} }
  }
  return firedCache
}

function saveFired(): void {
  const state = firedCache
  if (!state) return
  // fired 只留近 7 天，防止无限增长；occurrenceKey 前段即本地日期
  const cutoff = Date.now() - 7 * 86_400_000
  for (const key of Object.keys(state.fired)) {
    const occ = key.split('|')[1] ?? ''
    const t = Date.parse(occ)
    if (Number.isFinite(t) && t < cutoff) delete state.fired[key]
  }
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(firedFile(), JSON.stringify(state, null, 2), 'utf-8')
}

function isFired(key: string): boolean {
  return loadFired().fired[key] === true
}

function markFired(key: string): void {
  loadFired().fired[key] = true
  saveFired()
}

function offsetKey(scheduleId: string, occ: string, offset: number): string {
  return `${scheduleId}|${occ}|${offset}`
}

function snoozeKey(scheduleId: string, occ: string): string {
  return `${scheduleId}|${occ}|snooze`
}

function offsetsOf(s: Schedule): number[] {
  return s.remindOffsets.length > 0 ? s.remindOffsets : [0]
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** base 当天该日程的发生时刻键 'YYYY-MM-DDTHH:mm'；不该发生则 null */
function todayOccurrence(s: Schedule, base: Date): string | null {
  if (s.timePrecision === 'week') return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s.time)) return null
  const hh = s.time.slice(11, 13)
  const mm = s.time.slice(14, 16)
  const key = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${hh}:${mm}`
  const type = s.repeat.type
  if (type === 'none') return s.time.slice(0, 10) === key(base).slice(0, 10) ? s.time : null
  if (type === 'daily') return key(base)
  const weekday = base.getDay() === 0 ? 7 : base.getDay()
  if (type === 'weekdays') return weekday <= 5 ? key(base) : null
  if (type === 'weekly') {
    // byDay 缺省时按首次发生时间（s.time）的星期算
    const byDay = s.repeat.byDay ?? (new Date(s.time).getDay() || 7)
    return weekday === byDay ? key(base) : null
  }
  return null
}

// ---------- 勿扰时段 ----------

function parseHm(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim())
  if (!m) return null
  const h = Number(m[1])
  const mm = Number(m[2])
  if (h > 23 || mm > 59) return null
  return h * 60 + mm
}

/** 当前时刻是否落在勿扰时段内（from/to 为 HH:mm；支持跨零点如 23:00~07:00） */
export function inDnd(now: Date): boolean {
  const dnd = loadSettings().reminder.dnd
  if (!dnd?.enabled) return false
  const from = parseHm(dnd.from)
  const to = parseHm(dnd.to)
  if (from === null || to === null || from === to) return false
  const cur = now.getHours() * 60 + now.getMinutes()
  if (from < to) return cur >= from && cur < to
  return cur >= from || cur < to // 跨零点：23:00~07:00 = [23:00,24:00) ∪ [00:00,07:00)
}

// ---------- 冒泡与兜底 ----------

function sendReminder(s: Schedule, occ: string): void {
  const timeText = occ.replace('T', ' ')
  const exam = isExam(s)
  const title = exam && s.exam?.room ? `${s.title} · ${s.exam.room}` : s.title
  sendPet({ type: 'reminder', title, timeText: exam ? occ.slice(11) : timeText, scheduleId: s.id, occurrenceKey: occ } satisfies PetBusMessage)
  pushReminder(`⏰ 提醒：${title}`, `${timeText} 快到点了，别忘记～`)
  queueFallback(`${s.id}|${occ}`, { scheduleId: s.id, occurrence: occ, title, timeText, exam, sentAt: Date.now() })
}

function pushReminder(title: string, text: string): void {
  // 微信推送：提前提醒触发的这一刻就推（人到不到电脑前都能提前收到）。
  // 勿扰时段只管本机冒泡不打扰，手机推送照发；托盘「暂停提醒」是用户明确要安静，全部跳过。
  const wechat = loadSettings().reminder.wechat
  if (wechat && wechat.channel !== 'off' && !isPaused()) {
    void sendWechat(title, text).catch(() => {})
  }
}

function queueFallback(key: string, item: PendingNotify): void {
  // 记入兜底待办（勿扰/暂停路径不会走到这里）；notifyFallbackMinutes=0 表示关闭兜底
  const minutes = loadSettings().reminder.notifyFallbackMinutes ?? 5
  if (minutes > 0 && !notifiedFallback.has(key)) {
    pending.set(key, item)
  }
}

/** 检查兜底：pending 超时且 occurrence 未完成 → 发系统通知，点击打开主面板 */
function checkPendingFallback(now: Date): void {
  const minutes = loadSettings().reminder.notifyFallbackMinutes ?? 5
  if (minutes <= 0) {
    pending.clear()
    return
  }
  for (const [key, p] of pending) {
    if (notifiedFallback.has(key)) {
      pending.delete(key)
      continue
    }
    if (now.getTime() - p.sentAt < minutes * 60_000) continue
    const s = listSchedules().find((x) => x.id === p.scheduleId)
    if (!s || s.doneOccurrences.includes(p.occurrence) || (p.exam && (!isExam(s) || todayOccurrence(s, new Date(p.occurrence)) !== p.occurrence))) {
      pending.delete(key) // 已完成或日程已删：不弹也不兜底
      continue
    }
    notifiedFallback.add(key)
    pending.delete(key)
    const notice = new Notification({ title: 'timescale', body: [p.timeText, p.title].filter(Boolean).join(' ') })
    notice.on('click', () => p.exam ? openExams() : openPanel())
    notice.show()
  }
}

const WEEKDAY_CN = '日一二三四五六'

/** 计划任务按工作区分组（只含未完成），每组带待办数/核心数/最多 2 条抽样文案 */
function planGroupsOf(snap: PlanSnapshot): { name: string; pending: number; core: number; samples: string[] }[] {
  const map = new Map<string, { name: string; pending: number; core: number; samples: string[] }>()
  for (const t of snap.workspaces.flatMap((w) => w.tasks)) {
    if (t.done) continue
    let g = map.get(t.workspace)
    if (!g) {
      g = { name: t.workspace, pending: 0, core: 0, samples: [] }
      map.set(t.workspace, g)
    }
    g.pending += 1
    if (t.priority === 'core') g.core += 1
    if (g.samples.length < 2) {
      const dur = t.duration ? `（${t.duration}）` : ''
      g.samples.push(`${t.priority === 'core' ? '🔴' : ''}${t.title}${dur}`)
    }
  }
  return [...map.values()]
}

/** 晨间播报：当日首次越过设置时刻时发一次（先标记当日已发再异步组装，防 20s 轮询竞态重复发） */
async function morningBriefing(now: Date): Promise<void> {
  const state = loadFired()
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  if (state.lastBriefingDate === today) return
  const mb = loadSettings().reminder.morningBriefing
  if (!mb.enabled) return
  const [hh, mm] = mb.time.split(':')
  const h = Number(hh)
  if (!Number.isFinite(h)) return
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, Number(mm) || 0)
  if (now.getTime() < at.getTime()) return
  state.lastBriefingDate = today
  saveFired()

  // 今日未完成日程，按发生时间升序
  const todays = listSchedules()
    .map((s) => ({ s, occ: todayOccurrence(s, now) }))
    .filter((x): x is { s: Schedule; occ: string } => x.occ !== null && !x.s.doneOccurrences.includes(x.occ))
    .sort((a, b) => a.occ.localeCompare(b.occ))
  const scheduleLines = todays.map((x) => ({ time: x.s.allDay ? '全天' : x.occ.slice(11, 16), title: x.s.title }))

  // 计划快照兜底刷新：刚启动没开过面板时快照为空，不刷会把计划报成 0 项
  const planGroups = planGroupsOf(await snapshotForReports())
  const planCount = planGroups.reduce((n, g) => n + g.pending, 0)

  // 桌宠冒泡：日程优先逐条列；今天没日程则列工作区待办摘要；全空给一句宽慰
  const bubbleLines =
    scheduleLines.length > 0
      ? scheduleLines.slice(0, 3).map((x) => `${x.time} ${x.title}`)
      : planGroups.length > 0
        ? planGroups.slice(0, 2).map((g) => `${g.name} 还有 ${g.pending} 项`)
        : ['今天没有安排，好好休息喵～']
  sendPet({
    type: 'morningBriefing',
    scheduleCount: scheduleLines.length,
    planCount,
    lines: bubbleLines
  })

  // 微信晨报：日程逐条 + 计划按工作区分组抽样（跟随晨间播报开关；勿扰/暂停语义与本机一致）
  const wechat = loadSettings().reminder.wechat
  if (wechat && wechat.channel !== 'off' && !isPaused()) {
    const brief = buildMorningBriefing({
      dateLabel: `${now.getMonth() + 1}月${now.getDate()}日 周${WEEKDAY_CN[now.getDay()]}`,
      schedules: scheduleLines,
      plans: planGroups.map((g) => ({ name: g.name, pending: g.pending, samples: g.samples }))
    })
    void sendWechat(brief.title, brief.text).catch(() => {})
  }
}

/** 周报：每周日越过设置时刻推一次微信（channel 配置了才生效；当日已发跳过，持久化） */
async function weeklyReport(now: Date): Promise<void> {
  const cfg = loadSettings().reminder.wechat
  if (!cfg || cfg.channel === 'off' || !cfg.weekly?.enabled) return
  if (isPaused()) return
  if (now.getDay() !== 0) return // 周日
  const state = loadFired()
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  if (state.lastWeeklyReportDate === today) return
  const [hh, mm] = (cfg.weekly.time ?? '21:00').split(':')
  const h = Number(hh)
  if (!Number.isFinite(h)) return
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, Number(mm) || 0)
  if (now.getTime() < at.getTime()) return

  const items = listSchedules()
  const statsNow = weeklyStats(items, now)
  // 待办快照兜底刷新（同晨报：快照为空/过期会把待办报成 0）
  const planGroups = planGroupsOf(await snapshotForReports())
  const report = buildWeeklyReport({
    weekRange: weekRangeLabel(now),
    weekDone: weekDoneCount(items, now),
    streak: statsNow.streak,
    days: statsNow.days,
    topDone: weeklyDoneBreakdown(items, now),
    workspaces: planGroups.map((g) => ({ name: g.name, pending: g.pending, core: g.core })),
    upcoming: [...upcomingRecurring(items), ...upcomingOneOffs(items, now)].slice(0, 6)
  })
  // 尽力而为：先标记当日已发（失败不重试轰炸），发送结果只记日志
  state.lastWeeklyReportDate = today
  saveFired()
  void sendWechat(report.title, report.text)
    .then((r) => {
      if (!r.ok) console.warn('[wechat] 周报推送失败：', r.error)
    })
    .catch(() => {})
}

function tick(): void {
  // 暂停提醒：日程冒泡、晨报、系统通知兜底全部跳过
  if (isPaused()) return
  const now = new Date()
  const dnd = inDnd(now)
  const examLines: string[] = []
  for (const s of listSchedules()) {
    for (const reminder of examReminderCandidates(s, now)) {
      const { occurrence, kind, at, until } = reminder
      const timestamp = now.getTime()
      const key = `${s.id}|${occurrence}|exam-${kind}`
      if (!(timestamp >= at && timestamp <= at + CATCHUP_MS && timestamp < until) || isFired(key)) continue
      markFired(key)
      if (dnd) continue
      const title = `${kind === 'prepare' ? '考前准备' : '该出发了'} · ${s.title}`
      const details = [s.allDay ? '时间待定' : occurrence.slice(11), s.exam?.room,
        kind === 'prepare' && s.exam?.supplies ? `带上${s.exam.supplies}` : ''].filter(Boolean).join(' · ')
      examLines.push(`${title}\n${details}`)
      pushReminder(title, `${occurrence.slice(0, 10)} · ${details}`)
      queueFallback(key, { scheduleId: s.id, occurrence, title: `${title} · ${details}`, timeText: '', exam: true, sentAt: timestamp })
    }
    // 全天日程只定日期不定钟点：不参与定时提醒（出现在晨报与今日列表即可），也不受贪睡影响
    if (s.allDay) continue
    const occ = todayOccurrence(s, now)
    if (!occ || s.doneOccurrences.includes(occ)) continue
    const occMs = Date.parse(occ)

    // 贪睡活跃期：只按 snoozedUntil 提醒这一次；原偏移一并标记，
    // 防止贪睡清除后 offset 落在补发窗口里被再次发出
    if (s.snoozedUntil) {
      const snoozeMs = Date.parse(s.snoozedUntil)
      const key = snoozeKey(s.id, occ)
      if (
        Number.isFinite(snoozeMs) &&
        !isFired(key) &&
        now.getTime() >= snoozeMs &&
        now.getTime() <= snoozeMs + CATCHUP_MS
      ) {
        // 勿扰时段：不冒泡（fired 照常记录，不补弹）
        markFired(key)
        for (const off of offsetsOf(s)) markFired(offsetKey(s.id, occ, off))
        if (!dnd) sendReminder(s, occ)
        s.snoozedUntil = undefined
        upsertSchedule(s)
      }
      continue
    }

    for (const off of offsetsOf(s)) {
      const remindMs = occMs - off * 60_000
      const key = offsetKey(s.id, occ, off)
      if (isFired(key)) continue
      // 窗口 = [remindAt, remindAt+30min]：不用 occurrence 收口，否则 offset=0 时窗口宽度为 0 永远打不中
      if (now.getTime() >= remindMs && now.getTime() <= remindMs + CATCHUP_MS) {
        // 勿扰时段：不冒泡（fired 照常记录，不补弹）
        markFired(key)
        if (!dnd) sendReminder(s, occ)
      }
    }
  }
  if (examLines.length) sendPet({ type: 'examReminder', lines: examLines })
  checkPendingFallback(now)
  void morningBriefing(now).catch(() => {}) // 晨间播报不受勿扰限制（这是「开始一天」的主动播报，不是打扰）
  void weeklyReport(now).catch(() => {}) // 周日周报（微信生态闭环）
}

export function startScheduler(): void {
  if (timer || firstTick) return
  // 首拍延后 5s：app whenReady 阶段桌宠窗尚未加载完，立即跑的启动补发/晨报冒泡会无人接收；
  // 提醒本身有 30 分钟补发窗，延 5s 无损
  firstTick = setTimeout(() => {
    firstTick = null
    tick()
    timer = setInterval(tick, TICK_MS)
  }, 5_000)
}

export function stopScheduler(): void {
  if (firstTick) {
    clearTimeout(firstTick)
    firstTick = null
  }
  if (timer) clearInterval(timer)
  timer = null
}
