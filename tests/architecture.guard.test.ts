// MDPad 原生架构与契约守护测试（随 vitest run 自动执行）
// 将原本依赖 Shell 正则与人工肉眼核对的红线，下沉为语言原生单元测试。

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// 拼接关键字避免测试文件自扫误报
const NPX_TOKEN = ['n', 'px'].join('')

function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(p))
    else out.push(p)
  }
  return out
}

function stripCodeComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

function snakeToCamel(name: string): string {
  return name.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase())
}

/** 按顶层括号平衡分割参数或对象字段，避免泛型 `<'_, T>` 或嵌套对象中的逗号误拆 */
function splitTopLevelComma(input: string): string[] {
  const parts: string[] = []
  let depthAngle = 0
  let depthParen = 0
  let depthBrace = 0
  let depthBracket = 0
  let current = ''

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '<') depthAngle += 1
    else if (ch === '>') depthAngle = Math.max(0, depthAngle - 1)
    else if (ch === '(') depthParen += 1
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1)
    else if (ch === '{') depthBrace += 1
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1)
    else if (ch === '[') depthBracket += 1
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1)

    if (ch === ',' && depthAngle === 0 && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      if (current.trim()) parts.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

function isTauriInjectedType(rustType: string): boolean {
  return /\b(State|AppHandle|WebviewWindow|Window|ipc::Channel)\b/.test(rustType)
}

/** 解析 Rust 侧全部已注册的 #[tauri::command] 命令名及前端期望的 camelCase 参数名集合 */
function parseRustCommands(): Map<string, Set<string>> {
  const libPath = join(ROOT, 'src-tauri', 'src', 'lib.rs')
  const libText = readFileSync(libPath, 'utf8')
  const handlerMatch = libText.match(/tauri::generate_handler!\[\s*([\s\S]*?)\s*\]/)
  expect(handlerMatch, '未在 src-tauri/src/lib.rs 中找到 tauri::generate_handler!').toBeTruthy()

  const registeredNames = new Set(
    handlerMatch![1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((entry) => entry.split('::').pop()!),
  )

  const commandParams = new Map<string, Set<string>>()
  const rustFiles = collectFiles(join(ROOT, 'src-tauri', 'src')).filter((f) => f.endsWith('.rs'))

  for (const file of rustFiles) {
    const text = readFileSync(file, 'utf8')
    const cmdRe = /#\[tauri::command\]\s*(?:pub(?:\([^)]*\))?\s*)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(/g
    for (const m of text.matchAll(cmdRe)) {
      const fnName = m[1]
      const openIdx = m.index! + m[0].length - 1
      let depth = 0
      let closeIdx = -1
      for (let i = openIdx; i < text.length; i += 1) {
        if (text[i] === '(') depth += 1
        else if (text[i] === ')') {
          depth -= 1
          if (depth === 0) {
            closeIdx = i
            break
          }
        }
      }
      if (closeIdx < 0) continue

      const rawParams = text.slice(openIdx + 1, closeIdx)
      const params = new Set<string>()
      for (const part of splitTopLevelComma(rawParams)) {
        const colonIdx = part.indexOf(':')
        if (colonIdx < 0) continue
        const argName = part.slice(0, colonIdx).trim().replace(/^mut\s+/, '')
        const argType = part.slice(colonIdx + 1).trim()
        if (!isTauriInjectedType(argType)) {
          params.add(snakeToCamel(argName))
        }
      }
      commandParams.set(fnName, params)
    }
  }

  for (const name of registeredNames) {
    expect(commandParams.has(name), `generate_handler! 注册了 ${name}，但未找到对应的 #[tauri::command] 定义`).toBe(true)
  }
  return new Map([...commandParams.entries()].filter(([name]) => registeredNames.has(name)))
}

/** 解析 src/api.ts 中所有 invoke(...) 调用的命令名与参数键 */
function parseFrontendInvokes(): Array<{ cmd: string; keys: Set<string>; line: number }> {
  const apiPath = join(ROOT, 'src', 'api.ts')
  const text = stripCodeComments(readFileSync(apiPath, 'utf8'))
  const invokes: Array<{ cmd: string; keys: Set<string>; line: number }> = []
  const invokeRe = /\binvoke(?:<[^>]+>)?\s*\(\s*['"]([a-zA-Z0-9_]+)['"]\s*(?:,\s*\{([\s\S]*?)\}\s*)?\)/g

  for (const m of text.matchAll(invokeRe)) {
    const cmd = m[1]
    const rawObj = m[2]?.trim() ?? ''
    const keys = new Set<string>()
    if (rawObj) {
      for (const field of splitTopLevelComma(rawObj)) {
        const keyMatch = field.match(/^([a-zA-Z0-9_]+)\s*(?::|$)/)
        if (keyMatch) keys.add(keyMatch[1])
      }
    }
    const line = text.slice(0, m.index!).split(/\r?\n/).length
    invokes.push({ cmd, keys, line })
  }
  return invokes
}

describe('前后端 IPC 契约守护', () => {
  it('src/api.ts 中全部 invoke 命令名与参数键必须与 Rust #[tauri::command] 完全匹配', () => {
    const rustCommands = parseRustCommands()
    const invokes = parseFrontendInvokes()
    expect(invokes.length).toBeGreaterThan(0)

    const errors: string[] = []
    for (const call of invokes) {
      const expectedKeys = rustCommands.get(call.cmd)
      if (!expectedKeys) {
        errors.push(`src/api.ts:${call.line} 调用了未在 Rust generate_handler! 注册的命令 "${call.cmd}"`)
        continue
      }
      const actualSorted = [...call.keys].sort()
      const expectedSorted = [...expectedKeys].sort()
      if (actualSorted.join(',') !== expectedSorted.join(',')) {
        errors.push(
          `src/api.ts:${call.line} 命令 "${call.cmd}" 参数不匹配：前端传入 [${actualSorted.join(', ')}]，Rust 期望 [${expectedSorted.join(', ')}]`,
        )
      }
    }
    expect(errors).toEqual([])
  })
})

describe('全仓版本号同步守护', () => {
  it('package.json / package-lock.json / Cargo.toml / Cargo.lock / tauri.conf.json 版本必须一致', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
    const pkgLock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
      version: string
      packages?: Record<string, { version?: string }>
    }
    const tauriConf = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')) as { version: string }
    const cargoToml = readFileSync(join(ROOT, 'src-tauri', 'Cargo.toml'), 'utf8')
    const cargoTomlVer = cargoToml.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1]
    const cargoLock = readFileSync(join(ROOT, 'src-tauri', 'Cargo.lock'), 'utf8')
    const cargoLockVer = cargoLock.match(/\[\[package\]\]\s*name\s*=\s*"mdpad"\s*version\s*=\s*"([^"]+)"/)?.[1]

    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(pkgLock.version).toBe(pkg.version)
    expect(pkgLock.packages?.['']?.version).toBe(pkg.version)
    expect(tauriConf.version).toBe(pkg.version)
    expect(cargoTomlVer).toBe(pkg.version)
    expect(cargoLockVer).toBe(pkg.version)
  })
})

describe('离线零外链守护', () => {
  it('前端、公共资源与 Rust 源码不得包含外部 http(s) 或协议相对 URL', () => {
    const files = [
      join(ROOT, 'index.html'),
      ...collectFiles(join(ROOT, 'src')),
      ...collectFiles(join(ROOT, 'public')),
      join(ROOT, 'src-tauri', 'tauri.conf.json'),
      ...collectFiles(join(ROOT, 'src-tauri', 'src')).filter((f) => f.endsWith('.rs')),
    ]
    const isAllowedUrl = (u: string) =>
      /^(https?:\/\/|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])\b/i.test(u) ||
      /^https?:\/\/www\.w3\.org\//i.test(u)

    const urlRe = /https?:\/\/[^\s"'`<>()]+/g
    const protoRelRe = /(?<!:)\/\/[A-Za-z0-9][A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
    const hits: string[] = []

    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(urlRe)) {
        if (!isAllowedUrl(m[0])) hits.push(`${file} -> ${m[0]}`)
      }
      for (const m of text.matchAll(protoRelRe)) {
        if (!isAllowedUrl(m[0])) hits.push(`${file} -> ${m[0]}`)
      }
    }
    expect(hits).toEqual([])
  })
})

describe('Design Token 与调色板守护', () => {
  it('src 下禁 Tailwind 默认调色板色类，src/styles/*.css 禁十六进制颜色字面量', () => {
    const palette =
      'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black'
    const classRe = new RegExp(
      `(?:[\\w-]+:)*(?:bg|text|ring|outline|border(?:-[trblxyse])?)-(?:${palette})(?:-\\d{2,3})?(?:\\/\\d+)?(?![\\w-])`,
      'g',
    )
    const hexRe = /#[0-9a-fA-F]{3,8}\b/g
    const srcFiles = collectFiles(join(ROOT, 'src')).filter((f) => /\.(ts|tsx|css)$/.test(f))
    const styleFiles = new Set(collectFiles(join(ROOT, 'src', 'styles')).filter((f) => f.endsWith('.css')))
    const hits: string[] = []

    for (const file of srcFiles) {
      const text = readFileSync(file, 'utf8')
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
    expect(hits).toEqual([])
  })
})

describe('工具链命令红线守护', () => {
  it('scripts 与 package.json 禁止 npx 调用与无 -b 的 tsc --noEmit', () => {
    const npxRe = new RegExp(`(?<![\\w./-])${NPX_TOKEN}(?![\\w-])`, 'i')
    const bareTscNoEmitRe = /\btsc(?:\.cmd)?["']?\s+--noEmit\b/
    const codeFiles = [...collectFiles(join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs')), join(ROOT, 'package.json')]
    const hits: string[] = []

    for (const file of codeFiles) {
      const text = stripCodeComments(readFileSync(file, 'utf8'))
      text.split(/\r?\n/).forEach((line, idx) => {
        if (npxRe.test(line)) hits.push(`${file}:${idx + 1} -> 禁止 ${NPX_TOKEN} 调用`)
        if (bareTscNoEmitRe.test(line)) hits.push(`${file}:${idx + 1} -> 禁止无 -b 的 tsc --noEmit`)
      })
    }
    expect(hits).toEqual([])
  })
})
