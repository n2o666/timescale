<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref } from 'vue'
import type { PanelBusMessage, ParsedScheduleDraft, ThemeMode } from '@shared/types'
import { GENERAL_TAG_ID } from '@shared/scheduleTags'
import { useScheduleTags } from '@renderer/shared/useScheduleTags'
import TagPicker from '@renderer/shared/TagPicker.vue'

// 页签 → 视图组件（二期各视图由对应模块填充）
const TABS = ['今日', '日程', '考试', '计划', '皮肤', '设置'] as const
type Tab = (typeof TABS)[number]

/** 侧栏图标：主页面（今日）用实心感更强的符号，与次要页区分 */
const TAB_ICONS: Record<Tab, string> = {
  今日: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  日程: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  考试: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 5h6m-6 4h6m-6 4h3',
  计划: 'm3 6 2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M3 20l2 2 4-4m3 2h9',
  皮肤: 'm12 3 3 6 6 3-6 3-3 6-3-6-6-3 6-3Z',
  设置: 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6'
}

const VIEWS: Record<Tab, ReturnType<typeof defineAsyncComponent>> = {
  今日: defineAsyncComponent(() => import('./views/TodayView.vue')),
  日程: defineAsyncComponent(() => import('./views/SchedulesView.vue')),
  考试: defineAsyncComponent(() => import('./views/ExamsView.vue')),
  计划: defineAsyncComponent(() => import('./views/PlansView.vue')),
  皮肤: defineAsyncComponent(() => import('./views/SkinsView.vue')),
  设置: defineAsyncComponent(() => import('./views/SettingsView.vue'))
}

const active = ref(0)
const current = computed(() => VIEWS[TABS[active.value]])
const content = ref<HTMLElement | null>(null)
const newExam = ref(false)
const planDate = ref('')
const reviewFocusKey = ref(0)

function selectTab(tab: Tab): void {
  newExam.value = false
  planDate.value = ''
  reviewFocusKey.value = 0
  active.value = TABS.indexOf(tab)
  if (tab === '考试') content.value?.scrollTo(0, 0)
}
function openReviewPlan(date: string): void {
  selectTab('日程')
  planDate.value = date
}
function openExamComposer(): void {
  selectTab('日程')
  newExam.value = true
}
function showReviewFocus(): void {
  selectTab('今日')
  reviewFocusKey.value++
}

// ---- 全局快速录入条：所有页签常驻；保存成功后切到「今日」并触发它刷新 ----
const quickText = ref('')
const quickTag = ref(GENERAL_TAG_ID)
const quickSaving = ref(false)
const { tags } = useScheduleTags()
const quickInput = ref<HTMLInputElement | null>(null)
const quickFeedback = ref<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null)
let quickFeedbackTimer: ReturnType<typeof setTimeout> | null = null
/** 递增传给 TodayView，watch 到变化就重新 load() */
const refreshKey = ref(0)
const focusTimerKey = ref(0)
const fullScreen = ref(false)

function readFullscreen(): void { fullScreen.value = !!document.fullscreenElement }
function toggleFullscreen(): void {
  if (document.querySelector('#focus-host dialog[open]')) return
  const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  void change.catch(() => window.api.toggleMaximizePanel())
}
function onFullscreenKey(event: KeyboardEvent): void {
  if (event.key === 'F11' && !event.repeat && !document.querySelector('dialog[open]')) {
    event.preventDefault()
    toggleFullscreen()
  }
}

function showQuickFeedback(kind: 'ok' | 'warn' | 'err', text: string): void {
  quickFeedback.value = { kind, text }
  if (quickFeedbackTimer !== null) clearTimeout(quickFeedbackTimer)
  quickFeedbackTimer = setTimeout(() => {
    quickFeedback.value = null
    quickFeedbackTimer = null
  }, 3000)
}

async function submitQuick(): Promise<void> {
  const text = quickText.value.trim()
  if (!text || quickSaving.value) return
  quickSaving.value = true
  try {
    let draft: ParsedScheduleDraft | null = null
    try {
      draft = await window.api.schedules.parse(text)
    } catch {
      draft = null
    }
    if (!draft || !draft.ok) {
      showQuickFeedback('err', '没听懂这条，换个说法试试')
      return
    }
    if (!draft.time) {
      showQuickFeedback('warn', '时间没听懂，试试「明天下午3点」这类说法')
      return
    }
    try {
      await window.api.schedules.upsert({
        id: `quick-${Date.now()}`,
        title: draft.title,
        tagId: quickTag.value,
        time: draft.time,
        timePrecision: draft.timePrecision,
        ...(draft.allDay ? { allDay: true } : {}),
        ...(draft.endTime ? { endTime: draft.endTime } : {}),
        // 全天日程不定时提醒：不带默认提前提醒偏移
        remindOffsets: draft.allDay || draft.timePrecision === 'week' ? [] : [180, 60],
        repeat: { type: 'none' },
        doneOccurrences: [],
        createdAt: Date.now()
      })
    } catch {
      showQuickFeedback('err', '没保存上，再试一次')
      return
    }
    showQuickFeedback('ok', draft.allDay || draft.timePrecision === 'week' ? `✓ ${draft.timeText ?? draft.time}` : `✓ ${draft.timeText ?? draft.time} 提醒你`)
    quickText.value = ''
    quickTag.value = GENERAL_TAG_ID
    active.value = draft.timePrecision === 'week' ? 1 : 0
    refreshKey.value++
    } finally { quickSaving.value = false }
}

// ---- 暗色模式：settings.theme（浅色/深色/跟随系统）+ settingsChanged 热切换 ----
const theme = ref<ThemeMode>('light')
const systemDark = ref(false)
const version = ref('')
let mq: MediaQueryList | null = null
let stopPanel: (() => void) | undefined
const onMqChange = (e: MediaQueryListEvent): void => {
  systemDark.value = e.matches
}

onMounted(async () => {
  document.addEventListener('fullscreenchange', readFullscreen)
  window.addEventListener('keydown', onFullscreenKey)
  mq = window.matchMedia('(prefers-color-scheme: dark)')
  systemDark.value = mq.matches
  mq.addEventListener('change', onMqChange)
  void window.api
    .getVersion()
    .then((v) => (version.value = v))
    .catch(() => {})
  // 面板窗事件总线：settingsChanged（主题热切换）/ quickAdd（全局热键聚焦快速录入）
  stopPanel = window.api.onPanelBus((msg: PanelBusMessage) => {
    if (msg.type === 'settingsChanged') {
      void window.api.settings
        .get()
        .then((s) => (theme.value = s.theme ?? 'light'))
        .catch(() => {})
    } else if (msg.type === 'schedulesChanged') {
      refreshKey.value++
    } else if (msg.type === 'showExams') {
      selectTab('考试')
    } else if (msg.type === 'pomodoroShowPanel') {
      active.value = 0
      focusTimerKey.value++
    } else if (msg.type === 'quickAdd') {
      active.value = 0
      void nextTick(() => quickInput.value?.focus())
    }
  })
  theme.value = (await window.api.settings.get()).theme ?? 'light'
})

onUnmounted(() => {
  document.removeEventListener('fullscreenchange', readFullscreen)
  window.removeEventListener('keydown', onFullscreenKey)
  stopPanel?.()
  mq?.removeEventListener('change', onMqChange)
  if (quickFeedbackTimer !== null) clearTimeout(quickFeedbackTimer)
})

const isDark = computed(() => (theme.value === 'auto' ? systemDark.value : theme.value === 'dark'))

function close(): void {
  window.api.closePanel()
}

function minimize(): void {
  window.api.minimizePanel()
}

function toggleMaximize(): void {
  window.api.toggleMaximizePanel()
}
</script>

<template>
  <div class="window" :class="{ dark: isDark }">
    <div class="titlebar" @dblclick.self="toggleMaximize">
      <div class="lights">
        <button class="light red" title="关闭" @click="close" />
        <button class="light yellow" title="最小化" @click="minimize" />
        <button class="light green" title="最大化 / 还原" @click="toggleMaximize" />
      </div>
      <div class="title">timescale<span v-if="version" class="version">v{{ version }}</span></div>
      <div class="spacer">
        <button class="fullscreen-toggle" :aria-pressed="fullScreen" :title="fullScreen ? '退出全屏（Esc / F11）' : '全屏（F11）'" @click="toggleFullscreen">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path :d="fullScreen ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'" />
          </svg>
          {{ fullScreen ? '退出全屏' : '全屏' }}
        </button>
      </div>
    </div>
    <div id="focus-host"></div>
    <div class="body">
      <nav class="sidebar">
        <button v-for="(t, i) in TABS" :key="t" class="tab" :class="{ active: i === active }" :aria-current="i === active ? 'page' : undefined" @click="selectTab(t)">
          <svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="TAB_ICONS[t]" /></svg>{{ t }}
        </button>
      </nav>
      <main ref="content" class="content">
        <div class="quickbar">
          <input
            ref="quickInput"
            v-model="quickText"
            class="quick-input"
            aria-label="快速录入日程"
            type="text"
            placeholder="快速录入，例如明早 9 点开会"
            @keydown.enter="submitQuick"
          />
          <TagPicker v-model="quickTag" :tags="tags" compact />
          <button class="quick-save" :disabled="quickSaving || !quickText.trim()" @click="submitQuick">{{ quickSaving ? '保存中…' : '添加' }}</button>
          <span v-if="quickFeedback" class="quick-feedback" :class="quickFeedback.kind" role="status">{{ quickFeedback.text }}</span>
        </div>
        <component :is="current" :refresh-key="refreshKey"
          v-bind="active === 0 ? { focusTimerKey, reviewFocusKey } : TABS[active] === '日程' ? { newExam, planDate } : {}"
          @open-exams="selectTab('考试')" @new-exam="openExamComposer" @show-plan="openReviewPlan" @show-focus="showReviewFocus" />
      </main>
    </div>
  </div>
</template>

<style>
/* 全局：从 index.html 内联迁移至此（内联 <style> 在部分环境下会被当作文本渲染） */
html,
body {
  margin: 0;
  padding: 0;
  background: transparent;
  overflow: hidden;
  user-select: none;
}
*, *::before, *::after { box-sizing: border-box; }
button, input, select { font-family: inherit; }
button:focus-visible { outline: 2px solid var(--ui-accent, #6b8fb5); outline-offset: 3px; }
button:disabled { cursor: default; opacity: .5; }
</style>

<style scoped>
/* ---- 浅色值声明在 .window，深色值见 shared/dark-theme.css。
     子视图 scoped 样式一律引用这些变量（CSS 变量随 DOM 继承），浅色观感与旧版一致 ---- */
.window {
  /* 原生控件配色跟随主题：<select> 弹出列表由 Chromium 按页面 color-scheme 渲染，
     暗色缺失时弹层白底 + 页面白色文字 = 白底白字看不清 */
  color-scheme: light;
  --panel-fg: #1d1d1f; /* 主文字 */
  --panel-fg-soft: rgba(60, 60, 67, 0.8); /* 次级文字（窗口标题等） */
  --panel-muted: rgba(60, 60, 67, 0.6); /* 分组标题/字段标签 */
  --panel-faint: rgba(60, 60, 67, 0.45); /* 提示/空态 */
  --panel-faintest: rgba(60, 60, 67, 0.4); /* 完成态/弱按钮 */
  --panel-bg: #f6f8fb;
  --panel-border: rgba(0, 0, 0, 0.08); /* 窗口边框 */
  --panel-titlebar: #fff;
  --panel-titlebar-border: rgba(0, 0, 0, 0.06);
  --panel-sidebar: #edf2f7;
  --panel-card: #fff;
  --panel-card-solid: #ffffff; /* 不透明卡片（计划页） */
  --panel-card-border: rgba(0, 0, 0, 0.06);
  --panel-divider: rgba(0, 0, 0, 0.05); /* 列表行分隔线 */
  --panel-hover: rgba(0, 0, 0, 0.04); /* 行/按钮 hover */
  --panel-input-bg: rgba(255, 255, 255, 0.9); /* 输入框/次要按钮底 */
  --panel-input-border: rgba(44, 62, 80, 0.12);
  --panel-check-border: rgba(0, 0, 0, 0.25); /* 圆形勾选框 */
  --panel-switch-off: rgba(0, 0, 0, 0.16); /* 开关关闭态 */
  --panel-tag-bg: rgba(60, 60, 67, 0.1); /* 中性徽标 */
  --panel-tag-border: rgba(60, 60, 67, 0.18);
  --panel-danger-text: #d70015;
  --panel-thumb-a: #ececf1; /* 皮肤缩略图棋盘格 */
  --panel-thumb-b: #dcdce2;
  --panel-selection: #fff;
  --panel-accent: #3d638b;
  --panel-accent-soft: #e4edf7;
  --page-gutter: 26px;

  width: 100vw;
  height: 100vh;
  border-radius: 14px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--panel-bg);
  border: 1px solid var(--panel-border);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.22);
}



/* The timer is mounted in its own host. Hide sibling surfaces in window mode too. */
.window:has(#focus-host dialog[open]) > :is(.body, .titlebar) { visibility: hidden; }
:fullscreen .window { border: 0; border-radius: 0; }
.fullscreen-toggle { -webkit-app-region: no-drag; display: inline-flex; align-items: center; gap: 5px; margin-left: auto; padding: 4px 8px; border: 1px solid var(--panel-input-border); border-radius: 6px; background: var(--panel-input-bg); color: var(--panel-accent); font-size: 11px; cursor: pointer; }
.fullscreen-toggle:hover { background: var(--panel-accent-soft); }
.fullscreen-toggle svg { width: 14px; height: 14px; }
.titlebar {
  height: 40px;
  flex: none;
  display: flex;
  align-items: center;
  padding: 0 14px;
  background: var(--panel-titlebar);
  border-bottom: 1px solid var(--panel-titlebar-border);
  -webkit-app-region: drag;
}

.lights {
  display: flex;
  gap: 8px;
  flex: 1;
}

.light {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: none;
  padding: 0;
  cursor: pointer;
  -webkit-app-region: no-drag;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.12s ease,
    filter 0.12s ease;
}

.light::after {
  font-size: 9px;
  line-height: 1;
  font-weight: 700;
  color: rgba(60, 30, 0, 0.6);
  opacity: 0;
  transition: opacity 0.12s ease;
}

/* mac 惯例：悬停任一灯时整组显示符号 */
.lights:hover .light::after {
  opacity: 1;
}

.light.red::after {
  content: '×';
}

.light.yellow::after {
  content: '−';
}

.light.green::after {
  content: '+';
}

.light:hover {
  transform: scale(1.18);
  filter: brightness(1.08);
}

.light:active {
  transform: scale(1.02);
}

.light.red {
  background: #ff5f57;
}

.light.yellow {
  background: #febc2e;
}

.light.green {
  background: #28c840;
}

.light:disabled {
  cursor: default;
}

.light:disabled::after {
  opacity: 0 !important;
}

.title {
  flex: 1;
  text-align: center;
  font-family:
    -apple-system, 'SF Pro Text', 'PingFang SC', 'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: var(--panel-fg-soft);
}

/* 标题旁的小号版本号 */
.version {
  margin-left: 5px;
  font-size: 11px;
  font-weight: 400;
  color: var(--panel-faint);
}

.spacer { flex: 1; display: flex; justify-content: flex-end; }

.body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.sidebar {
  width: 132px;
  flex: none;
  padding: 16px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  background: var(--panel-sidebar);
  border-right: 1px solid var(--panel-divider);
}

.tab {
  border: none;
  background: transparent;
  text-align: left;
  padding: 11px 12px;
  border-radius: 8px;
  font-size: 13px;
  font-family: inherit;
  color: var(--panel-fg);
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
}

.tab-icon {
  width: 17px;
  height: 17px;
  flex: none;
}

.tab:hover {
  background: var(--panel-hover);
}

/* 实心强调胶囊：选中态一眼可辨，未选中项保持安静 */
.tab.active {
  background: var(--panel-accent-soft);
  color: var(--panel-accent);
  font-weight: 600;
}

.content {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--panel-check-border) transparent;
  scrollbar-gutter: stable;
  font-family:
    -apple-system, 'SF Pro Text', 'PingFang SC', 'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
  color: var(--panel-fg);
}

/* ---- 全局快速录入条：常驻所有页签顶部，滚动时 sticky 吸顶 ---- */
.quickbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px var(--page-gutter);
  background: var(--panel-titlebar);
  border-bottom: 1px solid var(--panel-card-border);
}

.quick-input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--panel-input-border);
  border-radius: 8px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 13px;
  color: var(--panel-fg);
  outline: none;
}

.quick-input:focus {
  border-color: var(--ui-accent, #007aff);
  box-shadow: 0 0 0 3px var(--ui-accent-tint, rgba(0, 122, 255, 0.15));
}

.quick-input::placeholder {
  color: var(--panel-muted);
}

.quick-save {
  flex: none;
  height: 33px;
  padding: 0 14px;
  border: 1px solid var(--ui-accent, #476c92);
  border-radius: 8px;
  background: var(--ui-primary, #476c92);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-on-accent, #fff);
  cursor: pointer;
}

.quick-save:hover {
  background: var(--ui-accent, #3a5d80);
}
/* 提交反馈：绿=已保存 / 橙=没听懂时间 / 红=没听懂这条 */
.quick-feedback {
  position: absolute;
  right: var(--page-gutter);
  top: calc(100% + 5px);
  max-width: calc(100% - 56px);
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--panel-card-solid);
  border: 1px solid var(--panel-card-border);
  box-shadow: 0 4px 18px rgba(0,0,0,.07);
  flex: none;
  font-size: 12px;
  font-weight: 600;
}

.quick-feedback.ok {
  color: #34c759;
}

.quick-feedback.warn {
  color: #ff9500;
}

.quick-feedback.err {
  color: var(--panel-danger-text);
}
@media (max-width: 760px) {
  .window { --page-gutter: 16px; }
  .sidebar { width: 94px; padding-inline: 8px; }
  .tab { padding: 10px 8px; gap: 7px; }
}
@media (max-width: 520px) {
  .window { --page-gutter: 12px; }
  .sidebar { width: 57px; padding-inline: 5px; }
  .tab { flex-direction: column; gap: 4px; padding: 7px 2px; font-size: 11px; }
  .quickbar :deep(.tag-select) { max-width: 88px; }
  .quick-save { padding-inline: 8px; }
}
</style>
