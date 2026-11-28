const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { checkedChild, prune } = require('../tools/release.cjs')

test('清理旧版、Setup 和中间产物，保留最新便携版和未知文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-release-'))
  try {
    const keep = 'timescale-便携版-0.17.0.exe'
    for (const name of [keep, 'timescale-便携版-0.16.0.exe', 'timescale Setup 0.16.0.exe', 'timescale Setup 0.16.0.exe.blockmap', '桌面助手-便携版-0.13.4.exe', '小黑助手-便携版-0.12.0.exe', 'DesktopAgent Setup 0.13.4.exe', 'DesktopAgent Setup 0.13.4.exe.blockmap', 'latest.yml', 'builder-debug.yml', 'notes.txt']) fs.writeFileSync(path.join(dir, name), 'fixture')
    fs.mkdirSync(path.join(dir, 'win-unpacked'))
    fs.writeFileSync(path.join(dir, 'win-unpacked', 'app.exe'), 'fixture')
    prune(dir, [keep])
    assert.deepEqual(fs.readdirSync(dir).sort(), [keep, 'notes.txt'].sort())
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('拒绝工作区外、根目录和 junction 路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-path-'))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-outside-'))
  try {
    assert.throws(() => checkedChild(dir, '..'))
    assert.throws(() => checkedChild(dir, '.'))
    fs.symlinkSync(outside, path.join(dir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    assert.throws(() => checkedChild(dir, 'linked/file'))
    assert.equal(checkedChild(dir, 'dist/app.exe'), path.join(dir, 'dist/app.exe'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
  }
})
