<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { EMPTY_EXAM, EXAM_WINDOW_DAYS, examMinutesText, examOccurrences, examSlotText, isExam, validExamDate, type ExamOccurrence } from '@shared/exams'
import { BLOCK_COLORS, clockTime } from '@shared/timeBlocks'
import type { ExamDetails, ExamTask, ExamTiming, Schedule, TimeBlock, TisExamAction, TisExamPreview } from '@shared/types'
import { addDays, dateKey, parseDay } from '../calendar'
import { findExamReviewSlot } from '../timePlanning'

const props = defineProps<{ refreshKey?: number }>()
const emit = defineEmits<{ 'new-exam': []; 'show-plan': [date: string]; 'show-focus': [] }>()
const schedules = ref<Schedule[]>([])
const plans = ref<TimeBlock[]>([])
const now = ref(new Date())
const loading = ref(true)
const loadError = ref('')
const actionError = ref('')
const feedback = ref('')
const busy = ref(false)
const selectedId = ref('')
const selectedTime = ref('')
const confirmDelete = ref(false)
const deleteStatus = ref('')
const detailsHeading = ref<HTMLElement | null>(null)
const draft = ref<Omit<ExamDetails, 'tasks'>>({ ...EMPTY_EXAM })
const timing = ref<ExamTiming>({ date: '', start: '', endTime: '' })
const taskTitle = ref('')
const tisPreview = ref<TisExamPreview | null>(null)
const tisMonday = ref('')
const tisTerm = computed(() => tisPreview.value?.terms.find(term => term.firstMonday === tisMonday.value))
const tisSelection = ref<number[]>([])
const tisActions: Record<TisExamAction, string> = { add: '新考试', update: '更新已有考试', unchanged: '已在看板', ambiguous: '匹配不明确', deleted: '已删除' }
const canImport = (action?: TisExamAction): boolean => action === 'add' || action === 'update'
watch(tisTerm, term => { tisSelection.value = term?.entries.flatMap((entry, index) => canImport(entry.action) ? [index] : []) ?? [] })
const tisProcessing = ref(false)
const tisError = ref('')
const tisStatus = ref('')
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
const displayDate = (value: string): string => shortDate.format(parseDay(value.slice(0, 10)))
const exams = computed(() => examOccurrences(schedules.value, now.value))
const today = computed(() => exams.value.filter(entry => entry.days === 0))
const later = computed(() => exams.value.filter(entry => entry.days >= EXAM_WINDOW_DAYS))
const undated = computed(() => schedules.value.filter(item => isExam(item) && item.timePrecision === 'week' &&
  !item.doneOccurrences.includes(item.time) && dateKey(addDays(parseDay(item.time.slice(0, 10)), 6)) >= dateKey(now.value)))
const archived = computed(() => {
  const displayed = new Set([...exams.value.map(entry => entry.schedule.id), ...undated.value.map(item => item.id)])
  return schedules.value.filter(item => isExam(item) && !displayed.has(item.id)).sort((a, b) => b.time.localeCompare(a.time))
})
const dates = computed(() => {
  const groups = new Map<string, ExamOccurrence[]>()
  for (const entry of exams.value) {
    if (entry.days >= EXAM_WINDOW_DAYS) break
    const date = entry.time.slice(0, 10)
    if (!groups.has(date)) groups.set(date, [])
    groups.get(date)?.push(entry)
  }
  return [...groups].map(([date, entries]) => ({ date, entries }))
})
const selected = computed(() => schedules.value.find(item => item.id === selectedId.value && isExam(item)))
const tasks = computed(() => selected.value?.exam?.tasks ?? [])
const tasksDone = computed(() => tasks.value.filter(task => task.done).length)
const slots = computed(() => new Map(plans.value.map(plan => [plan.id, plan])))
const taskPlanId = (task: ExamTask): string => `exam-review-${task.id}`

async function importTis(confirm = false): Promise<void> {
  if (tisProcessing.value) return
  tisProcessing.value = true
  tisError.value = ''
  tisStatus.value = ''
  try {
    if (confirm) {
      const result = await window.api.schedules.importTisExams(tisMonday.value, [...tisSelection.value])
      tisPreview.value = null
      tisStatus.value = `已导入 ${result.added} 场，更新 ${result.updated} 场，${result.unchanged} 场无变化。${result.skipped ? ` 有 ${result.skipped} 场无法唯一匹配，已跳过。` : ''}`
    } else {
      tisStatus.value = '在 TIS 登录后打开「个人考试查询」，查询后点窗口顶部的「读取当前页考试」。'
      tisPreview.value = await window.api.schedules.previewTisExams()
      tisMonday.value = tisPreview.value?.terms[0]?.firstMonday ?? ''
      tisStatus.value = ''
    }
  } catch (error) {
    tisStatus.value = ''
    tisError.value = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'TIS 导入未完成，请重试。'
  } finally { tisProcessing.value = false }
}

let timer: ReturnType<typeof setInterval> | undefined
let stopPanel: (() => void) | undefined
let loadVersion = 0
async function load(): Promise<void> {
  const version = ++loadVersion
  loadError.value = ''
  try {
    const [items, blocks] = await Promise.all([window.api.schedules.list(), window.api.timeBlocks.list()])
    if (version !== loadVersion) return
    schedules.value = items
    plans.value = blocks
  } catch {
    if (version === loadVersion) loadError.value = '读取考试看板失败，请重试。'
  } finally {
    if (version === loadVersion) loading.value = false
  }
}
watch(() => props.refreshKey, () => { void load() })
onMounted(() => {
  void load()
  timer = setInterval(() => { now.value = new Date() }, 15_000)
  stopPanel = window.api.onPanelBus(msg => { if (msg.type === 'timeBlocksChanged') void load() })
})
onUnmounted(() => { clearInterval(timer); stopPanel?.() })

function gapLabel(previous: ExamOccurrence | undefined, current: ExamOccurrence): string {
  if (!previous?.end || current.schedule.allDay) return ''
  const minutes = Math.round((Date.parse(current.time) - previous.end) / 60_000)
  if (minutes < 0) return `与上一场重叠 ${examMinutesText(-minutes)}`
  return minutes === 0 ? '与上一场紧接' : `距上一场结束 ${examMinutesText(minutes)}`
}

async function openDetails(schedule: Schedule, time = schedule.time): Promise<void> {
  selectedId.value = schedule.id
  selectedTime.value = time
  draft.value = { ...EMPTY_EXAM, ...schedule.exam }
  timing.value = { date: schedule.timePrecision ? '' : schedule.time.slice(0, 10),
    start: schedule.allDay || schedule.timePrecision ? '' : schedule.time.slice(11), endTime: schedule.endTime ?? '' }
  taskTitle.value = ''
  confirmDelete.value = false
  deleteStatus.value = ''
  actionError.value = ''
  feedback.value = ''
  await nextTick()
  detailsHeading.value?.focus({ preventScroll: true })
  detailsHeading.value?.scrollIntoView({ block: 'start' })
}

function deleteExam(): void {
  const item = selected.value
  if (!item || !confirmDelete.value) return
  void run(async () => {
    await window.api.schedules.remove(item.id)
    schedules.value = schedules.value.filter(schedule => schedule.id !== item.id)
    confirmDelete.value = false
    selectedId.value = ''
    deleteStatus.value = `已删除「${item.title}」`
  })
}

function changeDate(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  const { date, endTime } = timing.value
  if (endTime && validExamDate(date) && validExamDate(value)) {
    const days = (Date.parse(endTime.slice(0, 10)) - Date.parse(date)) / 86_400_000
    timing.value.endTime = `${dateKey(addDays(parseDay(value), days))}${endTime.slice(10)}`
  }
  timing.value.date = value
}

async function run(action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  feedback.value = ''
  try { await action() }
  catch (error) { actionError.value = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作未完成，请重试。' }
  finally { busy.value = false }
}

async function update(details: Partial<ExamDetails>, when?: ExamTiming): Promise<void> {
  const item = selected.value
  if (!item) return
  const saved = await window.api.schedules.updateExam(item.id, details, when)
  schedules.value = schedules.value.map(schedule => schedule.id === saved.id ? saved : schedule)
  if (when) {
    if (item.time !== saved.time) selectedTime.value = saved.time
    feedback.value = '考试详情已保存'
  }
}

function saveDetails(): void {
  const { room, seat, departure, supplies, scope, preparationReminder, departureReminder } = draft.value
  void run(() => update({ room, seat, departure, supplies, scope, preparationReminder, departureReminder }, { ...timing.value }))
}
function addTask(): void {
  const title = taskTitle.value.trim()
  if (!title) return
  void run(async () => {
    await update({ tasks: [...tasks.value.map(task => ({ ...task })), { id: crypto.randomUUID(), title, done: false }] })
    taskTitle.value = ''
  })
}
function changeTask(task: ExamTask, remove: boolean): void {
  void run(() => update({ tasks: tasks.value.filter(item => !remove || item.id !== task.id)
    .map(item => ({ ...item, done: item.id === task.id ? !item.done : item.done })) }))
}
function arrange(task: ExamTask): void {
  const item = selected.value
  if (!item) return
  void run(async () => {
    const [items, blocks] = await Promise.all([window.api.schedules.list(), window.api.timeBlocks.list()])
    const id = taskPlanId(task)
    plans.value = blocks
    if (blocks.some(block => block.id === id)) return
    const current = items.find(schedule => schedule.id === item.id && isExam(schedule))
    if (!current) throw new Error('找不到这条考试日程')
    const deadline = current.timePrecision ? undefined : current.repeat.type === 'none' ? current.time : selectedTime.value
    const slot = findExamReviewSlot(items, blocks, new Date(), deadline)
    if (!slot) throw new Error('未来两周内、开考前没有连续 60 分钟的空档。')
    const block = { ...slot, id, title: task.title, notes: `备考 · ${current.title}`.slice(0, 10000), color: BLOCK_COLORS[0], createdAt: Date.now() }
    await window.api.timeBlocks.upsert(block)
    plans.value = [...plans.value.filter(plan => plan.id !== id), block]
    feedback.value = `已安排在 ${displayDate(slot.date)} ${clockTime(slot.startMinute)}，时长 60 分钟`
  })
}
function startReview(task: ExamTask): void {
  void run(async () => {
    await window.api.pomodoro.start(undefined, undefined, task.title, true)
    emit('show-focus')
  })
}
</script>

<template>
  <div class="exam-page">
    <header class="page-head">
      <h1>考试看板</h1>
      <div class="header-actions">
        <button type="button" :disabled="tisProcessing || !!tisPreview" @click="importTis()">从 TIS 导入考试</button>
        <button type="button" class="primary" @click="emit('new-exam')">＋ 新增考试</button>
      </div>
    </header>
    <p v-if="deleteStatus" class="muted" role="status">{{ deleteStatus }}</p>
    <p v-if="tisError" class="error" role="alert">{{ tisError }}</p>
    <p v-if="tisStatus" class="muted" role="status">{{ tisStatus }}</p>
    <section v-if="tisPreview && tisTerm" class="exam-details" aria-labelledby="tis-preview-title">
      <div class="section-head">
        <h2 id="tis-preview-title">TIS 导入预览</h2>
        <button type="button" :disabled="tisProcessing" @click="tisPreview = null">取消</button>
      </div>
      <label v-if="tisPreview.terms.length > 1" class="term-picker">学期第 1 周周一
        <select v-model="tisMonday" :disabled="tisProcessing">
          <option v-for="term in tisPreview.terms" :key="term.firstMonday" :value="term.firstMonday">{{ term.firstMonday }}</option>
        </select>
      </label>
      <p class="muted">TIS 页面可能省略年份，请核对跨年的日期。</p>
      <ul class="exam-rows tis-rows">
        <li v-for="(entry, index) in tisTerm.entries" :key="`${entry.courseCode}|${entry.kind}|${entry.time}`">
          <label class="tis-choice">
            <input v-model="tisSelection" type="checkbox" :value="index" :disabled="tisProcessing || !canImport(entry.action)">
            <span><strong>{{ entry.title }}</strong> <span class="muted">{{ entry.courseCode }} · {{ entry.kind }}</span>
              <span class="exam-time">{{ entry.time.replace('T', ' ') }}–{{ entry.endTime.slice(11) }}<template v-if="entry.room"> · {{ entry.room }}</template></span>
            </span>
            <span v-if="entry.action" class="muted entry-action">{{ tisActions[entry.action] }}</span>
          </label>
        </li>
      </ul>
      <p v-if="tisPreview.skipped" class="muted" role="status">{{ tisPreview.skipped }} 行缺少完整日期、无法匹配同一学期或与其他行重复。</p>
      <div><button type="button" class="primary" :disabled="tisProcessing || !tisSelection.length" @click="importTis(true)">确认导入 {{ tisSelection.length }} 场</button></div>
    </section>
    <p v-if="loadError" class="error" role="alert">{{ loadError }} <button @click="load">重试</button></p>
    <p v-else-if="loading" class="muted" role="status">正在读取考试…</p>

    <section v-if="today.length" class="today-exams" aria-labelledby="today-exam-title">
      <h2 id="today-exam-title">今天考试</h2>
      <article v-for="entry in today" :key="`${entry.schedule.id}|${entry.time}`" class="today-exam">
        <div class="section-head">
          <div><p class="exam-time">{{ examSlotText(entry) }}</p><h3>{{ entry.schedule.title }}</h3></div>
          <button type="button" :disabled="busy" @click="openDetails(entry.schedule, entry.time)">查看与编辑</button>
        </div>
        <dl class="logistics">
          <div><dt>考场</dt><dd>{{ entry.schedule.exam?.room || '待补充' }}</dd></div>
          <div><dt>座位</dt><dd>{{ entry.schedule.exam?.seat || '待补充' }}</dd></div>
          <div><dt>建议出发</dt><dd>{{ entry.schedule.exam?.departure || '未安排' }}</dd></div>
          <div><dt>必带物品</dt><dd>{{ entry.schedule.exam?.supplies || '待补充' }}</dd></div>
        </dl>
      </article>
    </section>

    <section v-if="selected" class="exam-details" aria-labelledby="exam-detail-title">
      <div class="section-head">
        <h2 id="exam-detail-title" ref="detailsHeading" tabindex="-1">{{ selected.title }}</h2>
        <div class="header-actions">
          <button type="button" class="error" :disabled="busy" @click="confirmDelete = true">删除考试</button>
          <button type="button" :disabled="busy" @click="selectedId = ''">收起</button>
        </div>
      </div>
      <div v-if="confirmDelete" class="delete-exam">
        <p>删除后将移除{{ selected.repeat.type === 'none' ? '这场考试' : '整组重复考试' }}及其考试详情和备考清单。</p>
        <div class="header-actions">
          <button type="button" :disabled="busy" @click="confirmDelete = false">取消</button>
          <button type="button" class="error" :disabled="busy" @click="deleteExam">确认删除</button>
        </div>
      </div>
      <form class="details-form" @submit.prevent="saveDetails">
        <p v-if="selected.tisExam" class="muted wide">TIS · {{ selected.tisExam.courseCode }} · {{ selected.tisExam.kind }}</p>
        <p v-if="selected.repeat.type !== 'none'" class="muted wide">这些设置应用于整个重复日程。</p>
        <p v-if="selected.timePrecision" class="muted wide">{{ displayDate(selected.time) }}所在周，日期待定。</p>
        <label>考试日期 <input :value="timing.date" type="date" :required="!selected.timePrecision" @change="changeDate"></label>
        <label>开考时间 <input v-model="timing.start" type="time" :disabled="!timing.date"></label>
        <label v-if="timing.start" class="wide">结束时间（可选） <input v-model="timing.endTime" type="datetime-local" :min="`${timing.date}T${timing.start}`"></label>
        <label>考场 <input v-model.trim="draft.room" maxlength="100"></label>
        <label>座位 <input v-model.trim="draft.seat" maxlength="60"></label>
        <label>建议出发时间 <input v-model="draft.departure" type="time"></label>
        <label class="toggle"><input v-model="draft.departureReminder" type="checkbox" :disabled="!timing.date || !draft.departure"> 到出发时间提醒</label>
        <label class="wide">必带物品 <textarea v-model.trim="draft.supplies" maxlength="500" rows="2" placeholder="例如准考证、身份证、2B 铅笔" /></label>
        <label class="wide">考试范围 <textarea v-model.trim="draft.scope" maxlength="2000" rows="2" /></label>
        <label class="toggle"><input type="checkbox" :disabled="!timing.date" :checked="!!draft.preparationReminder"
          @change="draft.preparationReminder = ($event.target as HTMLInputElement).checked ? '20:00' : ''"> 前一晚提醒准备物品</label>
        <label v-if="draft.preparationReminder">提醒时间 <input v-model="draft.preparationReminder" type="time" required></label>
        <div class="wide"><button type="submit" class="primary" :disabled="busy">保存考试详情</button></div>
      </form>

      <div class="review">
        <div class="section-head"><h3>备考清单</h3><span v-if="tasks.length" class="muted">{{ tasksDone }} / {{ tasks.length }} 已完成</span></div>
        <form class="task-add" @submit.prevent="addTask">
          <input v-model="taskTitle" maxlength="100" aria-label="新复习任务" placeholder="例如做一套真题">
          <button type="submit" :disabled="busy || !taskTitle.trim()">添加任务</button>
        </form>
        <ul v-if="tasks.length" class="tasks">
          <li v-for="task in tasks" :key="task.id" class="task-row">
            <label class="toggle task-name" :class="{ done: task.done }"><input type="checkbox" :checked="task.done" :disabled="busy" @change="changeTask(task, false)"> {{ task.title }}</label>
            <div class="task-actions">
              <button v-if="slots.has(taskPlanId(task))" type="button" @click="emit('show-plan', slots.get(taskPlanId(task))!.date)">查看日程</button>
              <button v-else-if="!task.done" type="button" :disabled="busy" @click="arrange(task)">安排 60 分钟</button>
              <button v-if="!task.done" type="button" :disabled="busy" @click="startReview(task)">开始复习</button>
              <button type="button" class="muted" :disabled="busy" :aria-label="`删除复习任务 ${task.title}`" @click="changeTask(task, true)">删除</button>
            </div>
            <p v-if="slots.has(taskPlanId(task))" class="muted task-slot">{{ displayDate(slots.get(taskPlanId(task))!.date) }} · {{ clockTime(slots.get(taskPlanId(task))!.startMinute) }}</p>
          </li>
        </ul>
      </div>
      <p v-if="actionError" class="error" role="alert">{{ actionError }}</p>
      <p v-if="feedback" class="muted" role="status">{{ feedback }}</p>
    </section>

    <section v-if="!loading" class="timeline" aria-labelledby="exam-timeline-title">
      <h2 id="exam-timeline-title">未来两周</h2>
      <p v-if="!dates.length" class="muted">未来两周没有待考日程。</p>
      <ol v-else class="exam-days">
        <li v-for="group in dates" :key="group.date" class="exam-day">
          <h3><time :datetime="group.date">{{ displayDate(group.date) }}</time><span v-if="group.entries.length > 1" class="muted">{{ group.entries.length }} 场</span></h3>
          <ul class="exam-rows">
            <li v-for="(entry, index) in group.entries" :key="`${entry.schedule.id}|${entry.time}`">
              <p v-if="gapLabel(group.entries[index - 1], entry)" class="gap-label">{{ gapLabel(group.entries[index - 1], entry) }}</p>
              <button type="button" class="exam-row" :disabled="busy" @click="openDetails(entry.schedule, entry.time)">
                <span class="exam-time">{{ examSlotText(entry) }}</span><strong>{{ entry.schedule.title }}</strong><span v-if="entry.schedule.exam?.room" class="muted">{{ entry.schedule.exam.room }}</span>
              </button>
            </li>
          </ul>
        </li>
      </ol>
    </section>
    <section v-if="later.length" class="timeline" aria-labelledby="later-exams">
      <h2 id="later-exams">更晚的考试</h2>
      <ul class="exam-rows">
        <li v-for="entry in later" :key="`${entry.schedule.id}|${entry.time}`">
          <button type="button" class="exam-row" :disabled="busy" @click="openDetails(entry.schedule, entry.time)">
            <span class="exam-time">{{ displayDate(entry.time) }} · {{ examSlotText(entry) }}</span><strong>{{ entry.schedule.title }}</strong>
          </button>
        </li>
      </ul>
    </section>
    <section v-if="undated.length" class="timeline" aria-labelledby="undated-exams">
      <h2 id="undated-exams">日期待定</h2>
      <ul class="exam-rows">
        <li v-for="item in undated" :key="item.id">
          <button type="button" class="exam-row" :disabled="busy" @click="openDetails(item)">
            <span class="exam-time">{{ displayDate(item.time) }}所在周</span><strong>{{ item.title }}</strong>
          </button>
        </li>
      </ul>
    </section>
    <details v-if="archived.length" class="archived-exams">
      <summary>已结束或已完成的考试 · {{ archived.length }} 场</summary>
      <ul class="exam-rows">
        <li v-for="item in archived" :key="item.id">
          <button type="button" class="exam-row" :disabled="busy" @click="openDetails(item)">
            <span class="exam-time">{{ item.time.slice(0, 10) }}</span><strong>{{ item.title }}</strong>
          </button>
        </li>
      </ul>
    </details>
  </div>
</template>

<style scoped>
.exam-page { max-width: 1000px; margin: auto; padding: 24px var(--page-gutter) 40px; display: grid; gap: 20px; }
h1, h2, h3, p, dl, dd { margin: 0; }
h1 { font-size: 26px; letter-spacing: -.02em; }
h2 { font-size: 18px; }
h3 { font-size: 15px; }
.page-head, .section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 9px; }
.header-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.section-head h2 { scroll-margin-top: 66px; overflow-wrap: anywhere; }
button { border: 1px solid var(--panel-input-border); border-radius: 8px; padding: 7px 11px; background: var(--panel-card); color: var(--panel-fg); cursor: pointer; font-size: 12px; }
button:hover:enabled { border-color: var(--panel-accent); background: var(--panel-hover); }
button.primary, button.primary:hover:enabled { background: var(--ui-primary, #476c92); color: var(--ui-on-accent, #fff); border-color: transparent; }
.muted { color: var(--panel-muted); font-size: 12px; }
.error { color: var(--panel-danger-text); font-size: 13px; overflow-wrap: anywhere; }
.today-exams, .timeline { display: grid; gap: 10px; }
.today-exam, .exam-details { border: 1px solid var(--panel-input-border); border-radius: 14px; padding: 16px; display: grid; gap: 14px; overflow-wrap: anywhere; }
.today-exam { background: linear-gradient(116deg, var(--panel-accent-soft), var(--panel-card) 80%); }
.today-exam h3 { font-size: 18px; margin-top: 4px; }
.exam-time { color: var(--panel-accent); font-size: 13px; font-variant-numeric: tabular-nums; }
.logistics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 125px), 1fr)); gap: 12px; }
.logistics dt { color: var(--panel-muted); font-size: 11px; }
.logistics dd { margin-top: 3px; font-size: 13px; white-space: pre-line; }
.exam-details { background: var(--panel-card); }
.details-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.details-form label { display: grid; min-width: 0; gap: 4px; color: var(--panel-fg-soft); font-size: 12px; }
.details-form .wide { grid-column: 1 / -1; }
input, textarea { width: 100%; min-width: 0; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--panel-input-border); background: var(--panel-input-bg); color: var(--panel-fg); font: inherit; font-size: 13px; }
:is(input, textarea):focus-visible { outline: 2px solid var(--panel-accent); }
textarea { resize: vertical; }
label.toggle { display: flex; align-items: center; gap: 6px; }
.toggle input { width: auto; flex: none; accent-color: var(--panel-accent); }
.review { border-top: 1px solid var(--panel-divider); padding-top: 12px; display: grid; gap: 9px; }
.task-add, .task-actions { display: flex; gap: 6px; }
.task-add button { flex: none; }
.tasks, .exam-days, .exam-rows { margin: 0; padding: 0; list-style: none; display: grid; gap: 7px; }
.tis-rows { max-height: 350px; overflow-y: auto; overflow-wrap: anywhere; }
.tis-rows li { padding: 6px 0; border-bottom: 1px solid var(--panel-divider); }
.tis-rows .exam-time { display: block; }
.tis-choice { display: flex; gap: 8px; align-items: start; }
.tis-choice input { flex: none; width: auto; accent-color: var(--panel-accent); }
.entry-action { margin-inline-start: auto; text-align: end; }
.delete-exam { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; color: var(--panel-danger-text); font-size: 13px; }
.archived-exams summary { cursor: pointer; margin-block-end: 8px; color: var(--panel-muted); font-size: 13px; }
.term-picker { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.term-picker select { background: var(--panel-input-bg); color: var(--panel-fg); border: 1px solid var(--panel-input-border); border-radius: 7px; padding: 5px 8px; }
.task-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; padding: 7px 0 0; border-top: 1px solid var(--panel-divider); }
.task-name { flex: 1 1 160px; font-size: 13px; }
.task-name.done { color: var(--panel-muted); text-decoration: line-through; }
.task-actions { flex-wrap: wrap; }
.task-slot { flex: 1 0 100%; padding-inline-start: 24px; }
.exam-day { border-inline-start: 2px solid var(--panel-input-border); padding-inline-start: 13px; }
.exam-day h3 { display: flex; align-items: baseline; gap: 9px; margin: 6px 0 7px; }
.gap-label { color: var(--panel-muted); font-size: 11px; padding: 0 0 5px 9px; }
.exam-row { width: 100%; display: flex; align-items: baseline; flex-wrap: wrap; text-align: start; gap: 5px 12px; padding: 9px 11px; overflow-wrap: anywhere; }
.exam-row strong { font-size: 14px; }
@media (max-width: 520px) { .details-form { grid-template-columns: minmax(0, 1fr); } }
</style>
