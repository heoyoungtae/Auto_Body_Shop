#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21): 사무실 Windows PC 안 Hyper-V 가상 PC(우분투)에 설치한다. 설명서: deploy/minipc/README.md 12단계.
# 설치(가상 PC 의 abs 계정, 설정 › 서버 › 대기 서버에 나오는 명령을 그대로 붙여 넣음):
#   bash <(wget -qO- https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/standby.sh) 'ssh-ed25519 AAAA… abs-server-to-standby'
# 그 뒤에는 집 미니 PC 가 Tailscale 로 들어와 이 파일(/opt/abs-standby/standby.sh)을 부른다(root):
#   state   : 상태 한 줄(JSON)
#   init-db : 데이터베이스를 집에서 통째로 복사해 실시간 복제를 시작한다(있던 복제본은 지움)
# 이 가상 PC 는 받기만 한다. 앱은 띄우지 않는다(넘겨받기는 다음 단계).
set -uo pipefail
main() {
export LC_ALL=C.UTF-8 LANG=C.UTF-8
REPO_URL="https://github.com/heoyoungtae/Auto_Body_Shop.git"
BRANCH="claude/project-thread-asspnw"
BASE=/opt/abs-standby
REPO="$BASE/repo"
D="$REPO/deploy"
SLOT=abs_standby
ROLE=abs_replicator
say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m  ✔ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m  ✘ %s\033[0m\n' "$*"; exit 1; }
dc() { docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" "$@"; }

case "${1:-}" in
state)
  db=none
  if [ -f "$BASE/db-ready" ]; then
    if [ -z "$(dc ps -q --status running db 2>/dev/null)" ]; then db=stopped
    else
      w=$(timeout 10 docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" exec -T db psql -U shop -d shop -XtAc "SELECT coalesce((SELECT status FROM pg_stat_wal_receiver LIMIT 1), 'none') || ' ' || pg_is_in_recovery()::text" 2>/dev/null)
      case "$w" in "streaming true") db=streaming ;; *" true") db=connecting ;; *" false") db=primary ;; *) db=starting ;; esac
    fi
  fi
  fp=$(docker volume inspect -f '{{.Mountpoint}}' deploy_files 2>/dev/null)
  eh=""; [ -f "$BASE/primary.env" ] && eh=$(md5sum < "$BASE/primary.env" | cut -c1-32)
  memtotal=$(awk '/^MemTotal:/{print $2}' /proc/meminfo); memavail=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
  jq -nc --arg db "$db" --arg fp "$fp" --arg eh "$eh" --arg host "$(hostname)" \
    --arg disk "$(df -h --output=avail,size /var/lib/docker 2>/dev/null | tail -1 | awk '{print $1" 남음 / "$2}')" \
    --arg mem "$(awk -v t="$memtotal" -v a="$memavail" 'BEGIN{if(t>0)printf "%.1fG 사용 / %.1fG", (t-a)/1048576, t/1048576}')" \
    --arg version "$(git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null)" --arg uptime "$(uptime -p 2>/dev/null)" \
    --arg files "$( [ -n "$fp" ] && du -sh "$fp" 2>/dev/null | cut -f1)" \
    '{db:$db, filesPath:$fp, envHash:$eh, host:$host, disk:$disk, memory:$mem, version:$version, uptime:$uptime, files:$files}'
  ;;

init-db)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  [ -f "$BASE/primary.env" ] || die "집 서버 설정(primary.env)을 아직 받지 못했습니다"
  H=$(sed -n 's/^STANDBY_PRIMARY_HOST=//p' "$BASE/primary.env" | tail -n 1)
  P=$(sed -n 's/^STANDBY_REPL_PASSWORD=//p' "$BASE/primary.env" | tail -n 1)
  DBP=$(sed -n 's/^DB_PASSWORD=//p' "$BASE/primary.env" | tail -n 1)
  [[ "$H" =~ ^100\.[0-9.]+$ ]] && [ -n "$P" ] || die "집 서버 주소·복제 암호가 없습니다(집 서버에서 '집 서버 준비'를 다시)"
  # 지우기 전에 집 데이터베이스 문에 닿는지부터 본다(닿지 않으면 있던 복제본을 그대로 둔다)
  timeout 8 bash -c "exec 3<>/dev/tcp/$H/5432" 2>/dev/null || die "집 서버 데이터베이스 문(${H}:5432)에 닿지 못했습니다. 집 서버의 Tailscale 문이 닫혔거나 이 가상 PC 의 Tailscale 이 끊긴 상태입니다"
  git -C "$REPO" pull -q --ff-only 2>/dev/null
  umask 077
  printf 'DB_PASSWORD=%s\n' "$DBP" > "$D/.env"
  rm -f "$BASE/db-ready"
  echo "$(date '+%F %R') 첫 복사 시작(집 $H)"
  dc stop db >/dev/null 2>&1; dc rm -f db >/dev/null 2>&1
  docker volume rm -f deploy_db >/dev/null 2>&1
  # 집에서 통째로 받아 오고, 받은 뒤에는 집의 변경을 실시간으로 따라가게(복제 슬롯·대기 표시) 적어 둔다
  if ! dc run --rm --no-deps -T -e H="$H" -e PGPASSWORD="$P" --entrypoint bash db -c '
      set -e
      DATA=/var/lib/postgresql/data
      chown postgres:postgres "$DATA"; chmod 700 "$DATA"
      gosu postgres pg_basebackup -d "host=$H port=5432 user='"$ROLE"' application_name='"$SLOT"'" -D "$DATA" -X stream -S '"$SLOT"' -R -c fast
      printf "primary_conninfo = '"'"'host=%s port=5432 user='"$ROLE"' password=%s application_name='"$SLOT"''"'"'\nprimary_slot_name = '"'"''"$SLOT"''"'"'\n" "$H" "$PGPASSWORD" >> "$DATA/postgresql.auto.conf"
      chown postgres:postgres "$DATA/postgresql.auto.conf"'; then
    echo "$(date '+%F %R') 첫 복사 실패(위 줄이 까닭)"; exit 1
  fi
  dc up -d db >/dev/null || { echo "$(date '+%F %R') 복제본을 켜지 못함"; exit 1; }
  for _ in $(seq 1 60); do
    s=$(dc exec -T db psql -U shop -d shop -XtAc "SELECT status FROM pg_stat_wal_receiver" 2>/dev/null)
    [ "$s" = streaming ] && break
    sleep 5
  done
  [ "$s" = streaming ] || { echo "$(date '+%F %R') 켰지만 집과 이어지지 않음(상태: ${s:-모름})"; exit 1; }
  touch "$BASE/db-ready"
  echo "$(date '+%F %R') 첫 복사 끝, 실시간 복제 중"
  ;;

*)
  # ── 설치 ──
  PUB="${1:-}"
  [ "$(id -u)" -ne 0 ] || die "관리자(abs) 계정으로 sudo 없이 실행하세요"
  [[ "$PUB" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]{60,}(\ [A-Za-z0-9._@-]+)?$ ]] || die "집 서버 열쇠가 없습니다. 설정 › 서버 › 대기 서버에 나오는 명령을 통째로 복사해 붙여 넣으세요"
  grep -q Ubuntu /etc/os-release || die "우분투에서만 돌립니다"
  echo "사무실 대기 서버 설치를 시작합니다. 비밀번호를 물으면 이 가상 PC 로그인 비밀번호를 넣으세요(화면에 안 보이는 것이 정상)."
  sudo -v || exit 1

  say "1/6 기본 도구·시간대·절전 끄기·자동 보안 업데이트"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl git rsync jq openssl ca-certificates unattended-upgrades openssh-server >/dev/null
  sudo timedatectl set-timezone Asia/Seoul
  sudo systemctl mask -q sleep.target suspend.target hibernate.target hybrid-sleep.target
  sudo tee /etc/apt/apt.conf.d/52abs-standby >/dev/null <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
CONF
  ok "완료"

  say "2/6 디스크 늘리기(우분투 설치가 절반만 쓴 경우)"
  lv=$(findmnt -no SOURCE / 2>/dev/null)
  if [[ "$lv" == /dev/mapper/* ]] && command -v lvextend >/dev/null; then
    free=$(sudo vgs --noheadings --units g -o vg_free 2>/dev/null | tr -dc 0-9. | cut -d. -f1)
    if [ "${free:-0}" -ge 2 ]; then sudo lvextend -q -r -l +100%FREE "$lv" >/dev/null 2>&1 && ok "늘림"; else ok "이미 다 씀"; fi
  else ok "건너뜀(LVM 아님)"; fi
  ok "$(df -h --output=avail,size / | tail -1 | awk '{print $1" 남음 / "$2}')"

  say "3/6 도커 설치"
  command -v docker >/dev/null || curl -fsSL https://get.docker.com | sudo sh >/dev/null
  sudo systemctl enable -q --now docker
  ok "$(sudo docker --version)"

  say "4/6 Tailscale(집 미니 PC 와 잇는 길)"
  command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sudo sh >/dev/null
  sudo systemctl enable -q --now tailscaled
  if [ "$(sudo tailscale status --json 2>/dev/null | jq -r '.BackendState // ""')" != Running ]; then
    echo "  아래에 나오는 주소를 휴대폰이나 PC 브라우저로 열어, 집 미니 PC 와 같은 계정으로 로그인하세요."
    sudo tailscale up --hostname abs-standby || die "Tailscale 로그인에 실패했습니다. 이 명령을 다시 붙여 넣으세요"
  fi
  ok "연결됨: $(sudo tailscale ip -4 | head -1)"

  say "5/6 앱 코드 내려받기·집 서버 열쇠 넣기"
  sudo mkdir -p "$BASE" && sudo chmod 700 "$BASE"
  if [ -d "$REPO/.git" ]; then sudo git -C "$REPO" pull -q --ff-only || true
  else sudo git clone -q -b "$BRANCH" "$REPO_URL" "$REPO" || die "코드를 받지 못했습니다(인터넷 확인)"; fi
  sudo install -m 700 "$REPO/deploy/standby/standby.sh" "$BASE/standby.sh"
  [ -f "$D/.env" ] || printf 'DB_PASSWORD=standby\n' | sudo tee "$D/.env" >/dev/null
  sudo chmod 600 "$D/.env"
  # 집 미니 PC 만 들어올 수 있게: Tailscale 주소에서, 이 열쇠로만. 다른 일(포트 넘기기 등)은 막는다
  sudo mkdir -p /root/.ssh && sudo chmod 700 /root/.ssh
  sudo touch /root/.ssh/authorized_keys && sudo chmod 600 /root/.ssh/authorized_keys
  sudo sed -i '/abs-server-to-standby\|# abs-standby-home$/d' /root/.ssh/authorized_keys
  echo "from=\"100.64.0.0/10\",no-agent-forwarding,no-X11-forwarding,no-port-forwarding,no-pty ${PUB%% abs-server-to-standby} abs-server-to-standby" | sudo tee -a /root/.ssh/authorized_keys >/dev/null
  if [ "$(sudo sshd -T 2>/dev/null | awk '/^permitrootlogin/{print $2}')" = no ]; then
    echo "PermitRootLogin prohibit-password" | sudo tee /etc/ssh/sshd_config.d/60-abs-standby.conf >/dev/null
    sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd 2>/dev/null
  fi
  sudo systemctl enable -q --now ssh 2>/dev/null || true
  ok "집 미니 PC 열쇠를 넣었습니다"

  say "6/6 데이터베이스 자리 만들기"
  sudo docker pull -q postgres:17 >/dev/null
  sudo docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" create db >/dev/null 2>&1
  sudo touch /etc/abs-standby
  ok "$(sudo docker volume ls -q | grep -c '^deploy_') 개 저장 공간 준비"

  cat <<DONE

==================================================================
 설치 끝. 이제 집 미니 PC 가 5분 안에 들어와서
   ① 서버 설정을 보내고 ② 데이터베이스를 통째로 복사해 실시간 복제를 시작하고
   ③ 사진을 보냅니다(처음에는 사진 양에 따라 몇 시간).
 진행은 앱 설정 › 서버 › 대기 서버에서 봅니다. 이 창은 닫아도 됩니다.
 이 가상 PC 주소: $(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
==================================================================
DONE
  ;;
esac
}
main "$@"; exit $?
