# scripts/auto-update.ps1
#
# Keeps an unpacked Gruper install in sync with origin/main. Run it on a schedule
# (see install-auto-update.ps1). When origin/main has new commits it fast-forwards,
# rebuilds into dist\chrome-mv3, and the running extension notices the new
# version.json and reloads itself.
#
# Safe by design:
#   - does nothing when the build already matches origin/main
#   - skips if the working tree has local changes or a fast-forward isn't possible
#   - keeps a copy of the previous build and restores it if the build fails
#   - after a failed build, waits 10 minutes before retrying the same commit
#   - only one instance runs at a time
param([string]$RepoDir = (Split-Path -Parent $PSScriptRoot))

$ErrorActionPreference = 'Stop'
$log = Join-Path $env:LOCALAPPDATA 'gruper-auto-update.log'
$retryAfterMinutes = 10

function Write-Log([string]$Message) {
    $line = "$(Get-Date -Format 's') $Message"
    Add-Content -Path $log -Value $line
    # Keep the log small.
    if ((Get-Item $log).Length -gt 200KB) {
        Get-Content $log -Tail 200 | Set-Content $log
    }
}

# Run a native command, throwing if it exits non-zero.
function Invoke-Native([string]$What, [scriptblock]$Command) {
    $out = & $Command 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE): $($out.Trim())" }
    return $out
}

$mutex = New-Object System.Threading.Mutex($false, 'Global\gruper-auto-update')
if (-not $mutex.WaitOne(0)) { exit 0 }

try {
    Set-Location $RepoDir
    $statePath = Join-Path $RepoDir '.git\gruper-auto-update.json'
    $state = if (Test-Path $statePath) { Get-Content $statePath -Raw | ConvertFrom-Json } else { $null }
    function Save-State($built, $failedCommit, $failedAt) {
        @{ built = $built; failedCommit = $failedCommit; failedAt = $failedAt } | ConvertTo-Json | Set-Content $statePath
    }

    Invoke-Native 'git fetch' { git fetch origin main --quiet } | Out-Null
    $head   = (Invoke-Native 'git rev-parse HEAD'        { git rev-parse HEAD }).Trim()
    $remote = (Invoke-Native 'git rev-parse origin/main' { git rev-parse origin/main }).Trim()

    if ($head -ne $remote) {
        if (git status --porcelain --untracked-files=no) {
            Write-Log "Update available ($($remote.Substring(0,7))) but the working tree has local changes; skipped."
            $global:LASTEXITCODE = 0; exit 0
        }
        Invoke-Native 'git merge --ff-only' { git merge --ff-only origin/main --quiet } | Out-Null
        Write-Log "Updated $($head.Substring(0,7)) -> $($remote.Substring(0,7))."
        $changed = (Invoke-Native 'git diff' { git diff --name-only $head $remote }) -split "`n" | ForEach-Object { $_.Trim() }
        $head = $remote
    } else {
        $changed = @()
    }

    # Nothing to build when the last successful build already is this commit.
    if ($state -and $state.built -eq $head) { $global:LASTEXITCODE = 0; exit 0 }

    # Don't hammer a commit that just failed to build.
    if ($state -and $state.failedCommit -eq $head -and $state.failedAt) {
        $minutes = ((Get-Date) - [datetime]$state.failedAt).TotalMinutes
        if ($minutes -lt $retryAfterMinutes) { $global:LASTEXITCODE = 0; exit 0 }
    }

    # Install dependencies only when they could have changed.
    $needInstall = -not (Test-Path (Join-Path $RepoDir 'node_modules')) -or
                   ($changed -contains 'package.json') -or ($changed -contains 'bun.lock')

    # Back up the current build, build, and restore the backup if the build fails.
    $dist   = Join-Path $RepoDir 'dist'
    $backup = Join-Path $RepoDir 'dist.bak'
    if (Test-Path $dist) {
        robocopy $dist $backup /MIR /NFL /NDL /NJH /NJS /NP | Out-Null   # exit codes < 8 are success
    }
    try {
        if ($needInstall) {
            if (Get-Command bun -ErrorAction SilentlyContinue) {
                Invoke-Native 'bun install' { bun install } | Out-Null
            } else {
                Invoke-Native 'npm install' { npm install --no-package-lock } | Out-Null
            }
            Write-Log 'Installed dependencies.'
        }
        Invoke-Native 'build' { npx --no-install wxt build } | Out-Null
        Save-State $head $null $null
        Write-Log "Build of $($head.Substring(0,7)) succeeded; the extension will reload itself within about a minute."
    } catch {
        $firstLine = ($_.Exception.Message -split "`n")[0]
        Write-Log "Build of $($head.Substring(0,7)) failed, restoring the previous build. $firstLine"
        if (Test-Path $backup) { robocopy $backup $dist /MIR /NFL /NDL /NJH /NJS /NP | Out-Null }
        Save-State $(if ($state) { $state.built } else { $null }) $head (Get-Date).ToString('s')
    }
    $global:LASTEXITCODE = 0   # robocopy's "files copied" exit code is not an error
}
catch {
    Write-Log "Error: $($_.Exception.Message)"
    exit 1
}
finally {
    $mutex.ReleaseMutex()
}
