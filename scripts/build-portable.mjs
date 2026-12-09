// 马克本 (MDPad) Portable 便携版一键编译脚本
// 用法：
//   npm run build:portable                    仅编译，产物留在 src-tauri/target/release/mdpad.exe
//   npm run build:portable -- --copy D:\mdpad 编译并把 mdpad.exe 复制到指定目录（目录不存在会自动创建）
//   npm run build:portable -- --skip-check    跳过 tsc 类型检查（仅 tauri build 内部会做 tsc -b）
//   npm run build:portable -- --with-icon     先用 app-icon.svg 重新生成全套图标再编译

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const copyIdx = args.indexOf('--copy')
const copyTo = copyIdx >= 0 ? args[copyIdx + 1] : null
const skipCheck = args.includes('--skip-check')
const withIcon = args.includes('--with-icon')

// 项目本地二进制路径 —— 避开全局 npm 缓存损坏导致的 npx 失败
const LOCAL = {
  tsc: join(root, 'node_modules', '.bin', 'tsc.cmd'),
  tauri: join(root, 'node_modules', '.bin', 'tauri.cmd'),
}

function step(label, command) {
  console.log(`\n==> ${label}`)
  const r = spawnSync(command, { cwd: root, stdio: 'inherit', shell: true })
  if (r.status !== 0) {
    console.error(`\n构建中止：${label} 失败（退出码 ${r.status ?? 'unknown'}）`)
    process.exit(r.status ?? 1)
  }
}

if (withIcon) {
  step('重新生成应用图标 (tauri icon app-icon.svg)', `"${LOCAL.tauri}" icon app-icon.svg`)
}
if (!skipCheck) {
  step('TypeScript 类型检查 (tsc --noEmit)', `"${LOCAL.tsc}" --noEmit`)
}
step('构建 Portable 便携版 (tauri build --no-bundle)', `"${LOCAL.tauri}" build --no-bundle`)

const exe = join(root, 'src-tauri', 'target', 'release', 'mdpad.exe')
if (!existsSync(exe)) {
  console.error(`\n构建中止：未找到产物 ${exe}`)
  process.exit(1)
}

const info = statSync(exe)
console.log('\n构建完成')
console.log(`  路径: ${exe}`)
console.log(`  体积: ${(info.size / 1024 / 1024).toFixed(2)} MB (${info.size} bytes)`)
console.log(`  时间: ${info.mtime.toLocaleString('zh-CN')}`)

if (copyTo) {
  const destDir = resolve(root, copyTo)
  mkdirSync(destDir, { recursive: true })
  const dest = join(destDir, 'mdpad.exe')
  copyFileSync(exe, dest)
  console.log(`  已复制到: ${dest}`)
  console.log('  提示: data/ 目录会在首次启动时自动生成于 exe 同级')
}
