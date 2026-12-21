# 사무실 대기 서버 확인 창 띄우기(대표 2026-12-22). 사무실 Windows PC 에 한 번 깔면, Windows 에 로그인해 있는 동안
# 본래 서버(집 미니 PC)가 끊기거나 고장 나면 몇 초 안에 브라우저로 대기 서버 화면(http://192.168.77.10:8088)을 저절로 연다.
# 깔기(보통 PowerShell, 관리자 아니어도 됨):
#   irm https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/office-watch.ps1 -OutFile $env:TEMP\office-watch.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\office-watch.ps1 -Install
# 지우기: 같은 명령 끝의 -Install 대신 -Remove
param([switch]$Install, [switch]$Remove, [string]$Url = 'http://192.168.77.10:8088/state.json')
$ErrorActionPreference = 'Stop'
$Dir = Join-Path $env:LOCALAPPDATA 'abs-standby'
$Me = Join-Path $Dir 'office-watch.ps1'
$Task = 'abs-standby-watch'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $Task -Confirm:$false -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*office-watch.ps1*' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Write-Host '확인 창 띄우기를 지웠습니다.' -ForegroundColor Green
  exit 0
}

if ($Install) {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  Copy-Item -Force $PSCommandPath $Me
  $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Me`""
  $trg = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $Task -Action $act -Trigger $trg -Settings $set -Description '사무실 대기 서버: 본래 서버가 끊기면 확인 창을 띄움' -Force | Out-Null
  Start-ScheduledTask -TaskName $Task
  try { $s = Invoke-RestMethod -Uri $Url -TimeoutSec 5; Write-Host "대기 서버와 연결됨(지금 확인 창 필요: $($s.alert))" -ForegroundColor Green }
  catch { Write-Host '주의: 지금은 대기 서버(가상 PC)에 닿지 않습니다. 가상 PC 가 켜져 있는지 확인하세요(켜지면 저절로 이어집니다).' -ForegroundColor Yellow }
  Write-Host '깔았습니다. Windows 에 로그인할 때마다 저절로 켜집니다.' -ForegroundColor Green
  exit 0
}

# 감시: 5초마다 묻고, 새 끊김이면 한 번만 창을 연다(같은 끊김에 창이 계속 열리지 않게)
$last = ''
while ($true) {
  try {
    $s = Invoke-RestMethod -Uri $Url -TimeoutSec 3
    if ($s.alert -and $s.episode -and $s.episode -ne $last) {
      $last = $s.episode
      Start-Process $s.url
    }
  } catch { }
  Start-Sleep -Seconds 5
}
