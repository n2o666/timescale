<script setup lang="ts">
import { computed } from 'vue'
import type { ScheduleTag } from '@shared/types'
import { scheduleTag, tagStyle } from '@shared/scheduleTags'
const props = defineProps<{ modelValue: string; tags: ScheduleTag[]; compact?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const selected = computed(() => scheduleTag(props.tags, props.modelValue))
</script>

<template>
  <select v-if="compact" class="tag-select" aria-label="日程属性" :value="selected.id" :style="tagStyle(selected)"
    @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)">
    <option v-for="t in tags" :key="t.id" :value="t.id">{{ t.name }}</option>
  </select>
  <div v-else class="tag-picker" role="group" aria-label="日程属性">
    <button v-for="t in tags" :key="t.id" type="button" class="tag-option" :class="{ selected: t.id === selected.id }"
      :aria-pressed="t.id === selected.id" :style="tagStyle(t)" @click="emit('update:modelValue', t.id)">{{ t.name }}</button>
  </div>
</template>

<style scoped>
.tag-picker { display: flex; flex-wrap: wrap; gap: 8px; }
.tag-option, .tag-select { border: 1px solid transparent; border-radius: 9px; padding: 7px 11px; font: inherit; font-size: 12px; cursor: pointer; }
.tag-option { opacity: .8; transition: opacity .15s, box-shadow .15s; }
.tag-option.selected { opacity: 1; box-shadow: 0 0 0 2px var(--panel-card-solid, #fff), 0 0 0 3px currentColor; }
.tag-option:hover { opacity: 1; }
.tag-select { max-width: 140px; flex: none; min-height: 32px; }
.tag-option:focus-visible, .tag-select:focus-visible { outline: 2px solid #527dba; outline-offset: 3px; }
</style>
