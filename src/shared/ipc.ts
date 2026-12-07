import type { PomodoroState } from './types'

/**
 * IPC 通道名统一集中在此。
 * 新增通道：在这里加常量 + 在 src/main/ipc.ts 注册 handler + 在 src/preload/index.ts 暴露。
 */
export const IPC = {
  // pet 渲染层 → 主进程
  PetSetClickable: 'pet:set-clickable',
  PetPress: 'pet:press',
  PetDragStart: 'pet:drag-start',
  PetDragEnd: 'pet:drag-end',
  PetOpenPanel: 'pet:open-panel',
  // panel 渲染层 → 主进程
  PanelClose: 'panel:close',
  // 主进程 → pet 渲染层（统一事件总线）
  PetBus: 'bus:pet',
  // 日程（invoke）
  SchedulesParse: 'schedules:parse',
  SchedulesList: 'schedules:list',
  SchedulesUpsert: 'schedules:upsert',
  SchedulesUpdateExam: 'schedules:update-exam',
  SchedulesPreviewTisExams: 'schedules:preview-tis-exams',
  SchedulesImportTisExams: 'schedules:import-tis-exams',
  SchedulesDelete: 'schedules:delete',
  SchedulesToggleDone: 'schedules:toggle-done',
  TimeBlocksList: 'time-blocks:list',
  TimetablesList: 'timetables:list',
  TimetablesPick: 'timetables:pick',
  TimetablesTis: 'timetables:tis',
  TimetablesSave: 'timetables:save',
  TimetablesToggle: 'timetables:toggle',
  TimeBlocksUpsert: 'time-blocks:upsert',
  TimeBlocksDelete: 'time-blocks:delete',
  BlackboardStatus: 'blackboard:status',
  BlackboardSync: 'blackboard:sync',
  BlackboardDisconnect: 'blackboard:disconnect',
  BlackboardSetCourse: 'blackboard:set-course',
  // 计划（invoke）
  PlansGetToday: 'plans:get-today',
  PlansToggle: 'plans:toggle',
  PlansRefresh: 'plans:refresh',
  PlansOpenSource: 'plans:open-source',
  // 设置（invoke）
  SettingsGet: 'settings:get',
  SettingsSet: 'settings:set',
  // 皮肤（invoke）
  SkinsList: 'skins:list',
  SkinsImport: 'skins:import',
  SkinsRemove: 'skins:remove',
  SkinsSetActive: 'skins:set-active',
  // 面板窗按钮
  PanelMinimize: 'panel:minimize',
  PanelMaximize: 'panel:maximize',
  // 主进程 → panel 渲染层（面板事件总线）
  PanelBus: 'bus:panel',
  // 统计（invoke）
  StatsGetWeekly: 'stats:get-weekly',
  // 番茄钟（invoke）
  PomodoroStart: 'pomodoro:start',
  PomodoroPause: 'pomodoro:pause',
  PomodoroResume: 'pomodoro:resume',
  PomodoroStop: 'pomodoro:stop',
  PomodoroGet: 'pomodoro:get',
  PomodoroShowPanel: 'pomodoro:show-panel',
  PomodoroShowFloat: 'pomodoro:show-float',
  PomodoroHideFloat: 'pomodoro:hide-float',
  // 数据导出/导入（invoke）
  DataExport: 'data:export',
  DataImport: 'data:import',
  // 应用信息（invoke）
  AppGetVersion: 'app:get-version',
  // 全局快捷键状态（invoke）：按当前设置重注册并返回各键是否注册成功
  HotkeysStatus: 'hotkeys:status',
  // 微信推送测试（invoke）：按当前设置发一条测试消息
  WechatTestSend: 'wechat:test-send'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

type PomodoroMessage = {
  type: 'pomodoro'
  state: PomodoroState
  cue?: 'started' | 'workEnded' | 'breakEnded' | 'stopped'
}

/** PetBus 消息 union（→ 桌宠窗）；新增事件在这里扩展 type */
export type PetBusMessage =
  | { type: 'bubble'; text: string; duration?: number }
  | { type: 'reminder'; title: string; timeText: string; scheduleId: string; occurrenceKey: string }
  | { type: 'examReminder'; lines: string[] }
  | { type: 'morningBriefing'; scheduleCount: number; planCount: number; lines: string[] }
  | { type: 'plansUpdated'; text: string }
  | { type: 'settingsChanged' }
  /** 勾掉日程/计划后桌宠庆祝（main 广播，text 为随机夸奖语） */
  | { type: 'celebrate'; text: string }
  /** 番茄钟阶段变化（pet 与 panel 都收） */
  | PomodoroMessage

/** PanelBus 消息 union（→ 面板窗） */
export type PanelBusMessage =
  | { type: 'schedulesChanged' }
  | { type: 'showExams' }
  | { type: 'pomodoroBackground' }
  | { type: 'pomodoroShowPanel' }
  | { type: 'timeBlocksChanged' }
  | { type: 'blackboardChanged' }
  | PomodoroMessage
  /** 主界面快捷键显示面板后聚焦录入框；隐藏时不发送 */
  | { type: 'quickAdd' }
  | { type: 'settingsChanged' }
