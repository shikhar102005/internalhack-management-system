[CmdletBinding()]
param([string]$TaskName = 'VITSY VTOP Events Sync')

$ErrorActionPreference = 'Stop'
$checkout = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$node = (Get-Command node.exe -ErrorAction Stop).Source
$syncScript = Join-Path $PSScriptRoot 'vtop-events.mjs'
$timetableScript = Join-Path $PSScriptRoot 'vtop-timetable.mjs'
$quote = { param([string]$Value) "'" + $Value.Replace("'", "''") + "'" }
$nodeCommand = '& ' + (& $quote $node) + ' '
$command = $nodeCommand + (& $quote $syncScript) + '; $eventStatus = $LASTEXITCODE; ' +
  $nodeCommand + (& $quote $timetableScript) + ' --scheduled; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; exit $eventStatus'
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))

$action = New-ScheduledTaskAction -Execute (Get-Command powershell.exe).Source `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded" -WorkingDirectory $checkout
$trigger = New-ScheduledTaskTrigger -Daily -At '08:00'
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
  -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 8)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal `
  -Settings $settings -Description 'Runs the local, read-only VTOP refresh for events and separately connected student timetables.' -Force | Out-Null
Get-ScheduledTaskInfo -TaskName $TaskName | Select-Object TaskName, NextRunTime
