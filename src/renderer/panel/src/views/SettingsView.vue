<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw } from 'vue'
import type { AppSettings, ThemeMode, WorkspaceAdapterId } from '@shared/types'

const s = ref<AppSettings | null>(null)
const saved = ref(false)
const newPath = ref('')
const version = ref('')
const dataStatus = ref('')
const dataStatusOk = ref(true)
const autostartPending = ref(false)
const autostartError = ref('')
/** 工作区添加/保存的行内反馈（成功/已存在/失败原因） */
const addStatus = ref('')

const ADAPTERS: { id: WorkspaceAdapterId; label: string }[] = [
  { id: 'auto', label: '自动识别' },
  { id: 'english', label: '英语学习' },
  { id: 'npu', label: '单元计划' },
  { id: 'project_learning', label: '项目学习' },
  { id: 'generic_markdown', label: '通用 Markdown' }
]

const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
  { id: 'auto', label: '跟随系统' }
]

// main 侧 DEFAULTS：snoozeMinutes 缺省 10，notifyFallbackMinutes 缺省 5（0 = 关闭兜底）
const SNOOZE_MINUTES = [5, 10, 15, 30]
const FALLBACK_MINUTES = [0, 5, 10, 15]

onMounted(async () => {
  s.value = await window.api.settings.get()
  version.value = await window.api.getVersion()
  await refreshHotkeyStatus()
})

async function patch(p: Partial<AppSettings>, errorStatus = addStatus): Promise<void> {
  // IPC 结构化克隆拒绝 Vue 响应式 Proxy：patch 里凡是从 s.value 展开来的嵌套对象
  // （workspaces 元素/reminder 子对象等）都是 Proxy，直接传会静默失败（An object could
  // not be cloned）。toRaw + JSON 往返统一转成纯对象；undefined 键被丢弃恰好符合
  // 「删除 pet.x/y 重置位置」的语义。
  const plain = JSON.parse(JSON.stringify(toRaw(p))) as Partial<AppSettings>
  try {
    s.value = await window.api.settings.set(plain)
  } catch (err) {
    errorStatus.value = `保存失败：${String(err)}`
    setTimeout(() => (errorStatus.value = ''), 6000)
    return
  }
  saved.value = true
  setTimeout(() => (saved.value = false), 1200)
}

async function resetPosition(): Promise<void> {
  // patch 的 JSON 往返会丢掉 undefined 键，x: undefined 表达不了删除；
  // 用显式标记让主进程清除 x/y 并把桌宠挪回默认右下角（标记不落盘）
  const cur = await window.api.settings.get()
  await patch({ pet: { ...cur.pet, resetPosition: true } })
}

async function setAdapter(index: number, adapter: WorkspaceAdapterId): Promise<void> {
  if (!s.value) return
  const workspaces = s.value.workspaces.map((w, i) => (i === index ? { ...w, adapter } : w))
  await patch({ workspaces })
}

async function removeWorkspace(index: number): Promise<void> {
  if (!s.value) return
  await patch({ workspaces: s.value.workspaces.filter((_, i) => i !== index) })
}

async function addWorkspace(): Promise<void> {
  try {
    if (!s.value) return
    // Windows「复制文件地址」带引号；统一去掉首尾引号与尾部斜杠
    const path = newPath.value
      .trim()
      .replace(/^"(.+)"$/, '$1')
      .replace(/[/\\]+$/, '')
    if (!path) return
    const exists = s.value.workspaces.some((w) => w.path.toLowerCase() === path.toLowerCase())
    if (exists) {
      newPath.value = ''
      addStatus.value = '该工作区已在列表里'
      setTimeout(() => (addStatus.value = ''), 4000)
      return
    }
    await patch({ workspaces: [...s.value.workspaces, { path, adapter: 'auto' }] })
    if (!addStatus.value.startsWith('保存失败')) {
      newPath.value = ''
      addStatus.value = '已添加 ✓ 计划页稍后自动出现（无需重启）'
      setTimeout(() => (addStatus.value = ''), 5000)
    }
  } catch (err) {
    addStatus.value = `添加失败：${String(err)}`
    setTimeout(() => (addStatus.value = ''), 6000)
  }
}

async function toggleAutostart(): Promise<void> {
  if (!s.value || autostartPending.value) return
  autostartError.value = ''
  autostartPending.value = true
  try {
    await patch({ general: { autostart: !s.value.general?.autostart } }, autostartError)
  } finally { autostartPending.value = false }
}

// ---------- 快捷键自定义：点击录制 → keydown 归一化为 Electron accelerator ----------

type HotkeyName = 'togglePet' | 'quickAdd'

const HOTKEY_DEFS: { key: HotkeyName; label: string }[] = [
  { key: 'togglePet', label: '显示/隐藏桌宠' },
  { key: 'quickAdd', label: '显示/隐藏主界面' }
]

/** 各键注册状态（true=生效；false+非空串=被占用/冲突） */
const hotkeyStatus = ref<Record<HotkeyName, boolean>>({ togglePet: true, quickAdd: true })
const recording = ref<HotkeyName | null>(null)

function currentHotkey(key: HotkeyName): string {
  return s.value?.general?.hotkeys?.[key] ?? (key === 'togglePet' ? 'Alt+Q' : 'Alt+N')
}

/** keydown → Electron accelerator；不合法返回 null（缺修饰键/不认识的键） */
function toAccelerator(e: KeyboardEvent): string | null {
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.metaKey) mods.push('Super')
  if (e.shiftKey) mods.push('Shift')
  const code = e.code
  let key: string | null = null
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code
  else if (/^Arrow(Up|Down|Left|Right)$/.test(code)) key = code.slice(5)
  else if (code === 'Space') key = 'Space'
  else if (code === 'Tab') key = 'Tab'
  else if (code === 'Home') key = 'Home'
  else if (code === 'End') key = 'End'
  else if (code === 'PageUp') key = 'PageUp'
  else if (code === 'PageDown') key = 'PageDown'
  else if (code === 'Insert') key = 'Insert'
  else if (code === 'Backspace') key = 'Backspace'
  else if (code === 'Enter' || code === 'NumpadEnter') key = 'Return'
  if (!key) return null
  const hasNonModifier = e.ctrlKey || e.altKey || e.metaKey || /^F([1-9]|1[0-9]|2[0-4])$/.test(code)
  if (!hasNonModifier) return null // 裸字母/数字会全局吞键，禁止
  return `${mods.join('+')}+${key}`
}

function onRecordingKeydown(e: KeyboardEvent): void {
  if (!recording.value) return
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Escape') {
    stopRecording()
    return
  }
  const acc = toAccelerator(e)
  if (!acc) return // 无效组合（缺修饰键等）：继续等
  void saveHotkey(recording.value, acc)
}

async function saveHotkey(key: HotkeyName, acc: string): Promise<void> {
  recording.value = null
  window.removeEventListener('keydown', onRecordingKeydown, true)
  const cur = await window.api.settings.get()
  await patch({
    general: { ...cur.general, hotkeys: { ...cur.general?.hotkeys, [key]: acc } }
  })
  await refreshHotkeyStatus()
}

async function clearHotkey(key: HotkeyName): Promise<void> {
  const cur = await window.api.settings.get()
  await patch({ general: { ...cur.general, hotkeys: { ...cur.general?.hotkeys, [key]: '' } } })
  await refreshHotkeyStatus()
}

function startRecording(key: HotkeyName): void {
  if (recording.value === key) return
  recording.value = key
  // capture 阶段拦keydown，避免被页面其他快捷逻辑消费
  window.addEventListener('keydown', onRecordingKeydown, true)
}

function stopRecording(): void {
  recording.value = null
  window.removeEventListener('keydown', onRecordingKeydown, true)
}

async function refreshHotkeyStatus(): Promise<void> {
  try {
    hotkeyStatus.value = await window.api.hotkeys.status()
  } catch {
    /* 状态拿不到就不标红 */
  }
}

onBeforeUnmount(() => {
  if (recording.value) stopRecording()
})

// ---------- 微信推送 ----------

type WechatChannel = NonNullable<AppSettings['reminder']['wechat']>['channel']

const wechatTesting = ref(false)
const wechatStatus = ref('')
const wechatStatusOk = ref(true)

const wechat = computed(
  (): NonNullable<AppSettings['reminder']['wechat']> => s.value?.reminder.wechat ?? { channel: 'off' }
)

function setWechatField(field: 'wxpusherToken' | 'wxpusherUid' | 'serverchanKey' | 'wecomWebhook', value: string): void {
  if (!s.value) return
  const next = { ...wechat.value, [field]: value }
  void patch({ reminder: { ...s.value.reminder, wechat: next } })
}

function setWechatChannel(channel: string): void {
  if (!s.value) return
  const next = { ...wechat.value, channel: channel as WechatChannel }
  void patch({ reminder: { ...s.value.reminder, wechat: next } })
}

function toggleWeekly(): void {
  if (!s.value) return
  const weekly = { enabled: !(wechat.value.weekly?.enabled ?? true), time: wechat.value.weekly?.time ?? '21:00' }
  void patch({ reminder: { ...s.value.reminder, wechat: { ...wechat.value, weekly } } })
}

function setWeeklyTime(value: string): void {
  if (!s.value) return
  const weekly = { enabled: wechat.value.weekly?.enabled ?? true, time: value }
  void patch({ reminder: { ...s.value.reminder, wechat: { ...wechat.value, weekly } } })
}

async function testWechat(): Promise<void> {
  wechatTesting.value = true
  wechatStatus.value = ''
  try {
    const r = await window.api.wechat.test()
    wechatStatusOk.value = r.ok
    wechatStatus.value = r.ok ? '测试消息已发送，请在微信里查看 ✓' : `发送失败：${r.error ?? '未知原因'}`
  } catch {
    wechatStatusOk.value = false
    wechatStatus.value = '发送失败：通道调用异常'
  } finally {
    wechatTesting.value = false
    setTimeout(() => (wechatStatus.value = ''), 8000)
  }
}

async function setSnoozeMinutes(minutes: number): Promise<void> {
  if (!s.value) return
  await patch({ reminder: { ...s.value.reminder, snoozeMinutes: minutes } })
}

async function setNotifyFallback(minutes: number): Promise<void> {
  if (!s.value) return
  await patch({ reminder: { ...s.value.reminder, notifyFallbackMinutes: minutes } })
}

async function toggleDnd(): Promise<void> {
  if (!s.value) return
  // 首次开启时给一组安静的默认时段（22:00–08:00）
  const dnd = s.value.reminder.dnd ?? { enabled: false, from: '22:00', to: '08:00' }
  await patch({ reminder: { ...s.value.reminder, dnd: { ...dnd, enabled: !dnd.enabled } } })
}

async function setDndTime(field: 'from' | 'to', value: string): Promise<void> {
  if (!s.value || !s.value.reminder.dnd) return
  const dnd = s.value.reminder.dnd
  const next = field === 'from' ? { ...dnd, from: value } : { ...dnd, to: value }
  await patch({ reminder: { ...s.value.reminder, dnd: next } })
}

async function setFilePattern(index: number, pattern: string): Promise<void> {
  if (!s.value) return
  const trimmed = pattern.trim()
  // 留空即清空 rules，回落「递归扫描全部 .md」
  const workspaces = s.value.workspaces.map((w, i) =>
    i === index ? { ...w, rules: trimmed ? { filePattern: trimmed } : undefined } : w
  )
  await patch({ workspaces })
}

async function exportData(): Promise<void> {
  const dir = await window.api.data.export()
  if (dir !== null) showDataStatus(`已导出到 ${dir}`, true)
}

async function importData(): Promise<void> {
  const result = await window.api.data.import()
  if (result === true) showDataStatus('导入成功，重启 timescale 后生效', true)
  else if (result === false) showDataStatus('所选文件无效', false)
}

function showDataStatus(message: string, ok: boolean): void {
  dataStatus.value = message
  dataStatusOk.value = ok
  setTimeout(() => {
    if (dataStatus.value === message) dataStatus.value = ''
  }, 3000)
}
</script>

<template>
  <div v-if="s" class="wrap">
    <div class="head">
      <h2>设置</h2>
      <span v-if="saved" class="saved">已保存 ✓</span>
    </div>

    <section class="card">
      <h3>通用</h3>
      <div class="row startup-row">
        <div>
          <div id="autostart-label" class="startup-label">开机自启动</div>
          <p class="tip">登录 Windows 后自动运行 timescale。</p>
        </div>
        <span class="tip startup-status">{{ autostartPending ? '保存中…' : s.general?.autostart ? '已开启' : '已关闭' }}</span>
        <button class="switch" :class="{ on: s.general?.autostart }" role="switch" aria-labelledby="autostart-label"
          :aria-checked="s.general?.autostart ?? false" :disabled="autostartPending" @click="toggleAutostart">
          <span class="knob" />
        </button>
      </div>
      <p v-if="autostartError" class="data-status err" role="alert">{{ autostartError }}</p>
    </section>

    <section class="card">
      <h3>桌宠</h3>
      <div class="row">
        <span class="label">大小</span>
        <input
          type="range"
          min="0.6"
          max="2"
          step="0.05"
          :value="s.pet.scale"
          @input="patch({ pet: { ...s.pet, scale: Number(($event.target as HTMLInputElement).value) } })"
        />
        <span class="value">{{ Math.round(s.pet.scale * 100) }}%</span>
      </div>
      <div class="row">
        <span class="label">位置</span>
        <button class="btn" @click="resetPosition">恢复到屏幕右下角</button>
        <span class="tip">也可以直接长按桌宠拖动</span>
      </div>
    </section>

    <section class="card">
      <h3>提醒</h3>
      <div class="row">
        <span class="label">晨间播报</span>
        <button
          class="switch"
          :class="{ on: s.reminder.morningBriefing.enabled }"
          @click="patch({ reminder: { ...s.reminder, morningBriefing: { ...s.reminder.morningBriefing, enabled: !s.reminder.morningBriefing.enabled } } })"
        >
          <span class="knob" />
        </button>
      </div>
      <div class="row">
        <span class="label">时间</span>
        <input
          type="time"
          :value="s.reminder.morningBriefing.time"
          @change="patch({ reminder: { ...s.reminder, morningBriefing: { ...s.reminder.morningBriefing, time: ($event.target as HTMLInputElement).value } } })"
        />
      </div>
      <div class="row">
        <span class="label">贪睡时长</span>
        <select
          class="sel"
          :value="s.reminder.snoozeMinutes ?? 10"
          @change="setSnoozeMinutes(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="m in SNOOZE_MINUTES" :key="m" :value="m">{{ m }} 分钟</option>
        </select>
      </div>
      <div class="row">
        <span class="label">勿扰时段</span>
        <button class="switch" :class="{ on: s.reminder.dnd?.enabled ?? false }" @click="toggleDnd">
          <span class="knob" />
        </button>
        <input
          type="time"
          :value="s.reminder.dnd?.from ?? '22:00'"
          :disabled="!(s.reminder.dnd?.enabled ?? false)"
          @change="setDndTime('from', ($event.target as HTMLInputElement).value)"
        />
        <span class="dnd-sep">至</span>
        <input
          type="time"
          :value="s.reminder.dnd?.to ?? '08:00'"
          :disabled="!(s.reminder.dnd?.enabled ?? false)"
          @change="setDndTime('to', ($event.target as HTMLInputElement).value)"
        />
      </div>
      <p class="tip">时段内不弹日程提醒（晨间播报不受影响）</p>
      <div class="row">
        <span class="label">提醒兜底</span>
        <select
          class="sel"
          :value="s.reminder.notifyFallbackMinutes ?? 5"
          @change="setNotifyFallback(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="m in FALLBACK_MINUTES" :key="m" :value="m">{{ m === 0 ? '关闭' : `${m} 分钟` }}</option>
        </select>
      </div>
      <p class="tip">冒泡提醒被忽略 N 分钟后弹系统通知</p>
      <div class="row">
        <span class="label">微信推送</span>
        <select class="sel" :value="wechat.channel" @change="setWechatChannel(($event.target as HTMLSelectElement).value)">
          <option value="off">关闭</option>
          <option value="wxpusher">WxPusher（公众号推送，推荐）</option>
          <option value="serverchan">Server酱</option>
          <option value="wecom">企业微信群机器人</option>
        </select>
        <button v-if="wechat.channel !== 'off'" class="btn" :disabled="wechatTesting" @click="testWechat">
          {{ wechatTesting ? '发送中…' : '发送测试' }}
        </button>
      </div>
      <div v-if="wechat.channel !== 'off'" class="row">
        <span class="label">周日周报</span>
        <button class="switch" :class="{ on: wechat.weekly?.enabled ?? true }" @click="toggleWeekly">
          <span class="knob" />
        </button>
        <input
          type="time"
          :value="wechat.weekly?.time ?? '21:00'"
          :disabled="!(wechat.weekly?.enabled ?? true)"
          @change="setWeeklyTime(($event.target as HTMLInputElement).value)"
        />
      </div>
      <template v-if="wechat.channel === 'wxpusher'">
        <div class="row">
          <span class="label">AppToken</span>
          <input
            class="ws-input"
            type="text"
            :value="wechat.wxpusherToken ?? ''"
            placeholder="wxpusher.zjiecode.com 创建应用获得"
            @change="setWechatField('wxpusherToken', ($event.target as HTMLInputElement).value.trim())"
          />
        </div>
        <div class="row">
          <span class="label">UID</span>
          <input
            class="ws-input"
            type="text"
            :value="wechat.wxpusherUid ?? ''"
            placeholder="关注 WxPusher 后在「我的」页查看"
            @change="setWechatField('wxpusherUid', ($event.target as HTMLInputElement).value.trim())"
          />
        </div>
      </template>
      <div v-else-if="wechat.channel === 'serverchan'" class="row">
        <span class="label">SendKey</span>
        <input
          class="ws-input"
          type="text"
          :value="wechat.serverchanKey ?? ''"
          placeholder="sct.ftqq.com 微信扫码登录获得"
          @change="setWechatField('serverchanKey', ($event.target as HTMLInputElement).value.trim())"
        />
      </div>
      <div v-else-if="wechat.channel === 'wecom'" class="row">
        <span class="label">Webhook</span>
        <input
          class="ws-input"
          type="text"
          :value="wechat.wecomWebhook ?? ''"
          placeholder="群设置→群机器人→复制的完整 Webhook 地址"
          @change="setWechatField('wecomWebhook', ($event.target as HTMLInputElement).value.trim())"
        />
      </div>
      <p v-if="wechat.channel !== 'off'" class="tip">
        提前提醒、晨间播报、周日周报（上方时间）都会推到手机微信；改完凭据点「发送测试」验证
      </p>
      <p v-if="wechatStatus" class="data-status" :class="{ err: !wechatStatusOk }">{{ wechatStatus }}</p>
    </section>

    <section class="card">
      <h3>外观</h3>
      <div class="row">
        <span class="label">主题</span>
        <div class="segment">
          <button
            v-for="t in THEMES"
            :key="t.id"
            class="seg"
            :class="{ on: (s.theme ?? 'light') === t.id }"
            @click="patch({ theme: t.id })"
          >
            {{ t.label }}
          </button>
        </div>
      </div>
    </section>

    <section class="card">
      <h3>工作区</h3>
      <template v-for="(w, i) in s.workspaces" :key="w.path">
        <div class="ws-row">
          <span class="ws-path" :title="w.path">{{ w.path }}</span>
          <select class="ws-adapter" :value="w.adapter" @change="setAdapter(i, ($event.target as HTMLSelectElement).value as WorkspaceAdapterId)">
            <option v-for="a in ADAPTERS" :key="a.id" :value="a.id">{{ a.label }}</option>
          </select>
          <button class="del" title="删除工作区" @click="removeWorkspace(i)">×</button>
        </div>
        <template v-if="w.adapter === 'generic_markdown'">
          <div class="ws-rule">
            <span class="ws-rule-label">文件匹配</span>
            <input
              class="ws-input"
              type="text"
              :value="w.rules?.filePattern ?? ''"
              placeholder="plans/*.md（留空则递归扫描全部 .md）"
              @change="setFilePattern(i, ($event.target as HTMLInputElement).value)"
            />
          </div>
          <p class="tip">扫描 Markdown 里的 - [ ] 待办，自动按文件名日期显示今天；勾选完成后该行自动从文件删除</p>
        </template>
      </template>
      <div class="ws-row add">
        <input
          v-model="newPath"
          class="ws-input"
          type="text"
          placeholder="粘贴工作区文件夹路径，如 C:\Users\me\Desktop\计划"
          @keydown.enter="addWorkspace"
        />
        <button class="btn" :disabled="!newPath.trim()" @click="addWorkspace">添加</button>
      </div>
      <p v-if="addStatus" class="data-status" :class="{ err: addStatus.startsWith('保存失败') || addStatus.includes('已在列表') }">{{ addStatus }}</p>
      <p class="tip">计划读取各工作区的每日任务清单；添加后立即生效，无需重启。</p>
    </section>

    <section class="card">
      <h3>快捷键</h3>
      <div v-for="hk in HOTKEY_DEFS" :key="hk.key" class="row">
        <span class="label">{{ hk.label }}</span>
        <button
          class="hk-box"
          :class="{ recording: recording === hk.key, disabled: !currentHotkey(hk.key) }"
          @click="startRecording(hk.key)"
        >
          {{ recording === hk.key ? '按下新组合…（Esc 取消）' : currentHotkey(hk.key) || '已禁用' }}
        </button>
        <button v-if="!recording && currentHotkey(hk.key)" class="btn small" @click="clearHotkey(hk.key)">禁用</button>
        <span v-if="recording === hk.key" class="tip-inline">至少含 Ctrl/Alt/Win 或 F1~F12</span>
        <span v-else-if="hotkeyStatus[hk.key] === false && currentHotkey(hk.key)" class="tip-inline err">
          注册失败：可能被其他程序占用
        </span>
        <span v-else-if="hotkeyStatus[hk.key]" class="tip-inline ok">生效中 ✓</span>
      </div>
      <p class="tip">全局快捷键，改完即时生效；与其他软件冲突时此处会标红，换一个组合即可。</p>
    </section>

    <section class="card">
      <h3>数据</h3>
      <div class="row">
        <span class="label">备份</span>
        <button class="btn" @click="exportData">导出数据</button>
        <button class="btn" @click="importData">导入数据</button>
      </div>
      <p v-if="dataStatus" class="data-status" :class="{ err: !dataStatusOk }">{{ dataStatus }}</p>
      <p class="tip">导出/导入日程与设置（JSON）</p>
    </section>

    <section class="card">
      <p class="tip">timescale v{{ version }} · 数据目录 %APPDATA%\desktop-agent · 桌宠皮肤可自行更换</p>
    </section>
  </div>
</template>

<style scoped>
.wrap {
  max-width: 1100px;
  margin: 0 auto;
  padding: 24px var(--page-gutter) 36px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
}

h2 {
  margin: 0;
  font-size: 28px;
  letter-spacing: -.6px;
  line-height: 1.25;
}

.saved {
  font-size: 12px;
  color: #28c840;
}

.card {
  background: var(--panel-card);
  border: 1px solid var(--panel-card-border);
  border-radius: 12px;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

h3 {
  margin: 0;
  font-size: 13.5px;
  color: var(--panel-muted);
  font-weight: 600;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.label {
  width: 72px;
  flex: none;
  font-size: 13.5px;
}

.startup-label { font-size: 14px; font-weight: 600; margin-bottom: 4px; }
.startup-row .startup-status { margin-left: auto; color: var(--panel-muted); white-space: nowrap; }
.startup-row .switch { flex: none; }

.value {
  font-size: 13px;
  color: var(--ui-accent, #007aff);
  width: 44px;
}

.tip {
  margin: 0;
  font-size: 12px;
  color: var(--panel-faint);
}

/* 快捷键录制框 */
.hk-box {
  min-width: 150px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--panel-fg);
  cursor: pointer;
}

.hk-box:hover {
  background: var(--panel-hover);
}

.hk-box.recording {
  border-color: var(--ui-accent, #007aff);
  color: var(--ui-accent, #007aff);
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.08));
}

.hk-box.disabled {
  color: var(--panel-faint);
}

.btn.small {
  padding: 4px 10px;
  font-size: 12px;
}

.tip-inline {
  font-size: 12px;
  color: var(--panel-faint);
}

.tip-inline.ok {
  color: #28c840;
}

.tip-inline.err {
  color: var(--panel-danger-text, #d70015);
}

input[type='range'] {
  flex: 1;
  accent-color: var(--ui-accent, #007aff);
}

input[type='time'] {
  border: 1px solid var(--panel-input-border);
  border-radius: 8px;
  padding: 5px 10px;
  font-family: inherit;
  font-size: 13.5px;
  background: var(--panel-input-bg);
  color: var(--panel-fg);
}

.btn {
  border: none;
  border-radius: 8px;
  padding: 6px 12px;
  font-family: inherit;
  font-size: 13px;
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.12));
  color: var(--ui-accent, #007aff);
  cursor: pointer;
}

.btn:hover:not(:disabled) {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.2));
}

.btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.switch {
  width: 42px;
  height: 24px;
  border-radius: 12px;
  border: none;
  background: var(--panel-switch-off);
  position: relative;
  cursor: pointer;
  transition: background 0.15s ease;
}

.switch.on {
  background: #28c840;
}

.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transition: left 0.15s ease;
}

.switch.on .knob {
  left: 20px;
}

/* 主题三选分段控件 */
.segment {
  display: inline-flex;
  border: 1px solid var(--panel-card-border);
  border-radius: 8px;
  padding: 2px;
  gap: 2px;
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

.seg:hover {
  color: var(--panel-fg);
}

.seg.on {
  background: var(--ui-accent-tint, rgba(0, 122, 255, 0.14));
  color: var(--ui-accent, #007aff);
  font-weight: 600;
}

/* 工作区列表 */
.ws-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.ws-path {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  font-family: Consolas, 'Courier New', monospace;
  color: var(--panel-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  direction: rtl;
  text-align: left;
}

.ws-adapter {
  flex: none;
  height: 28px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 12px;
  color: var(--panel-fg);
  outline: none;
}

.ws-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 12.5px;
  color: var(--panel-fg);
  outline: none;
}

.ws-input:focus {
  border-color: var(--ui-accent, #007aff);
  box-shadow: 0 0 0 3px var(--ui-accent-tint, rgba(0, 122, 255, 0.15));
}

.del {
  flex: none;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--panel-faintest);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}

.del:hover {
  background: rgba(255, 59, 48, 0.12);
  color: #ff3b30;
}

/* 提醒分节的下拉框（贪睡时长 / 提醒兜底） */
.sel {
  height: 28px;
  border: 1px solid var(--panel-input-border);
  border-radius: 7px;
  background: var(--panel-input-bg);
  font-family: inherit;
  font-size: 13px;
  color: var(--panel-fg);
  outline: none;
}

input[type='time']:disabled {
  opacity: 0.45;
}

.dnd-sep {
  flex: none;
  font-size: 12px;
  color: var(--panel-faint);
}

/* generic_markdown 的文件匹配行 */
.ws-rule {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ws-rule-label {
  flex: none;
  font-size: 12.5px;
  color: var(--panel-muted);
}

/* 数据导出/导入的操作反馈（3 秒后消失） */
.data-status {
  margin: 0;
  font-size: 12px;
  color: #28c840;
  word-break: break-all;
}

.data-status.err {
  color: #ff3b30;
}
</style>
