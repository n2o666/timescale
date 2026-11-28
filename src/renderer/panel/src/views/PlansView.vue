<script setup lang="ts">
// 计划页：今日任务卡片（按工作区分卡、section 分组）+ 勾选回写 + 文件变更自动刷新
import { computed, onMounted, ref } from 'vue'
import type { PlanSnapshot, PlanTask } from '@shared/types'

const ADAPTER_LABEL: Record<string, string> = { english: '英语', npu: '单元计划', project_learning: '项目' }

const snap = ref<PlanSnapshot | null>(null)
const refreshing = ref(false)
const pendingId = ref('') // 正在回写的任务 id，期间禁用其 checkbox
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | undefined

const total = computed(() => snap.value?.workspaces.reduce((n, w) => n + w.tasks.length, 0) ?? 0)
const updatedText = computed(() => {
  if (!snap.value?.updatedAt) return '尚未加载'
  const d = new Date(snap.value.updatedAt)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

function showToast(text: string): void {
  toast.value = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 2600)
}

async function load(force = false): Promise<void> {
  refreshing.value = true
  try {
    snap.value = force ? await window.api.plans.refresh() : await window.api.plans.getToday()
  } catch (e) {
    showToast('加载失败：' + (e instanceof Error ? e.message : String(e)))
  } finally {
    refreshing.value = false
  }
}

// 乐观更新：回写失败（返回 false 或抛错）时按返回状态还原
async function onToggle(task: PlanTask): Promise<void> {
  if (pendingId.value) return
  const target = !task.done
  pendingId.value = task.id
  task.done = target
  try {
    const ok = await window.api.plans.toggle({ ...task, done: target })
    if (!ok) {
      task.done = !target
      showToast('回写失败，已还原')
    }
  } catch {
    task.done = !target
    showToast('回写出错，已还原')
  } finally {
    pendingId.value = ''
  }
}

async function openSource(path: string): Promise<void> {
  try {
    await window.api.plans.openSource(path)
  } catch {
    showToast('打开源文件失败')
  }
}

interface Group {
  section?: string
  tasks: PlanTask[]
}

/** 保持源文件顺序的相邻分组：section 相同且连续的任务归为一组 */
function groupOf(tasks: PlanTask[]): Group[] {
  const out: Group[] = []
  for (const t of tasks) {
    const last = out[out.length - 1]
    if (last && last.section === t.section) last.tasks.push(t)
    else out.push({ section: t.section, tasks: [t] })
  }
  return out
}

onMounted(() => {
  void load()
  // 工作区文件被修改（监听器防抖后推 PetBus）→ 自动刷新列表
  window.api.onBus((msg) => {
    if (msg.type === 'plansUpdated') void load()
  })
})
</script>

<template>
  <div class="wrap">
    <header class="toolbar">
      <span class="title">今日计划</span>
      <span v-if="total > 0" class="pill total">{{ total }}</span>
      <span class="updated">更新于 {{ updatedText }}</span>
      <button class="refresh" :class="{ spinning: refreshing }" :disabled="refreshing" title="强制刷新" @click="load(true)">
        <span class="icon">↻</span>
      </button>
    </header>

    <div class="cards">
      <section v-for="w in snap?.workspaces ?? []" :key="w.path" class="card">
        <div class="card-head">
          <span class="ws-name">{{ w.name }}</span>
          <span class="pill adapter">{{ ADAPTER_LABEL[w.adapter] ?? w.adapter }}</span>
          <span class="count">{{ w.tasks.filter((t) => !t.done).length }} 项</span>
        </div>

        <div v-if="w.error" class="error">⚠ {{ w.error }}</div>
        <p v-else-if="w.tasks.length === 0" class="empty">今天没有计划任务</p>
        <p v-else-if="w.tasks.every((t) => t.done)" class="empty">全部完成 🎉</p>

        <div v-else class="list">
          <!-- 完成的任务自动从列表删除（不再显示划线行） -->
          <template v-for="(g, gi) in groupOf(w.tasks.filter((t) => !t.done))" :key="gi">
            <div v-if="g.section" class="section">{{ g.section }}</div>
            <div v-for="t in g.tasks" :key="t.id" class="row">
              <input
                type="checkbox"
                :checked="t.done"
                :disabled="pendingId === t.id"
                :aria-label="t.title"
                @change="onToggle(t)"
              />
              <span class="task-title">{{ t.title }}</span>
              <span v-if="t.priority === 'core'" class="tag core"><i />核心</span>
              <span v-else-if="t.priority === 'optional'" class="tag optional">可选</span>
              <span v-if="t.duration" class="tag duration">{{ t.duration }}</span>
              <button class="open" title="打开源文件" @click="openSource(t.sourceFile)">打开源文件</button>
            </div>
          </template>
        </div>
      </section>
    </div>

    <transition name="fade">
      <div v-if="toast" class="toast">{{ toast }}</div>
    </transition>
  </div>
</template>

<style scoped>
.wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  font-family:
    -apple-system, 'SF Pro Text', 'PingFang SC', 'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
  color: var(--panel-fg);
}

.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
}

.title {
  font-size: 17px;
  font-weight: 700;
}

.pill {
  font-size: 11px;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 999px;
}

.pill.total {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.14));
  color: var(--ui-accent, #007aff);
  font-weight: 700;
}

.pill.adapter {
  background: var(--panel-tag-bg);
  color: var(--panel-fg-soft);
}

.updated {
  flex: 1;
  font-size: 12px;
  color: var(--panel-faint);
}

.refresh {
  border: none;
  background: transparent;
  color: var(--ui-accent, #007aff);
  font-size: 16px;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: pointer;
}

.refresh:hover:not(:disabled) {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.1));
}

.refresh:disabled {
  cursor: default;
  opacity: 0.6;
}

.refresh.spinning .icon {
  display: inline-block;
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.cards {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.card {
  background: var(--panel-card-solid);
  border: 1px solid var(--panel-card-border);
  border-radius: 12px;
  padding: 12px 14px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.ws-name {
  font-size: 14px;
  font-weight: 600;
}

.count {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--panel-faint);
}

.section {
  font-size: 12px;
  font-weight: 600;
  color: var(--panel-muted);
  margin: 8px 0 2px;
  padding-left: 30px;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
}

.row:hover {
  background: var(--panel-hover);
}

.row input {
  flex: none;
  width: 15px;
  height: 15px;
  accent-color: var(--ui-accent, #007aff);
  cursor: pointer;
}

.task-title {
  flex: 1;
  font-size: 13px;
  line-height: 1.45;
}

.row.done .task-title {
  color: var(--panel-faintest);
  text-decoration: line-through;
}

.tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  line-height: 1;
  padding: 3px 7px;
  border-radius: 999px;
}

.tag.core {
  color: #ff3b30;
  background: rgba(255, 59, 48, 0.1);
}

.tag.core i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ff3b30;
}

.tag.optional {
  color: var(--panel-muted);
  background: var(--panel-tag-bg);
}

.tag.duration {
  color: var(--panel-muted);
  border: 1px solid var(--panel-tag-border);
}

.open {
  flex: none;
  border: none;
  background: transparent;
  color: var(--ui-accent, #007aff);
  font-size: 11px;
  padding: 3px 6px;
  border-radius: 6px;
  cursor: pointer;
  visibility: hidden;
}

.row:hover .open {
  visibility: visible;
}

.open:hover {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.1));
}

.error {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--panel-danger-text);
  background: rgba(255, 59, 48, 0.08);
  border-radius: 8px;
  padding: 8px 10px;
}

.empty {
  font-size: 13px;
  color: var(--panel-faintest);
  text-align: center;
  padding: 10px 0;
  margin: 0;
}

.toast {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(29, 29, 31, 0.9);
  color: #fff;
  font-size: 12.5px;
  padding: 8px 14px;
  border-radius: 999px;
  z-index: 10;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
