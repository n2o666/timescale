const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')

// 清理只允许在真实的工作区子目录内，拒绝符号链接 / junction。
function checkedChild(base, name) {
  const target = path.resolve(base, name)
  const relative = path.relative(base, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Unsafe release path')
  let current = target
  while (current !== path.resolve(base)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Linked release path')
    current = path.dirname(current)
  }
  return target
}

function prune(dist, keep) {
  for (const name of fs.readdirSync(dist)) {
    if (keep.includes(name)) continue
    // 兼容清理旧测试名称的发布产物；遇到陌生资料不删除。
    if (/^(?:(?:timescale|桌面助手|小黑助手)-便携版-.*\.exe|(?:timescale|DesktopAgent) Setup .*\.exe(?:\.blockmap)?|latest\.yml|builder-.*\.ya?ml|win-unpacked)$/.test(name)) {
      fs.rmSync(checkedChild(dist, name), { recursive: true, force: true })
    }
  }
}

function run(script, args = [], executable = process.execPath) {
  const result = spawnSync(executable, [script, ...args], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, ELECTRON_BUILDER_BINARIES_MIRROR: process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/' }
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Release step failed (${result.status})`)
}

function main() {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--setup')) throw new Error('Usage: node tools/release.cjs [--setup]')
  const setup = args.includes('--setup')
  const { version } = require('../package.json')
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) throw new Error('Invalid release version')
  run(path.join(__dirname, 'check-public.cjs'))
  run(path.join(__dirname, 'build-icons.cjs'), [], require('electron'))
  const stage = checkedChild(root, 'private/release-staging')
  const dist = checkedChild(root, 'dist')
  fs.rmSync(stage, { recursive: true, force: true })
  fs.mkdirSync(stage, { recursive: true })
  run(path.join(root, 'node_modules/electron-vite/bin/electron-vite.js'), ['build'])
  run(require.resolve('electron-builder/cli.js'), [
    '--win', 'portable', ...(setup ? ['nsis'] : []), '--publish', 'never',
    '--config.directories.output=private/release-staging',
    '--config.electronDist=node_modules/electron/dist'
  ])
  const artifacts = [`timescale-便携版-${version}.exe`, ...(setup ? [`timescale Setup ${version}.exe`] : [])]
  // 全部产物验证成功后才触碰上一版。
  for (const name of artifacts) {
    const file = checkedChild(stage, name)
    if (!fs.statSync(file).isFile() || fs.statSync(file).size < 1024) throw new Error('Missing release artifact')
    const header = Buffer.alloc(2)
    const fd = fs.openSync(file, 'r')
    try { fs.readSync(fd, header, 0, 2, 0) } finally { fs.closeSync(fd) }
    if (header.toString() !== 'MZ') throw new Error('Invalid Windows executable')
  }
  fs.mkdirSync(dist, { recursive: true })
  for (const name of artifacts) fs.copyFileSync(checkedChild(stage, name), checkedChild(dist, name))
  prune(dist, artifacts)
  fs.rmSync(checkedChild(root, 'private/release-staging'), { recursive: true, force: true })
  console.log(`Release ready: ${artifacts.join(', ')}`)
}

module.exports = { checkedChild, prune }
if (require.main === module) {
  try { main() } catch (error) { console.error(error.message); process.exitCode = 1 }
}
