import { net, protocol } from 'electron'
import { existsSync } from 'fs'
import { join, normalize, sep } from 'path'
import { pathToFileURL } from 'url'
import { skinRoot, userSkinsRoot } from '../paths'

/**
 * skin://<skinId>/<file> → 用户皮肤目录（userData/skins，优先）→ 内置皮肤目录。
 * 两个根都做路径穿越防护：解析结果必须仍落在对应皮肤目录内，否则 403。
 */
export function registerSkinProtocol(): void {
  protocol.handle('skin', (request) => {
    const url = new URL(request.url)
    const rel = decodeURIComponent(url.pathname)
    const roots = [join(userSkinsRoot(), url.host), join(skinRoot(), url.host)]
    for (const root of roots) {
      const normalized = normalize(root)
      const file = normalize(join(normalized, rel))
      if (!file.startsWith(normalized + sep) && file !== normalized) return new Response('forbidden', { status: 403 })
      if (existsSync(file)) return net.fetch(pathToFileURL(file).toString())
    }
    return new Response('not found', { status: 404 })
  })
}
