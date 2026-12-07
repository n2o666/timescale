export type PetPose = 'idle' | 'happy' | 'alert' | 'sleep' | 'drag'

// PetBusMessage 的权威定义在 './ipc'（union），这里 re-export 保持旧 import 路径可用
import type { PanelBusMessage, PetBusMessage } from './ipc'
export type { PanelBusMessage, PetBusMessage }

/**
 * 本地皮肤清单 private/resources/skins/<id>/skin.json；打包后位于应用资源目录。
 * 清单驱动：新增姿势/皮肤只改 json 与图片，不改渲染代码。
 * 缺失的姿势渲染层回退到 idle。
 */
export interface SkinManifest {
  id: string
  name: string
  /** 姿势 → 相对皮肤目录的文件名 */
  poses: Partial<Record<PetPose, string>>
  /** 立绘原始渲染高度(px)，实际显示 = baseHeight × settings.pet.scale */
  baseHeight: number
  author?: string
  /** 素材来源，尊重原作务必保留 */
  source?: string
  /** 帧动画（可选）：待机时按 everyMs 周期播一轮 frames 序列（如眨眼） */
  animations?: {
    blink?: { frames: string[]; /** 每帧时长 ms */ intervalMs?: number; /** 播放周期 ms */ everyMs: number }
  }
  /** 每皮肤显示校准（可选）：导入图边缘留白差异用缩放补偿，缺省 1 */
  displayScale?: number
}

export type WorkspaceAdapterId = 'auto' | 'english' | 'npu' | 'project_learning' | 'generic_markdown'

export interface WorkspaceConfig {
  path: string
  adapter: WorkspaceAdapterId
  /** generic_markdown 专用规则；缺省递归扫描全部 .md */
  rules?: {
    /** 相对 path 的文件匹配（如 'plans/*.md'，支持 * 通配）；缺省递归全部 .md */
    filePattern?: string
  }
}

// ---------- 日程（二期） ----------

export type RepeatType = 'none' | 'daily' | 'weekly' | 'weekdays'

export interface ScheduleTag {
  id: string
  name: string
  color: string
}

export interface BlackboardAssignment {
  assignment: string
  course?: string
  courseId?: string
  courseOverride?: string
  itemKey?: string
  uidId?: string
}

export interface ExamTask {
  id: string
  title: string
  done: boolean
}

export interface ExamDetails {
  room: string
  seat: string
  departure: string
  supplies: string
  scope: string
  preparationReminder: string
  departureReminder: boolean
  tasks: ExamTask[]
}

export interface ExamTiming {
  date: string
  start: string
  endTime: string
}

export interface TisExamSource {
  firstMonday: string
  courseCode: string
  kind: string
  time?: string
}

export type TisExamAction = 'add' | 'update' | 'unchanged' | 'ambiguous' | 'deleted'

export interface TisExamEntry {
  courseCode: string
  title: string
  kind: string
  time: string
  endTime: string
  room: string
  action?: TisExamAction
}

export interface TisExamPreview {
  terms: { firstMonday: string; entries: TisExamEntry[] }[]
  skipped: number
}

export interface TisExamImportResult {
  added: number
  updated: number
  unchanged: number
  skipped: number
}

export interface Schedule {
  id: string
  title: string
  blackboard?: BlackboardAssignment
  timetable?: { name: string; room: string; week: number }
  exam?: ExamDetails
  tisExam?: TisExamSource
  /** 属性 id，旧日程未填写时视为 general。 */
  tagId?: string
  /** 本地时间 'YYYY-MM-DDTHH:mm'（首次发生时间） */
  time: string
  /** 仅确定所在周：time 为该周周一 00:00 的归档锚点，不代表发生时间。 */
  timePrecision?: 'week'
  /** 全天日程：只定日期不定钟点（time 的钟点部分为 00:00），不做定时提醒 */
  allDay?: boolean
  /** 时间段结束时刻（可选）；同格式，晚于 time，跨零点时为次日。提醒只按 time 触发 */
  endTime?: string
  /** 提前提醒分钟数 */
  remindOffsets: number[]
  repeat: { type: RepeatType; /** weekly 时 1-7，周一=1 */ byDay?: number }
  /** 已完成的 occurrence 键 'YYYY-MM-DDTHH:mm'（重复日程按次记录完成） */
  doneOccurrences: string[]
  snoozedUntil?: string
  createdAt: number
}

export interface TimetableInfo {
  id: string
  name: string
  firstMonday: string
  enabled: boolean
  count: number
}

export interface TimetablePreview {
  fileName: string
  courseCount: number
  lessonCount: number
  lastWeek: number
}

export interface BlackboardStatus {
  connected: boolean
  syncing: boolean
  lastSyncAt?: number
  imported?: number
  error?: string
}

/** 自由时间计划，独立于会触发提醒的日程；分钟范围为当天 00:00–24:00。 */
export interface TimeBlock {
  id: string
  title: string
  date: string
  startMinute: number
  endMinute: number
  notes: string
  color: string
  createdAt: number
}

export interface TimeBlockPreset {
  id: string
  title: string
  duration: number
  color: string
}

export interface ParsedScheduleDraft {
  ok: boolean
  title: string
  time?: string
  timePrecision?: 'week'
  /** 只有日期没有钟点：全天日程（time 的钟点部分为 00:00），不做定时提醒 */
  allDay?: boolean
  /** 识别出的时间段终点（如「上午十点到十二点」）；本地 'YYYY-MM-DDTHH:mm'，晚于 time */
  endTime?: string
  confidence: 'high' | 'low'
  /** 人性化回显，如 '明天 09-30 09:00' */
  timeText?: string
}

// ---------- 计划（二期） ----------

export interface PlanTask {
  id: string
  workspace: string
  workspacePath: string
  adapter: Exclude<WorkspaceAdapterId, 'auto'>
  title: string
  /** 子标题分组，如 '① 术语（25 min）' */
  section?: string
  duration?: string
  priority?: 'core' | 'optional'
  done: boolean
  sourceFile: string
  line: number
}

export interface PlanSnapshot {
  workspaces: { name: string; path: string; adapter: string; tasks: PlanTask[]; error?: string }[]
  updatedAt: number
}

// ---------- 皮肤（二期） ----------

export interface SkinMeta {
  id: string
  name: string
  /** 可用姿势文件名（相对皮肤目录） */
  poses: string[]
  builtin: boolean
  active: boolean
  /** 缩略图 URL：skin://<id>/<file> */
  thumb: string
}

export type ThemeMode = 'light' | 'dark' | 'auto'

/**
 * settings.json（userData 下）。
 * 约定：只增不改——新字段必须 optional 并在 DEFAULTS 给默认值，加载时浅合并补齐。
 */
export interface AppSettings {
  version: 1
  timeBlockPresets?: TimeBlockPreset[]
  pet: {
    scale: number
    /** 桌宠窗口位置记忆；缺省则放右下角 */
    x?: number
    y?: number
    /** 当前皮肤 ID；缺省使用本机内置测试皮肤（兼容旧设置） */
    skinId?: string
    /** 仅 settings.set 的 patch 语义：true = 清除 x/y 并把桌宠挪回默认右下角。
     *  合并时被消费，永不落盘（undefined 键过不了 JSON 序列化，无法用 x: undefined 表达删除） */
    resetPosition?: boolean
  }
  reminder: {
    morningBriefing: {
      enabled: boolean
      /** HH:mm */
      time: string
    }
    /** 日程默认提前提醒分钟数，二期使用 */
    advanceMinutes: number[]
    /** 冒泡「贪睡」按钮的延后分钟数；缺省 10 */
    snoozeMinutes?: number
    /** 勿扰时段：时段内不弹日程/计划冒泡（晨间播报不受限） */
    dnd?: {
      enabled: boolean
      /** HH:mm */
      from: string
      /** HH:mm */
      to: string
    }
    /** 冒泡被忽略 N 分钟后系统通知兜底；0 = 关闭；缺省 5 */
    notifyFallbackMinutes?: number
    /**
     * 微信推送：提前提醒触发时同步推到手机微信（人到不到电脑前都能收到）。
     * channel off=关闭；wxpusher=关注公众号收推送（免费）；serverchan=Server酱；
     * wecom=企业微信群机器人 webhook（消息在企业微信 App）
     */
    wechat?: {
      channel: 'off' | 'wxpusher' | 'serverchan' | 'wecom'
      /** WxPusher appToken（wxpusher.zjiecode.com 创建应用获得） */
      wxpusherToken?: string
      /** WxPusher 用户 UID（关注后「我的-UID」） */
      wxpusherUid?: string
      /** Server酱 SendKey（sct.ftqq.com 微信扫码获得） */
      serverchanKey?: string
      /** 企业微信群机器人 Webhook 完整 URL */
      wecomWebhook?: string
      /** 周日周报推送（需 channel 非 off）；缺省开启、21:00 */
      weekly?: {
        enabled?: boolean
        /** HH:mm */
        time?: string
      }
    }
  }
  workspaces: WorkspaceConfig[]
  scheduleTags?: ScheduleTag[]
  theme?: ThemeMode
  general?: {
    autostart?: boolean
    /** 全局快捷键，值为 Electron accelerator 串（如 'Alt+Q'、'Control+Shift+J'）；'' = 禁用。
     *  注册被其他程序占用时状态经 hotkeys.status() 返回 false，设置页会标红提示 */
    hotkeys?: {
      /** 显示/隐藏桌宠；缺省 'Alt+Q' */
      togglePet?: string
      /** 显示/隐藏主界面，显示时聚焦录入；缺省 'Alt+N'（兼容旧字段名） */
      quickAdd?: string
    }
  }
}

// ---------- 统计 / 番茄钟（三期） ----------

/** 最近 7 天完成统计（schedules.doneOccurrences 汇总） */
export interface WeeklyStats {
  /** 恒为 7 项，旧→新排序；date 'YYYY-MM-DD'，weekday 0=周日 */
  days: { date: string; weekday: number; schedulesDone: number }[]
  /** 连续打卡天数：今天或昨天有完成即开始向前数 */
  streak: number
}

export interface PomodoroState {
  phase: 'idle' | 'work' | 'break'
  /** 当前阶段结束时间戳（毫秒），暂停或空闲时为 null */
  endsAt: number | null
  pausedMs: number | null
  /** 本次运行中完成的专注轮数 */
  cycles: number
  workMinutes: number
  breakMinutes: number
  goal: string
}

/** 渲染层通过 window.api 访问的桥接接口（实现见 src/preload/index.ts） */
export interface PetApi {
  setClickable(clickable: boolean): void
  /** mousedown 瞬间调用，主进程记录光标与窗口位置；局部坐标仅用于诊断日志。 */
  press(x?: number, y?: number): void
  /** 长按判定通过后调用：用 press() 记录的关系开始跟随 */
  dragStart(): void
  dragEnd(): void
  openPanel(destination?: 'exams'): void
  closePanel(): void
  onBus(cb: (msg: PetBusMessage) => void): () => void
  schedules: {
    parse(text: string): Promise<ParsedScheduleDraft>
    list(): Promise<Schedule[]>
    upsert(s: Schedule): Promise<void>
    updateExam(id: string, details: Partial<ExamDetails>, timing?: ExamTiming): Promise<Schedule>
    previewTisExams(): Promise<TisExamPreview | null>
    importTisExams(firstMonday: string, selected?: number[]): Promise<TisExamImportResult>
    remove(id: string): Promise<void>
    /** 返回该次完成后的 done 状态 */
    toggleDone(id: string, occurrenceKey: string): Promise<boolean>
  }
  timetables: {
    list(): Promise<TimetableInfo[]>
    pick(): Promise<TimetablePreview | null>
    fromTis(): Promise<TimetablePreview | null>
    save(input: { name: string; firstMonday: string; replaceId: string }): Promise<TimetableInfo[]>
    setEnabled(id: string, enabled: boolean): Promise<TimetableInfo[]>
  }
  timeBlocks: {
    list(): Promise<TimeBlock[]>
    upsert(block: TimeBlock): Promise<void>
    remove(id: string): Promise<void>
  }
  blackboard: {
    status(): Promise<BlackboardStatus>
    sync(url?: string): Promise<BlackboardStatus>
    disconnect(): Promise<BlackboardStatus>
    setCourse(id: string, course: string): Promise<void>
  }
  plans: {
    getToday(): Promise<PlanSnapshot>
    toggle(task: PlanTask): Promise<boolean>
    refresh(): Promise<PlanSnapshot>
    openSource(path: string): Promise<void>
  }
  settings: {
    get(): Promise<AppSettings>
    /** 深合并 patch 后保存，全窗口广播 settingsChanged */
    set(patch: Partial<AppSettings>): Promise<AppSettings>
  }
  skins: {
    list(): Promise<SkinMeta[]>
    /** 打开文件选择器导入（自动去背景），返回新皮肤 id */
    import(): Promise<string | null>
    remove(id: string): Promise<void>
    setActive(id: string): Promise<void>
  }
  minimizePanel(): void
  toggleMaximizePanel(): void
  /** 统计（三期） */
  stats: {
    weekly(): Promise<WeeklyStats>
  }
  /** 番茄钟（三期） */
  pomodoro: {
    start(workMin?: number, breakMin?: number, goal?: string, onlyIfIdle?: boolean): Promise<PomodoroState>
    pause(): Promise<PomodoroState>
    resume(): Promise<PomodoroState>
    stop(): Promise<PomodoroState>
    get(): Promise<PomodoroState>
    showPanel(): Promise<void>
    showFloat(): Promise<void>
    hideFloat(): Promise<void>
  }
  /** 数据导出/导入（三期）：export 返回所选目录（取消为 null）；import 返回 true=成功需重启 / false=文件无效 / null=取消 */
  data: {
    export(): Promise<string | null>
    import(): Promise<boolean | null>
  }
  /** 应用版本号（package.json version） */
  getVersion(): Promise<string>
  /** 全局快捷键：按当前设置重注册，返回各键是否注册成功（false = 禁用或被占用） */
  hotkeys: {
    status(): Promise<{ togglePet: boolean; quickAdd: boolean }>
  }
  /** 微信推送：按当前设置发一条测试消息，返回服务端的成功/失败详情 */
  wechat: {
    test(): Promise<{ ok: boolean; error?: string }>
  }
  /** 面板窗事件总线（pomodoro 进度 / 全局热键 quickAdd / settingsChanged） */
  onPanelBus(cb: (msg: import('./ipc').PanelBusMessage) => void): () => void
}
