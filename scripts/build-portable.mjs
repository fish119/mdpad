// MDPad Portable 便携版一键编译脚本
// 用法：
//   npm run build:portable                    仅编译，产物留在 src-tauri/target/release/mdpad.exe
//   npm run build:portable -- --release       编译后打 zip、计算 SHA256 与字节数、读取 FileVersion，
//                                              并写入 docs/releases/v<版本>.md 的「发布记录」节（zip 不入库）
//   npm run build:portable -- --copy D:\mdpad 编译并把 mdpad.exe 复制到指定目录（目录不存在会自动创建）
//   npm run build:portable -- --skip-check    跳过 tsc 类型检查（仅 tauri build 内部会做 tsc -b）
//   npm run build:portable -- --with-icon     先用 app-icon.svg 重新生成全套图标再编译

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const copyIdx = args.indexOf('--copy')
const copyTo = copyIdx >= 0 ? args[copyIdx + 1] : null
const skipCheck = args.includes('--skip-check')
const withIcon = args.includes('--with-icon')
const release = args.includes('--release')

// 项目本地二进制路径 —— 避开全局 npm 缓存损坏导致的在线执行失败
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

function capture(command) {
  const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`命令失败：${command}\n${r.stderr || r.stdout}`)
  return `${r.stdout || ''}`.trim()
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex').toUpperCase()
const ps = (script) => `powershell -NoProfile -ExecutionPolicy Bypass -Command "${script}"`

/** 把发布记录写入 docs/releases/v<版本>.md：已有「## 发布记录」节则整节替换，否则追加；文件不存在则创建 */
function writeReleaseRecord(version, lines) {
  const dir = join(root, 'docs', 'releases')
  const file = join(dir, `v${version}.md`)
  const section = ['## 发布记录', ...lines]
  let text = existsSync(file) ? readFileSync(file, 'utf8') : `# v${version} 发布记录\n\n`
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  text = text.replace(/\r\n/g, '\n')
  const start = text.indexOf('## 发布记录')
  if (start >= 0) {
    const next = text.indexOf('\n## ', start + 1)
    text = `${text.slice(0, start)}${section.join('\n')}\n${next >= 0 ? text.slice(next + 1) : ''}`
  } else {
    text = `${text.trimEnd()}\n\n${section.join('\n')}\n`
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, text.replace(/\n/g, eol))
  return file
}

if (withIcon) {
  step('重新生成应用图标 (tauri icon app-icon.svg)', `"${LOCAL.tauri}" icon app-icon.svg`)
}
if (!skipCheck) {
  step('TypeScript 类型检查 (tsc -b)', `"${LOCAL.tsc}" -b`)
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

if (release) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const zip = join(root, `MDPad-v${version}-win64-portable.zip`)
  step('打包 zip (Compress-Archive)', ps(`Compress-Archive -Path '${exe}' -DestinationPath '${zip}' -Force`))
  const [fileVersion, productVersion] = capture(
    ps(`(Get-Item '${exe}').VersionInfo | ForEach-Object { '$($_.FileVersion)|$($_.ProductVersion)' }`),
  ).split('|')
  const zipInfo = statSync(zip)
  const exeSha = sha256(exe)
  const zipSha = sha256(zip)
  const date = new Date().toLocaleDateString('zh-CN')

  console.log('\n发布产物')
  console.log(`  mdpad.exe: ${info.size} 字节，SHA256 ${exeSha}，FileVersion ${fileVersion} / ProductVersion ${productVersion}`)
  console.log(`  ${zip.split('\\').pop()}: ${zipInfo.size} 字节，SHA256 ${zipSha}`)
  if (fileVersion !== version) console.error(`  [WARN] FileVersion ${fileVersion} 与 package.json 版本 ${version} 不一致`)

  const record = writeReleaseRecord(version, [
    `- ${date} 构建：\`mdpad.exe\` ${info.size} 字节，SHA256 \`${exeSha}\`，FileVersion / ProductVersion ${fileVersion}；\`MDPad-v${version}-win64-portable.zip\` ${zipInfo.size} 字节，SHA256 \`${zipSha}\`。`,
    '- 冒烟：待用户隔离目录手工冒烟后回填。',
  ])
  console.log(`  发布记录已写入: ${record}`)
}
