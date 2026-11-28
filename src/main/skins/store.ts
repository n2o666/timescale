/**
 * 皮肤存储与导入管线：
 * - 内置皮肤 skinRoot()（只读）+ 用户皮肤 userSkinsRoot()（userData/skins，可写）
 * - import()：两段式。第一段选文件 → userData/skins/_staging 暂存原图并后台 rembg（返回 '_staging'）；
 *   面板预览确认后把成品 PNG dataURL 存 localStorage(_pendingSkinData) 再调一次 → 直接入库生效
 * - 去背景任何失败（python 缺失 / 超时 60s / 全透明）都回退原图，保证导入永远有产物
 */
import { execFile } from 'child_process'
import { dialog } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, type Dirent } from 'fs'
import { basename, join, normalize, sep } from 'path'
import { promisify } from 'util'
import { IPC, type PetBusMessage } from '@shared/ipc'
import type { SkinManifest, SkinMeta } from '@shared/types'
import { getPanelWindow, getPetWindow } from '../ipc'
import { skinRoot, userSkinsRoot } from '../paths'
import { loadSettings, saveSettings } from '../store/settings'

const BUILTIN_ID = 'timescale'
/** 导入暂存目录 id（无 skin.json，不会被 listSkins 扫到，但 skin:// 可直接读图）；SkinsView 侧硬编码同名字面量 */
export const STAGING_ID = '_staging'
/** 面板渲染层确认导入时暂存成品 PNG 的 localStorage 键（SkinsView 侧硬编码同名字面量） */
const PENDING_KEY = '_pendingSkinData'

/** 内联给 python -c 的去背景脚本：读 argv[1] → u2net 去背景 → 按 alpha 裁边 → 存 argv[2]。
 * 产物全透明视为去背景失败，回退原图；任何异常也回退原图（exit 0，调用方无需区分）。 */
const PYCODE = `
import sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
img = Image.open(src).convert("RGBA")
try:
    from rembg import new_session, remove
    cut = remove(img, session=new_session("u2net"))
    alpha = cut.getchannel("A")
    if alpha.getextrema()[1] == 0:
        raise ValueError("fully transparent after removal")
    bbox = alpha.getbbox()
    if bbox:
        cut = cut.crop(bbox)
except Exception:
    cut = img
cut.save(dst)
`

function readManifest(dir: string): SkinManifest | null {
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'skin.json'), 'utf-8')) as SkinManifest
    if (!raw || typeof raw.name !== 'string' || !raw.poses || typeof raw.poses !== 'object') return null
    return raw
  } catch {
    return null
  }
}

function scanDir(root: string, builtin: boolean): SkinMeta[] {
  const out: SkinMeta[] = []
  let entries: Dirent[]
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  const activeId = loadSettings().pet.skinId ?? BUILTIN_ID
  for (const ent of entries) {
    if (!ent.isDirectory()) continue
    const manifest = readManifest(join(root, ent.name))
    if (!manifest) continue
    const poses = Object.values(manifest.poses).filter((f): f is string => typeof f === 'string')
    out.push({
      id: ent.name,
      name: manifest.name,
      poses,
      builtin,
      active: ent.name === activeId,
      thumb: `skin://${ent.name}/${poses[0] ?? 'idle.png'}`
    })
  }
  return out
}

export function listSkins(): SkinMeta[] {
  return [...scanDir(skinRoot(), true), ...scanDir(userSkinsRoot(), false)]
}

/** 依次尝试 python 可执行名跑去背景；全部失败抛错（由调用方回退原图） */
async function removeBackground(src: string, dst: string): Promise<void> {
  const run = promisify(execFile)
  let lastErr: unknown = new Error('python not available')
  for (const exe of ['python']) {
    try {
      await run(exe, ['-c', PYCODE, src, dst], { timeout: 60_000, windowsHide: true })
      return
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}

function broadcastSettingsChanged(): void {
  const win = getPetWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC.PetBus, { type: 'settingsChanged' } satisfies PetBusMessage)
}

function stagingDir(): string {
  return join(userSkinsRoot(), STAGING_ID)
}

/** 从面板窗口 localStorage 取走渲染层确认导入时暂存的成品皮肤数据（用后即清）。
 *  主进程无法直接读 localStorage，借 panel webContents.executeJavaScript 读取。 */
async function takePendingSkin(): Promise<{ data: string; name?: string; baseHeight?: number } | null> {
  const win = getPanelWindow()
  if (!win || win.isDestroyed()) return null
  const key = JSON.stringify(PENDING_KEY)
  try {
    const raw = await win.webContents.executeJavaScript(`localStorage.getItem(${key})`)
    if (typeof raw !== 'string' || raw.length < 32) return null
    void win.webContents
      .executeJavaScript(`localStorage.removeItem(${key})`)
      .catch(() => {})
    const parsed = JSON.parse(raw) as { data?: unknown; name?: unknown; baseHeight?: unknown }
    if (typeof parsed.data !== 'string' || !parsed.data.startsWith('data:image/png;base64,')) return null
    return {
      data: parsed.data,
      name: typeof parsed.name === 'string' ? parsed.name : undefined,
      baseHeight: typeof parsed.baseHeight === 'number' ? parsed.baseHeight : undefined
    }
  } catch {
    return null
  }
}

/** 暂存图片的原始文件名（去扩展名），随 status.json 传给渲染层、随 pending 回传入库 */
let stagedName = '导入皮肤'

/** 第一次 import()：选文件 → 暂存 source.png → 后台 rembg → 立即返回暂存 id '_staging'。
 *  渲染层弹预览弹窗轮询 skin://_staging/status.json 等去背景完成。 */
async function stageSkinPick(): Promise<string | null> {
  rmSync(stagingDir(), { recursive: true, force: true }) // 清掉上次残留
  const picked = await dialog.showOpenDialog({
    title: '导入皮肤图片',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile']
  })
  if (picked.canceled || picked.filePaths.length === 0) return null
  const src = picked.filePaths[0]!

  mkdirSync(stagingDir(), { recursive: true })
  copyFileSync(src, join(stagingDir(), 'source.png'))
  stagedName = basename(src).replace(/\.[^.]+$/, '') || '导入皮肤'
  void runStagingCut(src)
  return STAGING_ID
}

/** 后台去背景：产物 cut.png；结束标记 status.json（渲染层见到即认为流程终结，ok=false 表示已回退原图） */
async function runStagingCut(src: string): Promise<void> {
  const dir = stagingDir()
  let ok = false
  try {
    await removeBackground(src, join(dir, 'cut.png'))
    ok = existsSync(join(dir, 'cut.png'))
  } catch {
    /* 超时/python 缺失等 */
  }
  if (!ok) {
    try {
      copyFileSync(src, join(dir, 'cut.png'))
    } catch {
      /* 连原图兜底都失败：status.json 照写，渲染层提示失败 */
    }
  }
  try {
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ ok, name: stagedName }), 'utf-8')
  } catch {
    /* 渲染层会一直轮询直到弹窗关闭，可接受 */
  }
}

/** 第二次 import()（localStorage 有 pending）：把渲染层处理好的成品 PNG 直接入库 */
async function commitPendingSkin(p: { data: string; name?: string; baseHeight?: number }): Promise<string> {
  const buf = Buffer.from(p.data.slice(p.data.indexOf(',') + 1), 'base64')
  if (buf.length === 0) throw new Error('导入失败：皮肤数据为空')
  const id = `user_${Date.now()}`
  const dir = join(userSkinsRoot(), id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'skin.png'), buf)

  const manifest: SkinManifest = {
    id,
    name: p.name?.trim() || '导入皮肤',
    // 单图皮肤：所有姿势共用 skin.png，渲染层姿势缺失本就回退 idle
    poses: { idle: 'skin.png', happy: 'skin.png', alert: 'skin.png', sleep: 'skin.png', drag: 'skin.png' },
    baseHeight: Math.min(720, Math.max(60, Math.round(p.baseHeight ?? 190))),
    source: '用户导入图片'
  }
  writeFileSync(join(dir, 'skin.json'), JSON.stringify(manifest, null, 2), 'utf-8')

  const s = loadSettings()
  saveSettings({ ...s, pet: { ...s.pet, skinId: id } })
  broadcastSettingsChanged()
  rmSync(stagingDir(), { recursive: true, force: true })
  return id
}

/**
 * 两段式导入（PetApi.skins.import 签名固定，用「是否暂存数据」区分阶段）：
 * 1. 无 pending → 选文件并后台去背景，返回暂存 id '_staging'（取消返回 null）
 * 2. 渲染层确认后把成品 dataURL 存 localStorage 再调一次 → 直接入库生效
 */
export async function importSkin(): Promise<string | null> {
  const pending = await takePendingSkin()
  if (pending) return commitPendingSkin(pending)
  return stageSkinPick()
}

/** 仅允许删除用户皮肤目录下的皮肤；删除启用中的皮肤时切回默认皮肤 */
export function removeSkin(id: string): void {
  const root = normalize(userSkinsRoot())
  const dir = normalize(join(root, id))
  if (id === BUILTIN_ID || !dir.startsWith(root + sep)) throw new Error('内置皮肤不可删除')
  if (!existsSync(dir)) throw new Error('皮肤不存在')
  rmSync(dir, { recursive: true, force: true })

  const s = loadSettings()
  if ((s.pet.skinId ?? BUILTIN_ID) === id) {
    saveSettings({ ...s, pet: { ...s.pet, skinId: BUILTIN_ID } })
    broadcastSettingsChanged()
  }
}

export function setActiveSkin(id: string): void {
  const s = loadSettings()
  saveSettings({ ...s, pet: { ...s.pet, skinId: id } })
  broadcastSettingsChanged()
}
