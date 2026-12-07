import { ipcMain, powerMonitor } from 'electron'
import { IPC } from '@shared/ipc'
import { advancePomodoro, getPomodoroState, pausePomodoro, resumePomodoro, startPomodoro, stopPomodoro } from './index'
import { registerPomodoroFloat } from './floatWindow'

export function registerPomodoroIpc(): void {
  ipcMain.handle(IPC.PomodoroStart, (_e, workMin?: unknown, breakMin?: unknown, goal?: unknown, onlyIfIdle?: unknown) =>
    startPomodoro(workMin, breakMin, goal, onlyIfIdle === true)
  )
  ipcMain.handle(IPC.PomodoroPause, () => pausePomodoro())
  ipcMain.handle(IPC.PomodoroResume, () => resumePomodoro())
  ipcMain.handle(IPC.PomodoroStop, () => stopPomodoro())
  ipcMain.handle(IPC.PomodoroGet, () => getPomodoroState())
  registerPomodoroFloat()
  powerMonitor.on('suspend', () => {
    // 休眠不计入专注时间，休息仍按原定时间结束。
    if (getPomodoroState().phase === 'work') pausePomodoro()
  })
  powerMonitor.on('resume', advancePomodoro)
}
