<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PetPose, SkinManifest } from '@shared/types'

/** 眨眼动画配置（manifest.animations.blink） */
type BlinkAnim = NonNullable<NonNullable<SkinManifest['animations']>['blink']>

const props = defineProps<{ pose: PetPose; hovering: boolean; holding: boolean }>()
const liftEl = ref<HTMLElement | null>(null)
const spriteEl = ref<HTMLElement | null>(null)
const heldLift = ref('none')
const heldSprite = ref('none')

// 在 Vue 更新 DOM 前保存当前动画帧，长按时不会因 hover/呼吸回缩而下移。
watch(() => props.holding, (holding) => {
  if (!holding) return
  heldLift.value = liftEl.value ? getComputedStyle(liftEl.value).transform : 'none'
  heldSprite.value = spriteEl.value ? getComputedStyle(spriteEl.value).transform : 'none'
}, { flush: 'pre' })

const emit = defineEmits<{ 'scale-change': [scale: number] }>()

const DEFAULT_ID = 'timescale'
const manifest = ref<SkinManifest | null>(null)
const broken = ref(false)
const skinId = ref(DEFAULT_ID)
/** settings.pet.scale，设置页调整后经 PetBus settingsChanged 热更新 */
const scale = ref(1)
/** 眨眼帧：非 null 时 img 显示该帧，播完回主图 */
const blinkSrc = ref<string | null>(null)
let blinkDelayTimer: number | null = null
let blinkFrameTimer: number | null = null

/** 每皮肤显示校准：导入图边缘留白差异用缩放补偿，缺省 1 */
const displayScale = computed(() => manifest.value?.displayScale ?? 1)

/** img 实际渲染高度 = 190 × settings.pet.scale × manifest.displayScale */
const displayHeight = computed(() => Math.round(190 * scale.value * displayScale.value))

function emitScale(): void {
  emit('scale-change', scale.value * displayScale.value)
}

async function loadScale(): Promise<void> {
  try {
    scale.value = (await window.api.settings.get()).pet.scale ?? 1
  } catch {
    scale.value = 1
  }
  emitScale()
}

// ---------- 眨眼动画：idle 时每 everyMs 随机相位播一轮 frames ----------

function clearBlink(): void {
  if (blinkDelayTimer) {
    clearTimeout(blinkDelayTimer)
    blinkDelayTimer = null
  }
  if (blinkFrameTimer) {
    clearTimeout(blinkFrameTimer)
    blinkFrameTimer = null
  }
  blinkSrc.value = null
}

/** 随机相位排一轮眨眼（非 idle 姿势不播） */
function scheduleBlink(): void {
  clearBlink()
  const anim = manifest.value?.animations?.blink
  if (!anim || !anim.frames.length || props.pose !== 'idle') return
  blinkDelayTimer = window.setTimeout(() => playBlink(anim), Math.random() * anim.everyMs)
}

function playBlink(anim: BlinkAnim): void {
  blinkDelayTimer = null
  const interval = anim.intervalMs ?? 150
  let i = 0
  const step = (): void => {
    if (props.pose !== 'idle' || i >= anim.frames.length) {
      // 播完（或姿势被切走）回主图，再随机相位排下一轮
      blinkSrc.value = null
      blinkFrameTimer = null
      scheduleBlink()
      return
    }
    blinkSrc.value = `skin://${skinId.value}/${anim.frames[i]}`
    i += 1
    blinkFrameTimer = window.setTimeout(step, interval)
  }
  step()
}

watch(
  () => props.pose,
  (p) => {
    // 姿势切换：离开 idle 清帧回主图，回到 idle 重新随机排期
    if (p === 'idle') scheduleBlink()
    else clearBlink()
  }
)

/** 重读当前皮肤清单（启动与 settingsChanged 共用；用户导入皮肤也走 skin:// 协议） */
async function reloadSkin(): Promise<void> {
  // 皮肤可能被切换：重读清单与贴图
  broken.value = false
  try {
    const sid = (await window.api.settings.get()).pet.skinId || DEFAULT_ID
    skinId.value = sid
    const res = await fetch(`skin://${sid}/skin.json`)
    manifest.value = (await res.json()) as SkinManifest
  } catch {
    manifest.value = null
  }
  scheduleBlink()
  emitScale()
}

function onScaleInput(v: number): void {
  scale.value = v
  emitScale()
}

onMounted(async () => {
  void loadScale()
  window.api.onBus((msg) => {
    if (msg.type === 'settingsChanged') {
      void loadScale()
      void reloadSkin()
    }
  })
  await reloadSkin()
})

onBeforeUnmount(clearBlink)

const src = computed(() => {
  const m = manifest.value
  const file = (!broken.value && m?.poses[props.pose]) || m?.poses.idle || 'idle.png'
  return `skin://${skinId.value}/${file}`
})

function onImgError(): void {
  // 眨眼帧缺失：停用眨眼即可，不影响主图判定
  if (blinkSrc.value) {
    clearBlink()
    return
  }
  // 该姿势图片缺失时回退 idle，避免空白桌宠
  broken.value = true
}
</script>

<template>
  <div class="stage">
    <div ref="liftEl" class="lift" :class="{ hovering: props.hovering, pressing: props.holding }"
      :style="props.holding ? { transform: heldLift } : undefined">
      <div ref="spriteEl" class="sprite" :class="[`pose-${props.pose}`, { holding: props.holding }]"
        :style="{ '--held-transform': heldSprite === 'none' ? 'translateX(0)' : heldSprite }">
        <img
          id="pet-img"
          :src="blinkSrc || src"
          :style="{ height: `${displayHeight}px` }"
          alt="pet"
          draggable="false"
          @load="onScaleInput(scale)"
          @error="onImgError"
        />
      </div>
    </div>
    <div class="shadow" :class="{ hovering: props.hovering }" />
  </div>
</template>

<style scoped>
.stage {
  position: absolute;
  left: 50%;
  bottom: 36px;
  transform: translateX(-50%);
  width: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.lift {
  transform-origin: 50% 100%;
  transition: transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.lift.hovering {
  transform: scale(1.06);
}

/* 按住时保留按下帧的缩放，不做悬停回缩过渡。 */
.lift.pressing {
  transition: none;
}

.sprite {
  transform-origin: 50% 100%;
}

.sprite img {
  height: 190px;
  width: auto;
  display: block;
  -webkit-user-drag: none;
  /* 实际高度由 settings.pet.scale 内联覆盖；此处的 transition 让缩放平滑 */
  transition: height 0.15s ease;
}

/* 待机呼吸：轻微纵向起伏，配合同步的影子缩放 */
.pose-idle {
  animation: breathe 3.2s ease-in-out infinite;
}

@keyframes breathe {
  0%,
  100% {
    transform: scale(1, 1);
  }
  50% {
    transform: scale(0.995, 1.035);
  }
}

/* 开心：挤压回弹两下 */
.pose-happy {
  animation: bounce 0.7s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes bounce {
  0% {
    transform: scale(1.08, 0.82);
  }
  40% {
    transform: scale(0.92, 1.1);
  }
  70% {
    transform: scale(1.04, 0.95);
  }
  100% {
    transform: scale(1, 1);
  }
}

/* 按下后冻结原来的呼吸/弹跳帧，长按只叠加水平摇晃。 */
.sprite.holding {
  animation: none;
  transform: var(--held-transform);
}

.pose-alert {
  animation: dangle 1.2s ease-in-out infinite;
}

.sprite.holding.pose-drag {
  animation: hold-sway 0.8s ease-in-out infinite;
}

@keyframes hold-sway {
  0%, 50%, 100% { transform: translateX(0) var(--held-transform); }
  25% { transform: translateX(-4px) var(--held-transform); }
  75% { transform: translateX(4px) var(--held-transform); }
}

@keyframes dangle {
  0%,
  100% {
    transform: rotate(-4deg);
  }
  50% {
    transform: rotate(4deg);
  }
}

.shadow {
  width: 130px;
  height: 18px;
  margin-top: 6px;
  border-radius: 50%;
  background: radial-gradient(ellipse at center, rgba(0, 0, 0, 0.28), rgba(0, 0, 0, 0) 68%);
  animation: shadow-pulse 3.2s ease-in-out infinite;
}

@keyframes shadow-pulse {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.04);
    opacity: 0.82;
  }
}

.shadow.hovering {
  transform: scale(1.08);
  opacity: 0.7;
}
</style>
