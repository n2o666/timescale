<script setup lang="ts">
export interface BubbleAction {
  key: string
  label: string
}

const props = defineProps<{
  text: string
  visible: boolean
  /** 有按钮时气泡可交互（提醒：完成/贪睡/详情） */
  actions?: BubbleAction[]
  /** 气泡底边距窗口底部的距离(px)，随立绘缩放由父组件传入 */
  bottom?: number
}>()

const emit = defineEmits<{ action: [key: string] }>()
</script>

<template>
  <Transition name="pop">
    <div v-if="visible" class="bubble" :class="{ interactive: actions?.length }" :style="props.bottom ? { bottom: `${props.bottom}px` } : undefined">
      <div class="card">
        <div class="text">{{ text }}</div>
        <div v-if="actions?.length" class="actions">
          <button v-for="a in actions" :key="a.key" class="action" @click.stop="emit('action', a.key)">
            {{ a.label }}
          </button>
        </div>
      </div>
      <div class="tail" />
    </div>
  </Transition>
</template>

<style scoped>
.bubble {
  position: absolute;
  /* 底边锚定在立绘头顶上方约 12px：立绘顶=底部36+影子24+高度190，气泡随内容向上生长 */
  bottom: 262px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 10;
  pointer-events: none;
}

.bubble.interactive {
  pointer-events: auto;
}

/* Mac 毛玻璃冒泡框 */
.card {
  max-width: 264px;
  padding: 10px 16px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.55);
  box-shadow:
    0 6px 24px rgba(0, 0, 0, 0.14),
    0 1px 2px rgba(0, 0, 0, 0.08);
  font-family:
    -apple-system, 'SF Pro Text', 'PingFang SC', 'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI',
    sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: #1d1d1f;
  text-align: center;
}

.text {
  white-space: pre-line;
}

.actions {
  display: flex;
  gap: 6px;
  justify-content: center;
  margin-top: 8px;
}

.action {
  border: none;
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12.5px;
  font-family: inherit;
  background: rgba(0, 122, 255, 0.12);
  color: #007aff;
  cursor: pointer;
}

.action:hover {
  background: rgba(0, 122, 255, 0.2);
}

.tail {
  width: 12px;
  height: 12px;
  margin-top: -6px;
  background: rgba(255, 255, 255, 0.72);
  border-right: 1px solid rgba(255, 255, 255, 0.55);
  border-bottom: 1px solid rgba(255, 255, 255, 0.55);
  transform: rotate(45deg);
  border-radius: 0 0 3px 0;
}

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
  transform: translateX(-50%) translateY(10px) scale(0.85);
}
</style>
