<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ParsedScheduleDraft, PetBusMessage, PetPose, ThemeMode } from '@shared/types'
import { GENERAL_TAG_ID } from '@shared/scheduleTags'
import { useScheduleTags } from '@renderer/shared/useScheduleTags'
import TagPicker from '@renderer/shared/TagPicker.vue'
import PetSprite from './components/PetSprite.vue'
import Bubble from './components/Bubble.vue'
import type { BubbleAction } from './components/Bubble.vue'

const CLICK_MS = 400
const LONGPRESS_MS = 300
const RUB_DIST = 42
/** 摸头的净位移上限：来回搓路径长但位移小；超过它就是单向拖拽意图 */
const RUB_NET_MAX = 28
/** 单击/双击判定窗：第一次松开后等这么久，等来第二击 = 双击开面板 */
const DBL_MS = 320
// ---------- 夜间自动睡觉 ----------
/** 夜间时段：23:00–07:00 */
const NIGHT_FROM_HOUR = 23
const NIGHT_TO_HOUR = 7
/** 时段覆盖检查周期 */
const NIGHT_TICK_MS = 30_000
/** 交互结束后多久按时段回落 sleep */
const WAKE_MS = 60_000
// ---------- 闲置小动作 ----------
/** 无交互 4–7 分钟（随机）播一次安静的小姿势 */
const IDLE_MIN_MS = 4 * 60_000
const IDLE_JITTER_MS = 3 * 60_000
// ---------- 快速录入 ----------
/** 输入停顿多久后调 parse 预览 */
const PARSE_DEBOUNCE_MS = 400

const pose = ref<PetPose>('idle')
const hovering = ref(false)
const bubbleVisible = ref(false)
const bubbleText = ref('')
const bubbleActions = ref<BubbleAction[] | undefined>(undefined)
/** 气泡底边锚点 = 影子区60 + 立绘高(190×scale) + 12 间距，随设置页缩放联动 */
const bubbleBottom = ref(262)

let clickable = false
let pressTimer: number | null = null
let clickTimer: number | null = null
let pressedAt = 0
const pressing = ref(false)
let rubDist = 0
let rubHandled = false
/** mousedown 时经 DPI 换算+投影后的抓取点（摸头净位移的基准点） */
let pressX = 0
let pressY = 0
let lastX = 0
let lastY = 0
let poseTimer: number | null = null

// ---------- 夜间睡觉 / 闲置小动作状态 ----------
/** 时段覆盖生效中（23:00–07:00 且过了临时唤醒期）→ 基础姿势为 sleep */
const nightSleep = ref(false)
/** 临时唤醒截止时间戳：任何交互推到现在 + WAKE_MS */
let awakeUntil = 0
let nightTimer: number | null = null
let wakeTimer: number | null = null
let idleTimer: number | null = null

const MEOW_LINES = ['喵？', '喵~', '怎么了呀？', '呜喵！', '有事找我~']

/** 基础姿势：夜间时段覆盖时睡，平时 idle（flashPose/拖拽结束后都回落到这里） */
function basePose(): PetPose {
  return nightSleep.value ? 'sleep' : 'idle'
}

function isNightNow(): boolean {
  const h = new Date().getHours()
  return h >= NIGHT_FROM_HOUR || h < NIGHT_TO_HOUR
}

/** 按时段重算覆盖：不打断 flash 临时姿势与拖拽（它们结束后自然回落 basePose） */
function applyNightPose(): void {
  const shouldSleep = isNightNow() && Date.now() >= awakeUntil
  if (shouldSleep === nightSleep.value) return
  nightSleep.value = shouldSleep
  if (!poseTimer && pose.value !== 'drag' && !pressing.value) pose.value = basePose()
}

/** 闲置小动作：随机播一次 happy/alert（纯姿势不弹气泡），播完继续埋下一个随机闹钟 */
function fireIdleAction(): void {
  idleTimer = null
  // 拖拽/按压中不打扰；夜间睡觉保持安静
  if (pressing.value || pose.value === 'drag' || nightSleep.value) {
    armIdleTimer()
    return
  }
  if (Math.random() < 0.5) flashPose('happy', 700)
  else flashPose('alert', 900)
  armIdleTimer()
}

function armIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = window.setTimeout(fireIdleAction, IDLE_MIN_MS + Math.random() * IDLE_JITTER_MS)
}

/** 任何用户交互入口：临时唤醒夜间覆盖 + 重置闲置计时 */
function wake(): void {
  awakeUntil = Date.now() + WAKE_MS
  if (wakeTimer) clearTimeout(wakeTimer)
  // 60s 无操作后按时段回落 sleep（30s 的 nightTimer 兜底跨天切换）
  wakeTimer = window.setTimeout(() => {
    wakeTimer = null
    applyNightPose()
  }, WAKE_MS)
  armIdleTimer()
  applyNightPose()
}

function flashPose(p: PetPose, ms: number): void {
  if (pressing.value) return
  pose.value = p
  if (poseTimer) clearTimeout(poseTimer)
  poseTimer = window.setTimeout(() => {
    pose.value = basePose()
    poseTimer = null
  }, ms)
}

let bubbleTimer: number | undefined

function showBubble(text: string, duration = 2600, actions?: BubbleAction[]): void {
  bubbleText.value = text
  bubbleActions.value = actions
  bubbleVisible.value = true
  clearTimeout(bubbleTimer)
  bubbleTimer = window.setTimeout(() => {
    bubbleVisible.value = false
    bubbleActions.value = undefined
  }, duration)
}

async function onBubbleAction(key: string): Promise<void> {
  bubbleVisible.value = false
  bubbleActions.value = undefined
  clearTimeout(bubbleTimer)
  // 单击气泡的按钮：录入 / 开面板（无 pendingReminder 也有效）
  if (key === 'quickadd') {
    void openQuickAdd()
    return
  }
  if (key === 'panel') {
    window.api.openPanel()
    return
  }
  if (key === 'exam-detail') {
    pendingReminder = null
    window.api.openPanel('exams')
    return
  }
  const r = pendingReminder
  if (key === 'detail' || !r) {
    pendingReminder = null
    if (key === 'detail') window.api.openPanel()
    return
  }
  try {
    if (key === 'done') {
      await window.api.schedules.toggleDone(r.scheduleId, r.occurrenceKey)
      showBubble('完成！奖励一条小鱼干 ~')
    } else if (key === 'snooze') {
      const list = await window.api.schedules.list()
      const s = list.find((x) => x.id === r.scheduleId)
      if (s) {
        await window.api.schedules.upsert({
          ...s,
          snoozedUntil: new Date(Date.now() + snoozeMin.value * 60 * 1000).toISOString()
        })
        showBubble(`好，${snoozeMin.value} 分钟后再提醒你`)
      }
    }
  } finally {
    pendingReminder = null
  }
}

let pendingReminder: Extract<PetBusMessage, { type: 'reminder' }> | null = null
/** 贪睡分钟数（设置页可改），reminder 气泡文案与延后计算共用 */
const snoozeMin = ref(10)
const theme = ref<ThemeMode>('light')
const media = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(media.matches)
const updateSystemTheme = (event: MediaQueryListEvent): void => { systemDark.value = event.matches }
async function reloadPetSettings(): Promise<void> {
  try {
    const settings = await window.api.settings.get()
    theme.value = settings.theme ?? 'light'
    snoozeMin.value = settings.reminder.snoozeMinutes ?? 10
  } catch {
    /* 读不到就用缺省 10 */
  }
}

// ---------- 快速录入卡片 ----------
const quickAddVisible = ref(false)
const quickAddText = ref('')
const quickAddParse = ref<ParsedScheduleDraft | null>(null)
const quickAddSaving = ref(false)
const quickAddTag = ref(GENERAL_TAG_ID)
const quickAddError = ref('')
const { tags: scheduleTags, reloadTags } = useScheduleTags('pet')
let parseGeneration = 0
const quickAddInputEl = ref<HTMLInputElement | null>(null)
let parseDebounce: number | null = null

/** 有解析出时间才能保存 */
const canSaveQuickAdd = computed(() => !!quickAddParse.value && quickAddParse.value.ok && !!quickAddParse.value.time)

/** 预览行：解析出时间显示「标题 · timeText」，否则提示换说法 */
const quickAddPreview = computed(() => {
  const p = quickAddParse.value
  if (p && p.time) return `${p.title} · ${p.timeText ?? p.time.replace('T', ' ')}`
  return ''
})

async function openQuickAdd(): Promise<void> {
  quickAddText.value = ''
  quickAddParse.value = null
  quickAddTag.value = GENERAL_TAG_ID
  quickAddError.value = ''
  void reloadTags()
  quickAddVisible.value = true
  await nextTick()
  quickAddInputEl.value?.focus()
}

function closeQuickAdd(): void {
  parseGeneration++
  quickAddVisible.value = false
  quickAddText.value = ''
  quickAddParse.value = null
  if (parseDebounce) {
    clearTimeout(parseDebounce)
    parseDebounce = null
  }
}

/** 输入停顿 400ms 后实时解析预览；打字也算交互（重置闲置/唤醒计时） */
function onQuickAddInput(): void {
  wake()
  const generation = ++parseGeneration
  quickAddParse.value = null
  quickAddError.value = ''
  if (parseDebounce) clearTimeout(parseDebounce)
  if (!quickAddText.value.trim()) {
    parseDebounce = null
    quickAddParse.value = null
    return
  }
  parseDebounce = window.setTimeout(async () => {
    parseDebounce = null
    const text = quickAddText.value.trim()
    if (!text) {
      quickAddParse.value = null
      return
    }
    try {
      const parsed = await window.api.schedules.parse(text)
      if (generation === parseGeneration) quickAddParse.value = parsed
    } catch {
      if (generation === parseGeneration) quickAddParse.value = null
    }
  }, PARSE_DEBOUNCE_MS)
}

async function saveQuickAdd(): Promise<void> {
  const p = quickAddParse.value
  if (!p || !p.ok || !p.time || quickAddSaving.value) return
  quickAddSaving.value = true
  try {
    await window.api.schedules.upsert({
      id: `pet-${Date.now()}`,
      title: p.title,
      tagId: quickAddTag.value,
      time: p.time,
      timePrecision: p.timePrecision,
      ...(p.allDay ? { allDay: true } : {}),
      ...(p.endTime ? { endTime: p.endTime } : {}),
      remindOffsets: p.allDay || p.timePrecision === 'week' ? [] : [180, 60],
      repeat: { type: 'none' },
      doneOccurrences: [],
      createdAt: Date.now()
    })
    closeQuickAdd()
    showBubble(p.allDay || p.timePrecision === 'week' ? `好啦~ ${p.timeText ?? ''}` : `好啦~ ${p.timeText ?? p.time.replace('T', ' ')} 提醒你`)
  } catch {
    quickAddError.value = '没保存成功，请再试一次'
  } finally {
    quickAddSaving.value = false
  }
}

function setClickable(v: boolean): void {
  if (v === clickable) return
  clickable = v
  window.api.setClickable(v)
}

function clearClickTimer(): void {
  if (clickTimer) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
}

function onMouseMove(e: MouseEvent): void {
  const el = document.querySelector<HTMLElement>('.stage .sprite img')
  let overSprite = false
  if (el) {
    const r = el.getBoundingClientRect()
    // 判定区略小于图片矩形，透明边不留可点死区
    const pad = 6
    overSprite =
      e.clientX > r.left + pad && e.clientX < r.right - pad && e.clientY > r.top + pad && e.clientY < r.bottom - pad
  }
  // 带按钮的气泡也要可点（气泡在精灵命中区之外时单独判定）
  const bubbleEl = document.querySelector<HTMLElement>('.bubble.interactive')
  let overBubble = false
  if (bubbleEl) {
    const br = bubbleEl.getBoundingClientRect()
    overBubble = e.clientX > br.left && e.clientX < br.right && e.clientY > br.top && e.clientY < br.bottom
  }
  // 快速录入卡片也要可点（输入框/按钮都在卡片上，立绘矩形之外）
  const cardEl = document.querySelector<HTMLElement>('.quick-add')
  let overCard = false
  if (cardEl) {
    const cr = cardEl.getBoundingClientRect()
    overCard = e.clientX > cr.left && e.clientX < cr.right && e.clientY > cr.top && e.clientY < cr.bottom
  }
  // hover 抬升只对应立绘/气泡；卡片区域保持可点但不触发立绘悬停动画
  hovering.value = (overSprite || overBubble) && !pressing.value
  setClickable(overSprite || overBubble || overCard || pressing.value)

  if (pressing.value && pose.value !== 'drag' && !rubHandled) {
    rubDist += Math.hypot(e.clientX - lastX, e.clientY - lastY)
    // 按住后「来回搓」= 摸头：路径长但净位移小。单向大幅移动是拖拽意图，
    // 不能判成摸头（否则按住就动的人永远拖不动）。
    const netDist = Math.hypot(e.clientX - pressX, e.clientY - pressY)
    if (
      rubDist > RUB_DIST &&
      netDist < RUB_NET_MAX &&
      Date.now() - pressedAt < LONGPRESS_MS + 250
    ) {
      rubHandled = true
      if (pressTimer) clearTimeout(pressTimer)
      clearClickTimer()
      pressing.value = false
      flashPose('happy', 900)
      showBubble('喵呜~ 好舒服~')
      setClickable(overSprite || overBubble)
    }
  }
  lastX = e.clientX
  lastY = e.clientY
}

function onMouseDown(e: MouseEvent): void {
  if (e.button !== 0) return
  // 按压未结束时的重复 mousedown 只会是 forward:true 转发的合成事件：
  // 它们会不停重置 300ms 长按计时器，dragStart 永远无法触发（拖拽失效根因）。
  // 真实鼠标按住期间不会发第二个 mousedown，直接忽略。
  if (pressing.value || pose.value === 'drag') return
  wake()
  // 气泡上的按下不参与桌宠交互：完成/贪睡等按钮点击不该触发拖拽或开面板
  if ((e.target as HTMLElement | null)?.closest('.bubble')) return
  if (poseTimer) {
    clearTimeout(poseTimer)
    poseTimer = null
  }
  let px = e.clientX
  let py = e.clientY
  // forward 转发的合成 mousedown 带物理像素坐标（可超出窗口 CSS 高度，
  // 黑匣子实锤 clientY=521 > 窗口高 500），先按 DPI 换算回 CSS 坐标
  if (px > window.innerWidth || py > window.innerHeight) {
    const dpr = window.devicePixelRatio || 1
    px /= dpr
    py /= dpr
  }
  // 抓取点必须落在立绘矩形内：悬停态切换有竞态（光标滑到立绘外的影子区时
  // clickable 可能尚未关掉），点在「空气」上会让宠物悬空在指尖外几十像素，
  // 手一松就整体「下坠」。这里把点投影到立绘矩形最近点（含 6px 内缩）。
  const el = document.querySelector<HTMLElement>('.stage .sprite img')
  if (el) {
    const r = el.getBoundingClientRect()
    px = Math.min(Math.max(px, r.left + 6), r.right - 6)
    py = Math.min(Math.max(py, r.top + 6), r.bottom - 6)
  }
  // 局部坐标用于摸头判定与诊断；窗口跟随关系由主进程在按下时独立采样。
  window.api.press(px, py)
  pressing.value = true
  rubDist = 0
  rubHandled = false
  pressedAt = Date.now()
  pressX = px
  pressY = py
  lastX = e.clientX
  lastY = e.clientY
  pressTimer = window.setTimeout(() => {
    if (!rubHandled) {
      clearClickTimer()
      pose.value = 'drag'
      window.api.dragStart()
    }
  }, LONGPRESS_MS)
}

function endPress(): void {
  if (pressTimer) {
    clearTimeout(pressTimer)
    pressTimer = null
  }
  if (pose.value === 'drag') {
    pose.value = basePose()
    clearClickTimer()
    window.api.dragEnd()
  } else if (pressing.value && !rubHandled && Date.now() - pressedAt < CLICK_MS) {
    pressing.value = false
    flashPose('happy', 700)
    if (clickTimer) {
      // 双击：取消待触发的单击交互，直接打开主面板
      clearClickTimer()
      window.api.openPanel()
    } else {
      // 单击交互：延迟判定，等可能的第二击（双击）。弹带按钮的喵语气泡（10s 超时，别常驻）
      clickTimer = window.setTimeout(() => {
        clickTimer = null
        showBubble(
          MEOW_LINES[Math.floor(Math.random() * MEOW_LINES.length)],
          10000,
          [
            { key: 'quickadd', label: '✏️ 记一条' },
            { key: 'panel', label: '打开面板' }
          ]
        )
      }, DBL_MS)
    }
  }
  pressing.value = false
  wake()
}

function onMouseUp(): void {
  endPress()
}

function onMouseLeave(): void {
  // 拖拽中指针滑出窗口：结束拖拽，避免主进程计时器悬空
  if (pose.value === 'drag') endPress()
  hovering.value = false
  setClickable(false)
}

onMounted(() => {
  media.addEventListener('change', updateSystemTheme)
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)
  document.addEventListener('mouseleave', onMouseLeave)
  // 夜间时段覆盖：启动先判一次，之后每 30s 检查（跨天 23:00/07:00 切换靠它兜底）
  applyNightPose()
  nightTimer = window.setInterval(applyNightPose, NIGHT_TICK_MS)
  armIdleTimer()
  void reloadPetSettings()
  window.api.onBus((msg) => {
    if (msg.type === 'bubble') {
      showBubble(msg.text, msg.duration)
      flashPose('alert', 1200)
    } else if (msg.type === 'reminder') {
      pendingReminder = msg
      showBubble(
        `⏰ ${msg.timeText}\n${msg.title}`,
        45000,
        [
          { key: 'done', label: '✅ 完成' },
          { key: 'snooze', label: `贪睡${snoozeMin.value}分` },
          { key: 'detail', label: '详情' }
        ]
      )
      flashPose('alert', 1600)
    } else if (msg.type === 'examReminder') {
      pendingReminder = null
      const lines = msg.lines.slice(0, 2)
      if (msg.lines.length > lines.length) lines.push(`另有 ${msg.lines.length - lines.length} 条考试提醒`)
      showBubble(lines.join('\n'), 45000, [{ key: 'exam-detail', label: '查看考试' }])
      flashPose('alert', 1600)
    } else if (msg.type === 'settingsChanged') {
      void reloadPetSettings()
    } else if (msg.type === 'morningBriefing') {
      pendingReminder = null
      showBubble(
        `早上好！今天 ${msg.scheduleCount} 个日程、${msg.planCount} 项计划\n${msg.lines.join('\n')}`,
        30000,
        [{ key: 'detail', label: '查看详情' }]
      )
      flashPose('happy', 1200)
    } else if (msg.type === 'plansUpdated') {
      showBubble(msg.text)
      flashPose('alert', 900)
    } else if (msg.type === 'celebrate') {
      // 勾掉日程/计划：开心一下 + 夸奖语
      flashPose('happy', 900)
      showBubble(msg.text)
    } else if (msg.type === 'pomodoro' && !bubbleActions.value) {
      if (msg.cue === 'started') {
        flashPose('alert', 1500)
        showBubble('开始专注')
      } else if (msg.cue === 'workEnded') {
        flashPose('happy', 1200)
        showBubble(`专注完成，休息 ${msg.state.breakMinutes} 分钟`, 7000)
      } else if (msg.cue === 'breakEnded') {
        flashPose('happy', 1500)
        showBubble('休息结束，可以开始下一轮了', 7000)
      } else if (msg.cue === 'stopped') {
        showBubble('番茄钟已结束')
      }
    }
  })
})

onBeforeUnmount(() => {
  media.removeEventListener('change', updateSystemTheme)
  clearTimeout(bubbleTimer)
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mousedown', onMouseDown)
  window.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('mouseleave', onMouseLeave)
  if (nightTimer) {
    clearInterval(nightTimer)
    nightTimer = null
  }
  if (wakeTimer) {
    clearTimeout(wakeTimer)
    wakeTimer = null
  }
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (parseDebounce) {
    clearTimeout(parseDebounce)
    parseDebounce = null
  }
})
</script>

<template>
  <div class="pet-root" :class="{ dark: theme === 'dark' || (theme === 'auto' && systemDark) }">
    <!-- 快速录入卡片：窗口顶部冒泡区；mousedown 阻断，避免触发桌宠长按/拖拽/单击 -->
    <Transition name="pop">
      <div v-if="quickAddVisible" class="quick-add" @mousedown.stop>
        <div class="qa-heading"><span>记一条日程</span><button class="qa-close" aria-label="关闭录入" @click="closeQuickAdd">×</button></div>
        <input
          ref="quickAddInputEl"
          v-model="quickAddText"
          class="qa-input"
          aria-label="桌宠日程内容"
          type="text"
          placeholder="试试：明早9点和小王开会"
          @input="onQuickAddInput"
          @keydown.esc.stop.prevent="closeQuickAdd"
          @keydown.enter.prevent="saveQuickAdd"
        />
        <div v-if="quickAddText.trim()" class="qa-preview" :class="{ ok: canSaveQuickAdd }">
          <template v-if="quickAddPreview">{{ quickAddPreview }}</template>
          <span v-else class="qa-hint">时间没听懂，换个说法试试</span>
        </div>
        <p v-if="quickAddError" class="qa-error" role="alert">{{ quickAddError }}</p>
        <div class="qa-actions">
          <TagPicker v-model="quickAddTag" :tags="scheduleTags" compact />
          <button class="qa-btn primary" :disabled="!canSaveQuickAdd || quickAddSaving" @click="saveQuickAdd">
            {{ quickAddSaving ? '保存中…' : '保存' }}
          </button>
          <button class="qa-btn" @click="closeQuickAdd">取消</button>
        </div>
      </div>
    </Transition>
    <Bubble
      :text="bubbleText"
      :visible="bubbleVisible"
      :actions="bubbleActions"
      :bottom="bubbleBottom"
      @action="onBubbleAction"
    />
    <PetSprite :pose="pose" :holding="pressing" :hovering="hovering" @scale-change="(s) => (bubbleBottom = Math.round(72 + 190 * s))" />
  </div>
</template>

<style scoped>
.pet-root {
  position: fixed;
  inset: 0;
}

/* 快速录入卡片：窗口顶部冒泡区（约 y 20~120），白色圆角卡带阴影 */
.quick-add {
  position: absolute;
  top: 20px;
  left: 50%;
  transform: translateX(-50%);
  width: 312px;
  padding: 14px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.6);
  box-shadow:
    0 8px 28px rgba(0, 0, 0, 0.16),
    0 1px 2px rgba(0, 0, 0, 0.08);
  z-index: 20;
}

.qa-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 11px;
  border: 1px solid rgba(44, 62, 80, 0.12);
  border-radius: 10px;
  outline: none;
  font-size: 13px;
  font-family: inherit;
  color: #1d1d1f;
  background: rgba(255, 255, 255, 0.9);
}

.qa-input:focus {
  border-color: rgba(0, 122, 255, 0.55);
}

.qa-input::placeholder {
  color: rgba(60, 60, 67, 0.4);
}

.qa-preview {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  color: #1d1d1f;
  word-break: break-all;
}

.qa-preview.ok {
  color: #477765;
}

.qa-hint {
  color: #ff9f0a;
}

.qa-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 10px;
  align-items: center;
}
.qa-actions :deep(.tag-select) { margin-right: auto; max-width: 140px; }
.qa-heading { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 600; color: #46596c; margin-bottom: 10px; }
.qa-close { background: transparent; border: 0; font-size: 18px; color: #7a8795; cursor: pointer; }
.qa-error { color: #b63c3c; font-size: 11px; margin: 8px 0 0; }

.qa-btn {
  border: none;
  border-radius: 8px;
  padding: 6px 14px;
  font-size: 12.5px;
  font-family: inherit;
  background: rgba(120, 120, 128, 0.14);
  color: #1d1d1f;
  cursor: pointer;
}

.qa-btn:hover {
  background: rgba(120, 120, 128, 0.22);
}

.qa-btn.primary {
  background: #476c92;
  color: #fff;
}

.qa-btn.primary:hover {
  background: #3a5d80;
}

.qa-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* 复用气泡的弹出过渡观感 */
.pop-enter-active {
  transition:
    transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.18s ease;
}

.pop-leave-active {
  transition:
    transform 0.15s ease,
    opacity 0.15s ease;
}

.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px) scale(0.92);
}
</style>
