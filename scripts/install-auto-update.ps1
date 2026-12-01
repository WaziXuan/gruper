# scripts/install-auto-update.ps1
#
# Registers a scheduled task that runs auto-update.ps1 every minute for the current
# user (no admin rights needed). Safe to run again: it replaces the existing task.
#
#   Install:    powershell -ExecutionPolicy Bypass -File scripts\install-auto-update.ps1
#   Remove:     Unregister-ScheduledTask -TaskName 'Gruper Auto Update' -Confirm:$false
#   Check log:  Get-Content $env:LOCALAPPDATA\gruper-auto-update.log -Tail 20
$ErrorActionPreference = 'Stop'

$taskName = 'Gruper Auto Update'
$script   = Join-Path $PSScriptRoot 'auto-update.ps1'
$repoDir  = Split-Path -Parent $PSScriptRoot

# conhost --headless runs PowerShell with no window, so there's no flash every minute.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument (
    "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`" -RepoDir `"$repoDir`"")

$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
    -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null

Write-Host "Registered '$taskName': checks $repoDir against origin/main every minute."
