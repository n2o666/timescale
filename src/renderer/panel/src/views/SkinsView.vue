<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import type { SkinMeta } from '@shared/types'

// 皮肤管理：网格卡片（缩略图/名称/使用中高亮）+ 两段式导入（选文件→参数预览弹窗→确认入库）
const skins = ref<SkinMeta[]>([])
const picking = ref(false)

async function load(): Promise<void> {
  skins.value = await window.api.skins.list()
}

onMounted(() => {
  void load()
  // 主进程皮肤变化（本页操作后主动 reload，这里兜底其他来源的变更）
  window.api.onBus((msg) => {
    if (msg.type === 'settingsChanged') void load()
  })
})

// ---------------- 导入预览弹窗 ----------------
// 与 src/main/skins/store.ts 约定一致（渲染层不能 import 主进程模块，字面量保持同步）
const STAGING = '_staging'
const PENDING_KEY = '_pendingSkinData'
const MAX_EXPORT_SIDE = 1024 // 预览/入库上限，控制 dataURL 体积（localStorage 配额有限）
const EXPORT_CHAR_LIMIT = 4_200_000

const showPreview = ref(false)
const cutReady = ref(false) // rembg 是否完成（完成前只显示原图 + 「去背景中…」）
const cutFailed = ref(false)
const showOriginal = ref(true) // 原图 / 抠图后 对比切换
const committing = ref(false)
const errorMsg = ref('')

// 可调参数：erode 白边收缩 / feather 边缘羽化 / trimPad 四边裁切 / height 显示高度（写入 baseHeight）
const erode = ref(0)
const feather = ref(1)
const trimPad = ref(8)
const height = ref(190)

const previewCanvas = ref<HTMLCanvasElement | null>(null)
const sourceUrl = ref('')

let baseData: ImageData | null = null // cut.png 的原始像素，参数改动只重跑 canvas 管线
let stagedName = '导入皮肤'
let pollSeq = 0
let procTimer: ReturnType<typeof setTimeout> | undefined

async function doImport(): Promise<void> {
  if (picking.value) return
  picking.value = true
  try {
    localStorage.removeItem(PENDING_KEY) // 清掉可能的残留，确保本次走「选文件」阶段
    const r = await window.api.skins.import()
    if (r === STAGING) openPreview()
    else await load() // 理论上现在只会返回暂存 id / null，兜底刷新
  } finally {
    picking.value = false
  }
}

function openPreview(): void {
  erode.value = 0
  feather.value = 1
  trimPad.value = 8
  height.value = 190
  cutReady.value = false
  cutFailed.value = false
  showOriginal.value = true
  committing.value = false
  errorMsg.value = ''
  stagedName = '导入皮肤'
  baseData = null
  sourceUrl.value = `skin://${STAGING}/source.png?t=${Date.now()}`
  showPreview.value = true
  void pollStaging()
}

/** 轮询暂存目录 status.json：主进程 rembg 结束时写入（ok=false 表示已回退原图） */
async function pollStaging(): Promise<void> {
  const seq = ++pollSeq
  while (showPreview.value && seq === pollSeq) {
    try {
      const res = await fetch(`skin://${STAGING}/status.json?t=${Date.now()}`)
      if (res.ok) {
        const st = (await res.json()) as { ok?: boolean; name?: string }
        if (typeof st.name === 'string' && st.name) stagedName = st.name
        cutFailed.value = st.ok === false
        await loadCut()
        return
      }
    } catch {
      /* 尚未生成，继续等 */
    }
    await new Promise((r) => setTimeout(r, 500))
  }
}

async function loadCut(): Promise<void> {
  try {
    const img = new Image()
    img.src = `skin://${STAGING}/cut.png?t=${Date.now()}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('canvas 不可用')
    ctx.drawImage(img, 0, 0)
    baseData = ctx.getImageData(0, 0, c.width, c.height)
    cutReady.value = true
    showOriginal.value = false // 去背景完成，切到抠图预览
    await nextTick()
    processPreview()
  } catch {
    // cut.png 读取失败：停在原图模式
  }
}

function toggleOriginal(v: boolean): void {
  showOriginal.value = v
  if (!v) void nextTick().then(processPreview)
}

function onParamInput(): void {
  if (procTimer) clearTimeout(procTimer)
  procTimer = setTimeout(processPreview, 60)
}

// ---- canvas 处理管线：erode(alpha 最小值滤波) → feather(alpha 盒模糊×3≈高斯) → bbox+trimPad 裁切 → 限宽缩放 ----

function minFilter(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length)
  const out = new Uint8ClampedArray(src.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let m = 255
      const lo = Math.max(0, x - r)
      const hi = Math.min(w - 1, x + r)
      for (let k = lo; k <= hi; k++) {
        const v = src[row + k]
        if (v < m) m = v
      }
      tmp[row + x] = m
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 255
      const lo = Math.max(0, y - r)
      const hi = Math.min(h - 1, y + r)
      for (let k = lo; k <= hi; k++) {
        const v = tmp[k * w + x]
        if (v < m) m = v
      }
      out[y * w + x] = m
    }
  }
  return out
}

function boxBlur(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length)
  const out = new Uint8ClampedArray(src.length)
  const win = r * 2 + 1
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let k = -r; k <= r; k++) sum += src[row + Math.min(w - 1, Math.max(0, k))]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let k = -r; k <= r; k++) sum += tmp[Math.min(h - 1, Math.max(0, k)) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]
    }
  }
  return out
}

function alphaBBox(a: Uint8ClampedArray, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      if (a[row + x] > 12) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

function processPreview(): void {
  const canvas = previewCanvas.value
  if (!canvas || !baseData) return
  const { width: w, height: h, data: px } = baseData

  let alpha = new Uint8ClampedArray(w * h)
  for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3]
  if (erode.value > 0) alpha = minFilter(alpha, w, h, erode.value)
  if (feather.value > 0) for (let k = 0; k < 3; k++) alpha = boxBlur(alpha, w, h, feather.value)

  // 只改写 alpha，RGB 保持抠图结果
  const out = new ImageData(new Uint8ClampedArray(px), w, h)
  for (let i = 0; i < alpha.length; i++) out.data[i * 4 + 3] = alpha[i]
  const tmp = document.createElement('canvas')
  tmp.width = w
  tmp.height = h
  tmp.getContext('2d')?.putImageData(out, 0, 0)

  // 内容 bbox 内缩 trimPad 后四边裁切
  const bb = alphaBBox(alpha, w, h)
  let sx = 0
  let sy = 0
  let sw = w
  let sh = h
  if (bb) {
    sx = Math.min(w - 1, bb.x + trimPad.value)
    sy = Math.min(h - 1, bb.y + trimPad.value)
    sw = Math.max(1, Math.min(w - sx, bb.w - trimPad.value * 2))
    sh = Math.max(1, Math.min(h - sy, bb.h - trimPad.value * 2))
  }
  const f = Math.min(1, MAX_EXPORT_SIDE / Math.max(sw, sh))
  canvas.width = Math.max(1, Math.round(sw * f))
  canvas.height = Math.max(1, Math.round(sh * f))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(tmp, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
}

/** 导出成品 dataURL；超过 localStorage 配额风险时继续缩小 */
function exportDataUrl(): string {
  const src = previewCanvas.value
  if (!src) return ''
  let data = src.toDataURL('image/png')
  let f = 1
  while (data.length > EXPORT_CHAR_LIMIT && Math.max(src.width, src.height) * f > 256) {
    f *= 0.75
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(src.width * f))
    c.height = Math.max(1, Math.round(src.height * f))
    const ctx = c.getContext('2d')
    if (!ctx) break
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src, 0, 0, c.width, c.height)
    data = c.toDataURL('image/png')
  }
  return data
}

async function confirmImport(): Promise<void> {
  if (!previewCanvas.value || committing.value) return
  committing.value = true
  errorMsg.value = ''
  try {
    localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ v: 1, data: exportDataUrl(), name: stagedName, baseHeight: height.value })
    )
    const id = await window.api.skins.import()
    localStorage.removeItem(PENDING_KEY)
    if (id) {
      closePreview(false) // 主进程入库成功会清理暂存目录
      await load()
    } else {
      errorMsg.value = '导入未完成，请重试'
    }
  } catch (e) {
    localStorage.removeItem(PENDING_KEY)
    errorMsg.value = '导入失败：' + (e instanceof Error ? e.message : String(e))
  } finally {
    committing.value = false
  }
}

function cancelImport(): void {
  errorMsg.value = ''
  closePreview(true)
  void window.api.skins.remove(STAGING).catch(() => {})
}

function closePreview(cleanup: boolean): void {
  pollSeq++ // 停轮询
  if (procTimer) clearTimeout(procTimer)
  showPreview.value = false
  baseData = null
  if (!cleanup) void load()
}

// ---------------- 卡片操作 ----------------

async function activate(s: SkinMeta): Promise<void> {
  if (s.active || showPreview.value) return
  await window.api.skins.setActive(s.id)
  await load()
}

async function remove(s: SkinMeta): Promise<void> {
  if (s.builtin) return
  await window.api.skins.remove(s.id)
  await load()
}
</script>

<template>
  <div class="wrap">
    <header class="head">
      <p class="tip">点击卡片切换桌宠皮肤；导入图片会自动去除背景（可能需要几秒）</p>
      <button class="btn primary" :disabled="picking || showPreview" @click="doImport">
        {{ picking ? '请选择图片…' : '导入图片' }}
      </button>
    </header>

    <p v-if="skins.length === 0" class="empty">点击导入图片创建皮肤</p>

    <div class="grid">
      <div
        v-for="s in skins"
        :key="s.id"
        class="card"
        :class="{ active: s.active }"
        :title="s.active ? '使用中' : '点击使用该皮肤'"
        @click="activate(s)"
      >
        <div class="thumb">
          <img :src="s.thumb" :alt="s.name" draggable="false" />
          <span v-if="s.active" class="badge">使用中</span>
          <button v-if="!s.builtin" class="del" title="删除此皮肤" @click.stop="remove(s)">×</button>
        </div>
        <div class="name" :title="s.name">{{ s.name }}</div>
      </div>
    </div>

    <!-- 导入预览弹窗 -->
    <div v-if="showPreview" class="overlay" @click.self="cancelImport">
      <div class="modal">
        <div class="modal-head">
          <span class="modal-title">导入皮肤 · 参数预览</span>
          <span v-if="!cutReady" class="status">{{ cutFailed ? '去背景失败，将使用原图' : '去背景中…' }}</span>
        </div>

        <div class="modal-body">
          <div class="stage checker">
            <img
              v-if="showOriginal || !cutReady"
              :src="sourceUrl"
              class="stage-img"
              :style="{ height: `${height}px` }"
              alt="原图"
              draggable="false"
            />
            <canvas
              v-else
              ref="previewCanvas"
              class="stage-img"
              :style="{ height: `${height}px` }"
            />
          </div>

          <div class="controls">
            <div class="seg-row">
              <button class="seg" :class="{ on: showOriginal }" :disabled="!cutReady" @click="toggleOriginal(true)">
                原图
              </button>
              <button class="seg" :class="{ on: !showOriginal }" :disabled="!cutReady" @click="toggleOriginal(false)">
                抠图后
              </button>
            </div>

            <label class="slider-row">
              <span class="slider-label">边缘收缩</span>
              <input v-model.number="erode" type="range" min="0" max="6" step="1" :disabled="!cutReady" @input="onParamInput" />
              <span class="slider-value">{{ erode }}px</span>
            </label>
            <label class="slider-row">
              <span class="slider-label">边缘羽化</span>
              <input v-model.number="feather" type="range" min="0" max="6" step="1" :disabled="!cutReady" @input="onParamInput" />
              <span class="slider-value">{{ feather }}px</span>
            </label>
            <label class="slider-row">
              <span class="slider-label">裁剪边距</span>
              <input v-model.number="trimPad" type="range" min="0" max="40" step="1" :disabled="!cutReady" @input="onParamInput" />
              <span class="slider-value">{{ trimPad }}px</span>
            </label>
            <label class="slider-row">
              <span class="slider-label">显示大小</span>
              <input v-model.number="height" type="range" min="120" max="360" step="2" />
              <span class="slider-value">{{ height }}px</span>
            </label>

            <p class="note">确认后按当前参数入库并设为使用中；显示大小会写入皮肤 baseHeight。</p>
            <p v-if="errorMsg" class="error">{{ errorMsg }}</p>
          </div>
        </div>

        <div class="modal-foot">
          <button class="btn" :disabled="committing" @click="cancelImport">取消</button>
          <button class="btn primary" :disabled="!cutReady || committing" @click="confirmImport">
            {{ committing ? '入库中…' : '确认导入' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wrap {
  padding: 16px 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tip {
  margin: 0;
  font-size: 12.5px;
  color: var(--panel-faint);
}

.btn {
  border: 1px solid var(--panel-input-border);
  border-radius: 8px;
  padding: 6px 14px;
  font-family: inherit;
  font-size: 13px;
  background: var(--panel-input-bg);
  color: var(--panel-fg);
  cursor: pointer;
  flex: none;
}

.btn:hover:not(:disabled) {
  background: var(--panel-hover);
}

.btn.primary {
  background: var(--ui-primary, #007aff);
  border-color: var(--ui-accent, #007aff);
  color: var(--ui-on-accent, #fff);
}

.btn.primary:hover:not(:disabled) {
  background: var(--ui-accent, #0071eb);
}

.btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.empty {
  margin: 64px 0 0;
  text-align: center;
  font-size: 14px;
  color: var(--panel-faint);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 14px;
}

.card {
  border: 1.5px solid var(--panel-card-border);
  border-radius: 12px;
  background: var(--panel-card);
  overflow: hidden;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    transform 0.15s ease;
}

.card:hover {
  transform: translateY(-2px);
}

.card.active {
  border-color: var(--ui-accent, #007aff);
  box-shadow: 0 0 0 3px var(--ui-accent-tint, rgba(0, 122, 255, 0.18));
}

/* 双色棋盘格底衬，透出图片的透明区域 */
.thumb,
.checker {
  background:
    linear-gradient(45deg, var(--panel-thumb-b) 25%, transparent 25%, transparent 75%, var(--panel-thumb-b) 75%),
    linear-gradient(45deg, var(--panel-thumb-b) 25%, transparent 25%, transparent 75%, var(--panel-thumb-b) 75%),
    var(--panel-thumb-a);
  background-size: 16px 16px;
  background-position:
    0 0,
    8px 8px;
}

.thumb {
  position: relative;
  height: 130px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.thumb img {
  max-width: 82%;
  max-height: 82%;
  object-fit: contain;
  -webkit-user-drag: none;
}

.badge {
  position: absolute;
  left: 8px;
  top: 8px;
  font-size: 10.5px;
  line-height: 1;
  color: var(--ui-on-accent, #fff);
  background: var(--ui-primary, #007aff);
  border-radius: 999px;
  padding: 4px 8px;
}

.del {
  position: absolute;
  right: 6px;
  top: 6px;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font-size: 14px;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.card:hover .del {
  opacity: 1;
}

.del:hover {
  background: #ff3b30;
}

.name {
  padding: 8px 10px;
  font-size: 12.5px;
  color: var(--panel-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---- 导入预览弹窗 ---- */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 20;
}

.modal {
  width: min(720px, calc(100vw - 64px));
  max-height: calc(100vh - 64px);
  display: flex;
  flex-direction: column;
  background: var(--panel-card-solid);
  border: 1px solid var(--panel-card-border);
  border-radius: 14px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.3);
  overflow: hidden;
}

.modal-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--panel-card-border);
}

.modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--panel-fg);
}

.status {
  font-size: 12px;
  color: var(--ui-accent, #007aff);
}

.modal-body {
  flex: 1;
  display: flex;
  gap: 16px;
  padding: 16px;
  min-height: 0;
  overflow: auto;
}

.stage {
  flex: none;
  width: 320px;
  min-height: 300px;
  border: 1px solid var(--panel-card-border);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow: hidden;
}

.stage-img {
  max-width: 100%;
  width: auto;
  object-fit: contain;
  -webkit-user-drag: none;
}

.controls {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.seg-row {
  display: inline-flex;
  border: 1px solid var(--panel-card-border);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
  align-self: flex-start;
}

.seg {
  border: none;
  background: transparent;
  border-radius: 6px;
  padding: 5px 14px;
  font-family: inherit;
  font-size: 12.5px;
  color: var(--panel-muted);
  cursor: pointer;
}

.seg:hover:not(:disabled) {
  color: var(--panel-fg);
}

.seg.on {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.14));
  color: var(--ui-accent, #007aff);
  font-weight: 600;
}

.seg:disabled {
  opacity: 0.5;
  cursor: default;
}

.slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.slider-label {
  flex: none;
  width: 60px;
  font-size: 12.5px;
  color: var(--panel-fg);
}

.slider-row input[type='range'] {
  flex: 1;
  accent-color: var(--ui-accent, #007aff);
}

.slider-value {
  flex: none;
  width: 40px;
  text-align: right;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--panel-muted);
}

.note {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--panel-faint);
}

.error {
  margin: 0;
  font-size: 12px;
  color: var(--panel-danger-text);
}

.modal-foot {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--panel-card-border);
}
</style>
