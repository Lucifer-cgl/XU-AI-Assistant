param(
  [string]$ExtensionId = "hlgcjebdldaifmkdeljmjfkppdnjiofb"
)

$ErrorActionPreference = "Stop"
$hostDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $hostDir
$exePath = Join-Path $hostDir "XuNativeHost.exe"
$sourcePath = Join-Path $hostDir "XuNativeHost.cs"
$installDir = Join-Path $env:LOCALAPPDATA "XU-AI-Assistant\native-host"
$installedExePath = Join-Path $installDir "XuNativeHost.exe"
$manifestPath = Join-Path $installDir "com.xuassistant.local.json"

if (-not (Test-Path -LiteralPath $exePath)) {
  $cscCandidates = @(
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
  )
  $csc = $cscCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $csc) { throw "找不到 C# 编译器，无法生成 XuNativeHost.exe。" }
  & $csc /nologo /target:winexe /optimize+ /out:$exePath $sourcePath
  if ($LASTEXITCODE -ne 0) { throw "编译 XuNativeHost.exe 失败。" }
}

$node = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) {
  foreach ($candidate in @("D:\node.js\node.exe", "C:\Program Files\nodejs\node.exe")) {
    if (Test-Path -LiteralPath $candidate) { $node = $candidate; break }
  }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) { throw "找不到 node.exe；请先安装 Node.js。" }
New-Item -ItemType Directory -Path $installDir -Force | Out-Null
Get-Process -Name "XuNativeHost" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Copy-Item -LiteralPath $exePath -Destination $installedExePath -Force
Set-Content -LiteralPath (Join-Path $installDir "node-path.txt") -Value $node -Encoding ASCII
Set-Content -LiteralPath (Join-Path $installDir "project-root.txt") -Value $rootDir -Encoding ASCII

$manifest = [ordered]@{
  name = "com.xuassistant.local"
  description = "XU 精读助手本地服务自动启动器"
  path = $installedExePath
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$json = $manifest | ConvertTo-Json -Depth 5
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($manifestPath, $json + "`n", $utf8)

$registryKeys = @(
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.xuassistant.local",
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.xuassistant.local",
  "HKCU:\Software\Chromium\NativeMessagingHosts\com.xuassistant.local"
)
foreach ($key in $registryKeys) {
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -LiteralPath $key -Name "(default)" -Value $manifestPath
}

Write-Host "已注册自动启动组件：$manifestPath"
Write-Host "宿主程序：$installedExePath"
Write-Host "项目目录：$rootDir"
Write-Host "允许的扩展来源：chrome-extension://$ExtensionId/"
Write-Host "Node：$node"
Write-Host "请回到扩展管理页重新加载“墟 · 精读助手”，然后重新打开 XU 页面。"
