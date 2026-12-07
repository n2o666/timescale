<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import type { BlackboardStatus, ParsedScheduleDraft, RepeatType, Schedule, ScheduleTag, TimeBlock } from '@shared/types'
import { clockTime, resolveLayers, type CalendarLayers } from '@shared/timeBlocks'
import { EXAM_TAG_ID, GENERAL_TAG_ID, scheduleTag, TAG_COLORS, tagStyle, validateScheduleTags } from '@shared/scheduleTags'
import { upcomingOccurrences } from '@shared/repeat'
import { weekAnchor } from '@shared/scheduleWeeks'
import { useScheduleTags } from '@renderer/shared/useScheduleTags'
import TagPicker from '@renderer/shared/TagPicker.vue'
import TagBadge from '@renderer/shared/TagBadge.vue'
import { addDays, calendarDays, calendarOccurrence, dateKey, moveCalendar, parseDay, pendingWeekGroups, type CalendarView } from '../calendar'
import TimePlanner from '../components/TimePlanner.vue'
import TimetableManager from '../components/TimetableManager.vue'

const props = defineProps<{ refreshKey?: number; newExam?: boolean; planDate?: string }>()
const { tags } = useScheduleTags()
const items = ref<Schedule[]>([])
const timeBlocks = ref<TimeBlock[]>([])
const planner = ref<InstanceType<typeof TimePlanner> | null>(null)
const LAYER_OPTIONS = { auto: '自动', schedules: '日程', plans: '计划', both: '日程与计划', none: '无' } as const
function savedLayers(): CalendarLayers {
  try {
    const value = localStorage.getItem('calendar-layers')
    if (value && Object.hasOwn(LAYER_OPTIONS, value)) return value as CalendarLayers
  } catch { /* 无法读取偏好时使用自动。 */ }
  return 'auto'
}
const layers = ref<CalendarLayers>(savedLayers())
watch(layers, (value) => { try { localStorage.setItem('calendar-layers', value) } catch { /* 偏好保存失败不影响计划。 */ } })
const showCourses = ref(true)
try { showCourses.value = localStorage.getItem('calendar-courses') !== 'off' } catch { /* 默认显示课程。 */ }
watch(showCourses, value => { try { localStorage.setItem('calendar-courses', value ? 'on' : 'off') } catch { /* 保留当前选择。 */ } })
function showPlans(): void {
  if (layers.value === 'schedules') layers.value = 'both'
  if (layers.value === 'none') layers.value = 'plans'
}
function toggleLayer(layer: 'schedules' | 'plans'): void {
  const schedules = layer === 'schedules' ? !showScheduleLayer.value : showScheduleLayer.value
  const plans = layer === 'plans' ? !showPlanLayer.value : showPlanLayer.value
  layers.value = schedules ? (plans ? 'both' : 'schedules') : (plans ? 'plans' : 'none')
}
async function startPlanner(): Promise<void> {
  if (view.value === 'list') view.value = 'day'
  showPlans()
  await nextTick()
  planner.value?.openNew()
}
const input = ref('')
const naturalInput = ref<HTMLInputElement | null>(null)
const composerOpen = ref(false)
const composer = ref<HTMLElement | null>(null)
const draft = ref<ParsedScheduleDraft | null>(null)
const showForm = ref(false)
const formTitle = ref('')
const formTime = ref('')
const formEndTime = ref('')
const formAllDay = ref(false)
const formWeek = ref(false)
const formWeekDay = ref('')
const formWeekRange = computed(() => {
  const anchor = weekAnchor(`${formWeekDay.value}T00:00`)
  return anchor ? `${anchor.slice(0, 10)} 至 ${dateKey(addDays(parseDay(anchor.slice(0, 10)), 6))}（周一至周日）` : '请选择所在周'
})
const formRepeat = ref<RepeatType>('none')
const formTag = ref(GENERAL_TAG_ID)
const formCourse = ref('')
const editing = ref<Schedule | null>(null)
const filter = ref('all')
const view = ref<'list' | CalendarView>('list')
const selectedDay = ref(new Date())
const today = ref(new Date())
const VIEW_OPTIONS = { list: '列表', day: '日', week: '周', month: '月' } as const
const PERIOD_LABELS = { day: ['上一天', '下一天'], week: ['上一周', '下一周'], month: ['上个月', '下个月'] } as const
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
const longDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
const monthText = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' })
const weekdayText = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' })
const busy = ref(false)
const error = ref('')
const managerOpen = ref(false)
const editingTag = ref<string | null>(null)
const tagName = ref('')
const tagColor = ref(TAG_COLORS[3])
const tagError = ref('')
const tagSaving = ref(false)
const blackboardOpen = ref(false)
const timetablesOpen = ref(false)
const blackboardUrl = ref('')
const blackboardBusy = ref(false)
const blackboardStatus = ref<BlackboardStatus>({ connected: false, syncing: false })
const showCompletedBlackboard = ref(false)
const blackboardDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
let stopBlackboard: (() => void) | undefined

const pad = (n: number): string => String(n).padStart(2, '0')
function fmtLocal(d: Date): string {
  return `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function defaultTime(): string {
  const d = new Date()
  d.setHours(d.getHours() + 1, 0, 0, 0)
  if (view.value !== 'list' && dateKey(selectedDay.value) !== dateKey(new Date())) {
    return `${dateKey(selectedDay.value)}T09:00`
  }
  return fmtLocal(d)
}
const message = (e: unknown): string => e instanceof Error ? e.message : '操作未完成，请重试'
onMounted(() => {
  void reload()
  void readBlackboardStatus()
  if (props.newExam) {
    openForm()
    formTag.value = EXAM_TAG_ID
    void nextTick(() => composer.value?.scrollIntoView({ block: 'start' }))
  }
  if (props.planDate) {
    view.value = 'day'
    selectedDay.value = parseDay(props.planDate)
    showPlans()
  }
  stopBlackboard = window.api.onPanelBus((msg) => {
    if (msg.type === 'blackboardChanged') void readBlackboardStatus()
    if (msg.type === 'timeBlocksChanged') void reload()
  })
})
onBeforeUnmount(() => stopBlackboard?.())
watch(() => props.refreshKey, () => { void reload() })

async function readBlackboardStatus(): Promise<void> {
  try { blackboardStatus.value = await window.api.blackboard.status() }
  catch { blackboardStatus.value.error = '无法读取 Blackboard 同步状态。' }
}

async function syncBlackboard(disconnect = false): Promise<void> {
  if (blackboardBusy.value || blackboardStatus.value.syncing) return
  const url = blackboardStatus.value.connected ? undefined : blackboardUrl.value.trim()
  if (!disconnect && url === '') return
  blackboardBusy.value = true
  try {
    blackboardStatus.value = disconnect ? await window.api.blackboard.disconnect() : await window.api.blackboard.sync(url)
    if (!blackboardStatus.value.error) blackboardUrl.value = ''
  } catch { blackboardStatus.value.error = 'Blackboard 操作未完成，请重试。' }
  finally { blackboardBusy.value = false }
}

async function reload(): Promise<void> {
  today.value = new Date()
  try {
    const [schedules, blocks] = await Promise.all([window.api.schedules.list(), window.api.timeBlocks.list()])
    items.value = schedules
    timeBlocks.value = blocks
  }
  catch (e) { error.value = message(e) }
}
async function onParse(): Promise<void> {
  if (!input.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    draft.value = await window.api.schedules.parse(input.value.trim())
    if (!draft.value.ok || draft.value.confidence === 'low' || !draft.value.time) openForm(draft.value)
  } catch (e) { error.value = message(e) }
  finally { busy.value = false }
}
function openForm(d?: ParsedScheduleDraft | null): void {
  composerOpen.value = true
  editing.value = null
  showForm.value = true
  formTitle.value = d?.title ?? input.value.trim()
  formTime.value = d?.time ?? defaultTime()
  formEndTime.value = d?.endTime ?? ''
  formAllDay.value = d?.allDay ?? false
  formWeek.value = d?.timePrecision === 'week'
  formWeekDay.value = formTime.value.slice(0, 10)
  formRepeat.value = 'none'
}
function openWeekForm(): void {
  resetComposer()
  openForm()
  formWeek.value = true
  formWeekDay.value = dateKey(view.value === 'list' ? today.value : selectedDay.value)
  void nextTick(() => composer.value?.scrollIntoView({ block: 'start' }))
}
function toggleComposer(): void {
  if (composerOpen.value) {
    resetComposer()
    return
  }
  composerOpen.value = true
  void nextTick(() => naturalInput.value?.focus())
}
function editSchedule(s: Schedule): void {
  if (s.timetable) return
  resetComposer()
  composerOpen.value = true
  editing.value = s
  showForm.value = true
  formTitle.value = s.title
  formCourse.value = s.blackboard?.courseOverride ?? s.blackboard?.course ?? ''
  formTime.value = s.time
  formEndTime.value = s.endTime ?? ''
  formAllDay.value = s.allDay ?? false
  formWeek.value = s.timePrecision === 'week'
  formWeekDay.value = s.time.slice(0, 10)
  formRepeat.value = s.repeat.type
  formTag.value = scheduleTag(tags.value, s.tagId).id
  void nextTick(() => composer.value?.scrollIntoView({ block: 'start' }))
}
function arrangeSchedule(s: Schedule): void {
  editSchedule(s)
  formWeek.value = false
  formAllDay.value = false
  const day = view.value === 'list' ? today.value : selectedDay.value
  formTime.value = `${weekAnchor(fmtLocal(day)) === s.time ? dateKey(day) : s.time.slice(0, 10)}T09:00`
}
function resetComposer(): void {
  composerOpen.value = false
  input.value = ''
  draft.value = null
  showForm.value = false
  formTitle.value = ''
  formTime.value = ''
  formEndTime.value = ''
  formAllDay.value = false
  formWeek.value = false
  formWeekDay.value = ''
  formRepeat.value = 'none'
  formTag.value = GENERAL_TAG_ID
  formCourse.value = ''
  editing.value = null
  error.value = ''
}
async function saveCourse(): Promise<void> {
  if (!editing.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await window.api.blackboard.setCourse(editing.value.id, formCourse.value)
    resetComposer()
    await reload()
  } catch (e) { error.value = message(e) }
  finally { busy.value = false }
}
async function saveSchedule(fromDraft = false): Promise<void> {
  const title = fromDraft ? draft.value?.title.trim() : formTitle.value.trim()
  const week = fromDraft ? draft.value?.timePrecision === 'week' : formWeek.value
  const rawTime = fromDraft ? draft.value?.time : week ? weekAnchor(`${formWeekDay.value}T00:00`) : formTime.value
  if (!title || !rawTime || busy.value) return
  // 全天：只取日期部分（表单里勾选后时刻被忽略），时间段同样失效
  const allDay = !week && (fromDraft ? draft.value?.allDay === true : formAllDay.value)
  const time = allDay ? `${rawTime.slice(0, 10)}T00:00` : rawTime
  busy.value = true
  error.value = ''
  try {
    const type = fromDraft || week ? 'none' : formRepeat.value
    const previous = editing.value ? toRaw(editing.value) : null
    // 结束时间留空/早于开始时显式置 undefined：编辑旧日程清空时间段要能真正删掉
    const draftEnd = fromDraft ? draft.value?.endTime : formEndTime.value
    const endTime = !week && !allDay && draftEnd && draftEnd > time ? draftEnd : undefined
    // 全天不给默认提前提醒；把全天改成定时时若旧偏移为空则回落默认
    const offsets = allDay || week
      ? []
      : previous?.remindOffsets && previous.remindOffsets.length > 0
        ? previous.remindOffsets
        : [180, 60]
    await window.api.schedules.upsert({
      ...previous,
      id: previous?.id ?? crypto.randomUUID(), title, time,
      timePrecision: week ? 'week' : undefined,
      ...(allDay ? { allDay: true } : { allDay: undefined }),
      endTime, tagId: formTag.value,
      remindOffsets: offsets,
      repeat: type === 'weekly' ? { type, byDay: new Date(time).getDay() || 7 } : { type },
      doneOccurrences: (previous?.doneOccurrences ?? []).map(key =>
        previous && (week || previous.timePrecision === 'week') && previous.repeat.type === 'none' && key === previous.time ? time : key),
      createdAt: previous?.createdAt ?? Date.now()
    })
    resetComposer()
    await reload()
  } catch (e) { error.value = message(e) }
  finally { busy.value = false }
}
async function toggleDone(e: ListEntry): Promise<void> {
  try { await window.api.schedules.toggleDone(e.s.id, e.occ); await reload() }
  catch (err) { error.value = message(err) }
}
async function remove(s: Schedule): Promise<void> {
  try {
    await window.api.schedules.remove(s.id)
    if (editing.value?.id === s.id) resetComposer()
    await reload()
  } catch (e) { error.value = message(e) }
}
function editTag(tag?: ScheduleTag): void {
  editingTag.value = tag?.id ?? null
  tagName.value = tag?.name ?? ''
  tagColor.value = tag?.color ?? TAG_COLORS[3]
  tagError.value = ''
}
async function saveTag(): Promise<void> {
  if (tagSaving.value) return
  tagError.value = ''
  tagSaving.value = true
  try {
    const tag = { id: editingTag.value ?? crypto.randomUUID(), name: tagName.value, color: tagColor.value }
    const next = editingTag.value ? tags.value.map((t) => t.id === tag.id ? tag : t) : [...tags.value, tag]
    const catalog = validateScheduleTags(next)
    const settings = await window.api.settings.set({ scheduleTags: catalog })
    tags.value = settings.scheduleTags ?? catalog
    editTag()
  } catch (e) { tagError.value = message(e) }
  finally { tagSaving.value = false }
}
const completedBlackboard = (s: Schedule): boolean => s.id.startsWith('blackboard:') && s.doneOccurrences.includes(s.time)
const completedBlackboardCount = computed(() => items.value.filter(completedBlackboard).length)
const visibleItems = computed(() => items.value.filter(s => !s.timetable && (showCompletedBlackboard.value || !completedBlackboard(s))))
const filtered = computed(() => visibleItems.value.filter(s => filter.value === 'all' || scheduleTag(tags.value, s.tagId).id === filter.value))
const courses = computed(() => items.value.filter(s => s.timetable))

/** 列表条目：一次性日程一行；重复日程展开当前+下一周期（完成状态不影响展开，
 *  已完成的当期显示划掉，下一周期照常出现）。行键带 occurrence，完成按次记录。 */
interface ListEntry {
  key: string
  s: Schedule
  occ: string
}
type TimelineEntry = ListEntry | { key: string; occ: string; block: TimeBlock }

const isAllDay = (e: TimelineEntry): boolean => 's' in e && !!e.s.allDay
const sortRows = (a: TimelineEntry, b: TimelineEntry): number =>
  a.occ.slice(0, 10).localeCompare(b.occ.slice(0, 10)) || Number(isAllDay(b)) - Number(isAllDay(a)) || a.occ.localeCompare(b.occ)
const planRow = (block: TimeBlock): TimelineEntry => ({ key: `plan:${block.id}`, block, occ: `${block.date}T${clockTime(block.startMinute)}` })
const nextTwoWeeks = (key: string): boolean => key >= todayKey.value && key < listEnd.value
const listEnd = computed(() => dateKey(addDays(today.value, 14)))
const listPlans = computed(() => timeBlocks.value.filter(block => nextTwoWeeks(block.date)).map(planRow))

const entries = computed<ListEntry[]>(() =>
  [...(showScheduleLayer.value ? filtered.value : []), ...(showCourses.value ? courses.value.filter(s => nextTwoWeeks(s.time.slice(0, 10))) : [])]
    .flatMap((s) => upcomingOccurrences(s, today.value, 2).map((occ) => ({ key: `${s.id}|${occ}`, s, occ })))
)

const tagCount = (id: string): number => visibleItems.value.filter((s) => scheduleTag(tags.value, s.tagId).id === id).length
const todayKey = computed(() => dateKey(today.value))
const tomorrowKey = computed(() => dateKey(addDays(today.value, 1)))
const selectedKey = computed(() => dateKey(selectedDay.value))
const periodDays = computed(() => view.value === 'list' ? [] : calendarDays(selectedDay.value, view.value))
const weekGroups = computed(() => pendingWeekGroups(filtered.value, periodDays.value))
const days = computed(() => periodDays.value.map((date) => {
  const key = dateKey(date)
  const items: ListEntry[] = []
  for (const s of displayedSchedules.value) {
    const occ = calendarOccurrence(s, date)
    if (occ) items.push({ key: `${s.id}|${occ}`, s, occ })
  }
  return { key, date, items: items.sort(sortRows) }
}))
const selectedEntries = computed(() => days.value.find((day) => day.key === selectedKey.value)?.items ?? [])
const activeLayers = computed(() => resolveLayers(
  layers.value,
  weekGroups.value.length > 0 || (view.value === 'list' ? filtered.value.length > 0 : periodDays.value.some(day => filtered.value.some(s => calendarOccurrence(s, day)))),
  view.value === 'list' ? listPlans.value.length > 0 : timeBlocks.value.some(block => periodDays.value.some(day => dateKey(day) === block.date))
))
const showScheduleLayer = computed(() => activeLayers.value === 'schedules' || activeLayers.value === 'both')
const showPlanLayer = computed(() => activeLayers.value === 'plans' || activeLayers.value === 'both')
const displayedSchedules = computed(() => [...(showScheduleLayer.value ? filtered.value : []), ...(showCourses.value ? courses.value : [])])
const calendarCells = computed(() => days.value.map((day) => {
  const schedules = day.items.map(e => ({ key: e.key, title: e.s.title, time: e.occ, done: e.s.doneOccurrences.includes(e.occ), plan: false, course: !!e.s.timetable, style: e.s.timetable ? {} : tagStyle(scheduleTag(tags.value, e.s.tagId)), notes: e.s.timetable?.room ?? '' }))
  const plans = !showPlanLayer.value ? [] : timeBlocks.value.filter(b => b.date === day.key).map(b => ({ key: `plan:${b.id}`, title: b.title, time: planRow(b).occ, done: false, plan: true, course: false, style: { backgroundColor: `${b.color}30`, color: 'var(--panel-fg)' }, notes: b.notes }))
  return { ...day, chips: [...schedules, ...plans].sort((a, b) => a.time.localeCompare(b.time)) }
}))
const plannerDates = computed(() => view.value === 'week' ? days.value.map((day) => day.date) : [selectedDay.value])
const periodTitle = computed(() => {
  if (view.value === 'month') return monthText.format(selectedDay.value)
  if (view.value === 'week') return longDate.formatRange(days.value[0].date, days.value[6].date)
  return ''
})
function changePeriod(direction: number): void {
  if (view.value !== 'list') selectedDay.value = moveCalendar(selectedDay.value, view.value, direction)
}
function goToToday(): void {
  today.value = new Date()
  selectedDay.value = today.value
}
function openTimetableWeek(monday: string): void {
  showCourses.value = true
  selectedDay.value = parseDay(monday)
  view.value = 'week'
  timetablesOpen.value = false
}
const groups = computed(() => {
  if (view.value !== 'list') {
    const plans = showPlanLayer.value ? timeBlocks.value.filter(b => b.date === selectedKey.value).map(planRow) : []
    return [{ key: selectedKey.value, items: [...selectedEntries.value, ...plans].sort(sortRows) }]
  }
  const out: { key: string; items: TimelineEntry[] }[] = []
  const visible = [...entries.value, ...(showPlanLayer.value ? listPlans.value : [])].sort(sortRows)
  for (const e of visible) {
    const key = e.occ.slice(0, 10)
    const last = out[out.length - 1]
    if (last?.key === key) last.items.push(e)
    else out.push({ key, items: [e] })
  }
  return out
})
const REPEAT_LABEL: Record<RepeatType, string> = { none: '', daily: '每天', weekly: '每周', weekdays: '工作日' }
/** 行时刻：全天显示「全天」；时间段只随首次发生行显示（endTime 是绝对时刻，后续周期仅显示开始钟点） */
const rowTime = (e: ListEntry): string => {
  if (e.s.allDay) return '全天'
  const start = e.occ.slice(11, 16)
  const showEnd = e.s.endTime && e.occ === e.s.time && e.s.endTime > e.s.time
  return showEnd ? `${start}-${e.s.endTime!.slice(11, 16)}` : start
}
</script>

<template>
  <div class="page">
    <header class="page-header">
      <h1>日程</h1>
      <div class="actions header-actions">
        <button class="btn quiet" :aria-expanded="timetablesOpen" @click="timetablesOpen = !timetablesOpen">课表管理</button>
        <button class="btn quiet" :aria-expanded="blackboardOpen" @click="blackboardOpen = !blackboardOpen">Blackboard 同步</button>
        <button class="btn quiet" :aria-expanded="managerOpen" @click="managerOpen = !managerOpen">{{ managerOpen ? '收起属性' : '管理属性' }}</button>
        <button class="btn quiet" @click="startPlanner">分配自由时间</button>
        <button class="btn primary" :aria-expanded="composerOpen" @click="toggleComposer">{{ composerOpen ? '收起录入' : '＋ 新增日程' }}</button>
      </div>
    </header>
    <TimetableManager v-if="timetablesOpen" @open-week="openTimetableWeek" />
    <section v-if="blackboardOpen" class="card tag-manager" aria-label="Blackboard 作业同步">
      <div class="section-heading">
        <div><h2>Blackboard 作业同步</h2><p>{{ blackboardStatus.connected ? '已订阅，应用启动时及运行期间每 30 分钟同步一次。' : '在南科大 Blackboard 日程表底部选择「获取外部日历链接」，复制链接到这里。' }}</p></div>
      </div>
      <form class="blackboard-form" @submit.prevent="syncBlackboard()">
        <label v-if="!blackboardStatus.connected" class="field"><span>外部日历链接</span><input v-model="blackboardUrl" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 iCal 订阅链接" required /></label>
        <button class="btn primary" type="submit" :disabled="blackboardBusy || blackboardStatus.syncing || (!blackboardStatus.connected && !blackboardUrl.trim())">{{ blackboardStatus.syncing ? '同步中…' : blackboardStatus.connected ? '立即同步' : '订阅并同步' }}</button>
        <button v-if="blackboardStatus.connected" class="btn quiet" type="button" :disabled="blackboardBusy || blackboardStatus.syncing" @click="syncBlackboard(true)">停止订阅</button>
      </form>
      <p v-if="blackboardStatus.error" role="alert" class="error">{{ blackboardStatus.error }}</p>
      <p v-else-if="blackboardStatus.lastSyncAt" role="status" class="hint blackboard-status">{{ blackboardDate.format(blackboardStatus.lastSyncAt) }} 同步完成 · 匹配 {{ blackboardStatus.imported }} 条作业 DDL</p>
    </section>
    <section v-if="managerOpen" class="card tag-manager" aria-label="属性管理">
      <div class="section-heading"><div><h2>日程属性</h2><p>点选属性修改名称与底色，已有日程会同步更新。</p></div><button class="btn quiet" @click="editTag()">＋ 新建属性</button></div>
      <div class="catalog">
        <button v-for="t in tags" :key="t.id" class="catalog-tag" :class="{ editing: editingTag === t.id }" :style="tagStyle(t)" @click="editTag(t)">{{ t.name }} <span aria-hidden="true">↗</span></button>
      </div>
      <form class="tag-editor" @submit.prevent="saveTag">
        <label class="field"><span>{{ editingTag ? '修改属性名称' : '新属性名称' }}</span><input v-model="tagName" required maxlength="20" placeholder="例如：学习、生活、出行" /></label>
        <div class="field"><span>选择底色</span><div class="palette">
          <button v-for="c in TAG_COLORS" :key="c" type="button" class="swatch" :class="{ selected: tagColor === c }" :style="{ background: c }" :aria-label="`底色 ${c}`" :aria-pressed="tagColor === c" @click="tagColor = c" />
          <input v-model="tagColor" class="custom-color" type="color" aria-label="自定义底色" title="自定义底色" />
        </div></div>
        <button class="btn primary" type="submit" :disabled="tagSaving || !tagName.trim()">{{ tagSaving ? '保存中…' : editingTag ? '保存修改' : '添加属性' }}</button>
      </form>
      <p v-if="tagError" role="alert" class="error">{{ tagError }}</p>
    </section>
    <section v-if="composerOpen" ref="composer" class="composer card" aria-label="创建日程">
      <div class="section-heading"><h2>{{ editing?.id.startsWith('blackboard:') ? '编辑作业课程' : editing ? '编辑日程' : '新增日程' }}</h2><button v-if="!showForm" class="text-btn" @click="openForm(draft)">手动填写</button></div>
      <form v-if="editing?.id.startsWith('blackboard:')" class="form course-form" @submit.prevent="saveCourse">
        <label class="field"><span>{{ editing.blackboard?.assignment ?? editing.title }} 的课程名称</span><input v-model="formCourse" maxlength="200" placeholder="填写 Blackboard 事件详情里的「日程表」名称" /></label>
        <div class="actions"><button class="btn quiet" type="button" @click="resetComposer">取消</button><button class="btn primary" type="submit" :disabled="busy">保存课程</button></div>
      </form>
      <div v-if="!editing" class="nl-row">
        <input ref="naturalInput" v-model="input" class="nl-input" aria-label="自然语言日程" placeholder="明天下午 3 点开会，或下周整理资料" @input="draft = null" @keydown.enter="onParse" />
        <button class="btn primary" :disabled="busy || !input.trim()" @click="onParse">{{ busy ? '处理中…' : '解析时间' }}</button>
      </div>
      <div v-if="!editing?.id.startsWith('blackboard:')" class="attribute-field"><span class="field-caption">日程属性</span><TagPicker v-model="formTag" :tags="tags" /></div>
      <div v-if="!showForm && draft?.ok && draft.time && draft.confidence === 'high'" class="preview">
        <div><strong>{{ draft.title }}</strong><p>{{ draft.timeText }}</p></div>
        <div class="actions"><button class="btn quiet" @click="openForm(draft)">调整</button><button class="btn primary" :disabled="busy" @click="saveSchedule(true)">确认添加</button></div>
      </div>
      <form v-if="showForm && !editing?.id.startsWith('blackboard:')" class="form" @submit.prevent="saveSchedule()">
        <label class="field"><span>日程名称</span><input v-model="formTitle" required maxlength="200" placeholder="要做什么？" /></label>
        <label class="allday"><input v-model="formWeek" type="checkbox" /> 某周待定（先记下来，具体日期和时间以后再安排）</label>
        <div v-if="formWeek" class="field">
          <label for="pending-week-day">选择所在周中的任意一天</label>
          <input id="pending-week-day" v-model="formWeekDay" type="date" required />
          <span class="hint" aria-live="polite">{{ formWeekRange }}</span>
        </div>
        <div v-else class="field-row">
          <label class="field"><span>日期与时间</span><input v-model="formTime" required type="datetime-local" /></label>
          <label class="field"><span>结束时间（可选）</span><input v-model="formEndTime" type="datetime-local" :disabled="formAllDay" /></label>
          <label class="field"><span>重复</span><select v-model="formRepeat"><option value="none">不重复</option><option value="daily">每天</option><option value="weekly">每周</option><option value="weekdays">工作日</option></select></label>
        </div>
        <label v-if="!formWeek" class="allday"><input v-model="formAllDay" type="checkbox" /> 全天（只定日期，不做定时提醒，勾选后忽略上方时刻）</label>
        <div class="form-footer"><span class="hint">{{ formWeek ? '保存在周待定区，不占时间、不做定时提醒；确定后可编辑安排时间' : formAllDay ? '全天日程会出现在当日列表和晨间播报里' : '提前 3 小时、1 小时提醒' }}</span><div class="actions"><button class="btn quiet" type="button" @click="resetComposer">取消</button><button class="btn primary" type="submit" :disabled="busy">{{ busy ? '保存中…' : '保存日程' }}</button></div></div>
      </form>
    </section>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div class="calendar-toolbar">
      <div class="segmented" role="group" aria-label="日程视图">
        <button v-for="(label, option) in VIEW_OPTIONS" :key="option" :aria-pressed="view === option" @click="view = option">{{ label }}</button>
      </div>
      <div v-if="view !== 'list'" class="period">
        <h2 v-if="periodTitle" class="period-title" aria-live="polite">{{ periodTitle }}</h2>
        <div class="date-nav" role="group" aria-label="浏览日期">
          <button class="btn quiet" @click="goToToday">今天</button>
          <button class="btn quiet arrow" :aria-label="PERIOD_LABELS[view][0]" @click="changePeriod(-1)">‹</button>
          <button class="btn quiet arrow" :aria-label="PERIOD_LABELS[view][1]" @click="changePeriod(1)">›</button>
        </div>
      </div>
    </div>
    <div class="layer-toolbar">
      <div class="segmented" role="group" aria-label="日历显示内容">
        <button :aria-pressed="layers === 'auto'" @click="layers = 'auto'">自动</button>
        <button :aria-pressed="showScheduleLayer" @click="toggleLayer('schedules')">日程</button>
        <button :aria-pressed="showPlanLayer" @click="toggleLayer('plans')">计划</button>
      </div>
      <div class="segmented course-layer" role="group" aria-label="课程显示">
        <button :aria-pressed="showCourses" @click="showCourses = !showCourses">课程</button>
      </div>
      <span class="hint">属性筛选仅影响日程<span v-if="view === 'list'"> · 计划与课程显示未来两周</span></span>
    </div>
    <div class="filters" role="group" aria-label="按属性筛选">
      <button class="filter" :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" @click="filter = 'all'">全部 <span>{{ visibleItems.length }}</span></button>
      <button v-for="t in tags" :key="t.id" class="filter" :class="{ active: filter === t.id }" :aria-pressed="filter === t.id" @click="filter = t.id"><span class="dot" :style="{ background: t.color }" />{{ t.name }} <span>{{ tagCount(t.id) }}</span></button>
      <button v-if="completedBlackboardCount" class="filter completed-filter" :class="{ active: showCompletedBlackboard }" :aria-pressed="showCompletedBlackboard" @click="showCompletedBlackboard = !showCompletedBlackboard">{{ showCompletedBlackboard ? '隐藏已完成作业' : `显示已完成作业（${completedBlackboardCount}）` }}</button>
    </div>
    <template v-if="view === 'week' || view === 'month'">
      <div class="calendar-grid card" :class="view">
        <span v-for="weekday in WEEKDAYS" :key="weekday" class="weekday">{{ weekday }}</span>
        <button v-for="day in calendarCells" :key="day.key" class="calendar-cell"
          :class="{ outside: view === 'month' && day.date.getMonth() !== selectedDay.getMonth(), today: day.key === todayKey }"
          :aria-label="`${fullDate.format(day.date)}，${day.chips.length} 项安排`"
          :aria-pressed="day.key === selectedKey" :aria-current="day.key === todayKey ? 'date' : undefined"
          @click="selectedDay = day.date">
          <span class="day-line">
            <span class="day-number">{{ day.date.getDate() }}</span>
            <span v-if="day.chips.length > 2" class="extra-events">+{{ day.chips.length - 2 }}</span>
          </span>
          <span v-for="e in day.chips.slice(0, 2)" :key="e.key" class="calendar-event"
            :class="{ done: e.done, 'plan-chip': e.plan, 'course-chip': e.course }" :style="e.style" :title="e.notes ? `${e.title}\n${e.notes}` : e.title">{{ e.plan ? '◷ ' : e.course ? '课 · ' : '' }}{{ e.title }}</span>
        </button>
      </div>
    </template>
    <section v-if="showScheduleLayer" class="pending-weeks card" aria-label="周待定事项">
      <div class="section-heading">
        <div><h2>周待定事项</h2><p>先确定哪一周，具体日期和时间以后再安排。</p></div>
        <button class="btn quiet" @click="openWeekForm">＋ 周待定事项</button>
      </div>
      <p v-if="!weekGroups.length" class="hint">{{ view === 'list' ? '还没有周待定事项' : '当前日期范围内没有周待定事项' }}</p>
      <div v-for="week in weekGroups" :key="week.key" class="group">
        <h3 class="group-label">{{ longDate.formatRange(parseDay(week.key), parseDay(week.end)) }}<span class="repeat-badge">周内待定</span><span v-if="week.end < todayKey" class="hint">该周已过</span><span class="group-count">{{ week.items.length }} 项</span></h3>
        <div class="event-list">
          <div v-for="s in week.items" :key="s.id" class="row" :class="{ done: s.doneOccurrences.includes(s.time) }">
            <button class="check" :class="{ checked: s.doneOccurrences.includes(s.time) }" :aria-label="`${s.doneOccurrences.includes(s.time) ? '取消完成' : '完成'}：${s.title}`" :aria-pressed="s.doneOccurrences.includes(s.time)" @click="toggleDone({ key: s.id, s, occ: s.time })"><span v-if="s.doneOccurrences.includes(s.time)">✓</span></button>
            <button class="row-title" title="编辑事项或安排具体时间" @click="editSchedule(s)">{{ s.title }}</button>
            <TagBadge :tags="tags" :tag-id="s.tagId" />
            <button class="text-btn" :aria-label="`安排时间：${s.title}`" @click="arrangeSchedule(s)">安排时间</button>
            <button class="del" :aria-label="`删除：${s.title}`" @click="remove(s)">×</button>
          </div>
        </div>
      </div>
    </section>
    <TimePlanner ref="planner" :list-mode="view === 'list'" :dates="plannerDates" :selected-day="selectedDay" :schedules="displayedSchedules" :all-schedules="items" :blocks="timeBlocks" :tags="tags" :show-plans="showPlanLayer" @changed="reload" @show-plans="showPlans" @select-day="selectedDay = $event" @edit-schedule="editSchedule" />
    <div v-if="view === 'list' && !groups.length && !(showScheduleLayer && weekGroups.length)" class="empty card">
      <p>目前没有符合筛选条件的安排</p>
      <button v-if="filter !== 'all'" class="text-btn" @click="filter = 'all'">查看全部日程</button>
    </div>
    <section v-for="g in groups" :key="g.key" class="group">
      <h2 class="group-label" :aria-live="view === 'list' ? undefined : 'polite'">
        <time :datetime="g.key">{{ longDate.format(parseDay(g.key)) }} <span class="group-weekday">{{ weekdayText.format(parseDay(g.key)) }}</span></time>
        <span v-if="g.key === todayKey || g.key === tomorrowKey" class="day-relative">{{ g.key === todayKey ? '今天' : '明天' }}</span>
        <span class="group-count">{{ g.items.length }} 项</span>
      </h2>
      <div v-if="!g.items.length" class="empty card"><p>当天暂无安排</p></div>
      <div v-else class="card event-list">
        <template v-for="e in g.items" :key="e.key">
        <div v-if="'block' in e" class="row plan-row" @dblclick="planner?.openEdit(e.block)">
          <span class="row-time">{{ clockTime(e.block.startMinute) }}–{{ clockTime(e.block.endMinute) }}</span>
          <button class="row-title" :title="e.block.notes || '编辑计划备注'" @click.stop="planner?.openEdit(e.block)">{{ e.block.title }}</button>
          <span class="plan-chip row-chip">计划</span>
          <button class="del" type="button" :aria-label="`删除计划：${e.block.title}`" @click.stop="planner?.deleteBlock(e.block)">×</button>
        </div>
        <div v-else class="row" :class="{ done: e.s.doneOccurrences.includes(e.occ) }">
          <button v-if="!e.s.timetable" class="check" :class="{ checked: e.s.doneOccurrences.includes(e.occ) }" :aria-label="`${e.s.doneOccurrences.includes(e.occ) ? '取消完成' : '完成'}：${e.s.title}`" :aria-pressed="e.s.doneOccurrences.includes(e.occ)" @click="toggleDone(e)"><span v-if="e.s.doneOccurrences.includes(e.occ)">✓</span></button>
          <span class="row-time">{{ rowTime(e) }}</span>
          <span v-if="e.s.timetable" class="row-title synced-title" :title="`${e.s.title} · ${e.s.timetable.name} · 第 ${e.s.timetable.week} 周`">{{ e.s.title }}<small v-if="e.s.timetable.room" class="lesson-room">{{ e.s.timetable.room }}</small></span>
          <span v-else-if="e.s.id.startsWith('blackboard:')" class="row-title synced-title" :title="e.s.title">{{ e.s.title }}</span>
          <button v-else class="row-title" title="编辑日程与属性" @click="editSchedule(e.s)">{{ e.s.title }}</button>
          <span v-if="e.s.timetable" class="course-chip row-chip">课程</span>
          <TagBadge v-else :tags="tags" :tag-id="e.s.tagId" />
          <span v-if="e.s.id.startsWith('blackboard:')" class="repeat-badge">Blackboard</span>
          <span v-if="REPEAT_LABEL[e.s.repeat.type]" class="repeat-badge">{{ REPEAT_LABEL[e.s.repeat.type] }}</span>
          <button v-if="e.s.id.startsWith('blackboard:')" class="course-edit text-btn" :aria-label="`编辑课程：${e.s.title}`" @click="editSchedule(e.s)">{{ e.s.blackboard?.course || e.s.blackboard?.courseOverride ? '课程' : '补课程' }}</button>
          <button v-if="!e.s.timetable && !e.s.id.startsWith('blackboard:')" class="edit text-btn" :aria-label="`编辑：${e.s.title}`" @click="editSchedule(e.s)">编辑</button>
          <button v-if="!e.s.timetable" class="del" :aria-label="`删除：${e.s.title}`" @click="remove(e.s)">×</button>
        </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page { max-width: 1100px; margin: 0 auto; padding: 24px var(--page-gutter) 36px; display: flex; flex-direction: column; gap: 14px; }
:fullscreen .page { max-width: 1700px; }
.page-header, .section-heading, .form-footer, .calendar-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.page-header, .calendar-toolbar { flex-wrap: wrap; }
h1 { font-size: 28px; letter-spacing: -.6px; margin: 0; font-weight: 700; line-height: 1.25; }
.section-heading p { font-size: 12px; color: var(--panel-muted); margin: 0; line-height: 1.7; }
h2 { margin: 0; font-size: 14px; font-weight: 600; }
.card { background: var(--panel-card); border: 1px solid var(--panel-card-border); border-radius: 12px; }
.composer, .tag-manager { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.composer { scroll-margin-top: 64px; }
.pending-weeks { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.pending-weeks .section-heading { flex-wrap: wrap; }
.pending-weeks .event-list { border: 1px solid var(--panel-divider); border-radius: 8px; }
.pending-weeks h3, .pending-weeks > p { margin: 0; }
.nl-row, .actions, .field-row { display: flex; align-items: center; gap: 10px; }
.header-actions { flex-wrap: wrap; justify-content: flex-end; }
.blackboard-form { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 10px; }
.blackboard-form .field { min-width: min(100%, 220px); }
.blackboard-status { margin: 0; }
.nl-input { flex: 1; min-width: 0; }
input, select { box-sizing: border-box; width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--panel-input-border); border-radius: 9px; background: var(--panel-input-bg); font: inherit; font-size: 12.5px; color: var(--panel-fg); }
input::placeholder { color: var(--panel-faint); }
input:focus, select:focus { outline: 2px solid var(--ui-accent-tint, rgba(82,125,186,.25)); outline-offset: 1px; border-color: var(--ui-accent, #527dba); }
.btn { flex: none; min-height: 35px; padding: 7px 14px; border: 1px solid var(--panel-input-border); border-radius: 9px; font: inherit; font-size: 12px; cursor: pointer; background: var(--panel-input-bg); color: var(--panel-fg); transition: background .15s; }
.btn:hover { background: var(--panel-hover); }
.btn.primary { background: var(--ui-primary, #476c92); border-color: var(--ui-accent, #476c92); color: var(--ui-on-accent, white); }
.btn.primary:hover { background: var(--ui-accent, #3a5d80); }
.btn.quiet { background: transparent; }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible { outline: 2px solid var(--ui-accent, #527dba); outline-offset: 3px; }
.text-btn { border: none; padding: 4px 0; background: none; color: var(--panel-muted); font: inherit; font-size: 12px; cursor: pointer; }
.text-btn:hover { color: var(--panel-fg); }
.attribute-field { display: flex; align-items: flex-start; gap: 16px; }
.field-caption { flex: none; font-size: 11px; color: var(--panel-muted); padding-top: 8px; }
.form { display: flex; flex-direction: column; gap: 15px; border-top: 1px solid var(--panel-divider); padding-top: 16px; }
.course-form .actions { justify-content: flex-end; }
.field { min-width: 0; display: flex; flex-direction: column; gap: 7px; flex: 1; }
.field > span, .field > label { font-size: 11px; color: var(--panel-muted); }
.hint { font-size: 11px; color: var(--panel-muted); }
.preview { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-top: 1px solid var(--panel-divider); padding-top: 16px; }
.preview strong { font-size: 13px; font-weight: 600; }
.preview p { margin: 5px 0 0; font-size: 12px; color: var(--panel-muted); }
.error { margin: 0; font-size: 12px; color: var(--panel-danger-text); overflow-wrap: anywhere; }
.segmented, .date-nav { display: flex; align-items: center; gap: 4px; }
.segmented { padding: 3px; background: var(--panel-tag-bg); border-radius: 10px; }
.segmented button { min-width: 40px; padding: 5px 10px; border: 0; border-radius: 7px; background: none; font: inherit; font-size: 12px; color: var(--panel-fg-soft); cursor: pointer; }
.segmented button[aria-pressed='true'] { background: var(--panel-selection); color: var(--panel-fg); font-weight: 700; }
.layer-toolbar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.plan-chip { border: 1px dashed var(--panel-check-border); }
.course-chip { background: var(--panel-accent-soft); color: var(--panel-accent); border-left: 2px solid var(--panel-accent); }
.row-chip { padding: 2px 6px; font-size: 11px; border-radius: 4px; }
.date-nav .btn { min-height: 30px; padding: 4px 10px; }
.date-nav .arrow { width: 30px; padding: 0; font-size: 20px; line-height: 1; }
.filters { display: flex; gap: 5px; flex-wrap: wrap; }
.filter { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px; font: inherit; font-size: 12px; border: 1px solid transparent; border-radius: 7px; color: var(--panel-fg-soft); background: transparent; cursor: pointer; }
.filter:hover, .segmented button:hover { background: var(--panel-hover); }
.filter.active { color: var(--panel-fg); background: var(--panel-accent-soft); border-color: var(--panel-card-border); }
.filter > span:last-child { font-size: 10px; opacity: .65; }
.dot { width: 9px; height: 9px; border-radius: 3px; border: 1px solid rgba(0,0,0,.08); }
.period { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.period-title { font-size: 14px; line-height: 1.4; }
.calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px; background: var(--panel-card-border); overflow: hidden; }
.weekday { background: var(--panel-bg); color: var(--panel-fg-soft); font-size: 11px; text-align: center; padding: 6px 0; }
.calendar-cell { min-width: 0; min-height: 76px; padding: 4px 5px; display: flex; flex-direction: column; align-items: stretch; gap: 2px; border: 0; background: var(--panel-selection); color: var(--panel-fg); text-align: left; font: inherit; cursor: pointer; }
.month .calendar-cell { min-height: 62px; }
.calendar-cell.outside { color: var(--panel-faint); background: var(--panel-bg); }
.calendar-cell:hover { background: var(--panel-accent-soft); }
.calendar-cell[aria-pressed='true'] { background: var(--panel-accent-soft); box-shadow: inset 0 0 0 1px var(--panel-accent); }
.calendar-cell:focus-visible { outline-offset: -3px; }
.day-line { display: flex; align-items: center; justify-content: space-between; gap: 2px; }
.day-number { display: grid; place-items: center; width: 21px; height: 21px; border-radius: 50%; font-size: 12px; font-weight: 600; }
.today .day-number { background: var(--ui-primary, #476c92); color: var(--ui-on-accent, #fff); }
.calendar-event { border-radius: 4px; padding: 1px 4px; font-size: 10px; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calendar-event.done { opacity: .68; text-decoration: line-through; }
.extra-events { font-size: 10px; color: var(--panel-fg-soft); }
.group { display: flex; flex-direction: column; gap: 8px; }
.group-label { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; line-height: 1.4; }
.group-weekday, .group-count { color: var(--panel-muted); font-size: 12px; font-weight: 400; }
.group-weekday { margin-left: 3px; }
.group-count { margin-left: auto; }
.day-relative { padding: 2px 6px; border-radius: 5px; background: var(--panel-accent-soft); color: var(--panel-accent); font-size: 11px; }
.event-list { overflow: hidden; }
.row { display: flex; align-items: center; gap: 10px; min-height: 47px; padding: 0 12px; border-bottom: 1px solid var(--panel-divider); }
.row:last-child { border-bottom: none; }
.row:hover { background: var(--panel-hover); }
.check { width: 18px; height: 18px; flex: none; border: 1.5px solid var(--panel-check-border); border-radius: 50%; background: transparent; cursor: pointer; font-size: 11px; color: var(--ui-on-accent, white); padding: 0; }
.check.checked { background: var(--ui-primary, #476c92); border-color: var(--ui-accent, #476c92); }
.row-time { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--panel-muted); flex: none; }
.row-title { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; border: 0; padding: 8px 0; font: inherit; font-size: 13px; color: var(--panel-fg); background: transparent; cursor: pointer; }
.row.done .row-title { color: var(--panel-faint); text-decoration: line-through; }
.synced-title { cursor: default; }
.lesson-room { margin-inline-start: 8px; color: var(--panel-muted); font-size: 11px; }
.course-edit { flex: none; }
.repeat-badge { font-size: 10px; color: var(--panel-muted); }
.allday { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--panel-muted); cursor: pointer; }
.allday input { width: auto; height: auto; accent-color: var(--ui-accent, #476c92); }
.del { flex: none; width: 24px; height: 24px; border: 0; border-radius: 6px; background: none; color: var(--panel-faint); font-size: 18px; cursor: pointer; }
.del:hover { background: rgba(255,59,48,.1); color: var(--panel-danger-text); }
.empty { text-align: center; padding: 22px 16px; }
.empty p { font-size: 12px; color: var(--panel-muted); margin: 0; }
.empty button { margin-top: 6px; }
.catalog { display: flex; gap: 8px; flex-wrap: wrap; }
.catalog-tag { border: 1px solid transparent; font: inherit; font-size: 12px; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
.catalog-tag span { margin-left: 8px; opacity: .5; }
.catalog-tag.editing { border-color: currentColor; }
.tag-editor { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 14px; }
.tag-editor .field { min-width: 180px; }
.palette { display: flex; align-items: center; gap: 6px; min-height: 38px; }
.swatch { width: 22px; height: 22px; padding: 0; border: 1px solid rgba(0,0,0,.1); border-radius: 50%; cursor: pointer; }
.swatch.selected { outline: 2px solid var(--ui-accent, #527dba); outline-offset: 2px; }
.custom-color { width: 27px; height: 27px; padding: 2px; border-radius: 7px; cursor: pointer; }
@media (max-width: 800px) { .edit { display: none; } }
@media (max-width: 600px) {
  .header-actions { justify-content: flex-start; }
  .field-row, .form-footer, .preview { align-items: stretch; flex-direction: column; }
  .attribute-field { flex-direction: column; gap: 8px; }
  .nl-row { flex-wrap: wrap; }
  .nl-input { flex-basis: 100%; }
  .row { gap: 7px; padding-inline: 8px; }
  .repeat-badge { display: none; }
  .calendar-cell { padding-inline: 3px; }
}
</style>
