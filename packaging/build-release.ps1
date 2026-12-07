#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$stageDir = Join-Path $root 'dist\ShopManager'
$outDir = Join-Path $root 'dist'

Write-Host "Staging release in $stageDir ..."
if (Test-Path $stageDir) {
  Remove-Item -Path $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir 'runtime') -Force | Out-Null

# Copy app files (never copy dev data/ folder)
Copy-Item -Path (Join-Path $root 'server.js') -Destination $stageDir
Copy-Item -Path (Join-Path $root 'package.json') -Destination $stageDir
Copy-Item -Path (Join-Path $root 'src') -Destination $stageDir -Recurse
Copy-Item -Path (Join-Path $root 'public') -Destination $stageDir -Recurse
Copy-Item -Path (Join-Path $root 'node_modules') -Destination $stageDir -Recurse

# Copy commercial launchers as start.vbs / stop.vbs
Copy-Item -Path (Join-Path $PSScriptRoot 'app-launcher.vbs') -Destination (Join-Path $stageDir 'start.vbs')
Copy-Item -Path (Join-Path $PSScriptRoot 'app-stop.vbs') -Destination (Join-Path $stageDir 'stop.vbs')

# Bundle portable node.exe so client Windows PCs do not need Node.js installed
$nodeCmd = Get-Command node -ErrorAction Stop
Copy-Item -Path $nodeCmd.Source -Destination (Join-Path $stageDir 'runtime\node.exe')

Write-Host "Staged app and bundled node.exe successfully."

# Compile Setup.exe if Inno Setup (ISCC.exe) is available
$isccCandidates = @(
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "${env:ProgramFiles}\Inno Setup 6\ISCC.exe"
)
$iscc = $isccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
  $cmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($cmd) { $iscc = $cmd.Source }
}

if ($iscc) {
  $issPath = Join-Path $PSScriptRoot 'installer.iss'
  Write-Host "Compiling Setup.exe with $iscc ..."
  & $iscc $issPath
  if ($LASTEXITCODE -ne 0) {
    throw "ISCC.exe failed with exit code $LASTEXITCODE"
  }
  Write-Host "Installer built in $outDir"
} else {
  Write-Host "Inno Setup (ISCC.exe) not found. Staged portable folder is ready at: $stageDir"
  Write-Host "Install Inno Setup 6 and run: ISCC.exe `"$PSScriptRoot\installer.iss`""
}
