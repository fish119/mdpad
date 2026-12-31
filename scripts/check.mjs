// MDPad 统一质量门禁
// 用法：node scripts/check.mjs（或 npm run check）            全量：tsc -b → oxlint → vitest run → cargo test → cargo clippy
//      node scripts/check.mjs --changed（npm run check -- --changed）
//          按 git 未提交改动选步：纯文档改动直接跳过；未改 src-tauri/ 则跳过 cargo 两步；无未提交改动时仍跑全量。
// 完整输出写入 logs/check-<时间戳>.log；终端只打印每步结论与首个错误的前后片段，任一步失败则非零退出。

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const changedOnly = process.argv.includes('--changed')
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
  const r = spawnSync(cmdline, {
    cwd,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
  })
  // 子进程无法启动（如沙箱 EPERM）时 status 为 null 且无输出，把原因带进输出便于定位
  const spawnError = r.error ? `[spawn 失败：${r.error.code ?? r.error.message}]` : ''
  const output = `${spawnError}${r.stdout || ''}${r.stderr || ''}`.trimEnd()
  return { label, ok: r.status === 0, status: r.status, output }
}

/** 未提交改动文件（已暂存 + 未暂存 + 未跟踪） */
function changedFiles() {
  const r = spawnSync('git status --porcelain --untracked-files=all', { cwd: root, shell: true, encoding: 'utf8' })
  if (r.status !== 0 || typeof r.stdout !== 'string') return null // 取不到改动列表时按全量处理
  return r.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, '').split(' -> ').pop())
}

const DOC_ONLY = /^(\.agents\/|docs\/|\.gitignore$)|\.md$/i
function selectSteps() {
  const all = [
    { id: 'tsc', label: 'TypeScript 类型检查（tsc -b）', cmd: `"${LOCAL.tsc}" -b`, cwd: root },
    { id: 'oxlint', label: 'oxlint', cmd: `"${LOCAL.oxlint}"`, cwd: root },
    { id: 'vitest', label: 'vitest run（含架构与契约守护）', cmd: `"${LOCAL.vitest}" run`, cwd: root },
    {
      id: 'cargo-test',
      label: 'cargo test（含配置与红线守护）',
      cmd: 'cargo test',
      cwd: join(root, 'src-tauri'),
    },
    {
      id: 'cargo-clippy',
      label: 'cargo clippy 铁律禁令',
      cmd: 'cargo clippy --all-targets -- -D clippy::disallowed_methods',
      cwd: join(root, 'src-tauri'),
    },
  ]
  if (!changedOnly) return { steps: all, skipped: [] }
  const files = changedFiles()
  if (files === null) return { steps: all, skipped: [] }
  if (files.length === 0) return { steps: all, skipped: [] }
  if (files.every((f) => DOC_ONLY.test(f))) return { steps: [], skipped: all.map((s) => s.id) }
  const rust = files.some((f) => f.startsWith('src-tauri/'))
  return {
    steps: all.filter((s) => rust || !s.id.startsWith('cargo-')),
    skipped: rust ? [] : ['cargo-test', 'cargo-clippy'],
  }
}

function firstErrorIndex(lines) {
  return lines.findIndex((line) => {
    const t = line.trim()
    if (!t) return false
    if (/\b0\s+errors?\b/i.test(t)) return false
    return /error|failed|cannot|unable|×|✗|❌|FAIL|panic|assertion/i.test(t)
  })
}

const MAX_LINE = 240
const clip = (s) => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}…` : s)

/** 首个错误的前 3 行与后 40 行；找不到错误行时给末尾 15 行 */
function errorContext(output) {
  const lines = output
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
  const i = firstErrorIndex(lines)
  const slice = i < 0 ? lines.slice(-15) : lines.slice(Math.max(0, i - 3), i + 41)
  return slice.map(clip).join('\n')
}

// 本地二进制缺失时提前失败
for (const [name, p] of Object.entries(LOCAL)) {
  if (!existsSync(p)) {
    console.error(`[FAIL] 缺少本地工具：${name}（${p}）。请先执行 npm install。`)
    process.exit(1)
  }
}

const { steps, skipped } = selectSteps()
if (skipped.length) {
  console.log(`[SKIP] --changed：按未提交改动跳过 ${skipped.join(', ')}`)
  if (steps.length === 0) {
    console.log('\n结论：PASS（纯文档改动，无需运行门禁）')
    process.exit(0)
  }
}

const results = steps.map((s) => runStep(s.label, s.cmd, s.cwd))

const logsDir = join(root, 'logs')
mkdirSync(logsDir, { recursive: true })
const logPath = join(logsDir, `check-${timestamp()}.log`)

let log = `MDPad 统一质量门禁 — ${new Date().toLocaleString('zh-CN')}\n\n`
for (const s of results) log += `===== ${s.label} =====\n${s.output || '(无输出)'}\n\n`
// 完整日志是次要产物：写不进去只警告，不影响门禁结论输出
let logSaved = true
try {
  writeFileSync(logPath, log)
} catch (e) {
  logSaved = false
  console.warn(`[WARN] 完整日志写入失败（${e.code ?? e.message}），以下仅输出终端摘要`)
}

let failed = 0
for (const s of results) {
  if (s.ok) {
    console.log(`[PASS] ${s.label}`)
    continue
  }
  failed += 1
  console.log(`[FAIL] ${s.label}`)
  console.log(
    errorContext(s.output)
      .split('\n')
      .map((l) => `       ${l}`)
      .join('\n'),
  )
}

console.log(`\n结论：${failed === 0 ? 'PASS' : 'FAIL'}（${results.length - failed}/${results.length} 通过）`)
if (logSaved) console.log(`完整日志：${logPath}`)
process.exit(failed === 0 ? 0 : 1)
