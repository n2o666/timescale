<script setup lang="ts">
import { computed } from 'vue'
import type { ScheduleTag } from '@shared/types'
import { scheduleTag, tagStyle } from '@shared/scheduleTags'
const props = defineProps<{ tags: ScheduleTag[]; tagId?: string }>()
const tag = computed(() => scheduleTag(props.tags, props.tagId))
</script>
<template><span class="tag-badge" :style="tagStyle(tag)">{{ tag.name }}</span></template>
<style scoped>
.tag-badge { display: inline-flex; align-items: center; flex: none; padding: 4px 8px; border-radius: 7px; font-size: 11px; line-height: 1.4; font-weight: 500; white-space: nowrap; }
</style>
