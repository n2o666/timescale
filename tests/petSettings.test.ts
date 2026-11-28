import { describe, expect, it } from 'vitest'
import { PET_H, PET_W } from '../src/shared/constants'
import { defaultPetPosition, mergePetSettings } from '../src/shared/petSettings'

describe('桌宠位置合并（SettingsSet 的 pet 语义）', () => {
  it('普通 patch 保留位置记忆：大小滑块不影响 x/y', () => {
    const cur = { scale: 1, x: 500, y: 260, skinId: 'legacy_skin' }
    expect(mergePetSettings(cur, { scale: 1.5 })).toEqual({ scale: 1.5, x: 500, y: 260, skinId: 'legacy_skin' })
  })
  it('resetPosition 标记清除 x/y、保留缩放与皮肤，标记本身不落盘', () => {
    const cur = { scale: 1.2, x: 500, y: 260, skinId: 'custom' }
    const merged = mergePetSettings(cur, { ...cur, resetPosition: true })
    expect(merged).toEqual({ scale: 1.2, skinId: 'custom' })
    // 设置页 patch 经 JSON 往返后才落盘，序列化结果里也不能再有位置
    expect(JSON.parse(JSON.stringify(merged))).toEqual(merged)
  })
  it('从未记忆位置时 resetPosition 同样成立', () => {
    expect(mergePetSettings({ scale: 1 }, { resetPosition: true })).toEqual({ scale: 1 })
  })
  it('patch 缺失 pet 时原样保留', () => {
    const cur = { scale: 0.8, x: 10, y: 20 }
    expect(mergePetSettings(cur)).toEqual(cur)
    expect(mergePetSettings(cur, undefined)).toEqual(cur)
  })
})

describe('桌宠默认落位（右下角）', () => {
  it('右边留 48px，底边贴工作区底', () => {
    expect(defaultPetPosition({ width: 1920, height: 1040 })).toEqual({ x: 1920 - PET_W - 48, y: 1040 - PET_H })
  })
  it('小屏不出现负坐标（钳制到原点）', () => {
    expect(defaultPetPosition({ width: 300, height: 400 })).toEqual({ x: 0, y: 0 })
  })
})
