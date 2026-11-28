<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { TimetableInfo, TimetablePreview } from '@shared/types'

const emit = defineEmits<{ 'open-week': [monday: string] }>()
const tables = ref<TimetableInfo[]>([])
const preview = ref<TimetablePreview | null>(null)
const name = ref('')
const firstMonday = ref('')
const replaceId = ref('')
const busy = ref(false)
const openingTis = ref(false)
const error = ref('')
const notice = ref('')
const api = window.api.timetables

async function run(action: () => Promise<void>): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try { await action() }
  catch (e) { error.value = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '课表操作失败，请重试。' }
  finally { busy.value = false }
}

onMounted(() => run(async () => { tables.value = await api.list() }))

function pick(fromTis = false): void {
  void run(async () => {
    preview.value = null
    openingTis.value = fromTis
    const file = await (fromTis ? api.fromTis() : api.pick()).finally(() => { openingTis.value = false })
    if (!file) return
    preview.value = file
    name.value = '学生课表'
    firstMonday.value = ''
    replaceId.value = ''
  })
}

function chooseTarget(): void {
  const target = tables.value.find(table => table.id === replaceId.value)
  if (target) firstMonday.value = target.firstMonday
}

function save(): void {
  void run(async () => {
    const date = new Date(firstMonday.value)
    if (date.getUTCDay() !== 1) throw new Error('请选择第 1 个教学周的周一。')
    tables.value = await api.save({ name: name.value, firstMonday: firstMonday.value, replaceId: replaceId.value })
    notice.value = replaceId.value ? '已覆盖所选课表。' : '课表已导入，课程已在日程中显示。'
    preview.value = null
  })
}

function toggle(table: TimetableInfo): void {
  void run(async () => { tables.value = await api.setEnabled(table.id, !table.enabled) })
}
</script>

<template>
  <section class="timetables" aria-labelledby="timetable-heading">
    <div class="manager-head">
      <div>
        <h2 id="timetable-heading">课表管理</h2>
        <p class="hint">导入学校导出的学生课表，按教学周次显示周一到周五的课程。</p>
      </div>
      <div class="source-actions">
        <button class="control" type="button" :disabled="busy" @click="pick()">选择 XLSX</button>
        <button class="control primary" type="button" :disabled="busy" @click="pick(true)">从南科大 TIS 导入</button>
      </div>
    </div>
    <p v-if="openingTis" class="hint" role="status">请在 TIS 登录后打开课表，选定学期并点击导出 XLSX。下载完成后会自动打开导入预览。</p>
    <ul v-if="tables.length" class="table-list">
      <li v-for="table in tables" :key="table.id" class="table-row">
        <div class="table-detail"><strong>{{ table.name }}</strong><span class="hint">第 1 周 {{ table.firstMonday }} · {{ table.count }} 次课</span></div>
        <button class="control" type="button" :disabled="!table.enabled || busy" @click="emit('open-week', table.firstMonday)">查看首周</button>
        <button class="control toggle" type="button" role="switch" :aria-checked="table.enabled" :aria-label="`在日程中显示 ${table.name}`" :disabled="busy" @click="toggle(table)">{{ table.enabled ? '显示中' : '已隐藏' }}</button>
      </li>
    </ul>
    <p v-else class="hint">还没有导入的课表。</p>
    <form v-if="preview" class="import-form" @submit.prevent="save">
      <p class="preview"><strong>{{ preview.fileName }}</strong><span class="hint">{{ preview.courseCount }} 门课 · {{ preview.lessonCount }} 次上课 · 最晚第 {{ preview.lastWeek }} 周</span></p>
      <div class="fields">
        <label>导入方式
          <select v-model="replaceId" :disabled="busy" @change="chooseTarget">
            <option value="">新建课表</option>
            <option v-for="table in tables" :key="table.id" :value="table.id">覆盖 {{ table.name }}（{{ table.firstMonday }}）</option>
          </select>
        </label>
        <label v-if="!replaceId">课表名称<input v-model="name" required maxlength="60" :disabled="busy" /></label>
        <label>第 1 周的周一<input v-model="firstMonday" type="date" required :disabled="busy" /></label>
      </div>
      <p v-if="replaceId" class="hint">确认后替换所选课表的全部课程，沿用它的显示状态。</p>
      <div class="form-actions">
        <button class="control" type="button" :disabled="busy" @click="preview = null; error = ''">取消</button>
        <button class="control primary" type="submit" :disabled="busy">{{ replaceId ? '确认覆盖' : '创建课表' }}</button>
      </div>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  </section>
</template>

<style scoped>
.timetables { border: 1px solid var(--panel-card-border); border-radius: 14px; background: var(--panel-card); padding: 16px; display: grid; gap: 12px; min-width: 0; }
.manager-head, .table-row, .fields, .form-actions, .source-actions { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }
.manager-head { justify-content: space-between; }
h2 { margin: 0 0 4px; font-size: 15px; }
p { margin: 0; }
.hint { color: var(--panel-muted); font-size: 12px; line-height: 1.5; }
.table-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; }
.table-row { padding: 8px 10px; background: var(--panel-input-bg); border-radius: 9px; border: 1px solid var(--panel-divider); }
.table-detail { flex: 1 1 170px; min-width: 0; overflow-wrap: anywhere; }
.table-detail strong, .table-detail span, .preview strong, .preview span { display: block; }
.table-detail strong, .preview strong { font-size: 13px; }
.control, input, select { border: 1px solid var(--panel-input-border); border-radius: 8px; background: var(--panel-input-bg); color: var(--panel-fg); font: inherit; font-size: 12px; padding: 7px 10px; min-width: 0; }
.control { cursor: pointer; }
.control:hover:not(:disabled) { background: var(--panel-hover); }
.primary, .primary:hover:not(:disabled) { background: var(--ui-primary, #476c92); color: var(--ui-on-accent, white); }
.toggle[aria-checked="true"] { color: var(--panel-accent); border-color: var(--panel-accent); background: var(--panel-accent-soft); }
.import-form { border-top: 1px solid var(--panel-divider); padding-top: 12px; display: grid; gap: 10px; }
.preview { overflow-wrap: anywhere; }
.fields { align-items: end; }
.fields label { flex: 1 1 140px; min-width: 0; display: grid; gap: 5px; color: var(--panel-muted); font-size: 12px; }
.form-actions { justify-content: flex-end; }
:is(input, select, button):focus-visible { outline: 2px solid var(--panel-accent); outline-offset: 2px; }
.error, .notice { font-size: 12px; color: var(--panel-accent); }
.error { color: var(--panel-danger-text); }
</style>
