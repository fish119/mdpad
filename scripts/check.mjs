// 马克本 (MDPad) 统一质量门禁
// 用法：node scripts/check.mjs（或 npm run check）
// 依次执行：TypeScript 类型检查（tsc -b）→ 铁律红线文本扫描 → oxlint → vitest run → cargo check
//          → cargo clippy 铁律禁令 → 外链扫描。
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

// 红线：禁止命令行调用 npx（统一项目本地二进制）。用拼接写法，避免本文件被自身扫描命中。
const NPX_TOKEN = ['n', 'px'].join('')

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

// 剥掉注释，仅对「可执行代码」判定红线，避免说明性文字误伤。
function stripCodeComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

// 铁律红线文本扫描：
// - src-tauri/src/**：禁 C 盘数据目录 API、%APPDATA% / %LOCALAPPDATA%、C:\Users 字面量（注释同样拦截）
// - scripts/** 与 package.json：禁 npx 调用（注释内的说明文字不算调用）
function scanRedlines() {
  const hits = []
  const scanned = []

  const rustFiles = collectFiles(join(root, 'src-tauri', 'src'))
  const rustRules = [
    { re: /\b(app_data_dir|app_local_data_dir|app_config_dir)\b/g, why: 'C 盘数据目录 API（铁律 1）' },
    { re: /%(APPDATA|LOCALAPPDATA)%/gi, why: 'C 盘用户目录环境变量（铁律 1）' },
    { re: /C:[\\/]{1,2}Users/gi, why: 'C 盘用户目录字面量（铁律 1）' },
  ]
  for (const file of rustFiles) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    scanned.push(file)
    text.split(/\r?\n/).forEach((line, idx) => {
      for (const rule of rustRules) {
        rule.re.lastIndex = 0
        for (const m of line.matchAll(rule.re)) {
          hits.push(`${file}:${idx + 1} -> ${m[0]}（${rule.why}）`)
        }
      }
    })
  }

  const npxRe = new RegExp(`(?<![\\w./-])${NPX_TOKEN}(?![\\w-])`, 'i')
  const codeFiles = [...collectFiles(join(root, 'scripts')), join(root, 'package.json')]
  for (const file of codeFiles) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    scanned.push(file)
    stripCodeComments(text)
      .split(/\r?\n/)
      .forEach((line, idx) => {
        if (npxRe.test(line)) hits.push(`${file}:${idx + 1} -> ${NPX_TOKEN} 调用（铁律 8：统一项目本地二进制）`)
      })
  }

  const ok = hits.length === 0
  const output = ok
    ? `铁律红线扫描通过：未发现 C 盘数据目录 API / 环境变量 / 路径字面量 / ${NPX_TOKEN} 调用（扫描 ${scanned.length} 个文件）。`
    : `发现 ${hits.length} 处铁律红线违规：\n${hits.map((h) => `  ${h}`).join('\n')}`
  return { label: '铁律红线扫描', ok, status: ok ? 0 : 1, output }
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

// 调色板硬编码扫描：src 下 .ts/.tsx/.css 禁 Tailwind 默认调色板色类；src/styles/*.css 禁十六进制颜色字面量（令牌只允许定义在 src/index.css）
function scanPalette() {
  const palette = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black'
  const classRe = new RegExp(`(?:[\\w-]+:)*(?:bg|text|ring|outline|border(?:-[trblxyse])?)-(?:${palette})(?:-\\d{2,3})?(?:\\/\\d+)?(?![\\w-])`, 'g')
  const hexRe = /#[0-9a-fA-F]{3,8}\b/g
  const srcFiles = collectFiles(join(root, 'src')).filter((f) => /\.(ts|tsx|css)$/.test(f))
  const styleFiles = new Set(collectFiles(join(root, 'src', 'styles')).filter((f) => f.endsWith('.css')))
  const hits = []
  for (const file of srcFiles) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    text.split(/\r?\n/).forEach((line, idx) => {
      for (const m of line.matchAll(classRe)) {
        hits.push(`${file}:${idx + 1} -> ${m[0]}（默认调色板色类）`)
      }
      if (!styleFiles.has(file)) return
      for (const m of line.matchAll(hexRe)) {
        hits.push(`${file}:${idx + 1} -> ${m[0]}（十六进制颜色字面量，令牌只允许定义在 src/index.css）`)
      }
    })
  }
  const ok = hits.length === 0
  const output = ok
    ? `调色板硬编码扫描通过：src 下无默认调色板色类，src/styles/*.css 无十六进制颜色（扫描 ${srcFiles.length} 个文件）。`
    : `发现 ${hits.length} 处调色板硬编码：\n${hits.map((h) => `  ${h}`).join('\n')}`
  return { label: '调色板硬编码扫描', ok, status: ok ? 0 : 1, output }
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
  scanRedlines(),
  runStep('oxlint', `"${LOCAL.oxlint}"`, root),
  runStep('vitest run', `"${LOCAL.vitest}" run`, root),
  runStep('cargo check', 'cargo check', join(root, 'src-tauri')),
  runStep(
    'cargo clippy 铁律禁令',
    'cargo clippy --all-targets -- -D clippy::disallowed_methods',
    join(root, 'src-tauri'),
  ),
  scanExternalLinks(),
  scanPalette(),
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
