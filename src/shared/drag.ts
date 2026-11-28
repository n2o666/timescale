/**
 * 拖动位置计算的纯函数：光标位置 + 抓取偏移 + 目标显示器工作区 + 立绘缩放 → 窗口新位置。
 * 钳制边界按「立绘可视区」而非整窗：窗口上方 250px 是透明的冒泡区，
 * 若按整窗钳制，立绘永远到不了屏幕上半部分（用户实测反馈）。
 */
import { PET_H, PET_W } from './constants'

export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

const EDGE = 8
/** 立绘底部距窗口底部的空隙（影子+边距） */
const BOTTOM_GAP = 60
/** 基准立绘高度（scale=1 时） */
export const BASE_SPRITE_H = 190

/** 在主进程内记录按下时的光标与窗口关系，避免混用 DOM/转发事件坐标。 */
export function grabOffset(cursor: { x: number; y: number }, window: { x: number; y: number }): { x: number; y: number } {
  return { x: cursor.x - window.x, y: cursor.y - window.y }
}

export function spriteTopGap(scale: number): number {
  // 窗口顶 → 立绘顶的距离（冒泡区高度）
  return PET_H - BOTTOM_GAP - BASE_SPRITE_H * scale
}

export function dragPosition(
  cursor: { x: number; y: number },
  offset: { x: number; y: number },
  wa: WorkArea,
  scale = 1
): { x: number; y: number } {
  const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)
  return {
    x: clamp(cursor.x - offset.x, wa.x + EDGE, wa.x + wa.width - PET_W - EDGE),
    // 上界允许窗口上探出屏（探出量=冒泡区高度），立绘顶刚好贴住屏幕顶；
    // 下界立绘底不越过工作区底
    y: clamp(
      cursor.y - offset.y,
      wa.y + EDGE - spriteTopGap(scale),
      wa.y + wa.height - EDGE - (PET_H - BOTTOM_GAP)
    )
  }
}
