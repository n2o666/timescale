import { Notification } from 'electron'
import type { PetBusMessage } from '@shared/ipc'
import type { PomodoroState } from '@shared/types'
import { sendPanel, sendPet } from '../bus'
import { openPanel } from '../ipc'
import { showTrayBalloon } from '../tray'

const MAX_MINUTES = 240
const current: PomodoroState = {
  phase: 'idle', endsAt: null, pausedMs: null, cycles: 0, workMinutes: 25, breakMinutes: 5, goal: ''
}
let timer: NodeJS.Timeout | undefined
let onStateChanged: ((state: PomodoroState) => void) | undefined

export function onPomodoroStateChanged(listener: (state: PomodoroState) => void): void {
  onStateChanged = listener
}

function coerceMinutes(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.round(value), 1), MAX_MINUTES)
}

function broadcast(cue?: Extract<PetBusMessage, { type: 'pomodoro' }>['cue']): PomodoroState {
  const state = { ...current }
  const message = { type: 'pomodoro' as const, state, cue }
  sendPet(message)
  sendPanel(message)
  onStateChanged?.(state)
  return state
}

function notify(title: string, body: string): void {
  // Windows 便携版通过现有托盘提醒，避免依赖开始菜单快捷方式。
  if (showTrayBalloon(title, body) || !Notification.isSupported()) return
  const notice = new Notification({ title, body })
  notice.on('click', () => void openPanel())
  notice.show()
}

function armTimer(): void {
  clearTimeout(timer)
  timer = current.endsAt === null
    ? undefined
    : setTimeout(advancePomodoro, Math.max(0, current.endsAt - Date.now()))
}

function resetTimer(): void {
  current.phase = 'idle'
  current.endsAt = null
  current.pausedMs = null
  current.goal = ''
  armTimer()
}

export function advancePomodoro(): void {
  if (current.endsAt === null) return
  const now = Date.now()
  if (now < current.endsAt) {
    armTimer()
    return
  }
  if (current.phase === 'work') {
    current.cycles += 1
    current.phase = 'break'
    current.endsAt = now + current.breakMinutes * 60_000
    armTimer()
    broadcast('workEnded')
    notify('专注结束', `休息 ${current.breakMinutes} 分钟，起来活动一下吧。`)
  } else {
    resetTimer()
    broadcast('breakEnded')
    notify('休息结束', '准备好后，可以开始下一轮专注。')
  }
}

export function startPomodoro(workMin?: unknown, breakMin?: unknown, goal?: unknown, onlyIfIdle = false): PomodoroState {
  getPomodoroState()
  if (onlyIfIdle && current.phase !== 'idle') throw new Error('番茄钟还有一轮正在运行，请先结束当前计时。')
  current.workMinutes = coerceMinutes(workMin, 25)
  current.breakMinutes = coerceMinutes(breakMin, 5)
  current.goal = typeof goal === 'string' ? goal.trim().slice(0, 100) : ''
  current.phase = 'work'
  current.pausedMs = null
  current.endsAt = Date.now() + current.workMinutes * 60_000
  armTimer()
  return broadcast('started')
}

export function pausePomodoro(): PomodoroState {
  if (current.endsAt === null) return { ...current }
  const remaining = current.endsAt - Date.now()
  if (remaining <= 0) {
    advancePomodoro()
    return { ...current }
  }
  current.pausedMs = remaining
  current.endsAt = null
  armTimer()
  return broadcast()
}

export function resumePomodoro(): PomodoroState {
  if (current.pausedMs === null) return { ...current }
  current.endsAt = Date.now() + current.pausedMs
  current.pausedMs = null
  armTimer()
  return broadcast()
}

export function stopPomodoro(): PomodoroState {
  getPomodoroState()
  if (current.phase === 'idle') return { ...current }
  resetTimer()
  return broadcast('stopped')
}

export function getPomodoroState(): PomodoroState {
  if (current.endsAt !== null && current.endsAt <= Date.now()) advancePomodoro()
  return { ...current }
}
