import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '@shared/ipc'
import type { PanelBusMessage, PetApi, PetBusMessage } from '@shared/types'

const api: PetApi = {
  setClickable: (clickable: boolean) => ipcRenderer.send(IPC.PetSetClickable, clickable),
  press: (x?: number, y?: number) => ipcRenderer.send(IPC.PetPress, x, y),
  dragStart: () => ipcRenderer.send(IPC.PetDragStart),
  dragEnd: () => ipcRenderer.send(IPC.PetDragEnd),
  openPanel: (destination) => ipcRenderer.send(IPC.PetOpenPanel, destination),
  closePanel: () => ipcRenderer.send(IPC.PanelClose),
  onBus: (cb: (msg: PetBusMessage) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, msg: PetBusMessage): void => cb(msg)
    ipcRenderer.on(IPC.PetBus, listener)
    return () => ipcRenderer.removeListener(IPC.PetBus, listener)
  },
  onPanelBus: (cb: (msg: PanelBusMessage) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, msg: PanelBusMessage): void => cb(msg)
    ipcRenderer.on(IPC.PanelBus, listener)
    return () => ipcRenderer.removeListener(IPC.PanelBus, listener)
  },
  stats: {
    weekly: () => ipcRenderer.invoke(IPC.StatsGetWeekly)
  },
  pomodoro: {
    start: (workMin, breakMin, goal, onlyIfIdle) => ipcRenderer.invoke(IPC.PomodoroStart, workMin, breakMin, goal, onlyIfIdle),
    pause: () => ipcRenderer.invoke(IPC.PomodoroPause),
    resume: () => ipcRenderer.invoke(IPC.PomodoroResume),
    stop: () => ipcRenderer.invoke(IPC.PomodoroStop),
    get: () => ipcRenderer.invoke(IPC.PomodoroGet),
    showPanel: () => ipcRenderer.invoke(IPC.PomodoroShowPanel),
    showFloat: () => ipcRenderer.invoke(IPC.PomodoroShowFloat),
    hideFloat: () => ipcRenderer.invoke(IPC.PomodoroHideFloat)
  },
  data: {
    export: () => ipcRenderer.invoke(IPC.DataExport),
    import: () => ipcRenderer.invoke(IPC.DataImport)
  },
  getVersion: () => ipcRenderer.invoke(IPC.AppGetVersion),
  hotkeys: {
    status: () => ipcRenderer.invoke(IPC.HotkeysStatus)
  },
  wechat: {
    test: () => ipcRenderer.invoke(IPC.WechatTestSend)
  },
  schedules: {
    parse: (text: string) => ipcRenderer.invoke(IPC.SchedulesParse, text),
    list: () => ipcRenderer.invoke(IPC.SchedulesList),
    upsert: (s) => ipcRenderer.invoke(IPC.SchedulesUpsert, s),
    updateExam: (id, details, timing) => ipcRenderer.invoke(IPC.SchedulesUpdateExam, id, details, timing),
    previewTisExams: () => ipcRenderer.invoke(IPC.SchedulesPreviewTisExams),
    importTisExams: (firstMonday, selected) => ipcRenderer.invoke(IPC.SchedulesImportTisExams, firstMonday, selected),
    remove: (id: string) => ipcRenderer.invoke(IPC.SchedulesDelete, id),
    toggleDone: (id: string, occurrenceKey: string) =>
      ipcRenderer.invoke(IPC.SchedulesToggleDone, { id, occurrenceKey })
  },
  timetables: {
    list: () => ipcRenderer.invoke(IPC.TimetablesList),
    pick: () => ipcRenderer.invoke(IPC.TimetablesPick),
    fromTis: () => ipcRenderer.invoke(IPC.TimetablesTis),
    save: (input) => ipcRenderer.invoke(IPC.TimetablesSave, input),
    setEnabled: (id, enabled) => ipcRenderer.invoke(IPC.TimetablesToggle, id, enabled)
  },
  timeBlocks: {
    list: () => ipcRenderer.invoke(IPC.TimeBlocksList),
    upsert: (block) => ipcRenderer.invoke(IPC.TimeBlocksUpsert, block),
    remove: (id) => ipcRenderer.invoke(IPC.TimeBlocksDelete, id)
  },
  blackboard: {
    status: () => ipcRenderer.invoke(IPC.BlackboardStatus),
    sync: (url) => ipcRenderer.invoke(IPC.BlackboardSync, url),
    disconnect: () => ipcRenderer.invoke(IPC.BlackboardDisconnect),
    setCourse: (id, course) => ipcRenderer.invoke(IPC.BlackboardSetCourse, id, course)
  },
  plans: {
    getToday: () => ipcRenderer.invoke(IPC.PlansGetToday),
    toggle: (task) => ipcRenderer.invoke(IPC.PlansToggle, task),
    refresh: () => ipcRenderer.invoke(IPC.PlansRefresh),
    openSource: (path: string) => ipcRenderer.invoke(IPC.PlansOpenSource, path)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.SettingsGet),
    set: (patch) => ipcRenderer.invoke(IPC.SettingsSet, patch)
  },
  skins: {
    list: () => ipcRenderer.invoke(IPC.SkinsList),
    import: () => ipcRenderer.invoke(IPC.SkinsImport),
    remove: (id: string) => ipcRenderer.invoke(IPC.SkinsRemove, id),
    setActive: (id: string) => ipcRenderer.invoke(IPC.SkinsSetActive, id)
  },
  minimizePanel: () => ipcRenderer.send(IPC.PanelMinimize),
  toggleMaximizePanel: () => ipcRenderer.send(IPC.PanelMaximize)
}

contextBridge.exposeInMainWorld('api', api)
