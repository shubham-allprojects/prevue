# Starts the Prevue API and web app with one command.
#
# Usage, from the repository root:
#   powershell -ExecutionPolicy Bypass -File .\scripts\start-prevue.ps1
#
# Optional switches:
#   -Dev          Run the web app in development mode with hot reload
#   -Foreground   Keep both services in this window (same as pnpm dev)
#   -NoBrowser    Skip opening http://localhost:3100
#   -SkipInstall  Skip pnpm install, Prisma, and Playwright setup

[CmdletBinding()]
param(
    [switch]$Dev,
    [switch]$Foreground,
    [switch]$NoBrowser,
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ApiRoot = Join-Path $RepoRoot 'apps\api'
$WebRoot = Join-Path $RepoRoot 'apps\web'
$WebUrl = 'http://localhost:3100'
$ApiHealthUrl = 'http://localhost:3101/health'
$MinNode = [version]'24.15.0'
$MinPnpm = [version]'12.0.0'

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Message)
    Write-Host "    $Message" -ForegroundColor Green
}

function Fail {
    param([string]$Message)
    Write-Host ""
    Write-Host $Message -ForegroundColor Red
    exit 1
}

function Get-CommandPath {
    param([string]$Name)
    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($null -eq $command) {
        return $null
    }
    return $command.Source
}

function ConvertTo-PlainVersion {
    param([string]$Text)
    $clean = ($Text -replace '^v', '').Trim()
    if ($clean -match '^(\d+\.\d+\.\d+)') {
        return [version]$Matches[1]
    }
    if ($clean -match '^(\d+\.\d+)') {
        return [version]"$($Matches[1]).0"
    }
    Fail "Could not read version from '$Text'."
}

function Get-PnpmCommand {
    $cmd = Get-CommandPath 'pnpm.cmd'
    if ($cmd) {
        return $cmd
    }
    $pnpm = Get-CommandPath 'pnpm'
    if ($pnpm) {
        return $pnpm
    }
    Fail 'pnpm was not found. Install pnpm 12 or newer, then run this script again.'
}

function Invoke-Pnpm {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [string]$WorkingDirectory = $RepoRoot
    )
    Push-Location $WorkingDirectory
    try {
        & $script:PnpmCmd @Arguments
        if ($LASTEXITCODE -ne 0) {
            Fail "pnpm $($Arguments -join ' ') failed with exit code $LASTEXITCODE."
        }
    }
    finally {
        Pop-Location
    }
}

function Test-HttpOk {
    param([string]$Url)
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
        return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400)
    }
    catch {
        return $false
    }
}

function Wait-HttpOk {
    param(
        [string]$Url,
        [string]$Name,
        [int]$TimeoutSec = 90
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (Test-HttpOk $Url) {
            Write-Ok "$Name is ready at $Url"
            return
        }
        Start-Sleep -Seconds 1
    }
    Fail "$Name did not become ready at $Url within $TimeoutSec seconds. Check the service window for errors."
}

function Get-ListeningProcessIds {
    param([int]$Port)
    try {
        $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
        return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
    }
    catch {
        $ids = @()
        $lines = netstat -ano | Select-String -Pattern ":$Port\s+.+\s+LISTENING\s+(\d+)$"
        foreach ($line in $lines) {
            if ($line.Matches.Count -gt 0) {
                $ids += [int]$line.Matches[0].Groups[1].Value
            }
        }
        return @($ids | Select-Object -Unique)
    }
}

function Test-PortInUse {
    param([int]$Port)
    return (@(Get-ListeningProcessIds $Port).Count -gt 0)
}

function Ensure-EnvFile {
    param(
        [string]$ExamplePath,
        [string]$TargetPath
    )
    if ((Test-Path $TargetPath) -or -not (Test-Path $ExamplePath)) {
        return
    }
    Copy-Item -LiteralPath $ExamplePath -Destination $TargetPath
    Write-Ok "Created $TargetPath from the example file."
}

function Test-PlaywrightChromium {
    $roots = @()
    if ($env:PLAYWRIGHT_BROWSERS_PATH) {
        $roots += $env:PLAYWRIGHT_BROWSERS_PATH
    }
    $roots += (Join-Path $env:LOCALAPPDATA 'ms-playwright')

    foreach ($root in $roots) {
        if (-not (Test-Path $root)) {
            continue
        }
        $chromium = Get-ChildItem -LiteralPath $root -Directory -Filter 'chromium-*' -ErrorAction SilentlyContinue
        if ($chromium) {
            return $true
        }
    }
    return $false
}

function Start-PrevueWindow {
    param(
        [string]$Title,
        [string]$Filter,
        [string]$RunScript = 'dev'
    )
    $pnpmQuoted = '"' + $script:PnpmCmd + '"'
    $command = "title $Title && cd /d `"$RepoRoot`" && $pnpmQuoted --filter $Filter run $RunScript"
    return Start-Process -FilePath 'cmd.exe' -ArgumentList @('/k', $command) -WorkingDirectory $RepoRoot -PassThru
}

Set-Location -LiteralPath $RepoRoot

Write-Host "Prevue start" -ForegroundColor White
Write-Host "Repository: $RepoRoot"

Write-Step 'Checking Node.js and pnpm'
$nodePath = Get-CommandPath 'node'
if (-not $nodePath) {
    Fail 'Node.js was not found. Install Node.js 24.15 or newer, then run this script again.'
}
$nodeVersion = ConvertTo-PlainVersion ((& node -v) | Out-String)
if ($nodeVersion -lt $MinNode) {
    Fail "Node.js $nodeVersion is installed. Prevue needs Node.js $MinNode or newer."
}
Write-Ok "Node.js $nodeVersion"

$script:PnpmCmd = Get-PnpmCommand
$pnpmVersion = ConvertTo-PlainVersion ((& $script:PnpmCmd -v) | Out-String)
if ($pnpmVersion -lt $MinPnpm) {
    Fail "pnpm $pnpmVersion is installed. Prevue needs pnpm $MinPnpm or newer."
}
Write-Ok "pnpm $pnpmVersion"

$apiAlreadyUp = Test-HttpOk $ApiHealthUrl
$webAlreadyUp = Test-HttpOk $WebUrl
if ($apiAlreadyUp -and $webAlreadyUp) {
    Write-Step 'Prevue is already running'
    Write-Ok "Web: $WebUrl"
    Write-Ok "API health: $ApiHealthUrl"
    if (-not $NoBrowser) {
        Start-Process $WebUrl
    }
    exit 0
}

if ((Test-PortInUse 3101) -and -not $apiAlreadyUp) {
    Fail 'Port 3101 is already in use, and the Prevue API health check did not succeed. Stop the process using that port, then run this script again.'
}
if ((Test-PortInUse 3100) -and -not $webAlreadyUp) {
    Fail 'Port 3100 is already in use, and the Prevue web app did not respond. Stop the process using that port, then run this script again.'
}

if (-not $SkipInstall) {
    Write-Step 'Preparing dependencies and local files'
    $needsInstall = -not (
        (Test-Path (Join-Path $RepoRoot 'node_modules')) -and
        (Test-Path (Join-Path $ApiRoot 'node_modules')) -and
        (Test-Path (Join-Path $WebRoot 'node_modules'))
    )
    if ($needsInstall) {
        Write-Host '    Installing workspace packages...'
        Invoke-Pnpm -Arguments @('install')
    }
    else {
        Write-Ok 'Workspace packages are already installed.'
    }

    Ensure-EnvFile -ExamplePath (Join-Path $ApiRoot '.env.example') -TargetPath (Join-Path $ApiRoot '.env')
    Ensure-EnvFile -ExamplePath (Join-Path $WebRoot '.env.example') -TargetPath (Join-Path $WebRoot '.env')

    Write-Host '    Generating the Prisma client...'
    Invoke-Pnpm -Arguments @('exec', 'prisma', 'generate') -WorkingDirectory $ApiRoot
    Write-Host '    Applying database migrations...'
    Invoke-Pnpm -Arguments @('exec', 'prisma', 'migrate', 'deploy') -WorkingDirectory $ApiRoot
    Write-Ok 'Database is ready.'

    if (Test-PlaywrightChromium) {
        Write-Ok 'Playwright Chromium is already installed.'
    }
    else {
        Write-Host '    Installing Playwright Chromium for scans...'
        Invoke-Pnpm -Arguments @('--filter', '@prevue/api', 'exec', 'playwright', 'install', 'chromium')
        Write-Ok 'Playwright Chromium is installed.'
    }
}

if ($Foreground) {
    Write-Step 'Starting Prevue in this window'
    Write-Host "    Web: $WebUrl"
    Write-Host "    API health: $ApiHealthUrl"
    Write-Host '    Press Ctrl+C to stop both services.'
    Write-Host ""
    if (-not $NoBrowser) {
        Start-Process $WebUrl
    }
    Invoke-Pnpm -Arguments @('dev')
    exit $LASTEXITCODE
}

Write-Step 'Starting services'
if (-not $apiAlreadyUp) {
    $apiProcess = Start-PrevueWindow -Title 'Prevue API' -Filter '@prevue/api'
    Write-Ok "API window started (PID $($apiProcess.Id))."
}
else {
    Write-Ok 'API is already responding.'
}

if (-not $webAlreadyUp) {
    $webScript = 'dev'
    if (-not $Dev) {
        Write-Host '    Building the web app...'
        Invoke-Pnpm -Arguments @('--filter', '@prevue/web', 'run', 'build')
        $webScript = 'start'
    }
    $webProcess = Start-PrevueWindow -Title 'Prevue Web' -Filter '@prevue/web' -RunScript $webScript
    Write-Ok "Web window started (PID $($webProcess.Id))."
}
else {
    Write-Ok 'Web app is already responding.'
}

Write-Step 'Waiting for services'
Wait-HttpOk -Url $ApiHealthUrl -Name 'API'
Wait-HttpOk -Url $WebUrl -Name 'Web'

Write-Step 'Prevue is running'
Write-Host "    Web: $WebUrl"
Write-Host "    API health: $ApiHealthUrl"
Write-Host '    Close the Prevue API and Prevue Web windows to stop the services.'

if (-not $NoBrowser) {
    Start-Process $WebUrl
}
