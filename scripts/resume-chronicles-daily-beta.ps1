# Windows PowerShell 5.1. Reuses the verified lab and existing local credential file.
param([switch]$EnableHomeLan)

$ErrorActionPreference = 'Stop'
$worktree = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$tmp = Join-Path $env:LOCALAPPDATA 'Temp'
$lab = Join-Path $tmp 'caissa-chronicles-001-b2b7d9fb'
$data = Join-Path $lab 'data'
$pg = Join-Path $env:ProgramFiles 'PostgreSQL\17\bin'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$env:CAISSA_CHRONICLES_LAB_PATH = $lab
$env:CAISSA_CHRONICLES_PG_DEPS = Join-Path $tmp 'caissa-chronicles-driver-76e7b1a7'
$env:CAISSA_LOCAL_TEST_DEPS = Join-Path $tmp 's003-deps-e199fe95'

foreach ($path in @(
    (Join-Path $data 'PG_VERSION'),
    (Join-Path $lab 'local-password'),
    (Join-Path $env:CAISSA_CHRONICLES_PG_DEPS 'node_modules\pg\package.json'),
    (Join-Path $env:CAISSA_LOCAL_TEST_DEPS 'node_modules\chess.js\package.json')
)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local file missing: $path" }
}

$control = & (Join-Path $pg 'pg_controldata.exe') $data
if ($LASTEXITCODE -ne 0 -or -not ($control -match '^[^:]+:\s*7712559543163427012\s*$')) {
    throw 'The existing PostgreSQL data directory is not the Chronicles lab.'
}

function Get-LocalListener([int]$port) {
    @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

$dbListeners = @(Get-LocalListener 45437)
if ($dbListeners.Count -eq 0) {
    & (Join-Path $pg 'pg_ctl.exe') -D $data -l (Join-Path $lab 'postgres.log') -o '-h 127.0.0.1 -p 45437' -w start
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL failed to start.' }
} else {
    & (Join-Path $pg 'pg_ctl.exe') -D $data status | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Port 45437 belongs to another process.' }
    $dbPid = [int](Get-Content -LiteralPath (Join-Path $data 'postmaster.pid') -TotalCount 1)
    if (@($dbListeners | Where-Object { $_.LocalAddress -ne '127.0.0.1' -or $_.OwningProcess -ne $dbPid }).Count) {
        throw 'Unexpected listener on port 45437.'
    }
}

$appListeners = @(Get-LocalListener 4384 | Where-Object { $_.LocalAddress -eq '127.0.0.1' })
if ($appListeners.Count -eq 0) {
    $app = Start-Process -FilePath $node -WorkingDirectory $worktree -WindowStyle Hidden -PassThru `
        -ArgumentList @('--import','./tests/fixtures/tournament-chronicles/online-test-preload.mjs','./scripts/chronicles-daily-beta.mjs','--resume') `
        -RedirectStandardOutput (Join-Path $lab 'daily-beta-resume.stdout.log') `
        -RedirectStandardError (Join-Path $lab 'daily-beta-resume.stderr.log')
} else {
    if ($appListeners.Count -ne 1 -or $appListeners[0].LocalAddress -ne '127.0.0.1') { throw 'Unexpected listener on port 4384.' }
    $owner = $appListeners[0].OwningProcess
    $ownerProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
    if ($ownerProcess.Name -ne 'node.exe' -or $ownerProcess.CommandLine -notmatch 'scripts[/\\]chronicles-daily-beta\.mjs\s+--resume\s*$') {
        throw 'Port 4384 belongs to another process.'
    }
}

$hub = 'http://127.0.0.1:4384'
$ready = $false
$deadline = (Get-Date).AddSeconds(25)
do {
    try {
        $config = Invoke-RestMethod -Uri "$hub/api/online?action=config" -TimeoutSec 2
        $feed = Invoke-RestMethod -Uri "$hub/api/tournament-chronicles?view=daily" -TimeoutSec 2
        $existing = @($feed.events | Where-Object { $_.tournamentId -eq 'd68463a7-e3a0-44d4-b137-ef54f08632f7' })
        $ready = $config.capabilities.dailyTournaments -eq $true -and $existing.Count -eq 1
    } catch {
        $ready = $false
    }
    if (-not $ready) { Start-Sleep -Milliseconds 400 }
} while (-not $ready -and (Get-Date) -lt $deadline)
if (-not $ready) { throw "Daily beta unavailable. Check $lab\daily-beta-resume.stderr.log" }
Write-Output "Daily Hub: $hub/tournaments/daily"
Write-Output "Player A: $hub/__daily/session/a"
Write-Output "Player B: $hub/__daily/session/b"

if ($EnableHomeLan) {
    $activeAdapters = @(Get-NetAdapter | Where-Object Status -eq 'Up' | Select-Object -ExpandProperty InterfaceIndex)
    $addresses = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
        $_.PrefixLength -eq 24 -and $_.AddressState -eq 'Preferred' -and $_.InterfaceIndex -in $activeAdapters
    })
    $lan = $addresses | Where-Object { $_.IPAddress -like '192.168.1.*' -and $_.IPAddress -ne '192.168.1.79' } |
        Select-Object -First 1
    $client = '192.168.1.79'
    if (-not $lan) {
        $lan = $addresses | Where-Object { $_.IPAddress -like '192.168.0.*' -and $_.IPAddress -ne '192.168.0.186' } |
            Select-Object -First 1
        $client = '192.168.0.186'
    }
    if (-not $lan) { throw 'No matching active /24 for Alex_Laptop.' }
    $profile = Get-NetConnectionProfile -InterfaceIndex $lan.InterfaceIndex
    if ($profile.NetworkCategory -ne 'Private') { throw 'The selected network is not a Private Windows network.' }
    $lanIp = $lan.IPAddress
    $lanListeners = @(Get-LocalListener 4384 | Where-Object { $_.LocalAddress -eq $lanIp })
    if ($lanListeners.Count -eq 0) {
        $lanProcess = Start-Process -FilePath $node -WorkingDirectory $worktree -WindowStyle Hidden -PassThru `
            -ArgumentList @('./scripts/chronicles-daily-lan.mjs', $lanIp, $client) `
            -RedirectStandardOutput (Join-Path $lab 'daily-beta-lan.stdout.log') `
            -RedirectStandardError (Join-Path $lab 'daily-beta-lan.stderr.log')
    } else {
        $owner = $lanListeners[0].OwningProcess
        $ownerProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
        $expected = 'scripts[/\\]chronicles-daily-lan\.mjs\s+' + [regex]::Escape($lanIp) + '\s+' + [regex]::Escape($client) + '\s*$'
        if ($lanListeners.Count -ne 1 -or $ownerProcess.Name -ne 'node.exe' -or $ownerProcess.CommandLine -notmatch $expected) {
            throw 'The selected LAN listener belongs to another process.'
        }
    }
    $lanHub = 'http://' + $lanIp + ':4384'
    $ready = $false
    $deadline = (Get-Date).AddSeconds(10)
    do {
        try {
            $lanConfig = Invoke-RestMethod -Uri "$lanHub/api/online?action=config" -TimeoutSec 2
            $ready = $lanConfig.capabilities.dailyTournaments -eq $true
        } catch {
            Start-Sleep -Milliseconds 250
        }
    } while (-not $ready -and (Get-Date) -lt $deadline)
    if (-not $ready) { throw "LAN beta unavailable. Check $lab\daily-beta-lan.stderr.log" }
    Write-Output "Player B on LAN: $lanHub/__daily/session/b"
}
