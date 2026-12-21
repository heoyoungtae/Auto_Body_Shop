#Requires -RunAsAdministrator
# 사무실 대기 서버(대표 2026-12-21): 사무실 Windows PC(Windows 11 Pro)에 Hyper-V 가상 PC(우분투)를 만든다. 설명서: deploy/minipc/README.md 12단계.
# 관리자 PowerShell 에서(시작 단추 오른쪽 클릭 › 터미널(관리자)):
#   irm https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/new-vm.ps1 -OutFile $env:TEMP\new-vm.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\new-vm.ps1
# 하는 일: Hyper-V 켜기 확인 → 이 PC 안쪽 가상 스위치(NAT, 와이파이여도 됨) → 우분투 설치 파일 받기(확인값 검사) → 가상 PC 만들기
#          (메모리 고정, Windows 가 켜지면 로그인 없이 저절로 켜짐, Windows 를 끌 때 가상 PC 도 정상 종료) → 켜고 화면 열기
# 여러 번 돌려도 된다(이미 된 것은 건너뜀).
param([int]$MemoryGB = 6, [int]$Cpu = 4, [int]$DiskGB = 250, [string]$Iso = "")
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Name = 'abs-standby'
$Dir = 'C:\HyperV\abs-standby'
$Rel = 'https://releases.ubuntu.com/26.04.1'
$IsoName = 'ubuntu-26.04.1-live-server-amd64.iso'
function Say($t) { Write-Host "`n> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  OK  $t" -ForegroundColor Green }
function Fail($t) { Write-Host "  X   $t" -ForegroundColor Red; Read-Host 'Enter 를 누르면 닫힙니다' | Out-Null; exit 1 }

Say '1/5 Hyper-V 확인'
$f = Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -ErrorAction SilentlyContinue
if (-not $f) { Fail 'Hyper-V 가 없는 Windows 입니다(Home). 설정 > 시스템 > 정보에서 에디션이 Windows 11 Pro 인지 확인하세요' }
if ($f.State -ne 'Enabled') {
  Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All -NoRestart | Out-Null
  Write-Host '  Hyper-V 를 켰습니다. PC 를 다시 시작한 뒤 이 명령을 한 번 더 실행하세요.' -ForegroundColor Yellow
  Read-Host 'Enter 를 누르면 닫힙니다' | Out-Null; exit 0
}
if (-not (Get-Command New-VM -ErrorAction SilentlyContinue)) { Fail 'Hyper-V 가 아직 준비되지 않았습니다. PC 를 다시 시작한 뒤 다시 실행하세요' }
$ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
if ($ramGB - $MemoryGB -lt 6) { Write-Host "  주의: 이 PC 메모리 ${ramGB}GB 중 ${MemoryGB}GB 를 가상 PC 가 늘 씁니다. 업무 프로그램이 느려지면 알려 주세요." -ForegroundColor Yellow }
$freeGB = [math]::Round((Get-PSDrive C).Free / 1GB)
if ($freeGB -lt 100) { Fail "C 드라이브 남은 공간이 ${freeGB}GB 뿐입니다(100GB 이상 필요)" }
Ok "Hyper-V 켜짐 · 메모리 ${ramGB}GB · C 남은 공간 ${freeGB}GB"

$vm = Get-VM -Name $Name -ErrorAction SilentlyContinue
if ($vm) {
  Ok '가상 PC 가 이미 있습니다. 켜고 화면을 엽니다.'
  if ($vm.State -ne 'Running') { Start-VM -Name $Name }
  vmconnect.exe localhost $Name
  exit 0
}

Say '2/5 가상 스위치(이 PC 안쪽 고정 주소 192.168.77.10, 인터넷은 이 PC 를 거쳐 나감)'
# 사무실 PC 가 와이파이뿐이라(대표 2026-12-21) 공유기에 바로 붙이지 않고 이 PC 안쪽 망(NAT)을 만든다.
# 집 서버와는 Tailscale 로 잇고(밖으로 나가는 연결만), 넘겨받을 때는 클라우드플레어 터널로 열므로 사무실 공유기 설정이 필요 없다.
$SwName = 'ABS-NAT'; $HostIp = '192.168.77.1'; $Prefix = '192.168.77.0/24'
$sw = Get-VMSwitch -Name $SwName -ErrorAction SilentlyContinue
if (-not $sw) { $sw = New-VMSwitch -Name $SwName -SwitchType Internal; Start-Sleep -Seconds 3 }
$ifc = Get-NetAdapter | Where-Object { $_.Name -eq "vEthernet ($SwName)" } | Select-Object -First 1
if (-not $ifc) { Fail "가상 스위치 연결(vEthernet ($SwName))을 찾지 못했습니다. PC 를 다시 시작한 뒤 다시 실행하세요" }
if (-not (Get-NetIPAddress -InterfaceIndex $ifc.ifIndex -IPAddress $HostIp -ErrorAction SilentlyContinue)) {
  Get-NetIPAddress -InterfaceIndex $ifc.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
  New-NetIPAddress -InterfaceIndex $ifc.ifIndex -IPAddress $HostIp -PrefixLength 24 | Out-Null
}
$nat = Get-NetNat -ErrorAction SilentlyContinue
if (-not ($nat | Where-Object { $_.InternalIPInterfaceAddressPrefix -eq $Prefix })) {
  if ($nat) { Fail "이 PC 에 다른 NAT($($nat[0].Name))가 이미 있습니다. 그 화면을 찍어 보내 주세요" }
  New-NetNat -Name $SwName -InternalIPInterfaceAddressPrefix $Prefix | Out-Null
}
Ok "$SwName · 이 PC 192.168.77.1 · 가상 PC 192.168.77.10"

Say '3/5 우분투 설치 파일 받기(약 3GB, 몇 분)'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
if (-not $Iso) { $Iso = Join-Path $Dir $IsoName }
$sums = (Invoke-WebRequest -UseBasicParsing "$Rel/SHA256SUMS").Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
$want = ($sums -split "`n" | Where-Object { $_ -match [regex]::Escape($IsoName) } | Select-Object -First 1) -replace '\s.*$', ''
for ($try = 1; $try -le 2; $try++) {
  if (-not (Test-Path $Iso)) {
    try { Start-BitsTransfer -Source "$Rel/$IsoName" -Destination $Iso -DisplayName 'Ubuntu' }
    catch { Invoke-WebRequest -UseBasicParsing "$Rel/$IsoName" -OutFile $Iso }
  }
  $got = (Get-FileHash $Iso -Algorithm SHA256).Hash.ToLower()
  if ($want -and $got -eq $want.ToLower()) { break }
  Remove-Item $Iso -Force
  if ($try -eq 2) { Fail '내려받은 파일이 깨졌습니다(확인값 다름). 인터넷을 확인한 뒤 다시 실행하세요' }
}
Ok $Iso

Say '4/5 가상 PC 만들기'
New-VM -Name $Name -Generation 2 -MemoryStartupBytes ($MemoryGB * 1GB) -NewVHDPath "$Dir\$Name.vhdx" -NewVHDSizeBytes ($DiskGB * 1GB) -SwitchName $sw.Name -Path $Dir | Out-Null
Set-VMMemory -VMName $Name -DynamicMemoryEnabled $false -StartupBytes ($MemoryGB * 1GB)
Set-VMProcessor -VMName $Name -Count $Cpu
Set-VMFirmware -VMName $Name -EnableSecureBoot On -SecureBootTemplate 'MicrosoftUEFICertificateAuthority'
Add-VMDvdDrive -VMName $Name -Path $Iso
# 디스크가 비어 있는 처음에는 DVD(우분투 설치)로, 설치가 끝나면 디스크로 켜진다
Set-VMFirmware -VMName $Name -BootOrder (Get-VMHardDiskDrive -VMName $Name), (Get-VMDvdDrive -VMName $Name)
# Windows 가 켜지면(로그인 없이) 30초 뒤 저절로 켜고, Windows 를 끌 때 정상 종료한다. 검사점(스냅숏)은 쓰지 않는다(복제와 엉킴)
Set-VM -Name $Name -AutomaticStartAction Start -AutomaticStartDelay 30 -AutomaticStopAction ShutDown -CheckpointType Disabled
Ok "메모리 ${MemoryGB}GB 고정 · CPU $Cpu 개 · 디스크 최대 ${DiskGB}GB(쓰는 만큼만 차지)"

Say '5/5 켜기'
vmconnect.exe localhost $Name
Start-Sleep -Seconds 2
Start-VM -Name $Name
Write-Host ''
Write-Host '  열린 창에 "Press any key to boot from CD or DVD" 가 나오면 바로 아무 키나 누르세요.' -ForegroundColor Yellow
Write-Host '  놓쳤으면 창 위 메뉴 [작업] > [다시 설정] 을 누르고 다시 기다리면 됩니다.' -ForegroundColor Yellow
Write-Host '  그다음은 서버 설명서 12단계의 "우분투 설치" 순서대로 하세요.' -ForegroundColor Yellow
Write-Host '  네트워크 화면에서는 주소를 직접 넣습니다: 192.168.77.10/24, 게이트웨이 192.168.77.1, DNS 1.1.1.1,8.8.8.8' -ForegroundColor Yellow
Read-Host 'Enter 를 누르면 이 창을 닫습니다' | Out-Null
