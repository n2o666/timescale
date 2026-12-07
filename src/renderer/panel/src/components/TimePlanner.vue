<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import type { Schedule, ScheduleTag, TimeBlock, TimeBlockPreset } from '@shared/types'
import { adjustBlock, BLOCK_COLORS, clockTime, firstFreeSlot, getTimeBlockPresets, occupiedMinutes, overlaps, validateTimeBlock, type MinuteRange } from '@shared/timeBlocks'
import { scheduleTag, tagStyle } from '@shared/scheduleTags'
import { addDays, calendarOccurrence, dateKey, parseDay } from '../calendar'
import { layoutTimeline, scheduleSegments } from '../timePlanning'

const props = defineProps<{
  dates: Date[]; selectedDay: Date; schedules: Schedule[]; allSchedules: Schedule[]; blocks: TimeBlock[]
  tags: ScheduleTag[]; showPlans: boolean; listMode?: boolean
}>()
const emit = defineEmits<{ changed: []; 'show-plans': []; 'select-day': [day: Date]; 'edit-schedule': [schedule: Schedule] }>()
const HOUR_HEIGHT = 64
const DAY_HEIGHT = HOUR_HEIGHT * 24
const presets = ref(getTimeBlockPresets())
const presetsReady = ref(false)
const presetDialog = ref<HTMLDialogElement | null>(null)
const presetTitleInput = ref<HTMLInputElement | null>(null)
const presetDraft = ref<TimeBlockPreset | null>(null)
const presetSaving = ref(false)
const presetError = ref('')
let stopSettings: (() => void) | undefined
const scroller = ref<HTMLElement | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const titleInput = ref<HTMLInputElement | null>(null)
const notesInput = ref<HTMLTextAreaElement | null>(null)
const editor = ref<TimeBlock | null>(null)
const editorStart = ref('09:00')
const editorEnd = ref('10:00')
const endAtMidnight = ref(false)
const saving = ref(false)
const error = ref('')
const editorError = ref('')
const feedback = ref('')
const undo = ref<{ before: TimeBlock | null; after: TimeBlock | null } | null>(null)
const preview = ref<TimeBlock | null>(null)
const dropPreview = ref<{ date: string; start: number; end: number; color: string; title: string } | null>(null)
const tooltip = ref<{ block: TimeBlock; left: number; top: number } | null>(null)
const tooltipBox = ref<HTMLElement | null>(null)
const now = ref(new Date())
let ticker: ReturnType<typeof setInterval> | undefined
let frame = 0
let gesture: { block: TimeBlock; mode: 'move' | 'start' | 'end'; x: number; y: number; lastX: number; lastY: number; scrollTop: number; moved: boolean; pointerId: number } | null = null
const selectedKey = computed(() => dateKey(props.selectedDay))
const effectiveBlocks = computed(() => props.blocks.map((block) => preview.value?.id === block.id ? preview.value : block))
const rangeOf = (block: TimeBlock): MinuteRange => ({ start: block.startMinute, end: block.endMinute })
const blocksOn = (key: string): TimeBlock[] => effectiveBlocks.value.filter((b) => b.date === key)
const hasConflict = (block: TimeBlock): boolean => {
  const range = rangeOf(block)
  return effectiveBlocks.value.some((b) => b.id !== block.id && b.date === block.date && overlaps(range, rangeOf(b))) ||
    scheduleSegments(props.allSchedules, parseDay(block.date)).some((s) => overlaps(range, s))
}
const columns = computed(() => props.dates.map((day) => {
  const key = dateKey(day)
  return { key, day,
    entries: layoutTimeline(scheduleSegments(props.schedules, day), props.showPlans ? blocksOn(key) : []),
    allDay: props.schedules.filter((s) => s.allDay && calendarOccurrence(s, day)) }
}))
const summary = computed(() => {
  const plans = blocksOn(selectedKey.value)
  const ranges = [...scheduleSegments(props.allSchedules, props.selectedDay), ...plans.map(rangeOf)]
  return { count: plans.length, planned: occupiedMinutes(plans.map(rangeOf)), free: 13 * 60 - occupiedMinutes(ranges, 9 * 60, 22 * 60) }
})
const durationText = (minutes: number): string => minutes >= 60 ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}` : `${minutes} 分钟`
const timeRange = (b: TimeBlock): string => `${clockTime(b.startMinute)}–${clockTime(b.endMinute)}`
const position = (range: MinuteRange, column = 0, columns = 1): Record<string, string> => ({
  top: `${range.start / 60 * HOUR_HEIGHT}px`, height: `${(range.end - range.start) / 60 * HOUR_HEIGHT}px`,
  left: `calc(${column / columns * 100}% + 2px)`, width: `calc(${100 / columns}% - 4px)`
})
const blockStyle = (b: TimeBlock): Record<string, string> => ({ '--block-color': b.color })

watch(scroller, node => { if (node) node.scrollTop = 8 * HOUR_HEIGHT })
onMounted(() => {
  ticker = setInterval(() => { now.value = new Date() }, 60000)
  void loadPresets()
  stopSettings = window.api.onPanelBus(msg => { if (msg.type === 'settingsChanged') void loadPresets() })
})
watch(() => props.dates.map(dateKey).join(','), () => { cancelGesture(); tooltip.value = null })
watch(() => [props.listMode, props.showPlans], () => { cancelGesture(); tooltip.value = null })
onBeforeUnmount(() => { cancelGesture(); clearInterval(ticker); stopSettings?.() })

async function loadPresets(): Promise<void> {
  try {
    presets.value = getTimeBlockPresets((await window.api.settings.get()).timeBlockPresets)
    presetsReady.value = true
  } catch { presetError.value = '无法读取计划模板，请重试。' }
}
async function openPresets(): Promise<void> {
  presetDraft.value = null
  presetError.value = ''
  if (!presetsReady.value) await loadPresets()
  presetDialog.value?.showModal()
}
function editPreset(preset?: TimeBlockPreset): void {
  presetDraft.value = preset ? { ...preset } : { id: crypto.randomUUID(), title: '', duration: 60, color: BLOCK_COLORS[0] }
  presetError.value = ''
  void nextTick(() => presetTitleInput.value?.focus())
}
async function persistPresets(next: TimeBlockPreset[]): Promise<boolean> {
  if (presetSaving.value || !presetsReady.value) return false
  presetSaving.value = true
  presetError.value = ''
  try {
    const settings = await window.api.settings.set({ timeBlockPresets: next.map(preset => ({ ...preset })) })
    presets.value = getTimeBlockPresets(settings.timeBlockPresets)
    return true
  } catch (reason) {
    presetError.value = reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '模板保存失败，请重试。'
    return false
  } finally { presetSaving.value = false }
}
async function savePreset(): Promise<void> {
  const draft = presetDraft.value
  if (!draft) return
  const next = presets.value.some(preset => preset.id === draft.id)
    ? presets.value.map(preset => preset.id === draft.id ? draft : preset) : [...presets.value, draft]
  if (await persistPresets(next)) presetDraft.value = null
}
async function deletePreset(preset: TimeBlockPreset): Promise<void> {
  if (await persistPresets(presets.value.filter(item => item.id !== preset.id)) && presetDraft.value?.id === preset.id) presetDraft.value = null
}

async function persist(after: TimeBlock | null, before: TimeBlock | null, text: string, recordUndo = true): Promise<boolean> {
  if (saving.value) return false
  saving.value = true
  error.value = ''
  editorError.value = ''
  try {
    if (after) await window.api.timeBlocks.upsert(validateTimeBlock(after))
    else if (before) await window.api.timeBlocks.remove(before.id)
    if (recordUndo) undo.value = { before: before ? { ...toRaw(before) } : null, after: after ? { ...toRaw(after) } : null }
    feedback.value = text
    emit('changed')
    return true
  } catch (e) {
    const message = e instanceof Error ? e.message : '计划保存失败，请重试'
    if (dialog.value?.open) editorError.value = message
    else error.value = message
    return false
  } finally { saving.value = false }
}
async function undoLast(): Promise<void> {
  const action = undo.value
  if (!action) return
  if (await persist(action.before, action.after, '已撤销上一步', false)) undo.value = null
}
function makeBlock(date: string, start: number, duration = 60, title = '自由安排', color = BLOCK_COLORS[0]): TimeBlock {
  start = Math.max(0, Math.min(1440 - duration, start))
  return { id: crypto.randomUUID(), title, date, startMinute: start, endMinute: start + duration, notes: '', color, createdAt: Date.now() }
}
function availableStart(duration: number): number | null {
  return firstFreeSlot([...scheduleSegments(props.allSchedules, props.selectedDay), ...blocksOn(selectedKey.value).map(rangeOf)], duration)
}
async function addPreset(preset: TimeBlockPreset): Promise<void> {
  const start = availableStart(preset.duration)
  if (start === null) { error.value = '09:00–22:00 没有足够的连续空档，可将模板拖到时间轴上自由安排。'; return }
  emit('show-plans')
  await persist(makeBlock(selectedKey.value, start, preset.duration, preset.title, preset.color), null, `已放入 ${clockTime(start)} 的空档`)
  scrollToMinute(start)
}
function openEditor(block?: TimeBlock, start?: number, date = selectedKey.value): void {
  if (saving.value || gesture) return
  tooltip.value = null
  editorError.value = ''
  editor.value = block ? { ...toRaw(block) } : makeBlock(date, start ?? availableStart(60) ?? 9 * 60)
  editorStart.value = clockTime(editor.value.startMinute)
  endAtMidnight.value = editor.value.endMinute === 1440
  editorEnd.value = endAtMidnight.value ? '00:00' : clockTime(editor.value.endMinute)
  void nextTick(() => {
    if (dialog.value && !dialog.value.open) dialog.value.showModal()
    const field = block ? notesInput.value : titleInput.value
    field?.focus()
  })
}
defineExpose({ openNew: () => openEditor(), openEdit: (block: TimeBlock) => openEditor(block), deleteBlock })
function closeEditor(): void { if (!saving.value) { dialog.value?.close(); editor.value = null } }
async function saveEditor(): Promise<void> {
  if (!editor.value) return
  const minute = (value: string): number => { const [h, m] = value.split(':').map(Number); return h * 60 + m }
  const after = { ...toRaw(editor.value), startMinute: minute(editorStart.value), endMinute: endAtMidnight.value ? 1440 : minute(editorEnd.value) }
  if (await persist(after, props.blocks.find((b) => b.id === after.id) ?? null, '计划已保存')) {
    emit('show-plans')
    emit('select-day', parseDay(after.date))
    closeEditor()
    scrollToMinute(after.startMinute)
  }
}
async function deleteBlock(block: TimeBlock): Promise<void> {
  tooltip.value = null
  const saved = props.blocks.find(item => item.id === block.id)
  if (saved && await persist(null, saved, '计划已删除，可撤销')) closeEditor()
}
async function duplicateBlock(): Promise<void> {
  if (!editor.value) return
  const source = editor.value
  const start = firstFreeSlot([...scheduleSegments(props.allSchedules, parseDay(source.date)), ...blocksOn(source.date).map(rangeOf)], source.endMinute - source.startMinute)
  if (start === null) { editorError.value = '当天 09:00–22:00 没有足够的连续空档。'; return }
  const copy = makeBlock(source.date, start, source.endMinute - source.startMinute, source.title, source.color)
  copy.notes = source.notes
  if (await persist(copy, null, '已复制到当天空档')) { closeEditor(); scrollToMinute(start) }
}
function scrollToMinute(minute: number): void {
  void nextTick(() => { if (scroller.value) scroller.value.scrollTop = Math.max(0, minute / 60 * HOUR_HEIGHT - 70) })
}
function showTooltip(event: MouseEvent | FocusEvent, block: TimeBlock): void {
  if (gesture || dialog.value?.open) return
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  tooltip.value = { block, left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)), top: rect.bottom + 8 }
  void nextTick(() => {
    if (tooltip.value?.block.id !== block.id || !tooltipBox.value) return
    const height = tooltipBox.value.getBoundingClientRect().height
    if (rect.bottom + height + 8 > window.innerHeight) tooltip.value.top = Math.max(8, rect.top - height - 8)
  })
}

function pointAt(x: number, y: number): { date: string; minute: number } | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.time-column')
  if (!el?.dataset.date || !scroller.value?.contains(el)) return null
  return { date: el.dataset.date, minute: Math.max(0, Math.min(1440, Math.round((y - el.getBoundingClientRect().top) / HOUR_HEIGHT * 60 / 15) * 15)) }
}
function startGesture(event: PointerEvent, block: TimeBlock, mode: 'move' | 'start' | 'end'): void {
  if (event.button !== 0 || saving.value || gesture) return
  const target = event.currentTarget as HTMLElement
  const focusTarget = target.closest<HTMLElement>('.time-block') ?? target
  focusTarget.focus({ preventScroll: true })
  tooltip.value = null
  gesture = { block: { ...toRaw(block) }, mode, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY,
    scrollTop: scroller.value?.scrollTop ?? 0, moved: false, pointerId: event.pointerId }
  window.addEventListener('pointermove', moveGesture)
  window.addEventListener('pointerup', endGesture)
  window.addEventListener('pointercancel', cancelGesture)
  window.addEventListener('keydown', escapeGesture)
  window.addEventListener('blur', cancelGesture)
  frame = requestAnimationFrame(autoScroll)
}
function updatePreview(): void {
  if (!gesture) return
  const g = gesture
  if (!g.moved && Math.hypot(g.lastX - g.x, g.lastY - g.y) < 4) return
  // Capture only a drag, so the two ordinary clicks still land on the plan block.
  if (!g.moved) scroller.value?.setPointerCapture(g.pointerId)
  g.moved = true
  const delta = (g.lastY - g.y + (scroller.value?.scrollTop ?? 0) - g.scrollTop) / HOUR_HEIGHT * 60
  const range = adjustBlock(g.block.startMinute, g.block.endMinute, delta, g.mode)
  preview.value = { ...g.block, date: g.mode === 'move' ? pointAt(g.lastX, g.lastY)?.date ?? preview.value?.date ?? g.block.date : g.block.date,
    startMinute: range.start, endMinute: range.end }
}
function moveGesture(event: PointerEvent): void {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  gesture.lastX = event.clientX; gesture.lastY = event.clientY
  updatePreview()
}
function autoScroll(): void {
  if (!gesture) return
  if (gesture.moved && scroller.value) {
    const rect = scroller.value.getBoundingClientRect()
    const y = gesture.lastY; const x = gesture.lastX
    if (y < rect.top + 40) scroller.value.scrollTop -= 10
    else if (y > rect.bottom - 40) scroller.value.scrollTop += 10
    if (x < rect.left + 40) scroller.value.scrollLeft -= 10
    else if (x > rect.right - 40) scroller.value.scrollLeft += 10
    updatePreview()
  }
  frame = requestAnimationFrame(autoScroll)
}
async function endGesture(event: PointerEvent): Promise<void> {
  if (!gesture || event.pointerId !== gesture.pointerId) return
  const before = gesture.block
  const after = preview.value ? { ...toRaw(preview.value) } : null
  cancelGesture()
  if (after && (before.date !== after.date || before.startMinute !== after.startMinute || before.endMinute !== after.endMinute)) {
    await persist(after, before, `已调整为 ${timeRange(after)}`)
  }
}
function escapeGesture(event: KeyboardEvent): void { if (event.key === 'Escape') { event.preventDefault(); cancelGesture() } }
function cancelGesture(): void {
  if (gesture && scroller.value?.hasPointerCapture(gesture.pointerId)) scroller.value.releasePointerCapture(gesture.pointerId)
  gesture = null; preview.value = null
  cancelAnimationFrame(frame)
  window.removeEventListener('pointermove', moveGesture)
  window.removeEventListener('pointerup', endGesture)
  window.removeEventListener('pointercancel', cancelGesture)
  window.removeEventListener('keydown', escapeGesture)
  window.removeEventListener('blur', cancelGesture)
}
async function blockKey(event: KeyboardEvent, block: TimeBlock): Promise<void> {
  if (saving.value) return
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openEditor(block); return }
  if (event.key === 'Delete') { event.preventDefault(); await deleteBlock(block); return }
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key)
  const range = horizontal ? rangeOf(block) : adjustBlock(block.startMinute, block.endMinute, event.key === 'ArrowUp' ? -15 : 15, event.shiftKey ? 'end' : 'move')
  const date = horizontal ? dateKey(addDays(parseDay(block.date), event.key === 'ArrowLeft' ? -1 : 1)) : block.date
  const after = { ...toRaw(block), date, startMinute: range.start, endMinute: range.end }
  if (await persist(after, block, `已调整为 ${timeRange(after)}`)) emit('select-day', parseDay(date))
}
function dragPreset(event: DragEvent, preset: TimeBlockPreset): void {
  if (!event.dataTransfer || saving.value) { event.preventDefault(); return }
  event.dataTransfer.setData('application/x-desktop-agent-plan', preset.id)
  event.dataTransfer.effectAllowed = 'copy'
  // 拖动时浏览器禁止读取 dataTransfer 的值，使用本地模板计算落点。
  draggingPreset = { ...preset }
  emit('show-plans')
}
let draggingPreset: TimeBlockPreset | null = null
function dragOver(event: DragEvent): void {
  if (draggingPreset === null || !event.dataTransfer?.types.includes('application/x-desktop-agent-plan')) return
  const point = pointAt(event.clientX, event.clientY)
  if (!point) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  const preset = draggingPreset
  const start = Math.min(1440 - preset.duration, point.minute)
  dropPreview.value = { date: point.date, start, end: start + preset.duration, color: preset.color, title: preset.title }
  if (scroller.value) {
    const rect = scroller.value.getBoundingClientRect()
    if (event.clientY < rect.top + 40) scroller.value.scrollTop -= 20
    else if (event.clientY > rect.bottom - 40) scroller.value.scrollTop += 20
  }
}
function endPreset(): void { draggingPreset = null; dropPreview.value = null }
async function dropPreset(event: DragEvent): Promise<void> {
  event.preventDefault()
  const preset = draggingPreset
  const id = event.dataTransfer?.getData('application/x-desktop-agent-plan')
  const target = dropPreview.value
  endPreset()
  if (!target || !preset || preset.id !== id || saving.value) return
  await persist(makeBlock(target.date, target.start, preset.duration, preset.title, preset.color), null, '已放置计划')
}
function createAt(event: MouseEvent): void {
  if ((event.target as HTMLElement).closest('.time-block, .schedule-block')) return
  const point = pointAt(event.clientX, event.clientY)
  if (point) openEditor(undefined, point.minute, point.date)
}
</script>

<template>
  <section v-show="!listMode || editor || undo || feedback || error" :class="{ planner: !listMode }" aria-label="自由时间计划">
    <template v-if="!listMode">
    <div class="planner-heading">
      <div><h2>时间线</h2><p>{{ selectedKey.slice(5).replace('-', '月') }}日 · {{ summary.count }} 个计划 · 已分配 {{ durationText(summary.planned) }}<span title="09:00–22:00，扣除日程、课程和计划占用的时段"> · 可用 {{ durationText(summary.free) }}</span></p></div>
      <div class="toolbar"><button class="btn" :disabled="!undo || saving" @click="undoLast">撤销</button><button class="btn" @click="scrollToMinute(now.getHours() * 60 + now.getMinutes())">当前时刻</button><button class="btn primary" :disabled="saving" @click="openEditor()">＋ 计划</button></div>
    </div>
    <div class="preset-bar" aria-label="可拖动的计划模板">
      <button type="button" class="btn" @click="openPresets">管理模板</button>
      <span v-if="presets.length" class="hint">拖入时间轴，或点击放入空档</span>
      <button v-for="preset in presets" :key="preset.id" class="preset" :style="{ '--block-color': preset.color }" :draggable="!saving" :disabled="saving" @dragstart="dragPreset($event, preset)" @dragend="endPreset" @click="addPreset(preset)">{{ preset.title }} <span>{{ preset.duration }} 分钟</span></button>
    </div>
    <p class="help">拖动移动 · 上下边缘调时长 · 双击写备注 · 悬停看详情 · 空白处双击新建 · 15 分钟吸附</p>
    <div ref="scroller" class="timeline-scroll" :class="{ dragging: preview }" @scroll="tooltip = null" @dragover="dragOver" @drop="dropPreset" @dragleave="dropPreview = null" @keydown.ctrl.z.prevent="undoLast">
      <div class="timeline" :class="{ weekly: dates.length > 1 }" :style="{ '--day-count': dates.length }">
        <div class="corner">时间</div>
        <div v-for="column in columns" :key="`head-${column.key}`" class="column-heading" :class="{ selected: column.key === selectedKey }">
          <button @click="emit('select-day', column.day)">{{ column.day.getMonth() + 1 }}/{{ column.day.getDate() }} <span>{{ ['日', '一', '二', '三', '四', '五', '六'][column.day.getDay()] }}</span></button>
          <span v-for="schedule in column.allDay" :key="schedule.id" class="all-day" :title="schedule.title" :style="tagStyle(scheduleTag(tags, schedule.tagId))">全天 · {{ schedule.title }}</span>
        </div>
        <div class="hours" :style="{ height: `${DAY_HEIGHT}px` }"><span v-for="hour in 24" :key="hour" :style="{ top: `${(hour - 1) * HOUR_HEIGHT}px` }">{{ clockTime((hour - 1) * 60) }}</span><span :style="{ top: `${DAY_HEIGHT}px` }">24:00</span></div>
        <div v-for="column in columns" :key="column.key" class="time-column" :data-date="column.key" :style="{ height: `${DAY_HEIGHT}px` }" @dblclick="createAt">
          <template v-for="entry in column.entries" :key="entry.key">
            <button v-if="'schedule' in entry" class="schedule-block" :class="{ done: entry.schedule.doneOccurrences.includes(entry.occurrence), 'course-block': entry.schedule.timetable }" :style="{ ...position(entry, entry.column, entry.columns), ...(entry.schedule.timetable ? {} : tagStyle(scheduleTag(tags, entry.schedule.tagId))) }" :title="`${entry.schedule.title}\n${clockTime(entry.start)}–${clockTime(entry.end)}${!entry.schedule.endTime ? '（未设结束，按 30 分钟估算）' : ''}\n${entry.schedule.timetable ? [entry.schedule.timetable.name, `第 ${entry.schedule.timetable.week} 周`, entry.schedule.timetable.room].filter(Boolean).join(' · ') : '双击编辑日程'}`" @dblclick.stop="!entry.schedule.timetable && emit('edit-schedule', entry.schedule)">
              <strong>{{ entry.schedule.title }}</strong><span>{{ clockTime(entry.start) }}–{{ clockTime(entry.end) }}</span>
              <span v-if="entry.schedule.timetable">课程{{ entry.schedule.timetable.room ? ` · ${entry.schedule.timetable.room}` : '' }}</span>
            </button>
            <div v-else class="time-block" :data-block-id="entry.block.id" :class="{ conflict: hasConflict(entry.block), moving: preview?.id === entry.block.id, compact: entry.end - entry.start <= 30 }" :style="{ ...position(entry, entry.column, entry.columns), ...blockStyle(entry.block) }" role="group" tabindex="0" :aria-label="`${entry.block.title}，${timeRange(entry.block)}${hasConflict(entry.block) ? '，有时间重叠' : ''}。回车编辑，方向键移动，Shift 加上下键调时长，Delete 删除`" :aria-describedby="tooltip?.block.id === entry.block.id ? 'plan-tooltip' : undefined"
              @pointerdown.stop="startGesture($event, entry.block, 'move')" @dblclick.stop="openEditor(entry.block)" @keydown.self="blockKey($event, entry.block)" @mouseenter="showTooltip($event, entry.block)" @mouseleave="tooltip = null" @focus="showTooltip($event, entry.block)" @blur="tooltip = null">
              <span class="resize-handle start" aria-hidden="true" @pointerdown.stop="startGesture($event, entry.block, 'start')" />
              <div class="block-text"><strong>{{ entry.block.title }}</strong><span>{{ timeRange(entry.block) }}</span><span v-if="entry.block.notes" class="note-indicator">≡ 备注</span></div>
              <span v-if="hasConflict(entry.block)" class="conflict-badge" title="与其他安排重叠">!</span>
              <button class="plan-edit" type="button" :aria-label="`编辑或删除计划：${entry.block.title}`" title="编辑备注或删除" @pointerdown.stop @click.stop="openEditor(entry.block)" @dblclick.stop>⋯</button>
              <span class="resize-handle end" aria-hidden="true" @pointerdown.stop="startGesture($event, entry.block, 'end')" />
            </div>
          </template>
          <div v-if="dropPreview?.date === column.key" class="time-block drop-preview" :style="{ ...position(dropPreview), '--block-color': dropPreview.color }"><strong>{{ dropPreview.title }}</strong><span>{{ clockTime(dropPreview.start) }}–{{ clockTime(dropPreview.end) }}</span></div>
          <div v-if="column.key === dateKey(now)" class="now-line" :style="{ top: `${(now.getHours() + now.getMinutes() / 60) * HOUR_HEIGHT}px` }"><span /></div>
        </div>
      </div>
    </div>
    </template>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div v-if="!listMode || feedback" class="planner-footer">
      <span v-if="!listMode">日程未设结束时按 30 分钟估算。重叠的安排会临时并排显示。</span>
      <span role="status" aria-live="polite">{{ preview ? `${preview.date} ${timeRange(preview)} · ${durationText(preview.endMinute - preview.startMinute)} · Esc 取消` : feedback }}</span>
      <button v-if="listMode && undo" class="btn" :disabled="saving" @click="undoLast">撤销</button>
    </div>
    <div v-if="tooltip" id="plan-tooltip" ref="tooltipBox" role="tooltip" class="plan-tooltip" :style="{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }">
      <strong>{{ tooltip.block.title }}</strong><span>{{ tooltip.block.date }} · {{ timeRange(tooltip.block) }} · {{ durationText(tooltip.block.endMinute - tooltip.block.startMinute) }}</span><p>{{ tooltip.block.notes || '暂无备注，双击计划即可填写。' }}</p><small v-if="hasConflict(tooltip.block)">与其他安排有重叠</small>
    </div>
    <dialog ref="dialog" class="plan-dialog" aria-labelledby="plan-dialog-title" @cancel.prevent="closeEditor" @click="($event.target === dialog) && closeEditor()">
      <form v-if="editor" @submit.prevent="saveEditor">
        <div class="dialog-heading"><h2 id="plan-dialog-title">{{ blocks.some(b => b.id === editor?.id) ? '编辑时间计划' : '新增时间计划' }}</h2><button type="button" class="close" :disabled="saving" aria-label="关闭计划编辑" @click="closeEditor">×</button></div>
        <label>计划名称<input ref="titleInput" v-model="editor.title" required maxlength="100" placeholder="这段时间想做什么？" /></label>
        <div class="form-row"><label>日期<input v-model="editor.date" type="date" required /></label><label>开始<input v-model="editorStart" type="time" required /></label><label>结束<input v-model="editorEnd" type="time" :disabled="endAtMidnight" :required="!endAtMidnight" /></label></div>
        <label class="midnight"><input v-model="endAtMidnight" type="checkbox" />结束于当天 24:00</label>
        <fieldset class="palette"><legend>计划颜色</legend><button v-for="color in BLOCK_COLORS" :key="color" type="button" :style="{ background: color }" :aria-label="`颜色 ${color}`" :aria-pressed="editor.color === color" @click="editor.color = color" /></fieldset>
        <label>详细备注<textarea ref="notesInput" v-model="editor.notes" rows="6" maxlength="10000" placeholder="写下目标、步骤、需要准备的内容…悬停计划块即可查看。" /></label>
        <p class="hint">计划至少 15 分钟，可精确到分钟；保存后自动显示在日历中，不触发提醒。</p>
        <p v-if="editorError" role="alert" class="error">{{ editorError }}</p>
        <div class="dialog-actions"><template v-if="blocks.some(b => b.id === editor?.id)"><button class="btn danger" type="button" :disabled="saving" @click="deleteBlock(editor)">删除</button><button class="btn" type="button" :disabled="saving" @click="duplicateBlock">复制到空档</button></template><span /><button class="btn" type="button" :disabled="saving" @click="closeEditor">取消</button><button class="btn primary" type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存计划' }}</button></div>
      </form>
    </dialog>
    <dialog ref="presetDialog" class="plan-dialog" aria-labelledby="preset-dialog-title" @cancel.prevent="!presetSaving && presetDialog?.close()">
      <div class="dialog-heading"><h2 id="preset-dialog-title">管理计划模板</h2><button type="button" class="close" :disabled="presetSaving" aria-label="关闭模板管理" @click="presetDialog?.close()">×</button></div>
      <ul v-if="presets.length" class="preset-list">
        <li v-for="preset in presets" :key="preset.id">
          <span class="preset-color" :style="{ background: preset.color }" aria-hidden="true" />
          <span class="preset-name">{{ preset.title }} <small>{{ preset.duration }} 分钟</small></span>
          <button type="button" class="btn" :disabled="presetSaving || !presetsReady" :aria-label="`编辑模板 ${preset.title}`" @click="editPreset(preset)">编辑</button>
          <button type="button" class="btn danger" :disabled="presetSaving || !presetsReady" :aria-label="`删除模板 ${preset.title}`" @click="deletePreset(preset)">删除</button>
        </li>
      </ul>
      <p v-else class="hint">暂无计划模板。</p>
      <button v-if="!presetDraft" type="button" class="btn primary" :disabled="presetSaving || !presetsReady || presets.length >= 50" @click="editPreset()">＋ 新增模板</button>
      <form v-else class="preset-form" @submit.prevent="savePreset">
        <label>模板名称<input ref="presetTitleInput" v-model.trim="presetDraft.title" maxlength="100" required /></label>
        <div class="form-row"><label>时长（分钟）<input v-model.number="presetDraft.duration" type="number" min="15" max="1440" step="1" required /></label>
          <label>颜色<input v-model="presetDraft.color" type="color" /></label></div>
        <div class="dialog-actions"><span /><button class="btn" type="button" :disabled="presetSaving" @click="presetDraft = null">取消</button><button class="btn primary" type="submit" :disabled="presetSaving">保存模板</button></div>
      </form>
      <p v-if="presetError" class="error" role="alert">{{ presetError }}</p>
    </dialog>
  </section>
</template>

<style scoped>
.planner { border: 1px solid var(--panel-card-border); border-radius: 12px; background: var(--panel-card); overflow: hidden; scroll-margin-top: 64px; }
.planner-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding: 14px 16px 10px; }
h2 { margin: 0; font-size: 14px; }
.planner-heading p { margin: 6px 0 0; font-size: 11px; color: var(--panel-muted); }
.toolbar, .preset-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.preset-bar { padding: 0 16px 8px; }
.preset { color: var(--panel-fg); background: color-mix(in srgb, var(--block-color) 18%, transparent); border: 1px solid color-mix(in srgb, var(--block-color) 55%, transparent); border-radius: 7px; padding: 6px 10px; font: inherit; font-size: 12px; cursor: grab; }
.preset span { opacity: .7; font-size: 10px; margin-left: 5px; }
.preset-list { list-style: none; margin: 10px 0; padding: 0; max-height: min(42vh, 360px); overflow-y: auto; }
.preset-list li { display: flex; align-items: center; gap: 7px; padding: 5px 0; border-bottom: 1px solid var(--panel-divider); }
.preset-color { width: 9px; height: 9px; flex: none; border-radius: 50%; }
.preset-name { flex: 1; min-width: 0; font-size: 12px; overflow-wrap: anywhere; }
.preset-name small { color: var(--panel-muted); white-space: nowrap; }
.preset-form { margin-block: 12px 4px; }
.preset-form input[type='color'] { min-height: 36px; padding: 3px; }
.hint, .help { font-size: 11px; color: var(--panel-muted); line-height: 1.6; }
.help { margin: 0; padding: 0 16px 10px; }
.btn { font: inherit; font-size: 12px; color: var(--panel-fg); background: var(--panel-input-bg); border: 1px solid var(--panel-input-border); border-radius: 8px; padding: 6px 10px; cursor: pointer; }
.btn:hover { background: var(--panel-hover); }
.btn.primary { background: var(--ui-primary, #476c92); border-color: var(--ui-accent, #476c92); color: var(--ui-on-accent, white); }
.btn.danger { color: var(--panel-danger-text); }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible, .time-block:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: 2px; }
.timeline-scroll { max-height: 510px; overflow: auto; border-top: 1px solid var(--panel-divider); border-bottom: 1px solid var(--panel-divider); overscroll-behavior: contain; }
:fullscreen .timeline-scroll { max-height: max(510px, calc(100dvh - 270px)); }
.timeline { display: grid; grid-template-columns: 48px repeat(var(--day-count), minmax(140px, 1fr)); padding-bottom: 20px; }
.timeline.weekly { min-width: 850px; }
.corner, .column-heading { position: sticky; top: 0; z-index: 5; background: var(--panel-card); border-bottom: 1px solid var(--panel-card-border); padding: 8px 4px; font-size: 11px; }
.corner { left: 0; z-index: 7; color: var(--panel-muted); text-align: center; }
.column-heading { min-width: 0; border-left: 1px solid var(--panel-divider); }
.column-heading.selected { background: var(--panel-accent-soft); }
.column-heading button { width: 100%; padding: 0; border: 0; background: none; color: var(--panel-fg); font: inherit; cursor: pointer; }
.column-heading button span { opacity: .6; }
.all-day { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 4px; border-radius: 4px; padding: 2px 4px; font-size: 10px; }
.hours { position: sticky; left: 0; z-index: 4; background: var(--panel-card); }
.hours span { position: absolute; right: 7px; font-size: 10px; color: var(--panel-muted); font-variant-numeric: tabular-nums; }
.time-column { position: relative; min-width: 0; border-left: 1px solid var(--panel-divider); background: repeating-linear-gradient(to bottom, transparent 0, transparent 31px, var(--panel-divider) 31px, var(--panel-divider) 32px, transparent 32px, transparent 63px, var(--panel-card-border) 63px, var(--panel-card-border) 64px); }
.schedule-block, .time-block { box-sizing: border-box; position: absolute; overflow: hidden; border: 1px solid var(--panel-card-border); border-radius: 6px; text-align: left; font: inherit; font-size: 11px; padding: 5px 6px; pointer-events: auto; min-height: 16px; }
.schedule-block { cursor: pointer; }
.course-block { color: var(--panel-fg); background: var(--panel-accent-soft); border: 1px solid var(--panel-input-border); border-left: 3px solid var(--panel-accent); cursor: default; }
.schedule-block strong, .time-block strong { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.schedule-block span, .time-block .block-text > span { display: block; font-size: 10px; opacity: .8; white-space: nowrap; }
.schedule-block.done { opacity: .6; text-decoration: line-through; }
.time-block { background: color-mix(in srgb, var(--block-color) 24%, transparent); border: 1px solid color-mix(in srgb, var(--block-color) 65%, transparent); border-left: 3px solid var(--block-color); color: var(--panel-fg); cursor: grab; user-select: none; touch-action: none; z-index: 2; }
.time-block:hover, .time-block:focus-visible { background: color-mix(in srgb, var(--block-color) 38%, transparent); }
.time-block.moving { z-index: 3; box-shadow: 0 3px 12px #0002; cursor: grabbing; }
.time-block.compact { padding-block: 1px; }
.time-block.compact .block-text { display: flex; align-items: center; gap: 5px; }
.time-block.compact .note-indicator { display: none; }
.block-text { pointer-events: none; padding-right: 17px; }
.block-text strong { min-width: 0; }
.note-indicator { margin-top: 3px; }
.plan-edit { position: absolute; inset: 0 1px 0 auto; width: 17px; height: min(22px, 100%); margin-block: auto; z-index: 3; border: 0; border-radius: 4px; padding: 0; background: transparent; color: var(--panel-fg); cursor: pointer; line-height: 1; }
.plan-edit:hover { background: var(--panel-card); }
.plan-edit:focus-visible { outline-offset: -2px; }
.conflict-badge { position: absolute; top: 2px; right: 20px; width: 13px; height: 13px; border-radius: 50%; background: #b17a26; color: var(--ui-on-accent, white); text-align: center; font-size: 10px; }
.conflict .block-text { padding-right: 30px; }
.resize-handle { position: absolute; left: 0; right: 0; height: min(6px, 22%); cursor: ns-resize; z-index: 2; }
.resize-handle.start { top: 0; }
.resize-handle.end { bottom: 0; }
.resize-handle::after { content: ''; position: absolute; width: 18px; height: 2px; left: calc(50% - 9px); top: 2px; background: currentColor; border-radius: 2px; opacity: .25; }
.drop-preview { z-index: 4; border-style: dashed; pointer-events: none; }
.drop-preview > span { display: block; }
.now-line { position: absolute; left: 0; right: 0; height: 1px; background: #cb7d6a; pointer-events: none; z-index: 3; }
.now-line span { position: absolute; top: -3px; left: -3px; height: 7px; width: 7px; border-radius: 50%; background: #cb7d6a; }
.planner-footer { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 8px 16px; font-size: 10px; color: var(--panel-muted); min-height: 15px; }
.planner-footer [role='status'] { color: var(--panel-accent); }
.error { color: var(--panel-danger-text); font-size: 12px; margin: 0; padding: 6px 16px; overflow-wrap: anywhere; }
.plan-tooltip { position: fixed; z-index: 30; box-sizing: border-box; width: min(304px, calc(100vw - 16px)); max-height: 260px; overflow: hidden; padding: 12px 14px; border: 1px solid var(--panel-card-border); border-radius: 10px; background: var(--panel-card); color: var(--panel-fg); box-shadow: 0 6px 24px #0003; pointer-events: none; }
.plan-tooltip strong { display: block; font-size: 13px; overflow-wrap: anywhere; }
.plan-tooltip > span, .plan-tooltip small { display: block; margin-top: 6px; font-size: 10px; color: var(--panel-muted); }
.plan-tooltip p { margin: 10px 0 0; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; }
.plan-dialog { width: min(500px, calc(100vw - 48px)); box-sizing: border-box; max-height: calc(100vh - 40px); overflow: auto; padding: 20px; border: 1px solid var(--panel-card-border); border-radius: 14px; color: var(--panel-fg); background: var(--panel-card); box-shadow: 0 20px 80px #0004; }
.plan-dialog::backdrop { background: #0e0d0ac0; }
.plan-dialog form { display: flex; flex-direction: column; gap: 14px; }
.dialog-heading { display: flex; justify-content: space-between; align-items: center; }
.close { border: 0; background: none; font-size: 22px; color: var(--panel-muted); cursor: pointer; }
.plan-dialog label { display: flex; flex-direction: column; gap: 7px; font-size: 11px; color: var(--panel-muted); min-width: 0; }
.plan-dialog input:not([type='checkbox']), textarea { box-sizing: border-box; width: 100%; padding: 8px 10px; border: 1px solid var(--panel-input-border); border-radius: 8px; background: var(--panel-input-bg); color: var(--panel-fg); font: inherit; font-size: 12px; }
.plan-dialog input:focus, textarea:focus { outline: 2px solid var(--panel-accent); outline-offset: 1px; }
textarea { resize: vertical; min-height: 90px; }
.form-row { display: flex; gap: 10px; }
.form-row label { flex: 1; }
.form-row label:first-child { flex: 1.4; }
.plan-dialog .midnight { flex-direction: row; align-items: center; }
.palette { display: flex; gap: 8px; border: 0; padding: 0; margin: 0; }
.palette legend { font-size: 11px; color: var(--panel-muted); margin-bottom: 8px; }
.palette button { width: 24px; height: 24px; border: 0; border-radius: 50%; cursor: pointer; }
.palette button[aria-pressed='true'] { outline: 2px solid var(--panel-accent); outline-offset: 3px; }
.dialog-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.dialog-actions > span { flex: 1; }
.plan-dialog .error, .plan-dialog .hint { padding: 0; margin: 0; }
@media (max-width: 600px) { .planner-heading, .preset-bar { padding-inline: 10px; } .planner-heading p > span { display: block; margin-top: 3px; } .form-row { flex-wrap: wrap; } .form-row label:first-child { flex-basis: 100%; } .timeline-scroll { max-height: 450px; } }
</style>
