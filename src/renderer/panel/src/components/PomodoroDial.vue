<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ seconds: number; total: number; caption?: string; paused?: boolean }>()
const minutes = computed(() => String(Math.floor(props.seconds / 60)).padStart(2, '0'))
const seconds = computed(() => String(props.seconds % 60).padStart(2, '0'))
const circumference = 2 * Math.PI * 166
const progress = computed(() => Math.min(1, Math.max(0, props.seconds / Math.max(1, props.total))))
</script>

<template>
  <div class="clock-face" :class="{ paused }">
    <svg class="dial-ticks" viewBox="0 0 360 360" aria-hidden="true"><circle cx="180" cy="180" r="176" pathLength="60" /></svg>
    <svg class="ring" viewBox="0 0 360 360" aria-hidden="true">
      <circle class="ring-track" cx="180" cy="180" r="166" />
      <circle class="ring-progress" cx="180" cy="180" r="166" :stroke-dasharray="circumference" :stroke-dashoffset="circumference * (1 - progress)" />
    </svg>
    <div class="clock-content">
      <div class="countdown" role="timer" aria-live="off" :aria-label="`剩余 ${minutes} 分 ${seconds} 秒`"><span>{{ minutes }}</span><span class="colon">:</span><span>{{ seconds }}</span></div>
      <span v-if="caption" class="clock-caption">{{ caption }}</span>
    </div>
  </div>
</template>

<style scoped>
.clock-face { position: relative; width: var(--dial-size); aspect-ratio: 1; flex: none; }
.ring { display: block; width: 100%; height: 100%; transform: rotate(-90deg); fill: none; }
.ring-track { stroke: #ffffff0c; stroke-width: 1; }
.ring-progress { stroke: var(--focus-accent); stroke-width: 1.8; stroke-linecap: round; transition: stroke-dashoffset .35s linear; opacity: .7; }
.paused .ring-progress { opacity: .25; }
.clock-content { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; }
.countdown { display: flex; justify-content: center; align-items: baseline; font-family: 'Bahnschrift', 'Segoe UI', sans-serif; font-size: var(--dial-time-size); line-height: 1; letter-spacing: -.035em; font-weight: 300; font-variant-numeric: tabular-nums; }
.colon { opacity: .35; padding: 0 .06em; transform: translateY(-.06em); }
.clock-caption { color: #d2dbe299; font-size: var(--dial-caption-size, 11px); letter-spacing: .12em; margin-top: var(--dial-caption-gap, 20px); }
.dial-ticks { display: none; }
.dark .dial-ticks { display: block; position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke: var(--focus-accent); opacity: .38; stroke-width: 3.5; stroke-dasharray: .08 .92; }
.dark .countdown { color: var(--panel-fg); font-family: Georgia, serif; letter-spacing: -.045em; font-weight: 400; }
.dark .colon { color: var(--focus-accent); opacity: .85; }
.dark .ring-track { stroke: var(--panel-input-border); }
.dark .clock-caption { color: var(--panel-muted); }
@media (prefers-reduced-motion: reduce) { .ring-progress { transition: none; } }
</style>
