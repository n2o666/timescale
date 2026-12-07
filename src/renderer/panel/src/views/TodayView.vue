<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { PanelBusMessage, PlanSnapshot, PlanTask, PomodoroState, Schedule, WeeklyStats } from '@shared/types'
import { examMinutesText, examOccurrences, examSlotText } from '@shared/exams'
import { useScheduleTags } from '@renderer/shared/useScheduleTags'
import TagBadge from '@renderer/shared/TagBadge.vue'
import PomodoroFocus from '../components/PomodoroFocus.vue'

const { tags } = useScheduleTags()
let stopPanel: (() => void) | undefined

// App.vue 的快速录入条保存成功后递增 refreshKey → 这里重新 load()
const props = defineProps<{ refreshKey?: number; focusTimerKey?: number; reviewFocusKey?: number }>()
const emit = defineEmits<{ 'open-exams': [] }>()
const timerCard = ref<HTMLElement | null>(null)
function scrollToTimer(): void { timerCard.value?.scrollIntoView({ block: 'nearest' }) }
watch(() => props.focusTimerKey, scrollToTimer, { flush: 'post' })
onMounted(() => { if (props.focusTimerKey) scrollToTimer() })
watch(
  () => props.refreshKey,
  () => {
    void load()
  }
)

const schedules = ref<Schedule[]>([])
const examNow = ref(new Date())
let examTicker: ReturnType<typeof setInterval> | undefined
const examDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
const nextExam = computed(() => {
  const exams = examOccurrences(schedules.value, examNow.value)
  return exams.find(e => e.days || e.schedule.allDay || (e.end ?? Date.parse(e.time)) >= +examNow.value) ?? exams[0]
})
const examCountdown = computed(() => {
  const exam = nextExam.value
  if (!exam) return ''
  if (exam.schedule.allDay) return exam.days ? `还有 ${exam.days} 天` : '今天考试'
  const start = Date.parse(exam.time)
  const minutes = Math.ceil((start - +examNow.value) / 60_000)
  if (minutes <= 0) return exam.end && +examNow.value < exam.end ? '正在考试' : '已开考'
  if (minutes < 180) return `还有 ${examMinutesText(minutes)}`
  return exam.days ? `还有 ${exam.days} 天` : `今天 ${exam.time.slice(11)} 开考`
})
const snapshot = ref<PlanSnapshot>({ workspaces: [], updatedAt: 0 })
const stats = ref<WeeklyStats | null>(null)
const loading = ref(false)
/** 手动展开过的工作区（v-model 之外的“用户动过”标记，避免刷新时折叠状态跳动） */
const collapsed = ref<Record<string, boolean>>({})

const pad = (n: number): string => String(n).padStart(2, '0')

/** 今日 occurrence 键，与主进程 scheduler 同一套规则（每类 repeat 每天至多一个 occurrence） */
function occurrenceForToday(s: Schedule, base: Date): string | null {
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
    const byDay = s.repeat.byDay ?? (new Date(s.time).getDay() || 7)
    return weekday === byDay ? key(base) : null
  }
  return null
}

onMounted(() => {
  void load()
  examTicker = setInterval(() => { examNow.value = new Date() }, 15_000)
  stopPanel = window.api.onPanelBus(handlePanelMsg)
  void window.api
    .pomodoro.get()
    .then((state) => {
      pomoPreset.value = POMO_PRESETS.find((preset) => preset.work === state.workMinutes && preset.rest === state.breakMinutes)
        ?? POMO_PRESETS[1]
      pomo.value = state
      if (props.reviewFocusKey) focusScreen.value?.open()
    })
    .catch(() => {})
})

onUnmounted(() => {
  stopPanel?.()
  clearInterval(examTicker)
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const [ss, snap, wk] = await Promise.all([
      window.api.schedules.list(),
      // 计划 IPC 由并行任务接通，未接通时降级为空快照
      window.api.plans.getToday().catch(() => ({ workspaces: [], updatedAt: 0 }) as PlanSnapshot),
      // 统计 IPC 未接通时降级为不显示统计卡
      window.api.stats.weekly().catch(() => null)
    ])
    schedules.value = ss
    snapshot.value = snap
    if (wk) stats.value = wk
  } finally {
    loading.value = false
  }
}

// ---- 问候与日期 ----

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 5) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 13) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})

const dateText = computed(() => {
  const d = new Date()
  return `${d.getMonth() + 1}月${d.getDate()}日 星期${'日一二三四五六'[d.getDay()]}`
})

// ---- 日程 ----

interface ScheduleEntry {
  tagId?: string
  key: string
  occ: string
  time: string
  /** 时间段终点 HH:mm（无时间段为空串；跨零点终点为次日，仍按 HH:mm 显示） */
  end: string
  /** 全天日程：显示「全天」，不参与「接下来」与逾期判断 */
  allDay: boolean
  title: string
  done: boolean
  timetable?: Schedule['timetable']
  /** 距现在的分钟数（负 = 已过） */
  minutesFromNow: number
}

const scheduleEntries = computed<ScheduleEntry[]>(() => {
  const now = new Date()
  return schedules.value
    .map((s) => ({ s, occ: occurrenceForToday(s, now) }))
    .filter((x): x is { s: Schedule; occ: string } => x.occ !== null)
    .map((x) => ({
      key: `${x.s.id}|${x.occ}`,
      occ: x.occ,
      time: x.s.allDay ? '全天' : x.occ.slice(11, 16),
      end: x.s.allDay || !x.s.endTime || x.s.endTime <= x.occ ? '' : x.s.endTime.slice(11, 16),
      allDay: x.s.allDay === true,
      title: x.s.title,
      tagId: x.s.tagId,
      done: x.s.doneOccurrences.includes(x.occ),
      timetable: x.s.timetable,
      minutesFromNow: Math.round((new Date(x.occ).getTime() - now.getTime()) / 60000)
    }))
    // 按 occ 排序（同时钟点字符序即时间序）：全天 00:00 自然置顶
    .sort((a, b) => a.occ.localeCompare(b.occ))
})

/** 「接下来」主卡：今天最近的一条未完成日程（含进行中）；全天日程只进列表不占主卡 */
const nextUp = computed<ScheduleEntry | null>(() => {
  const pending = scheduleEntries.value.filter((e) => !e.done && !e.allDay && (!e.timetable || Date.parse(e.occ.slice(0, 10) + 'T' + e.end) > Date.now()))
  return pending.find((e) => e.minutesFromNow >= -60) ?? pending[0] ?? null
})
const nextIsLive = computed(() => nextUp.value !== null && (nextUp.value.timetable || nextUp.value.minutesFromNow >= -60) && nextUp.value.minutesFromNow < 0)

/** 列表去掉主卡那条（避免同一条日程出现两次；主卡上可直接勾完成） */
const listEntries = computed<ScheduleEntry[]>(() =>
  scheduleEntries.value.filter((e) => e.key !== nextUp.value?.key && !(e.done && e.key.startsWith('blackboard:')))
)

const allSchedulesDone = computed(
  () => scheduleEntries.value.some((e) => !e.timetable) && scheduleEntries.value.every((e) => e.timetable || e.done)
)

function countdownText(e: ScheduleEntry): string {
  if (e.minutesFromNow < -60) return '已过'
  if (e.minutesFromNow < 0) return '进行中'
  if (e.minutesFromNow < 60) return `${e.minutesFromNow} 分钟后`
  const h = Math.floor(e.minutesFromNow / 60)
  return `${h} 小时后`
}

/** 逾期：已到点但未完成（标题/时间标红警示）；全天日程当天任何时候都不算逾期 */
function isOverdue(e: ScheduleEntry): boolean {
  return !e.timetable && !e.allDay && e.minutesFromNow < 0 && !e.done
}

const POMO_PRESETS = [{ work: 15, rest: 3 }, { work: 25, rest: 5 }, { work: 50, rest: 10 }]
const pomoPreset = ref(POMO_PRESETS[1])
const pomoGoal = ref('')
const pomo = ref<PomodoroState | null>(null)
const focusScreen = ref<InstanceType<typeof PomodoroFocus> | null>(null)
function startFocus(): void {
  focusScreen.value?.open()
  void updatePomo('start')
}
const pomoPending = ref(false)
const pomoError = ref('')
const pomoNow = ref(Date.now())
const pomoPaused = computed(() => pomo.value?.pausedMs != null)
const pomoActive = computed(() => pomo.value !== null && pomo.value.phase !== 'idle')
const pomoOnBreak = computed(() => pomo.value?.phase === 'break')
const pomoLabel = computed(() => {
  if (pomoPaused.value) return pomoOnBreak.value ? '休息已暂停' : '专注已暂停'
  return pomoOnBreak.value ? '休息中' : '专注中'
})
const pomoRemain = computed(() => {
  const end = pomo.value?.endsAt
  const ms = pomo.value?.pausedMs ?? (end != null ? end - pomoNow.value : 0)
  return Math.max(0, Math.ceil(ms / 1000))
})
const pomoRemainText = computed(() => `${pad(Math.floor(pomoRemain.value / 60))}:${pad(pomoRemain.value % 60)}`)
const pomoTotal = computed(() => (pomoOnBreak.value ? pomo.value?.breakMinutes ?? 5 : pomo.value?.workMinutes ?? 25) * 60)

watch(pomo, (state, _, onCleanup) => {
  pomoNow.value = Date.now()
  if (state?.endsAt == null) return
  const ticker = setInterval(() => { pomoNow.value = Date.now() }, 250)
  onCleanup(() => clearInterval(ticker))
})

function handlePanelMsg(msg: PanelBusMessage): void {
  if (msg.type === 'pomodoro') pomo.value = msg.state
  else if (msg.type === 'pomodoroBackground') focusScreen.value?.collapse()
}

async function updatePomo(action: 'start' | 'pause' | 'resume' | 'stop'): Promise<void> {
  if (pomoPending.value) return
  pomoPending.value = true
  pomoError.value = ''
  try {
    const api = window.api.pomodoro
    const { work, rest } = pomoPreset.value
    pomo.value = await (action === 'start' ? api.start(work, rest, pomoGoal.value) : api[action]())
    if (action === 'start') pomoGoal.value = ''
  } catch {
    pomoError.value = '操作失败，请重试。'
  } finally {
    pomoPending.value = false
  }
}

async function showFloatingTimer(): Promise<void> {
  if (pomoPending.value) return
  pomoPending.value = true
  pomoError.value = ''
  try { await window.api.pomodoro.showFloat() }
  catch { pomoError.value = '悬浮时钟打开失败，请重试。' }
  finally { pomoPending.value = false }
}

// ---- 最近 7 天统计（纯 CSS 竖条） ----

/** weekday 0=周日 */
const WEEKDAY_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
/** 竖条高度比例基准：8 条封顶 */
const WEEKLY_BAR_MAX = 8
const WEEKLY_BAR_PX = 56

function barHeight(n: number): string {
  if (n <= 0) return '4px'
  return `${Math.max(4, Math.round((Math.min(n, WEEKLY_BAR_MAX) / WEEKLY_BAR_MAX) * WEEKLY_BAR_PX))}px`
}

function weekdayLabel(w: number): string {
  return WEEKDAY_LABEL[w] ?? ''
}

const weekAllZero = computed(() => (stats.value?.days ?? []).every((d) => d.schedulesDone === 0))

// ---- 计划 ----

interface PlanEntry {
  key: string
  title: string
  done: boolean
  task?: PlanTask
}

interface PlanGroup {
  name: string
  entries: PlanEntry[]
  doneCount: number
}

/** 展示用清理：去掉源文件里的 markdown 强调符号，读起来不扎眼（源文件不动） */
function cleanTitle(s: string): string {
  return s
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const planGroups = computed<PlanGroup[]>(() =>
  (snapshot.value?.workspaces ?? [])
    .filter((w) => w.tasks.length > 0)
    .map((w) => {
      const entries = w.tasks.map((t) => ({
        key: t.id,
        title: cleanTitle(t.title),
        done: t.done,
        task: t
      }))
      return {
        name: w.name,
        entries,
        doneCount: entries.filter((e) => e.done).length
      }
    })
)

const planCount = computed(() => planGroups.value.reduce((n, g) => n + g.entries.length, 0))
const planDoneCount = computed(() => planGroups.value.reduce((n, g) => n + g.doneCount, 0))
const planPercent = computed(() => (planCount.value ? Math.round((planDoneCount.value / planCount.value) * 100) : 0))

const scheduleCount = computed(() => scheduleEntries.value.length)
const isEmpty = computed(() => scheduleCount.value === 0 && planCount.value === 0)

async function toggleSchedule(e: ScheduleEntry): Promise<void> {
  const i = e.key.indexOf('|')
  await window.api.schedules.toggleDone(e.key.slice(0, i), e.key.slice(i + 1))
  await load()
}

async function togglePlan(e: PlanEntry): Promise<void> {
  if (!e.task) return
  // PlansToggle 以 task.done 为目标状态（与 PlansView 一致）：必须传翻转后的值，
  // 原样传快照任务会变成无变化的 no-op
  await window.api.plans.toggle({ ...e.task, done: !e.task.done }).catch(() => false)
  await load()
}
</script>

<template>
  <div class="page">
    <header class="hero">
      <div class="hero-copy">
        <h1 class="greeting">{{ greeting }}</h1>
        <p class="date">{{ dateText }}<template v-if="scheduleCount"> · {{ scheduleCount }} 个日程</template><template v-if="planCount"> · {{ planCount }} 项计划</template></p>
      </div>
      <button class="refresh" :disabled="loading" title="刷新" @click="load">{{ loading ? '…' : '刷新' }}</button>
    </header>

    <button v-if="nextExam" type="button" class="exam-preview" @click="emit('open-exams')">
      <span class="exam-preview-info">
        <span class="exam-preview-label">最近考试</span>
        <strong>{{ nextExam.schedule.title }}</strong>
        <span>{{ examDate.format(new Date(nextExam.time)) }} · {{ examSlotText(nextExam) }}<template v-if="nextExam.schedule.exam?.room"> · {{ nextExam.schedule.exam.room }}</template></span>
        <span v-if="nextExam.days === 0 && (nextExam.schedule.exam?.seat || nextExam.schedule.exam?.departure)">
          <template v-if="nextExam.schedule.exam?.seat">座位 {{ nextExam.schedule.exam.seat }}</template><template v-if="nextExam.schedule.exam?.seat && nextExam.schedule.exam?.departure"> · </template><template v-if="nextExam.schedule.exam?.departure">建议 {{ nextExam.schedule.exam.departure }} 出发</template>
        </span>
        <span v-if="nextExam.days === 0 && nextExam.schedule.exam?.supplies">必带 {{ nextExam.schedule.exam.supplies }}</span>
      </span>
      <span class="exam-preview-count"><strong>{{ examCountdown }}</strong><span>查看考试看板 →</span></span>
    </button>

    <section
      v-if="nextUp"
      class="next"
      :class="{ live: nextIsLive, overdue: isOverdue(nextUp) }"
    >
      <div class="next-label">
        {{ nextIsLive ? '进行中' : nextUp.minutesFromNow < 0 ? '待处理' : '接下来' }}
      </div>
      <div class="next-main">
        <span class="next-time">{{ nextUp.end ? `${nextUp.time}-${nextUp.end}` : nextUp.time }}</span>
        <span class="next-title" :title="nextUp.title">{{ nextUp.title }}</span>
        <span v-if="nextUp.timetable" class="lesson-label">{{ nextUp.timetable.room || '课程' }}</span>
        <TagBadge v-else :tags="tags" :tag-id="nextUp.tagId" />
      </div>
      <div class="next-side">
        <span class="countdown" :class="{ over: nextUp.minutesFromNow < -60 && !nextUp.done && !nextIsLive }">
          {{ nextIsLive ? '进行中' : countdownText(nextUp) }}
        </span>
        <button v-if="!nextUp.timetable" class="check big" :class="{ checked: nextUp.done }" title="完成 / 取消完成" @click="toggleSchedule(nextUp)">
          <span v-if="nextUp.done">✓</span>
        </button>
      </div>
    </section>
    <p v-else-if="allSchedulesDone" class="all-done">今天的日程都完成啦 🎉</p>


    <section ref="timerCard" class="block" aria-labelledby="pomo-title">
      <div class="block-head">
        <h2 id="pomo-title" class="block-title"><button class="pomo-open-title" @click="focusScreen?.open()">番茄钟</button></h2>
        <span v-if="pomo?.cycles" class="pomo-meta">已完成 {{ pomo.cycles }} 轮专注</span>
        <button class="pomo-expand" @click="focusScreen?.open()">全屏专注 ↗</button>
      </div>
      <div v-if="pomoActive" class="card pomo" :class="{ 'pomo-break': pomoOnBreak }">
        <div class="pomo-row">
          <button class="pomo-status pomo-open-clock" title="打开全屏倒计时" @click="focusScreen?.open()">
            <span class="pomo-state" role="status">{{ pomoLabel }}</span>
            <span class="pomo-time" role="timer" aria-label="剩余时间">{{ pomoRemainText }}</span>
            <span v-if="pomo?.goal" class="pomo-goal">{{ pomo.goal }}</span>
          </button>
          <div class="pomo-actions">
            <button class="pomo-btn pomo-float" :disabled="pomoPending" @click="showFloatingTimer">悬浮时钟</button>
            <button class="pomo-btn" :disabled="pomoPending" @click="updatePomo('stop')">
              {{ pomoOnBreak ? '跳过休息' : '结束专注' }}
            </button>
            <button
              class="pomo-btn"
              :class="{ primary: pomoPaused }"
              :disabled="pomoPending"
              @click="updatePomo(pomoPaused ? 'resume' : 'pause')"
            >{{ pomoPaused ? '继续' : '暂停' }}</button>
          </div>
        </div>
        <progress class="pomo-progress" :max="pomoTotal" :value="Math.max(0, pomoTotal - pomoRemain)" aria-label="当前阶段进度" />
      </div>
      <form v-else class="card pomo pomo-row" @submit.prevent="startFocus">
        <input v-model="pomoGoal" class="pomo-field pomo-input" aria-label="本轮专注目标（可选）" maxlength="100" placeholder="这轮想完成什么？（可选）" />
        <div class="pomo-actions">
          <select v-model="pomoPreset" class="pomo-field" aria-label="专注和休息时长">
            <option v-for="preset in POMO_PRESETS" :key="preset.work" :value="preset">
              {{ preset.work }} 分钟专注 · {{ preset.rest }} 分钟休息
            </option>
          </select>
          <button class="pomo-btn primary" type="submit" :disabled="pomoPending">开始专注</button>
        </div>
      </form>
      <p v-if="pomoError" class="pomo-error" role="alert">{{ pomoError }}</p>
      <PomodoroFocus ref="focusScreen" :state="pomo" :remaining="pomoRemain" :total="pomoTotal" :pending="pomoPending" :error="pomoError" :work-minutes="pomoPreset.work" :goal="pomoGoal" @action="updatePomo" @show-float="showFloatingTimer" />
    </section>

    <p v-if="isEmpty" class="empty">今天暂无日程或计划</p>

    <!-- 次：今日日程（全部） -->
    <section v-if="listEntries.length" class="block">
      <h2 class="block-title">今日日程</h2>
      <div class="card">
        <div v-for="e in listEntries" :key="e.key" class="row" :class="{ done: e.done, overdue: isOverdue(e) }">
          <button v-if="!e.timetable" class="check" :class="{ checked: e.done }" title="完成 / 取消完成" @click="toggleSchedule(e)">
            <span v-if="e.done">✓</span>
          </button>
          <span class="row-time">{{ e.end ? `${e.time}-${e.end}` : e.time }}</span>
          <span class="row-title">{{ e.title }}<small v-if="e.timetable" class="lesson-label"> · {{ e.timetable.room || '课程' }}</small></span>
          <TagBadge v-if="!e.timetable" :tags="tags" :tag-id="e.tagId" />
        </div>
      </div>
    </section>

    <!-- 次：今日计划（进度 + 分组折叠） -->
    <section v-if="planGroups.length" class="block">
      <div class="block-head">
        <h2 class="block-title">今日计划</h2>
        <span class="progress-num">{{ planDoneCount }}/{{ planCount }} · {{ planPercent }}%</span>
      </div>
      <div class="progress"><div class="progress-bar" :style="{ width: `${planPercent}%` }" /></div>

      <div v-for="g in planGroups" :key="g.name" class="group">
        <button class="group-head" @click="collapsed[g.name] = !collapsed[g.name]">
          <span class="chevron" :class="{ open: !collapsed[g.name] }">▸</span>
          <span class="group-name">{{ g.name }}</span>
          <span class="group-count">{{ g.doneCount }}/{{ g.entries.length }}</span>
        </button>
        <div v-if="!collapsed[g.name]" class="card">
          <!-- 完成的任务自动从列表删除（计数仍含已完成，作为当日进度记录） -->
          <div v-for="e in g.entries.filter((x) => !x.done)" :key="e.key" class="row slim" :class="{ done: e.done }">
            <button class="check" :class="{ checked: e.done }" title="完成 / 取消完成" @click="togglePlan(e)">
              <span v-if="e.done">✓</span>
            </button>
            <span class="row-title">{{ e.title }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 尾：最近 7 天统计（纯 CSS 竖条，不引图表库） -->
    <section v-if="stats" class="block">
      <h2 class="block-title">最近 7 天</h2>
      <div class="card weekly">
        <div class="weekly-bars">
          <div v-for="d in stats.days" :key="d.date" class="weekly-col">
            <div
              class="weekly-bar"
              :class="{ zero: d.schedulesDone === 0 }"
              :style="{ height: barHeight(d.schedulesDone) }"
            />
            <span class="weekly-day">{{ weekdayLabel(d.weekday) }}</span>
          </div>
        </div>
        <p v-if="stats.streak > 0" class="weekly-note">连续打卡 {{ stats.streak }} 天 🔥</p>
        <p v-else-if="weekAllZero" class="weekly-note">最近 7 天还没有完成记录</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.exam-preview {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 14px;
  padding: 16px 20px; text-align: start; border: 1px solid var(--panel-input-border); border-radius: 16px; cursor: pointer;
  background: linear-gradient(115deg, var(--panel-accent-soft), var(--panel-card) 85%); color: var(--panel-fg);
}
.exam-preview:hover { border-color: var(--panel-accent); }
.exam-preview-info, .exam-preview-count { min-width: 0; display: grid; gap: 5px; font-size: 12px; color: var(--panel-muted); overflow-wrap: anywhere; }
.exam-preview-info strong { color: var(--panel-fg); font-size: 19px; }
.exam-preview-label, .exam-preview-count strong { color: var(--panel-accent); }
.exam-preview-count strong { font-size: clamp(18px, 3vw, 28px); font-variant-numeric: tabular-nums; }
.exam-preview-count { justify-items: end; margin-inline-start: auto; }
.lesson-label { color: var(--panel-muted); font-size: 11px; }
.page {
  max-width: 1100px;
  margin: 0 auto;
  padding: 24px var(--page-gutter) 36px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* ---- 问候 hero：页面唯一的大字区，建立“这是今天”的语境 ---- */
.hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.hero-copy { display: flex; flex-direction: column; gap: 5px; }

.greeting {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -.6px;
  line-height: 1.25;
  color: var(--panel-fg);
}

.date {
  margin: 0;
  font-size: 13px;
  color: var(--panel-muted);
}

.refresh {
  flex: none;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 12px;
  color: var(--panel-fg);
  cursor: pointer;
}

.refresh:hover:not(:disabled) {
  background: var(--panel-hover);
}

.refresh:disabled {
  opacity: 0.5;
  cursor: default;
}

/* ---- 「接下来」主卡：唯一的强调色卡片，页面视觉焦点 ---- */
.next {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px 16px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--panel-accent-soft);
  border: 1px solid var(--panel-card-border);
}

.next.live {
  background: linear-gradient(135deg, rgba(255, 149, 0, 0.16), rgba(255, 149, 0, 0.07));
  border-color: rgba(255, 149, 0, 0.35);
}

.next-label {
  grid-column: 1;
  font-size: 12px;
  font-weight: 600;
  color: var(--panel-accent);
}

.next.live .next-label {
  color: #ff9500;
}

.next-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.next-time {
  flex: none;
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--panel-fg);
}

.next-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--panel-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.next-side {
  grid-column: 2;
  grid-row: 1 / span 2;
  display: flex;
  align-items: center;
  gap: 12px;
}

.countdown {
  font-size: 12px;
  font-weight: 600;
  color: var(--panel-accent);
  background: var(--panel-card);
  padding: 3px 10px;
  border-radius: 20px;
}

.next.live .countdown {
  color: var(--ui-accent, #c93400);
  background: rgba(255, 149, 0, 0.18);
}

/* 倒计时「已过」：红底白字（置于 .live 之后，覆盖橙色） */
.next .countdown.over {
  color: var(--ui-on-accent, #fff);
  background: var(--panel-danger-text);
}

/* 主卡逾期未完成：时间与标题标红 */
.next.overdue .next-time,
.next.overdue .next-title {
  color: var(--panel-danger-text);
}

.all-done {
  margin: 0;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--panel-card);
  border: 1px solid var(--panel-card-border);
  font-size: 14px;
  font-weight: 600;
  color: var(--panel-muted);
}

/* ---- 区块标题：二级层级 ---- */
.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.block-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--panel-fg-soft);
}

.progress-num {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--panel-faint);
}

.progress {
  height: 4px;
  border-radius: 2px;
  background: var(--panel-tag-bg);
  overflow: hidden;
}

.progress-bar {
  height: 100%;
  border-radius: 2px;
  background: var(--ui-primary, #007aff);
  transition: width 0.25s ease;
}

/* ---- 分组（计划按工作区折叠） ---- */
.group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  border: none;
  background: transparent;
  padding: 4px 2px;
  font-family: inherit;
  cursor: pointer;
  text-align: left;
}

.chevron {
  font-size: 10px;
  color: var(--panel-faint);
  transition: transform 0.15s ease;
}

.chevron.open {
  transform: rotate(90deg);
}

.group-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--panel-muted);
}

.group-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--panel-faint);
}

.card {
  background: var(--panel-card);
  border: 1px solid var(--panel-card-border);
  border-radius: 10px;
  overflow: hidden;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--panel-divider);
}

.row.slim {
  padding: 7px 12px;
}

.row:last-child {
  border-bottom: none;
}

.check {
  width: 18px;
  height: 18px;
  flex: none;
  border: 1.5px solid var(--panel-check-border);
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  font-size: 11px;
  line-height: 1;
  color: var(--ui-on-accent, #fff);
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.check.checked {
  background: var(--ui-primary, #007aff);
  border-color: var(--ui-accent, #007aff);
}

.check.big {
  width: 24px;
  height: 24px;
  font-size: 13px;
}

.row-time {
  flex: none;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--panel-fg-soft);
}

.row-title {
  flex: 1;
  font-size: 13.5px;
  color: var(--panel-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row.slim .row-title {
  font-size: 13px;
  color: var(--panel-fg-soft);
}

.row.done .row-time,
.row.done .row-title {
  color: var(--panel-faintest);
  text-decoration: line-through;
}

/* 逾期未完成：标题与时间标红，时间前 6px 红点 */
.row.overdue .row-time,
.row.overdue .row-title {
  color: var(--panel-danger-text);
}

.row.overdue .row-time::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--panel-danger-text);
  vertical-align: middle;
}

.empty {
  margin: 10px 0;
  text-align: center;
  font-size: 14px;
  color: var(--panel-faint);
}

.pomo {
  --pomo-accent: var(--ui-accent, #476c92);
  padding: 10px 12px;
}

.pomo-open-title, .pomo-expand, .pomo-open-clock { background: none; border: 0; font: inherit; color: inherit; cursor: pointer; padding: 0; text-align: left; }
.pomo-expand { margin-left: auto; font-size: 11px; color: var(--panel-muted); }
.pomo-open-title:hover, .pomo-expand:hover { color: var(--panel-accent); }
.pomo-break {
  --pomo-accent: var(--ui-accent, #308653);
}

.pomo-row,
.pomo-status,
.pomo-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pomo-row {
  justify-content: space-between;
}

.pomo-status {
  min-width: 0;
  flex: 1 1 200px;
}

.pomo-state {
  font-size: 13px;
  font-weight: 600;
  color: var(--panel-fg);
}

.pomo-time {
  font-size: 25px;
  line-height: 1.2;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--panel-fg);
}

.pomo-meta,
.pomo-goal {
  font-size: 12px;
  color: var(--panel-fg-soft);
}

.pomo-goal {
  overflow-wrap: anywhere;
}

.pomo-field,
.pomo-btn {
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  font-size: 12.5px;
  background: var(--panel-input-bg);
  color: var(--panel-fg);
}

.pomo-input {
  min-width: 160px;
  flex: 1 1 200px;
}

.pomo-btn {
  font-weight: 600;
  cursor: pointer;
}

.pomo-btn.primary {
  background: var(--pomo-accent);
  border-color: var(--pomo-accent);
  color: var(--ui-on-accent, #fff);
}

.pomo-btn:hover:not(:disabled) {
  filter: brightness(0.92);
}

.pomo-progress {
  display: block;
  width: 100%;
  height: 5px;
  margin-top: 10px;
  appearance: none;
}

.pomo-progress::-webkit-progress-bar {
  background: var(--panel-tag-bg);
  border-radius: 3px;
}

.pomo-progress::-webkit-progress-value {
  background: var(--pomo-accent);
  border-radius: 3px;
}

.pomo-error {
  margin: 0;
  color: var(--panel-danger-text);
  font-size: 12px;
}

/* ---- 最近 7 天统计：CSS 竖条，0 值渲染成 4px 底线 ---- */
.weekly {
  padding: 14px 18px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.weekly-bars {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.weekly-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.weekly-bar {
  width: 18px;
  border-radius: 3px;
  background: var(--ui-primary, #007aff);
  transition: height 0.2s ease;
}

.weekly-bar.zero {
  background: var(--panel-tag-bg);
}

.weekly-day {
  font-size: 11px;
  color: var(--panel-faint);
}

.weekly-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--panel-muted);
}

@media (max-width: 680px) {
  .next { gap: 6px 8px; padding-inline: 12px; }
  .next-main { flex-wrap: wrap; gap: 5px 8px; }
  .next-side { gap: 7px; }
  .next-time { font-size: 18px; }
}
</style>
