// MDPad 版本号一键对齐（不依赖在线 npm）
// 用法：
//   node scripts/bump-version.mjs <x.y.z>   写入 package.json、package-lock.json（根与 packages[""]）、
//                                            src-tauri/Cargo.toml、src-tauri/Cargo.lock（mdpad 条目）、
//                                            src-tauri/tauri.conf.json、README.md 下载文件名
//   node scripts/bump-version.mjs --check   只核对六处是否一致（与 tests/architecture.guard.test.ts 同口径）
//   node scripts/bump-version.mjs <x.y.z> --dry-run   只打印将变更的行，不写盘

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const dryRun = args.includes('--dry-run')
const target = args.find((a) => /^\d+\.\d+\.\d+$/.test(a))

const files = {
  pkg: join(root, 'package.json'),
  pkgLock: join(root, 'package-lock.json'),
  cargoToml: join(root, 'src-tauri', 'Cargo.toml'),
  cargoLock: join(root, 'src-tauri', 'Cargo.lock'),
  tauriConf: join(root, 'src-tauri', 'tauri.conf.json'),
  readme: join(root, 'README.md'),
}

/** 替换 text 中前 count 个匹配（count 省略即全部），返回 { text, replaced } */
function replaceN(text, regex, replacer, count) {
  let replaced = 0
  const limit = count ?? Infinity
  const out = text.replace(regex, (...m) => {
    if (replaced >= limit) return m[0]
    replaced += 1
    return typeof replacer === 'function' ? replacer(...m) : replacer
  })
  return { text: out, replaced }
}

function fail(msg) {
  console.error(`[FAIL] ${msg}`)
  process.exit(1)
}

if (!checkOnly && !target) fail('用法：node scripts/bump-version.mjs <x.y.z> [--dry-run] | --check')

const texts = Object.fromEntries(Object.entries(files).map(([k, p]) => [k, readFileSync(p, 'utf8')]))
const edits = [] // { key, before, after }
const versionJsonRe = /"version":\s*"[^"]*"/g

if (checkOnly) {
  const pkg = JSON.parse(texts.pkg).version
  const pkgLock = JSON.parse(texts.pkgLock)
  const actual = {
    'package.json': pkg,
    'package-lock.json（根）': pkgLock.version,
    'package-lock.json（packages[""]）': pkgLock.packages?.['']?.version,
    'Cargo.toml': texts.cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1],
    'Cargo.lock（mdpad）': texts.cargoLock.match(/\[\[package\]\]\s*name\s*=\s*"mdpad"\s*version\s*=\s*"([^"]+)"/)?.[1],
    'tauri.conf.json': JSON.parse(texts.tauriConf).version,
    'README.md 下载文件名': texts.readme.match(/MDPad-v([\d.]+)-win64-portable\.zip/)?.[1],
  }
  const bad = Object.entries(actual).filter(([, v]) => v !== pkg)
  for (const [k, v] of Object.entries(actual)) console.log(`[${v === pkg ? 'OK' : 'MISMATCH'}] ${k}: ${v}`)
  if (bad.length) fail(`版本号不一致，基准 package.json=${pkg}`)
  console.log(`[PASS] 七处版本号一致：${pkg}`)
  process.exit(0)
}

// 1) package.json：首个 "version"
edits.push(['pkg', replaceN(texts.pkg, versionJsonRe, `"version": "${target}"`, 1)])
// 2) package-lock.json：根 version 与 packages[""].version（文件中最先出现的两处）
edits.push(['pkgLock', replaceN(texts.pkgLock, versionJsonRe, `"version": "${target}"`, 2)])
// 3) Cargo.toml：[package] 段 version
edits.push(['cargoToml', replaceN(texts.cargoToml, /^(version\s*=\s*")[^"]+(")/m, (_, a, b) => `${a}${target}${b}`, 1)])
// 4) Cargo.lock：mdpad 条目
edits.push([
  'cargoLock',
  replaceN(
    texts.cargoLock,
    /(\[\[package\]\]\s*name\s*=\s*"mdpad"\s*version\s*=\s*")[^"]+(")/,
    (_, a, b) => `${a}${target}${b}`,
    1,
  ),
])
// 5) tauri.conf.json：首个 "version"
edits.push(['tauriConf', replaceN(texts.tauriConf, versionJsonRe, `"version": "${target}"`, 1)])
// 6) README.md：下载文件名（全部）
edits.push(['readme', replaceN(texts.readme, /MDPad-v[\d.]+-win64-portable\.zip/g, `MDPad-v${target}-win64-portable.zip`)])

const expected = { pkg: 1, pkgLock: 2, cargoToml: 1, cargoLock: 1, tauriConf: 1 }
for (const [key, r] of edits) {
  if (key in expected && r.replaced !== expected[key]) {
    fail(`${files[key]} 预期替换 ${expected[key]} 处，实际 ${r.replaced} 处，未写盘`)
  }
}

// 写盘前按 JSON 语义复核，防止误伤其他 "version" 字段
const pkgLockAfter = JSON.parse(edits.find(([k]) => k === 'pkgLock')[1].text)
const jsonChecks = {
  'package.json': JSON.parse(edits.find(([k]) => k === 'pkg')[1].text).version,
  'package-lock.json（根）': pkgLockAfter.version,
  'package-lock.json（packages[""]）': pkgLockAfter.packages?.['']?.version,
  'tauri.conf.json': JSON.parse(edits.find(([k]) => k === 'tauriConf')[1].text).version,
}
for (const [k, v] of Object.entries(jsonChecks)) if (v !== target) fail(`${k} 复核得到 ${v}，未写盘`)

const label = { pkg: 'package.json', pkgLock: 'package-lock.json', cargoToml: 'Cargo.toml', cargoLock: 'Cargo.lock', tauriConf: 'tauri.conf.json', readme: 'README.md' }
for (const [key, r] of edits) {
  const before = texts[key].split(/\r?\n/)
  const after = r.text.split(/\r?\n/)
  if (before.length !== after.length) fail(`${label[key]} 行数变化，未写盘`)
  const changed = []
  before.forEach((line, i) => {
    if (line !== after[i]) changed.push(`  L${i + 1}: ${line.trim()}  ->  ${after[i].trim()}`)
  })
  console.log(`[${r.replaced ? 'EDIT' : 'SAME'}] ${label[key]}`)
  if (r.replaced) console.log(changed.join('\n'))
}
if (dryRun) {
  console.log('\n--dry-run：未写盘')
  process.exit(0)
}
for (const [key, r] of edits) writeFileSync(files[key], r.text, 'utf8')
console.log(`\n[PASS] 版本号已对齐为 ${target}（${edits.filter(([, r]) => r.replaced).length} 个文件写入）`)
