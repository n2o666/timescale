/**
 * 桌宠窗口位置的纯函数：默认落位 + SettingsSet 的 pet 合并语义。
 * 位置「删除」无法用 spread 合并表达，且 patch 里的 undefined 键过不了 JSON
 * 序列化（设置页 patch 的 JSON 往返会整个丢掉 x: undefined），所以重置走
 * pet.resetPosition 显式标记：合并时消费掉标记并删除 x/y，标记本身不落盘。
 */
import { PET_H, PET_W } from './constants'
import type { AppSettings } from './types'

type PetSettings = AppSettings['pet']

/** 桌宠默认落位：工作区右下角（右留 48px 边距），窗口底边贴工作区底（任务栏上沿）。
 *  桌宠窗启动与设置页「恢复右下角」共用，避免两处魔法数字漂移。 */
export function defaultPetPosition(wa: { width: number; height: number }): { x: number; y: number } {
  const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max)
  return {
    x: clamp(wa.width - PET_W - 48, 0, Math.max(0, wa.width - PET_W)),
    y: clamp(wa.height - PET_H, 0, Math.max(0, wa.height - PET_H))
  }
}

/** SettingsSet 的 pet 合并：普通 patch 保留位置记忆；带 resetPosition 标记时
 *  删除 x/y（桌宠回默认右下角），并保证标记不写入 settings.json。 */
export function mergePetSettings(cur: PetSettings, patch?: Partial<PetSettings>): PetSettings {
  const { resetPosition: _reset, ...rest } = patch ?? {}
  const merged: PetSettings = { ...cur, ...rest }
  if (_reset) {
    delete merged.x
    delete merged.y
  }
  return merged
}
