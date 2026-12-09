#!/usr/bin/env bash
# 도난 대비(대표 2026-12-10 '도난방지 진행하라'): 미니 PC 를 훔쳐 가거나 디스크만 빼 가도 고객정보를 읽지 못하게
# 데이터(도커 볼륨 = 데이터베이스·사진·인증서)와 앱 열쇠 파일(.env)을 암호화된 저장 공간으로 옮긴다.
#  - 저장 공간은 /var/lib/abs-vault.img 파일 하나(LUKS2, 쓰는 만큼만 디스크를 차지함). 다시 설치할 필요 없다.
#  - 켜질 때는 이 PC 의 보안 칩(TPM 2.0)이 저절로 연다. 그래서 정전 뒤에도 지금처럼 혼자 다시 켜진다.
#    보안 칩이 다른 PC 로 옮겨 간 디스크에는 열쇠를 내주지 않으므로, 디스크만 빼 가면 열 수 없다.
#  - 보안 칩이 열지 못할 때(BIOS 업데이트·보안 부팅 설정 바뀜)는 복구 열쇠로 연다: sudo bash vault.sh unlock
#  - 외장 백업 디스크의 사진 복사본도 같은 방식으로 암호화한다(열쇠는 위 저장 공간 안에 둔다, backup.sh 가 disk-open 으로 연다).
# 사용(관리자 abs 계정 터미널, 보통은 앱 설정 › 서버 › 도난 대비의 '예약'으로 agent.sh 가 돌린다):
#   sudo bash ~/auto-body-shop/deploy/minipc/vault.sh status     상태(JSON 한 줄)
#   sudo bash ~/auto-body-shop/deploy/minipc/vault.sh on         암호화 켜기(앱이 몇 분~1시간 멈춤). 끝나면 복구 열쇠를 알려 준다
#   sudo bash ~/auto-body-shop/deploy/minipc/vault.sh unlock     보안 칩이 못 열 때 복구 열쇠로 열고 보안 칩에 다시 맡김
#   sudo bash ~/auto-body-shop/deploy/minipc/vault.sh disk-open  외장 백업 디스크의 암호화 사진 칸을 열고 그 경로를 출력(backup.sh 가 씀)
#   sudo bash ~/auto-body-shop/deploy/minipc/vault.sh cleanup    켠 지 하루 지난 옛 암호화 안 된 사본 지우기(agent.sh 가 10분마다)
# 결과 줄: '✔ ...' 성공, '✘ ...' 실패(실패하면 원래대로 되돌리고 끝낸다). 복구 열쇠는 저장 공간 안 keys/recovery.txt 에 두고,
# agent.sh 가 앱에 넘긴 뒤 지운다(앱은 대표가 비밀번호를 다시 넣어야 보여 주고, '적어 두었음'을 누르면 앱에서도 지운다).
set -uo pipefail
main() {
export LC_ALL=C.UTF-8 LANG=C.UTF-8
DEPLOY="$(cd "$(dirname "$0")/.." && pwd)"
IMG=/var/lib/abs-vault.img
NAME=abs-vault
MNT=/srv/abs-vault
KEYS="$MNT/keys"
UNIT='systemd-cryptsetup@abs\x2dvault.service'
DROPIN=/etc/systemd/system/docker.service.d/abs-vault.conf
TAG='# abs-vault(도난 대비)'
BUSY=/run/abs-vault.busy
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
[ "$(id -u)" -eq 0 ] || { echo "sudo 를 붙여 실행하세요: sudo bash $0 ${1:-}"; return 1; }
ROOT=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null); [ -n "$ROOT" ] || ROOT=/var/lib/docker
VOLS="$ROOT/volumes"
PLAIN="$ROOT/volumes.abs-plain"
csetup() { if [ -x /usr/bin/systemd-cryptsetup ]; then echo /usr/bin/systemd-cryptsetup; else echo /usr/lib/systemd/systemd-cryptsetup; fi; }
is_on() { grep -q "^$NAME " /etc/crypttab 2>/dev/null && [ -f "$IMG" ]; }
mounted() { mountpoint -q "$MNT" && mountpoint -q "$VOLS"; }
tpm_ok() { [ -e /dev/tpmrm0 ] && [ "$(cat /sys/class/tpm/tpm0/tpm_version_major 2>/dev/null)" = 2 ]; }

case "${1:-status}" in
status)
  # agent.sh 가 10분마다 읽어 앱에 보낸다
  local on=false mnt=false tpm=false plain=false disk=""
  is_on && on=true; mounted && mnt=true; tpm_ok && tpm=true
  [ -d "$PLAIN" ] || [ -f "$DEPLOY/.env.abs-plain" ] && plain=true
  if [ -n "$(sed -n 's/^BACKUP_COPY_DIR=//p' "$DEPLOY/.env" 2>/dev/null)" ]; then
    local bdir; bdir=$(sed -n 's/^BACKUP_COPY_DIR=//p' "$DEPLOY/.env")
    if [ -f "$bdir/abs-files.img" ]; then disk=on; elif [ -d "$bdir/files" ]; then disk=plain; else disk=none; fi
  fi
  printf '{"on":%s,"mounted":%s,"tpm":%s,"plainLeft":%s,"disk":"%s"}\n' "$on" "$mnt" "$tpm" "$plain" "$disk"
  return 0 ;;

cleanup)
  # 켠 뒤 하루는 옛 사본을 남겨 둔다(문제가 생기면 되돌릴 수 있게). 그 뒤 지운다
  is_on && mounted || return 0
  local mark="$KEYS/on-at"; [ -f "$mark" ] || return 0
  [ -n "$(find "$mark" -mmin +1440 2>/dev/null)" ] || return 0
  if [ -d "$PLAIN" ]; then rm -rf --one-file-system "$PLAIN" && log "옛 암호화 안 된 데이터 사본을 지웠습니다"; fi
  [ -f "$DEPLOY/.env.abs-plain" ] && shred -u "$DEPLOY/.env.abs-plain" 2>/dev/null
  fstrim -a >/dev/null 2>&1 || true
  return 0 ;;

disk-open)
  # 외장 백업 디스크의 암호화 사진 칸. 처음이면 만든다. 성공하면 열린 경로를 출력한다
  is_on && mounted || return 1
  local bdir; bdir=$(sed -n 's/^BACKUP_COPY_DIR=//p' "$DEPLOY/.env" 2>/dev/null)
  [ -n "$bdir" ] && [ -d "$bdir" ] && [ -w "$bdir" ] || return 1
  local dimg="$bdir/abs-files.img" dname=abs-backup-files dmnt=/mnt/abs-backup-files dkey="$KEYS/backup-disk.key"
  if mountpoint -q "$dmnt"; then echo "$dmnt"; return 0; fi
  if [ ! -f "$dimg" ]; then
    [ -f "$dkey" ] || { umask 077; head -c 64 /dev/urandom > "$dkey"; }
    local total; total=$(df -B1 --output=size "$bdir" | tail -1 | tr -dc 0-9)
    truncate -s $((total * 85 / 100)) "$dimg" && chmod 600 "$dimg" || return 1
    cryptsetup luksFormat -q --type luks2 --key-file "$dkey" "$dimg" >/dev/null || { rm -f "$dimg"; return 1; }
    cryptsetup open --key-file "$dkey" --allow-discards "$dimg" "$dname" >/dev/null || { rm -f "$dimg"; return 1; }
    mkfs.ext4 -q -E nodiscard -L ABS-BACKUP-FILES "/dev/mapper/$dname" || { cryptsetup close "$dname"; rm -f "$dimg"; return 1; }
  else
    [ -f "$dkey" ] || return 1
    [ -e "/dev/mapper/$dname" ] || cryptsetup open --key-file "$dkey" --allow-discards "$dimg" "$dname" >/dev/null || return 1
  fi
  mkdir -p "$dmnt" && mount -o discard "/dev/mapper/$dname" "$dmnt" || return 1
  mkdir -p "$dmnt/files" && chmod 700 "$dmnt"
  echo "$dmnt"
  return 0 ;;

unlock)
  # 보안 칩이 열지 못했을 때(BIOS 업데이트 등). 복구 열쇠를 넣으면 열고, 보안 칩에 다시 맡기고, 앱을 띄운다
  is_on || { echo "도난 대비가 켜져 있지 않습니다"; return 1; }
  local loop
  if ! [ -e "/dev/mapper/$NAME" ]; then
    echo "복구 열쇠(앱에서 적어 둔 8묶음 글자, 예: abcd... - ...)를 넣으세요."
    loop=$(losetup -j "$IMG" | cut -d: -f1 | head -1); [ -n "$loop" ] || loop=$(losetup -f --show "$IMG")
    cryptsetup open --allow-discards "$loop" "$NAME" || { echo "✘ 열지 못했습니다. 복구 열쇠를 다시 확인하세요"; return 1; }
  fi
  loop=$(cryptsetup status "$NAME" | awk '/device:/{print $2}')
  echo "보안 칩에 다시 맡깁니다. 복구 열쇠를 한 번 더 넣으세요."
  systemd-cryptenroll --wipe-slot=tpm2 --tpm2-device=auto --tpm2-pcrs=7 "$loop" || echo "주의: 보안 칩에 맡기지 못했습니다. 다음에 켤 때도 이 명령이 필요합니다"
  mount -a; systemctl daemon-reload; systemctl start docker
  cd "$DEPLOY" && start_app && echo "✔ 열었습니다. 앱이 다시 열립니다" || echo "✘ 열었지만 앱이 열리지 않습니다. 서버 설명서 '도난 대비'를 보세요"
  return 0 ;;

on) ;;
*) echo "사용: vault.sh status|on|unlock|disk-open|cleanup"; return 1 ;;
esac

# ---------- on: 암호화 켜기 ----------
if is_on; then
  if mounted; then log "✔ 이미 도난 대비가 켜져 있습니다"; return 0; fi
  log "✘ 도난 대비는 켜져 있지만 저장 공간이 열려 있지 않습니다. sudo bash $0 unlock 으로 여세요"; return 1
fi
tpm_ok || { log "✘ 이 PC 에서 보안 칩(TPM 2.0)을 찾지 못했습니다. BIOS 의 Security › PTT(Intel Platform Trust Technology)를 켜고 다시 예약하세요"; return 1; }
[ -d "$VOLS" ] || { log "✘ 데이터 폴더($VOLS)가 없습니다"; return 1; }
cd "$DEPLOY" || return 1
[ -f .env ] && [ ! -L .env ] || { log "✘ 앱 설정 파일(.env)을 찾지 못했습니다"; return 1; }
set -a; . ./.env; set +a

log "필요한 프로그램 설치"
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq cryptsetup tpm2-tools rsync >/dev/null 2>&1
apt-cache show systemd-cryptsetup >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd-cryptsetup >/dev/null 2>&1
command -v cryptsetup >/dev/null && command -v systemd-cryptenroll >/dev/null && [ -x "$(csetup)" ] || { log "✘ 암호화 프로그램(cryptsetup·systemd-cryptenroll)을 설치하지 못했습니다(인터넷 확인)"; return 1; }
systemd-cryptenroll --tpm2-device=list 2>/dev/null | grep -q /dev/ || { log "✘ 보안 칩(TPM)을 쓸 수 없습니다(systemd-cryptenroll --tpm2-device=list 에 안 보임)"; return 1; }

# 자리: 옮기는 동안 잠깐 두 벌이 되므로 지금 데이터의 1.2배 + 10GB 가 비어 있어야 한다
local used free total
used=$(du -sxb "$VOLS" 2>/dev/null | cut -f1); used=${used:-0}
free=$(df -B1 --output=avail "$(dirname "$IMG")" | tail -1 | tr -dc 0-9)
total=$(df -B1 --output=size "$(dirname "$IMG")" | tail -1 | tr -dc 0-9)
if [ "$free" -lt $((used * 12 / 10 + 10 * 1024 * 1024 * 1024)) ]; then
  log "✘ 디스크 자리가 모자랍니다(데이터 $((used / 1024 / 1024 / 1024))GB, 빈 자리 $((free / 1024 / 1024 / 1024))GB)"; return 1
fi

touch "$BUSY"
local KEYF LOOP=""
KEYF=$(mktemp /run/abs-vault.XXXXXX); chmod 600 "$KEYF"; head -c 64 /dev/urandom > "$KEYF"
# 실패하면 처음 상태로: 서비스 정의·저장 공간 지우고 원래 데이터로 앱 띄우기
undo() {
  log "되돌리는 중: $1"
  systemctl stop docker.socket docker >/dev/null 2>&1
  mountpoint -q "$VOLS" && umount "$VOLS"
  if [ -d "$PLAIN" ]; then rmdir "$VOLS" 2>/dev/null; mv "$PLAIN" "$VOLS"; fi
  if [ -L "$DEPLOY/.env" ] && [ -f "$DEPLOY/.env.abs-plain" ]; then rm -f "$DEPLOY/.env"; mv "$DEPLOY/.env.abs-plain" "$DEPLOY/.env"; fi
  sed -i "/abs-vault/d" /etc/fstab /etc/crypttab 2>/dev/null
  rm -f "$DROPIN"; systemctl daemon-reload
  mountpoint -q "$MNT" && umount "$MNT"
  systemctl stop "$UNIT" >/dev/null 2>&1; [ -e "/dev/mapper/$NAME" ] && cryptsetup close "$NAME"
  for l in $(losetup -j "$IMG" | cut -d: -f1); do losetup -d "$l"; done
  rm -f "$IMG"
  systemctl start docker
  start_app >/dev/null 2>&1
  rm -f "$KEYF" "$BUSY"
  log "✘ $1. 원래대로 되돌렸습니다(데이터는 그대로입니다)"
}

log "올리기 전 백업(데이터베이스)"
dir="$HOME/backups"; mkdir -p "$dir"; chmod 700 "$dir"
stamp=$(TZ=Asia/Seoul date +%Y%m%d-%H%M)
if ! docker compose exec -T db pg_dump -U shop -d shop --no-owner | gzip | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE > "$dir/db-before-vault-$stamp.sql.gz.enc" || [ ! -s "$dir/db-before-vault-$stamp.sql.gz.enc" ]; then
  rm -f "$KEYF" "$BUSY"; log "✘ 백업에 실패해 시작하지 않았습니다"; return 1
fi

log "암호화 저장 공간 만들기"
truncate -s $((total * 85 / 100)) "$IMG" && chmod 600 "$IMG" || { undo "저장 공간 파일을 만들지 못함"; return 1; }
cryptsetup luksFormat -q --type luks2 --key-file "$KEYF" "$IMG" >/dev/null || { undo "암호화 형식 만들기 실패"; return 1; }
LOOP=$(losetup -f --show "$IMG") || { undo "저장 공간 연결 실패"; return 1; }
systemd-cryptenroll --unlock-key-file="$KEYF" --tpm2-device=auto --tpm2-pcrs=7 "$LOOP" >/dev/null 2>&1 || { undo "보안 칩에 열쇠 맡기기 실패"; return 1; }
local rec
rec=$(systemd-cryptenroll --unlock-key-file="$KEYF" --recovery-key "$LOOP" 2>&1 | grep -oE '([cbdefghijklnrtuv]{8}-){7}[cbdefghijklnrtuv]{8}' | head -1)
[ -n "$rec" ] || { undo "복구 열쇠 만들기 실패"; return 1; }
cryptsetup open --key-file "$KEYF" --allow-discards "$LOOP" "$NAME" && mkfs.ext4 -q -E nodiscard -L ABS-VAULT "/dev/mapper/$NAME" || { undo "저장 공간 포맷 실패"; return 1; }
cryptsetup close "$NAME"; losetup -d "$LOOP"; LOOP=""

# 켤 때 쓰는 길 그대로 시험: crypttab → 보안 칩으로 열기 → 마운트. 여기서 안 열리면 켤 때도 안 열리므로 멈춘다
log "보안 칩으로 저절로 열리는지 시험"
mkdir -p "$MNT"
sed -i "/abs-vault/d" /etc/crypttab /etc/fstab 2>/dev/null
echo "$NAME $IMG none tpm2-device=auto,discard,nofail $TAG" >> /etc/crypttab
echo "/dev/mapper/$NAME $MNT ext4 defaults,discard,nofail 0 2 $TAG" >> /etc/fstab
systemctl daemon-reload
systemctl start "$UNIT" >/dev/null 2>&1 && [ -e "/dev/mapper/$NAME" ] || { undo "보안 칩으로 저절로 열리지 않음"; return 1; }
mount "$MNT" || { undo "저장 공간 마운트 실패"; return 1; }
# 처음 만든 임시 열쇠는 지운다. 이제 보안 칩과 복구 열쇠로만 열린다
cryptsetup luksKillSlot -q "$IMG" 0 >/dev/null 2>&1 || { undo "임시 열쇠 지우기 실패"; return 1; }
rm -f "$KEYF"
mkdir -p "$KEYS" "$MNT/env" "$MNT/docker-volumes"; chmod 700 "$KEYS" "$MNT/env"
( umask 077; echo "$rec" > "$KEYS/recovery.txt" )

log "앱을 멈추고 데이터 옮기기(사진이 많으면 오래 걸립니다)"
systemctl stop docker.socket docker || { undo "앱 멈추기 실패"; return 1; }
rsync -aHAX --numeric-ids "$VOLS/" "$MNT/docker-volumes/" || { undo "데이터 옮기기 실패"; return 1; }
[ -z "$(rsync -aHAXn --numeric-ids --itemize-changes "$VOLS/" "$MNT/docker-volumes/" | head -1)" ] || { undo "옮긴 데이터가 원래와 다름"; return 1; }
cp -p "$DEPLOY/.env" "$MNT/env/.env" && cmp -s "$DEPLOY/.env" "$MNT/env/.env" || { undo "설정 파일 옮기기 실패"; return 1; }

log "새 자리로 바꾸기"
mv "$VOLS" "$PLAIN" && mkdir "$VOLS" || { undo "옛 데이터 자리 바꾸기 실패"; return 1; }
echo "$MNT/docker-volumes $VOLS none bind,nofail,x-systemd.requires-mounts-for=$MNT 0 0 $TAG" >> /etc/fstab
mkdir -p "$(dirname "$DROPIN")"
printf '[Unit]\n# 도난 대비: 암호화 저장 공간이 열려야 도커를 띄운다(빈 데이터로 앱이 뜨지 않게)\nRequiresMountsFor=%s %s\n' "$MNT" "$VOLS" > "$DROPIN"
systemctl daemon-reload
mount "$VOLS" || { undo "데이터 자리 연결 실패"; return 1; }
mv "$DEPLOY/.env" "$DEPLOY/.env.abs-plain" && ln -s "$MNT/env/.env" "$DEPLOY/.env" || { undo "설정 파일 자리 바꾸기 실패"; return 1; }
systemctl start docker || { undo "도커 다시 켜기 실패"; return 1; }
if ! start_app; then undo "옮긴 데이터로 앱이 열리지 않음"; return 1; fi
date +%s > "$KEYS/on-at"
rm -f "$BUSY"
log "✔ 도난 대비를 켰습니다. 데이터와 설정 파일이 암호화된 저장 공간에 있습니다. 앱에서 복구 열쇠를 적어 두세요"
}

# 앱 띄우고 열리는지 확인(최대 5분). update.sh 와 같은 서비스 목록
start_app() {
  cd "$DEPLOY" || return 1
  docker compose up -d db app jobs clamav >/dev/null 2>&1
  if grep -q '^DIRECT=1' .env 2>/dev/null; then docker compose up -d caddy >/dev/null 2>&1; elif grep -q '^TUNNEL_TOKEN=.\+' .env 2>/dev/null; then docker compose up -d tunnel >/dev/null 2>&1; fi
  local code
  for _ in $(seq 1 60); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login || true)
    case "$code" in 2*|3*) return 0 ;; esac
    sleep 5
  done
  return 1
}
main "$@"; exit $?
