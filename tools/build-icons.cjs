// 图标与默认皮肤共用原创矢量原图，不依赖测试皮肤加工管线。
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const profile = path.join(root, 'private/cache/icon-renderer')
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(root, 'resources/branding/icon.svg'))
  const win = new BrowserWindow({
    width: 512, height: 512, useContentSize: true, show: false, transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { sandbox: true, offscreen: true, backgroundThrottling: false }
  })
  const source = `data:image/svg+xml;base64,${svg.toString('base64')}`
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<style>html,body{margin:0;width:512px;height:512px;overflow:hidden;background:transparent}img{display:block;width:512px;height:512px}</style><img src="${source}">`)}`)
  await win.webContents.executeJavaScript('document.querySelector("img").decode()')
  const image = (await win.webContents.capturePage()).resize({ width: 512, height: 512, quality: 'best' })
  assert.equal(image.isEmpty(), false)
  assert.equal(image.toBitmap()[3], 0, 'Outside rounded icon must be transparent')
  const centerAlpha = image.toBitmap()[(256 * 512 + 256) * 4 + 3]
  assert.equal(centerAlpha, 255, 'Calendar card must be opaque')

  const previewDir = path.join(root, 'private/branding')
  const resourceDir = path.join(root, 'private/resources')
  const buildDir = path.join(root, 'private/build')
  for (const dir of [previewDir, resourceDir, buildDir]) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(previewDir, 'icon-512.png'), image.toPNG())
  fs.writeFileSync(path.join(resourceDir, 'icon.png'), image.resize({ width: 64, height: 64, quality: 'best' }).toPNG())

  const skinDir = path.join(resourceDir, 'skins/timescale')
  fs.mkdirSync(skinDir, { recursive: true })
  fs.copyFileSync(path.join(root, 'resources/skins/timescale/skin.json'), path.join(skinDir, 'skin.json'))
  fs.writeFileSync(path.join(skinDir, 'idle.png'), image.toPNG())
  assert.deepEqual(fs.readFileSync(path.join(skinDir, 'idle.png')), fs.readFileSync(path.join(previewDir, 'icon-512.png')))

  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const frames = sizes.map(size => image.resize({ width: size, height: size, quality: 'best' }).toPNG())
  const header = Buffer.alloc(6 + 16 * sizes.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  sizes.forEach((size, index) => {
    const entry = 6 + index * 16
    header[entry] = header[entry + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(frames[index].length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    assert.equal(frames[index].readUInt32BE(0), 0x89504e47, 'ICO frame must be PNG')
    const decoded = nativeImage.createFromBuffer(frames[index])
    assert.deepEqual(decoded.getSize(), { width: size, height: size })
    // 缩小滤波可能产生 1–2/255 的透明边缘误差。
    assert(decoded.toBitmap()[3] <= 2, 'ICO corners must remain visually transparent')
    offset += frames[index].length
  })
  const ico = Buffer.concat([header, ...frames])
  assert.equal(ico.length, offset)
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico)
  win.destroy()
  console.log('Icons and timescale default skin ready: SVG source, transparent 512/64px PNG, ICO with 16–256px frames.')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
