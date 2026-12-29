// 马克本 (MDPad) 统一质量门禁
// 用法：node scripts/check.mjs（或 npm run check）
// 依次执行：tsc -b → oxlint → vitest run（含原生架构与契约守护）→ cargo test（含配置与红线守护）→ cargo clippy 铁律禁令。
// 完整输出写入 logs/check-<时间戳>.log，终端仅打印每步结论与首个错误，任一步失败则非零退出。

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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

// 本地二进制缺失时提前失败
for (const [name, p] of Object.entries(LOCAL)) {
  if (!existsSync(p)) {
    console.error(`[FAIL] 缺少本地工具：${name}（${p}）。请先执行 npm install。`)
    process.exit(1)
  }
}

const steps = [
  runStep('TypeScript 类型检查（tsc -b）', `"${LOCAL.tsc}" -b`, root),
  runStep('oxlint', `"${LOCAL.oxlint}"`, root),
  runStep('vitest run（含架构与契约守护）', `"${LOCAL.vitest}" run`, root),
  runStep('cargo test（含配置与红线守护）', 'cargo test', join(root, 'src-tauri')),
  runStep(
    'cargo clippy 铁律禁令',
    'cargo clippy --all-targets -- -D clippy::disallowed_methods',
    join(root, 'src-tauri'),
  ),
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
