# Compress-Archive 打包release

```Powershell
$releaseDir = "E:\Code\mdpad\src-tauri\target\release"
$exe = Get-ChildItem -Path $releaseDir -Filter "*.exe" -File | Sort-Object Length -Descending | Select-Object -First 1
if (-not $exe) { Write-Error "未找到 exe，请先确认已执行 cargo tauri build --no-bundle"; return }
$zipPath = "E:\Code\mdpad\.dev-data\MDPad-v1.0.2-win64-portable.zip"
Compress-Archive -Path $exe.FullName -DestinationPath $zipPath -Force
Write-Host "打包完成: $zipPath (内含 $($exe.Name), $([math]::Round($exe.Length/1MB, 2)) MB)" -ForegroundColor Green
explorer.exe "/select,$zipPath"
```

# exe 路径

 E:\\Code\\mdpad\\src-tauri\\target\\release\\mdpad.exe

# 编译打包命令

```bash
# 未改图标
npm run build:portable -- --copy F:\soft\mdpad

# 改过 app-icon.svg 后，连图标一起重新生成
npm run build:portable -- --with-icon

# 可与其它开关组合
npm run build:portable -- --with-icon --copy F:\soft\mdpad
```
