import { describe, expect, it } from 'vitest'
import { dragPosition, grabOffset, spriteTopGap, type WorkArea } from '../src/shared/drag'

const wa: WorkArea = { x: 0, y: 0, width: 1920, height: 1032 }

describe('dragPosition', () => {
  it.each([1, 1.5, 2])('缩放 %s：长按光标不动时窗口原位保持，移动时按相同位移跟随', (dpi) => {
    const origin = { x: 400, y: 200 }
    const cursor = { x: 400 + 180 * dpi, y: 200 + 350 * dpi }
    const offset = grabOffset(cursor, origin)
    expect(dragPosition(cursor, offset, wa)).toEqual(origin)
    expect(dragPosition({ x: cursor.x + 60, y: cursor.y - 40 }, offset, wa)).toEqual({ x: 460, y: 160 })
  })

  it('屏幕中部拖动：抓取点严格贴合光标（偏移修复验证）', () => {
    const before = dragPosition({ x: 500, y: 500 }, { x: 100, y: 80 }, wa)
    const after = dragPosition({ x: 700, y: 420 }, { x: 100, y: 80 }, wa)
    expect(after.x - before.x).toBe(200)
    expect(after.y - before.y).toBe(-80)
  })

  it('向右下角猛拖：立绘底不越过工作区底', () => {
    const p = dragPosition({ x: 5000, y: 5000 }, { x: 0, y: 0 }, wa)
    expect(p.x).toBe(1920 - 360 - 8)
    expect(p.y).toBe(1032 - 8 - (500 - 60))
  })

  it('向左上角猛拖：立绘顶可贴住屏幕顶（窗口允许上探出屏）', () => {
    const p = dragPosition({ x: -500, y: -500 }, { x: 359, y: 499 }, wa)
    expect(p.x).toBe(8)
    expect(p.y).toBe(8 - spriteTopGap(1))
    // 立绘顶恰好落在屏幕顶 +8
    expect(p.y + spriteTopGap(1)).toBe(8)
  })

  it('抓取点在立绘底部时也能把立绘送到上半屏', () => {
    // 按住立绘下沿 (offset.y=460) 把光标移到屏幕顶部：立绘顶=光标-186，应远小于旧整窗钳制的 282
    const p = dragPosition({ x: 500, y: 60 }, { x: 180, y: 460 }, wa)
    expect(p.y).toBeLessThan(60)
    expect(p.y + spriteTopGap(1)).toBeGreaterThanOrEqual(8)
  })

  it('负坐标工作区（副屏在左侧）同样成立', () => {
    const left: WorkArea = { x: -1920, y: 0, width: 1920, height: 1032 }
    const p = dragPosition({ x: -3000, y: 300 }, { x: 100, y: 100 }, left)
    expect(p.x).toBe(-1920 + 8)
    expect(p.y).toBe(200)
  })

  it('放大到 200% 时立绘底仍保持在工作区底部以内', () => {
    const p = dragPosition({ x: 5000, y: 5000 }, { x: 0, y: 0 }, wa, 2)
    expect(p.y + 500 - 60).toBe(1032 - 8)
  })
})
