# Builds a ready-to-run copy of Void in .\dist and zips it.
# Needs npm (https://nodejs.org) or Bun (https://bun.sh).
# Also makes a setup file if Inno Setup 6 (https://jrsoftware.org) is installed.
param([string]$ElectronZip)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$version = '45.8.3'
$sha256 = 'ecd177071a451c969516cc945187ea1c9dcd5c95804c852081e8d36a994c7600'
$name = "electron-v$version-win32-x64.zip"
$work = Join-Path $PSScriptRoot 'build'
$dist = Join-Path $PSScriptRoot 'dist'
$out = Join-Path $dist 'Void'

function Install-Packages($folder, [string[]]$packages) {
    $tool = Get-Command npm, bun, "$env:USERPROFILE\.bun\bin\bun.exe" -ErrorAction Ignore | Select-Object -First 1
    if (-not $tool) { throw 'Install Node.js or Bun first.' }
    Push-Location $folder
    try {
        # Both tools write progress to the error stream, so only the exit code counts.
        $ErrorActionPreference = 'Continue'
        if ($packages) { & $tool.Source add --ignore-scripts $packages } else { & $tool.Source install --ignore-scripts }
        if ($LASTEXITCODE) { throw "Installing packages failed in $folder" }
    } finally { Pop-Location }
}

New-Item -ItemType Directory -Force $work, $dist | Out-Null
if (-not $ElectronZip) {
    $ElectronZip = Join-Path $work $name
    if (-not (Test-Path $ElectronZip)) {
        Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$version/$name" -OutFile $ElectronZip -UseBasicParsing
    }
}
if ((Get-FileHash $ElectronZip -Algorithm SHA256).Hash -ne $sha256) { throw 'The Electron download is damaged or has been changed.' }

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
Expand-Archive $ElectronZip $out
Rename-Item (Join-Path $out 'electron.exe') 'Void.exe'
Remove-Item (Join-Path $out 'resources\default_app.asar')

$app = Join-Path $out 'resources\app'
New-Item -ItemType Directory $app | Out-Null
Get-ChildItem (Join-Path $PSScriptRoot 'app') -Exclude node_modules | Copy-Item -Destination $app -Recurse
Install-Packages $app

$tools = Join-Path $work 'tools'
New-Item -ItemType Directory -Force $tools | Out-Null
'{"private":true}' | Out-File (Join-Path $tools 'package.json') -Encoding ascii
Install-Packages $tools @('rcedit@5.0.2')
$rcedit = Get-ChildItem (Join-Path $tools 'node_modules\rcedit\bin') -Filter 'rcedit*.exe' | Sort-Object { $_.Name -notmatch 'x64' } | Select-Object -First 1
& $rcedit.FullName (Join-Path $out 'Void.exe') --set-icon (Join-Path $app 'logo.ico') --set-version-string FileDescription Void --set-version-string ProductName Void --set-version-string InternalName Void --set-version-string OriginalFilename Void.exe
if ($LASTEXITCODE) { throw 'Could not set the program name and icon.' }

Copy-Item (Join-Path $PSScriptRoot 'LICENSE') (Join-Path $out 'LICENSE-Void.txt')
Copy-Item (Join-Path $PSScriptRoot 'THIRD-PARTY.md') $out

$release = (Get-Content (Join-Path $app 'package.json') -Raw | ConvertFrom-Json).version
$zip = Join-Path $dist "Void-$release-windows-x64.zip"
if (Test-Path $zip) { Remove-Item $zip }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($out, $zip, 'Optimal', $true)
$iscc = Get-Command ISCC.exe, "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" -ErrorAction Ignore | Select-Object -First 1
if ($iscc) {
    & $iscc.Source /Qp "/DAppVersion=$release" (Join-Path $PSScriptRoot 'installer.iss')
    if ($LASTEXITCODE) { throw 'Making the setup file failed.' }
    $setup = Join-Path $dist "Void-$release-setup.exe"
    "Ready: $setup"
    "SHA256: $((Get-FileHash $setup -Algorithm SHA256).Hash)"
} else { 'Inno Setup 6 is not installed, so no setup file was made.' }
"Ready: $zip"
"SHA256: $((Get-FileHash $zip -Algorithm SHA256).Hash)"
