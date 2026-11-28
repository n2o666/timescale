<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { PomodoroState, ThemeMode } from '@shared/types'
import PomodoroDial from './PomodoroDial.vue'

const state = ref<PomodoroState>()
const now = ref(Date.now())
const theme = ref<ThemeMode>('dark')
const media = matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(media.matches)
const busy = ref(false)
const error = ref(false)
const isDark = computed(() => theme.value === 'auto' ? systemDark.value : theme.value === 'dark')
const left = computed(() => Math.max(0, Math.ceil((state.value?.pausedMs ?? ((state.value?.endsAt ?? now.value) - now.value)) / 1000)))
const paused = computed(() => state.value?.pausedMs != null)
const resting = computed(() => state.value?.phase === 'break')
const total = computed(() => (resting.value ? state.value?.breakMinutes ?? 5 : state.value?.workMinutes ?? 25) * 60)
const updateSystemTheme = (event: MediaQueryListEvent): void => { systemDark.value = event.matches }
let ticker: ReturnType<typeof setInterval> | undefined
let unsubscribe: (() => void) | undefined

function loadTheme(): void {
  void window.api.settings.get().then(settings => { theme.value = settings.theme ?? 'light' }).catch(() => {})
}
async function act(action: 'pause' | 'resume' | 'showPanel' | 'hideFloat'): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = false
  try {
    const updated = await window.api.pomodoro[action]()
    if (updated) state.value = updated
  } catch { error.value = true }
  finally { busy.value = false }
}
onMounted(() => {
  loadTheme()
  media.addEventListener('change', updateSystemTheme)
  unsubscribe = window.api.onPanelBus(message => {
    if (message.type === 'pomodoro') state.value = message.state
    else if (message.type === 'settingsChanged') loadTheme()
  })
  void window.api.pomodoro.get().then(value => { state.value = value }).catch(() => { error.value = true })
  ticker = setInterval(() => { now.value = Date.now() }, 250)
})
onUnmounted(() => {
  unsubscribe?.()
  clearInterval(ticker)
  media.removeEventListener('change', updateSystemTheme)
})
</script>

<template>
  <main class="window float" :class="{ dark: isDark, resting }" aria-label="番茄钟悬浮时钟" :title="state?.goal || '拖动时钟移动窗口'">
    <PomodoroDial :seconds="left" :total="total" :paused="paused"
      :caption="error ? '操作失败，请重试' : paused ? '已暂停' : resting ? '休息时间' : '专注时间'" />
    <div class="controls">
      <button :disabled="busy || !state || state.phase === 'idle'" :title="paused ? '继续' : '暂停'" :aria-label="paused ? '继续' : '暂停'" @click="act(paused ? 'resume' : 'pause')">{{ paused ? '▷' : 'Ⅱ' }}</button>
      <button :disabled="busy" title="返回主界面" aria-label="返回主界面" @click="act('showPanel')">↗</button>
      <button :disabled="busy" title="隐藏悬浮窗" aria-label="隐藏悬浮窗" @click="act('hideFloat')">×</button>
    </div>
  </main>
</template>

<style scoped>
.float {
  --focus-accent: #a6c3da;
  --dial-size: 186px;
  --dial-time-size: 44px;
  --dial-caption-gap: 8px;
  --dial-caption-size: 10px;
  width: 100vw;
  height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--panel-border, #435265);
  background: radial-gradient(ellipse at 50% 42%, #243646, #141e29 72%);
  color: var(--panel-fg, #f0eee8);
  font: 12px 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
  user-select: none;
  -webkit-app-region: drag;
}
.float.resting { --focus-accent: #b3cdb7; background: radial-gradient(ellipse at 50% 42%, #3c5745, #182520 72%); }
.float.dark { --focus-accent: var(--panel-accent); background: radial-gradient(ellipse at 50% 42%, var(--panel-card), var(--panel-bg) 72%); }
.float.dark.resting { --focus-accent: var(--ui-rest); }
.controls { display: flex; gap: 8px; }
button { -webkit-app-region: no-drag; width: 32px; height: 28px; padding: 0; border: 1px solid var(--panel-input-border, #435265); border-radius: 7px; color: var(--panel-fg, #f0eee8); background: var(--panel-input-bg, #192532); font-size: 16px; cursor: pointer; }
button:hover { background: var(--panel-accent-soft, #314a5e); }
button:focus-visible { outline: 2px solid var(--focus-accent); outline-offset: 1px; }
</style>
