// 马克本 (MDPad) 统一质量门禁
// 用法：node scripts/check.mjs（或 npm run check）
// 依次执行：TypeScript 类型检查 → oxlint → vitest run → cargo check → 外链扫描。
// 完整输出写入 logs/check-<时间戳>.log，终端仅打印每步结论与首个错误，任一步失败则非零退出。
// 工具路径一律使用项目本地 node_modules/.bin 下的二进制，禁止 npx。

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL = {
  tsc: join(root, 'node_modules', '.bin', 'tsc.cmd'),
  oxlint: join(root, 'node_modules', '.bin', 'oxlint.cmd'),
  vitest: join(root, 'node_modules', '.bin', 'vitest.cmd'),
}

function timestamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function runStep(label, cmdline, cwd) {
  const r = spawnSync(cmdline, { cwd, shell: true, encoding: 'utf8' })
  const output = `${r.stdout || ''}${r.stderr || ''}`.trimEnd()
  return { label, ok: r.status === 0, status: r.status, output }
}

function firstErrorLine(output) {
  const lines = output.split(/\r?\n/)
  for (const line of lines) {
    const t = line.trim()
    if (!t) continue
    if (/\b0\s+errors?\b/i.test(t)) continue
    if (/error|failed|cannot|unable|×|✗|❌|FAIL|panic|assertion/i.test(t)) return t
  }
  return lines.find((l) => l.trim())?.trim() || ''
}

function collectFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(p))
    else out.push(p)
  }
  return out
}

function isAllowedUrl(u) {
  if (/^(https?:\/\/|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])\b/i.test(u)) return true
  // XML/SVG 命名空间标识（如 xmlns="http://www.w3.org/2000/svg"），仅作标识、不会被请求，非外部资源
  if (/^https?:\/\/www\.w3\.org\//i.test(u)) return true
  return false
}

function scanExternalLinks() {
  const files = [
    join(root, 'index.html'),
    ...collectFiles(join(root, 'src')),
    ...collectFiles(join(root, 'public')),
    join(root, 'src-tauri', 'tauri.conf.json'),
  ]
  const urlRe = /https?:\/\/[^\s"'`<>()]+/g
  const protoRelRe = /(?<!:)\/\/[A-Za-z0-9][A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
  const hits = []
  for (const file of files) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const m of text.matchAll(urlRe)) {
      if (!isAllowedUrl(m[0])) hits.push(`${file} -> ${m[0]}`)
    }
    for (const m of text.matchAll(protoRelRe)) {
      if (!isAllowedUrl(m[0])) hits.push(`${file} -> ${m[0]}`)
    }
  }
  const ok = hits.length === 0
  const output = ok
    ? `外链扫描通过：未发现外部 http(s) 资源（扫描 ${files.length} 个文件）。`
    : `发现 ${hits.length} 处外部 http(s) 资源：\n${hits.map((h) => `  ${h}`).join('\n')}`
  return { label: '外链扫描', ok, status: ok ? 0 : 1, output }
}

// 本地二进制缺失时提前失败
for (const [name, p] of Object.entries(LOCAL)) {
  if (!existsSync(p)) {
    console.error(`[FAIL] 缺少本地工具：${name}（${p}）。请先执行 npm install。`)
    process.exit(1)
  }
}

const steps = [
  runStep('TypeScript 类型检查', `"${LOCAL.tsc}" --noEmit`, root),
  runStep('oxlint', `"${LOCAL.oxlint}"`, root),
  runStep('vitest run', `"${LOCAL.vitest}" run`, root),
  runStep('cargo check', 'cargo check', join(root, 'src-tauri')),
  scanExternalLinks(),
]

const logsDir = join(root, 'logs')
mkdirSync(logsDir, { recursive: true })
const logPath = join(logsDir, `check-${timestamp()}.log`)

let log = `MDPad 统一质量门禁 — ${new Date().toLocaleString('zh-CN')}\n\n`
for (const s of steps) {
  log += `===== ${s.label} =====\n${s.output || '(无输出)'}\n\n`
}
writeFileSync(logPath, log)

let failed = 0
for (const s of steps) {
  if (s.ok) {
    console.log(`[PASS] ${s.label}`)
  } else {
    failed += 1
    console.log(`[FAIL] ${s.label}`)
    const first = firstErrorLine(s.output)
    if (first) console.log(`       首个错误：${first}`)
  }
}

console.log(`\n结论：${failed === 0 ? 'PASS' : 'FAIL'}（${steps.length - failed}/${steps.length} 通过）`)
console.log(`完整日志：${logPath}`)

process.exit(failed === 0 ? 0 : 1)
