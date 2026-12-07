import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendPanel } from '../src/main/bus'
import { showTrayBalloon } from '../src/main/tray'

vi.mock('electron', () => ({ Notification: { isSupported: () => false } }))
vi.mock('../src/main/bus', () => ({ sendPanel: vi.fn(), sendPet: vi.fn() }))
vi.mock('../src/main/ipc', () => ({ openPanel: vi.fn() }))
vi.mock('../src/main/tray', () => ({ showTrayBalloon: vi.fn(() => true) }))

let pomodoro: typeof import('../src/main/pomodoro')

beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(0)
  pomodoro = await import('../src/main/pomodoro')
})

afterEach(() => vi.useRealTimers())

describe('番茄钟', () => {
  it('开始复习时保留正在运行的计时', () => {
    pomodoro.startPomodoro(25, 5, '当前任务')
    expect(() => pomodoro.startPomodoro(25, 5, '复习', true)).toThrow()
    expect(pomodoro.getPomodoroState().goal).toBe('当前任务')
  })

  it('暂停冻结剩余时间，继续后只计剩下的时间', () => {
    pomodoro.startPomodoro(1, 3, '  写完初稿  ')
    vi.advanceTimersByTime(21_500)
    expect(pomodoro.pausePomodoro()).toMatchObject({
      phase: 'work', endsAt: null, pausedMs: 38_500, goal: '写完初稿'
    })
    vi.advanceTimersByTime(120_000)
    expect(pomodoro.getPomodoroState().cycles).toBe(0)
    expect(showTrayBalloon).not.toHaveBeenCalled()
    expect(pomodoro.resumePomodoro().endsAt).toBe(180_000)
    vi.advanceTimersByTime(38_500)
    expect(pomodoro.getPomodoroState()).toMatchObject({ phase: 'break', cycles: 1, endsAt: 360_000 })
    expect(showTrayBalloon).toHaveBeenCalledWith('专注结束', expect.stringContaining('3 分钟'))
  })

  it('休息结束只提示一次，跳过休息或重新开始均保留已完成轮数', () => {
    pomodoro.startPomodoro(1, 1)
    vi.advanceTimersByTime(120_000)
    pomodoro.advancePomodoro()
    expect(sendPanel).toHaveBeenLastCalledWith(expect.objectContaining({ cue: 'breakEnded' }))
    expect(showTrayBalloon).toHaveBeenCalledTimes(2)

    expect(pomodoro.startPomodoro(1, 1).cycles).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(pomodoro.stopPomodoro()).toMatchObject({ phase: 'idle', cycles: 2 })
    vi.advanceTimersByTime(60_000)
    expect(showTrayBalloon).toHaveBeenCalledTimes(3)
  })

  it('主进程恢复时核对实际截止时间，已结束的休息回到空闲', () => {
    pomodoro.startPomodoro(1, 1)
    vi.advanceTimersByTime(60_000)
    vi.setSystemTime(200_000)
    pomodoro.advancePomodoro()
    expect(pomodoro.getPomodoroState()).toMatchObject({ phase: 'idle', cycles: 1, endsAt: null, goal: '' })
    vi.advanceTimersByTime(60_000)
    expect(showTrayBalloon).toHaveBeenCalledTimes(2)
  })

  it('结束暂停的专注时取消计时，且不增加完成轮数', () => {
    pomodoro.startPomodoro(1, 1)
    pomodoro.pausePomodoro()
    expect(pomodoro.stopPomodoro()).toMatchObject({ phase: 'idle', pausedMs: null, cycles: 0 })
    vi.advanceTimersByTime(120_000)
    expect(pomodoro.resumePomodoro().endsAt).toBeNull()
    expect(showTrayBalloon).not.toHaveBeenCalled()
  })
})
