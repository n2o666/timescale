/**
 * 主进程 → 渲染层的小广播助手：统一取窗口、判销毁。
 * 桌宠庆祝、番茄钟进度等多处共用；scheduler 的提醒冒泡也走这里。
 */
import { IPC, type PanelBusMessage, type PetBusMessage } from '@shared/ipc'
import { getPanelWindow, getPetWindow } from './ipc'

export function sendPet(msg: PetBusMessage): void {
  const win = getPetWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.PetBus, msg)
}

export function sendPanel(msg: PanelBusMessage): void {
  const win = getPanelWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.PanelBus, msg)
}

const CELEBRATIONS = [
  '完成啦，休息一下吧！',
  '又干掉一件，厉害！',
  '做得漂亮，又完成一项！',
  '进度 +1，记得给自己一点奖励！',
  '这就是效率吗，太强了吧！'
]

/** 勾掉日程/计划后随机夸一句（取消完成不庆祝） */
export function celebrate(): void {
  sendPet({ type: 'celebrate', text: CELEBRATIONS[Math.floor(Math.random() * CELEBRATIONS.length)] })
}
