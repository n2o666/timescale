// 扫描 Git 可提交文件及所有可达提交快照；只报告位置和类别，不回显敏感值。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024 })
const findings = new Set()
const identity = ['Desktop Agent contributors', 'contributors@example.invalid']
const anonymousPackage = (data) => {
  try { return JSON.parse(data).author === identity[0] } catch { return false }
}
const rules = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['service token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AT_[A-Za-z0-9]{20,}|UID_[A-Za-z0-9]{20,}|SCT[A-Za-z0-9]{20,})\b/],
  ['credential URL', /https?:\/\/[^\s/:'"]+:[^\s/@'"]+@|qyapi\.weixin\.qq\.com\/[^\s'"`]*[?&]key=[A-Za-z0-9-]{16,}/],
  ['personal home path', /[A-Za-z]:[\\/]+Users[\\/]+(?!me\b|user\b|username\b|example\b|Public\b|Default\b)[^\s/\\'"<>]+|\/(?:home|Users)\/(?!user\b|username\b|example\b)[\w.-]+/],
  ['assigned credential', /(?:wxpusherToken|wxpusherUid|serverchanKey|wecomWebhook|api[_-]?key|access[_-]?token|client[_-]?secret|password)["']?\s*[:=]\s*["'][A-Za-z0-9_+./=-]{16,}["']/i]
]
// 合成值自检，确保拦截规则有效且示例路径不会误报。
const assert = require('node:assert/strict')
assert(rules[1][1].test('AT_' + 'x'.repeat(24)))
assert(rules[3][1].test('/home/' + 'private-person'))
assert(!rules[3][1].test('/home/' + 'example'))
assert(anonymousPackage(JSON.stringify({ author: identity[0] })))
assert(!anonymousPackage(JSON.stringify({ author: 'Example contributor' })))

function scan(name, data) {
  const normalized = name.replaceAll('\\', '/')
  if (/(?:^|\/)(?:private|\.mimosa|\.zcode|_raw|backups)(?:\/|$)|(?:^|\/)(?:\.env(?:\.(?!example$).*)?|settings\.json|schedules\.json|log\.md)$|\.(?:pem|key|p12|pfx|exe|blockmap|png|jpe?g|webp|ico)$/i.test(normalized)) {
    findings.add(`${name}: private/generated file in public set`)
  }
  if (data.includes(0)) { findings.add(`${name}: binary file needs review`); return }
  if (/(?:^|\/)package\.json$/.test(normalized) && !anonymousPackage(data.toString('utf8'))) {
    findings.add(`${name}: non-anonymous package author metadata`)
  }
  const lines = data.toString('utf8').split(/\r?\n/)
  lines.forEach((line, index) => {
    for (const [kind, pattern] of rules) if (pattern.test(line)) findings.add(`${name}:${index + 1}: ${kind}`)
  })
}

const files = [...new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard').toString('utf8').split('\0').filter(Boolean))]
for (const file of files) {
  const absolute = path.join(root, file)
  if (!fs.existsSync(absolute)) continue // 本次变更中已删除的跟踪文件。
  if (fs.lstatSync(absolute).isSymbolicLink()) { findings.add(`${file}: symbolic link needs review`); continue }
  scan(file, fs.readFileSync(absolute))
}
const commits = git('log', '--all', '--format=%H%x00%an%x00%ae%x00%cn%x00%ce').toString('utf8').trim().split('\n').filter(Boolean)
for (const row of commits) {
  const [oid, ...authors] = row.split('\0')
  if (authors.some((value, index) => value !== identity[index % 2])) {
    findings.add(`history/commit-${oid.slice(0, 12)}: non-anonymous author/committer metadata`)
  }
}
const objects = git('rev-list', '--objects', '--all').toString('utf8').trim().split('\n').filter(Boolean)
const names = new Map(objects.map((entry) => {
  const space = entry.indexOf(' ')
  return space < 0 ? [entry, ''] : [entry.slice(0, space), entry.slice(space + 1)]
}))
const batch = execFileSync('git', ['cat-file', '--batch'], {
  cwd: root, input: [...names.keys()].join('\n') + '\n', maxBuffer: 32 * 1024 * 1024
})
let historyBlobs = 0
for (let offset = 0; offset < batch.length;) {
  const end = batch.indexOf(10, offset)
  const [oid, type, length] = batch.subarray(offset, end).toString().split(' ')
  const size = Number(length)
  if (end < 0 || !Number.isSafeInteger(size) || size < 0) throw new Error('Invalid Git batch response')
  if (type === 'blob') {
    historyBlobs++
    scan(`history/${names.get(oid)}`, batch.subarray(end + 1, end + 1 + size))
  }
  offset = end + size + 2
}
if (findings.size) {
  console.error([...findings].join('\n'))
  process.exitCode = 1
} else {
  console.log(`Public check passed: ${files.filter((f) => fs.existsSync(path.join(root, f))).length} working files, ${historyBlobs} history blobs. No configured privacy patterns found.`)
}
