<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { PomodoroState } from '@shared/types'
import PomodoroDial from './PomodoroDial.vue'

const props = defineProps<{
  state: PomodoroState | null; remaining: number; total: number; pending: boolean; error: string
  workMinutes: number; goal: string
}>()
const emit = defineEmits<{ action: [action: 'start' | 'pause' | 'resume' | 'stop']; 'show-float': [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const fullScreen = ref(false)
const visible = ref(false)
const active = computed(() => !!props.state && props.state.phase !== 'idle')
const paused = computed(() => props.state?.pausedMs != null)
const onBreak = computed(() => props.state?.phase === 'break')
const label = computed(() => !active.value ? '准备开始' : paused.value ? '已暂停' : onBreak.value ? '休息时间' : '专注时间')
const seconds = computed(() => active.value ? props.remaining : props.workMinutes * 60)
let previouslyFocused: HTMLElement | null = null
let ownsFullscreen = false

function open(): void {
  if (visible.value) return
  previouslyFocused = document.activeElement as HTMLElement | null
  visible.value = true
  dialog.value?.showModal()
  fullScreen.value = !!document.fullscreenElement
  if (fullScreen.value) return
  // 请求必须留在点击调用栈中，失败时仍可在整个窗口使用专注界面。
  ownsFullscreen = true
  void document.documentElement.requestFullscreen().then(() => {
    if (!visible.value && document.fullscreenElement) return document.exitFullscreen()
    // 全屏元素也进入 top layer；重新入层，保证倒计时位于它上方。
    if (visible.value) { dialog.value?.close(); dialog.value?.showModal() }
  }).catch(() => { ownsFullscreen = false; fullScreen.value = false })
}
function close(restoreFocus = true): void {
  if (!visible.value) return
  visible.value = false
  dialog.value?.close()
  if (ownsFullscreen && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  ownsFullscreen = false
  if (restoreFocus) previouslyFocused?.focus({ preventScroll: true })
}
function fullscreenChanged(): void {
  fullScreen.value = !!document.fullscreenElement
  if (!fullScreen.value && visible.value) close()
}
function keydown(event: KeyboardEvent): void {
  if (event.code !== 'Space' || event.repeat || props.pending || !visible.value || (event.target as HTMLElement)?.closest('button')) return
  event.preventDefault()
  emit('action', !active.value ? 'start' : paused.value ? 'resume' : 'pause')
}
onMounted(() => document.addEventListener('fullscreenchange', fullscreenChanged))
onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', fullscreenChanged)
  close(false)
})
defineExpose({ open, collapse: () => close(false) })
</script>

<template>
  <Teleport to="#focus-host">
  <dialog ref="dialog" class="focus-screen" :class="{ resting: onBreak, paused }" aria-label="番茄钟全屏倒计时" @cancel.prevent="close()" @keydown="keydown">
    <div class="focus-layout">
      <header><span class="brand"><span class="status-dot" />番茄钟</span><button class="exit" autofocus @click="close()">退出专注 <span>Esc</span></button></header>
      <main class="focus-main">
        <p class="phase" role="status">{{ label }}</p>
        <PomodoroDial :seconds="seconds" :total="active ? total : seconds" :paused="paused"
          :caption="paused ? '准备好后，继续这一轮' : onBreak ? '放松一下，稍后继续' : `${active ? state?.workMinutes : workMinutes} 分钟专注`" />
        <p v-if="active ? state?.goal : goal" class="focus-goal">{{ active ? state?.goal : goal }}</p>
        <div class="focus-actions">
          <button v-if="active" class="secondary" :disabled="pending" @click="emit('action', 'stop')">{{ onBreak ? '跳过休息' : '结束本轮' }}</button>
          <button v-if="active" class="secondary" :disabled="pending" @click="emit('show-float')">悬浮时钟</button>
          <button class="main-action" :disabled="pending" @click="emit('action', !active ? 'start' : paused ? 'resume' : 'pause')"><span aria-hidden="true">{{ active && !paused ? 'Ⅱ' : '▷' }}</span>{{ pending ? '请稍候…' : !active ? '开始专注' : paused ? '继续' : '暂停' }}</button>
        </div>
        <p v-if="error" role="alert" class="focus-error">{{ error }}</p>
      </main>
      <footer><span>已完成 <b>{{ state?.cycles ?? 0 }}</b> 轮专注</span><span>{{ fullScreen ? 'Esc 退出全屏' : '窗口专注模式' }} · 退出后继续计时</span></footer>
    </div>
  </dialog>
  </Teleport>
</template>

<style scoped>
.focus-screen { --focus-accent: #a6c3da; --focus-bg: #141e29; --dial-size: min(53vh, 480px, 82vw); --dial-time-size: clamp(64px, 13vh, 128px); position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; color: #f0eee8; background: radial-gradient(ellipse at 50% 30%, #24364666, transparent 65%), var(--focus-bg); color-scheme: dark; overflow: auto; }
.focus-screen.resting { --focus-accent: #b3cdb7; --focus-bg: #182520; background: radial-gradient(ellipse at 50% 30%, #3c574566, transparent 65%), var(--focus-bg); }
.focus-screen::backdrop { background: #141e29; }
.focus-layout { min-height: 100%; display: flex; flex-direction: column; padding: clamp(20px, 4vw, 48px) clamp(24px, 5vw, 72px); }
header, footer { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex: none; }
.brand { display: inline-flex; align-items: center; gap: 10px; font-size: 12px; letter-spacing: 3px; color: var(--focus-accent); }
.status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--focus-accent); box-shadow: 0 0 15px #a6c3da33; }
button { border: 0; font: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--focus-accent); outline-offset: 5px; }
button:disabled { opacity: .45; cursor: default; }
.exit { background: transparent; color: #e2e6e9aa; border: 1px solid #ffffff19; border-radius: 24px; padding: 10px 16px; font-size: 12px; }
.exit span { margin-left: 15px; color: #e2e6e955; font-size: 10px; }
.exit:hover { color: #f0eee8; border-color: #ffffff44; }
.focus-main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px 0 32px; text-align: center; }
.phase { color: var(--focus-accent); font-size: 13px; letter-spacing: 5px; margin: 0 0 12px; }
.focus-goal { margin: 12px 0 28px; padding: 0 16px; max-width: min(640px, 90vw); font-size: 15px; color: #e6e8e8aa; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.focus-actions { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px; }
.main-action, .secondary { border-radius: 28px; min-height: 44px; padding: 10px 30px; font-size: 13px; }
.main-action { background: var(--focus-accent); color: #18232c; min-width: 140px; }
.main-action span { display: inline-block; font-size: 17px; margin-right: 9px; vertical-align: -1px; }
.main-action:hover { filter: brightness(1.08); }
.secondary { border: 1px solid #ffffff20; background: transparent; color: #e2e6e999; }
.secondary:hover { border-color: #ffffff55; color: #f0eee8; }
footer { color: #d2dbe255; font-size: 11px; line-height: 1.5; }
footer b { font-weight: 500; color: #d2dbe2aa; margin: 0 3px; }
.focus-error { color: #e6a99b; font-size: 12px; margin: 12px 0 0; }
@media (max-height: 620px) { .focus-screen { --dial-size: min(47vh, 70vw); --dial-time-size: clamp(48px, 12vh, 86px); --dial-caption-gap: 10px; } .focus-layout { padding-block: 18px; } .focus-main { padding-block: 14px; } .focus-goal { margin: 5px 0 15px; } }
@media (max-width: 520px) { .focus-screen { --dial-time-size: 18vw; } footer { flex-direction: column; gap: 6px; } .exit span { display: none; } .focus-goal { font-size: 13px; } }
.dark .focus-screen { --focus-bg: var(--panel-bg); --focus-accent: var(--panel-accent); color: var(--panel-fg); background: radial-gradient(ellipse at 50% 42%, var(--panel-card) 0%, var(--panel-bg) 62%); }
.dark .focus-screen.resting { --focus-accent: var(--ui-rest); }
.dark .focus-screen::backdrop { background: var(--panel-bg); }
.dark .main-action { background: var(--ui-primary); color: var(--ui-on-accent); }
.dark .focus-actions { margin-top: 18px; }
.dark .exit, .dark .secondary { color: var(--panel-fg-soft); border-color: var(--panel-input-border); }
.dark .focus-goal, .dark footer, .dark footer b, .dark .exit span { color: var(--panel-muted); }
</style>
