#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21)의 집 미니 PC 쪽. agent.sh(root)가 부른다. 사람이 직접 돌려도 된다(sudo).
#   prepare : 앱 설정 › 서버 › 대기 서버의 '집 서버 준비' 단추. Tailscale 확인(없으면 설치·로그인 주소), 복제 계정·복제 슬롯·
#             데이터베이스 문(Tailscale 안에서만), 대기 서버에 보낼 열쇠를 만든다. 몇 번 돌려도 같다
#   sync    : 5분마다(agent.sh 가 따로 띄움). 사무실 대기 서버(Tailscale 이름 abs-standby)를 찾아 서버 설정(.env)과 사진을 보내고,
#             데이터베이스 첫 복사가 안 됐거나 끊겨 못 따라잡으면 통째 다시 복사를 시킨다
#   status  : 앱에 알릴 상태 한 줄(JSON)
# 원칙: 집이 주인이다. 대기 서버는 받기만 한다. 사진은 보내기만 하고 대기 서버에서 지우지 않는다(집에서 실수로 지워도 남게).
set -uo pipefail
main() {
export LC_ALL=C.UTF-8 LANG=C.UTF-8
DEPLOY="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DEPLOY" || return 1
set -a; . ./.env; set +a
[ "$(id -u)" = 0 ] || { echo "sudo 로 실행하세요"; return 1; }
OWNER_HOME=$(getent passwd "$(stat -c %U "$(dirname "$DEPLOY")")" | cut -d: -f6)
STATE="${OWNER_HOME:-$HOME}/.server-agent"
mkdir -p "$STATE"
KEY=/root/.ssh/abs_standby
KNOWN=/root/.ssh/abs_standby_known
SLOT=abs_standby
ROLE=abs_replicator
NAME=abs-standby          # 사무실 가상 PC 의 Tailscale 이름(standby.sh 가 정함)
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
psqlc() { docker compose exec -T db psql -U shop -d shop -XtAqc "$1" 2>/dev/null; }
ts_json() { command -v tailscale >/dev/null && timeout 15 tailscale status --json 2>/dev/null; }
ts_state() { ts_json | jq -r '.BackendState // ""' 2>/dev/null; }
my_ts_ip() { timeout 10 tailscale ip -4 2>/dev/null | head -n 1; }
peer() { ts_json | jq -c --arg n "$NAME" '[.Peer // {} | .[] | select((.HostName | ascii_downcase) == $n or ((.DNSName // "") | ascii_downcase | startswith($n + ".")))] | sort_by(.Online | not) | .[0] // empty' 2>/dev/null; }
sshs() { timeout "${T:-60}" ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN" -o ServerAliveInterval=15 "root@$SIP" "$@"; }

case "${1:-status}" in
prepare)
  # 1) Tailscale: 없으면 설치, 로그인 안 됐으면 로그인 주소를 남긴다(대표가 앱에서 눌러 로그인)
  if ! command -v tailscale >/dev/null; then
    log "Tailscale 설치"
    curl -fsSL https://tailscale.com/install.sh | sh >/dev/null 2>&1 || { log "✘ Tailscale 을 설치하지 못했습니다(인터넷 확인)"; return 1; }
  fi
  systemctl enable -q --now tailscaled 2>/dev/null
  if [ "$(ts_state)" != Running ]; then
    # 처음 로그인: 원격 터미널(remote.sh)과 같은 이름·설정. 로그인 주소가 나오면 기다리지 않고 돌아온다
    pkill -f 'tailscale up' 2>/dev/null
    setsid nohup tailscale up --ssh --hostname abs-server > "$STATE/ts-up.log" 2>&1 < /dev/null &
    for i in $(seq 1 20); do grep -q 'https://login.tailscale.com' "$STATE/ts-up.log" 2>/dev/null && break; [ "$(ts_state)" = Running ] && break; sleep 1; done
    if [ "$(ts_state)" != Running ]; then
      log "✘ Tailscale 로그인이 필요합니다: 설정 › 서버 › 대기 서버의 로그인 주소를 눌러 로그인한 뒤 '집 서버 준비'를 한 번 더 누르세요"
      return 2
    fi
  fi
  # 2) 데이터베이스 문: 미니 PC 안(127.0.0.1:5432)으로만 열려 있고, Tailscale 안의 기기에게만 넘긴다(바깥 인터넷에는 안 열림)
  grep -q '127.0.0.1:5432' <<<"$(docker compose port db 5432 2>/dev/null)" || { log "✘ 데이터베이스 문이 아직 없습니다. 오늘 밤 새 버전이 올라간 뒤(또는 설정 › 서버 '지금 새 버전 올리기' 뒤) 다시 누르세요"; return 1; }
  timeout 30 tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432 >/dev/null 2>&1 || { log "✘ Tailscale 에 데이터베이스 문을 열지 못했습니다"; return 1; }
  # 3) 복제 계정(복제만 할 수 있음)·복제 슬롯. 슬롯은 대기 서버가 꺼져 있던 동안의 변경을 10GB 까지 모아 둔다(넘으면 통째 다시 복사)
  if [ -z "${STANDBY_REPL_PASSWORD:-}" ]; then
    STANDBY_REPL_PASSWORD=$(openssl rand -hex 24)
    printf 'STANDBY_REPL_PASSWORD=%s\n' "$STANDBY_REPL_PASSWORD" | bash ./set-env.sh >/dev/null
  fi
  grep -q '^STANDBY_REPL_PASSWORD=.' "$(readlink -f .env)" || { log "✘ 복제 암호를 서버 설정(.env)에 적지 못했습니다"; return 1; }
  psqlc "DO \$\$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='$ROLE') THEN CREATE ROLE $ROLE WITH REPLICATION LOGIN; END IF; END\$\$; ALTER ROLE $ROLE WITH REPLICATION LOGIN PASSWORD '$STANDBY_REPL_PASSWORD';" >/dev/null || { log "✘ 복제 계정을 만들지 못했습니다(데이터베이스가 켜져 있는지 확인)"; return 1; }
  docker compose exec -T db bash -c "grep -q '^host replication $ROLE ' \"\$PGDATA/pg_hba.conf\" || echo 'host replication $ROLE all scram-sha-256' >> \"\$PGDATA/pg_hba.conf\"" || { log "✘ 접속 허용 목록을 고치지 못했습니다"; return 1; }
  psqlc "ALTER SYSTEM SET max_slot_wal_keep_size = '10GB'" >/dev/null
  psqlc "SELECT pg_reload_conf()" >/dev/null
  [ "$(psqlc "SELECT count(*) FROM pg_replication_slots WHERE slot_name='$SLOT'")" = 1 ] || psqlc "SELECT pg_create_physical_replication_slot('$SLOT', true)" >/dev/null
  # 4) 대기 서버에 넣을 열쇠(집 → 대기 서버로 보내기만 함)
  mkdir -p /root/.ssh && chmod 700 /root/.ssh
  [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C abs-server-to-standby -f "$KEY"
  touch "$STATE/standby-ready"
  rm -f "$STATE/standby-sync.json"
  log "✔ 집 서버 준비 끝. 사무실 가상 PC 에서 설치 명령을 실행하세요(설정 › 서버 › 대기 서버에 나옵니다)"
  ;;

sync)
  [ -f "$STATE/standby-ready" ] || return 0
  exec 8>/run/abs-standby-sync.lock
  flock -n 8 || return 0
  out() { jq -nc --arg at "$(date -u +%FT%TZ)" --argjson ok "$1" --arg m "$2" --arg host "${SIP:-}" --argjson st "${VMST:-null}" --arg filesAt "$(cat "$STATE/standby-files-at" 2>/dev/null)" \
    '{at:$at, ok:$ok, message:$m, ip:$host, standby:$st, filesAt:$filesAt}' > "$STATE/standby-sync.json"; log "$([ "$1" = true ] && echo ✔ || echo ✘) $2"; }
  p=$(peer)
  [ -n "$p" ] || { out false "사무실 대기 서버(Tailscale 이름 $NAME)를 아직 찾지 못했습니다"; return 0; }
  SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"$p")
  [ "$(jq -r '.Online' <<<"$p")" = true ] || { out false "사무실 대기 서버가 꺼져 있거나 인터넷이 끊겼습니다"; return 0; }
  VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  [ -n "$VMST" ] || { VMST=null; out false "사무실 대기 서버에 들어가지 못했습니다(설치 명령의 열쇠가 맞는지 확인)"; return 0; }
  # 0) 대기 서버 스크립트를 집 버전에 맞춰 새로 받기(집 버전이 바뀐 뒤 한 번). 고친 내용이 사무실 쪽에도 저절로 들어가게
  vm_mark="$STATE/standby-vm-upd-$(git rev-parse --short=7 HEAD 2>/dev/null)"
  if [ ! -f "$vm_mark" ] && T=120 sshs "git -C /opt/abs-standby/repo pull -q --ff-only && install -m 700 /opt/abs-standby/repo/deploy/standby/standby.sh /opt/abs-standby/standby.sh" >/dev/null 2>&1; then
    rm -f "$STATE"/standby-vm-upd-*; touch "$vm_mark"
  fi
  # 복제 암호가 서버 설정에 없으면(처음 준비 때 적히지 않은 경우) 새로 만들어 적고 복제 계정 암호도 맞춘다
  if [ -z "${STANDBY_REPL_PASSWORD:-}" ]; then
    STANDBY_REPL_PASSWORD=$(openssl rand -hex 24)
    printf 'STANDBY_REPL_PASSWORD=%s\n' "$STANDBY_REPL_PASSWORD" | bash ./set-env.sh >/dev/null
    grep -q "^STANDBY_REPL_PASSWORD=$STANDBY_REPL_PASSWORD\$" "$(readlink -f .env)" || { out false "복제 암호를 서버 설정(.env)에 적지 못했습니다"; return 0; }
    psqlc "ALTER ROLE $ROLE WITH REPLICATION LOGIN PASSWORD '$STANDBY_REPL_PASSWORD'" >/dev/null || { out false "복제 계정 암호를 맞추지 못했습니다(데이터베이스가 켜져 있는지 확인)"; return 0; }
    log "복제 암호를 새로 만들어 적음"
  fi
  # 1) 서버 설정: 집 .env + 집 Tailscale 주소. 바뀐 때만 보낸다(대기 서버가 넘겨받을 때 같은 열쇠로 데이터를 읽어야 함)
  envtmp=$(mktemp /run/abs-standby-env.XXXXXX)
  { cat ./.env; printf '\nSTANDBY_PRIMARY_HOST=%s\n' "$(my_ts_ip)"; } > "$envtmp"
  h=$(md5sum < "$envtmp" | cut -c1-32)
  if [ "$h" != "$(jq -r '.envHash // ""' <<<"$VMST")" ]; then
    T=60 sshs "umask 077; mkdir -p /opt/abs-standby && cat > /opt/abs-standby/primary.env.new && mv -f /opt/abs-standby/primary.env.new /opt/abs-standby/primary.env" < "$envtmp" || { rm -f "$envtmp"; out false "서버 설정을 보내지 못했습니다"; return 0; }
  fi
  rm -f "$envtmp"
  # 2) 데이터베이스: 첫 복사가 안 됐거나, 집 쪽 슬롯이 못 따라잡아 잃은 상태면 통째 다시 복사(대기 서버 쪽 몇 분~수십 분)
  ws=$(psqlc "SELECT coalesce(wal_status, '') FROM pg_replication_slots WHERE slot_name='$SLOT'")
  db=$(jq -r '.db // ""' <<<"$VMST")
  if [ "$ws" = lost ] || [ -z "$ws" ]; then
    log "복제 슬롯 다시 만들기(상태: ${ws:-없음})"
    psqlc "SELECT pg_drop_replication_slot('$SLOT') WHERE EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name='$SLOT' AND NOT active)" >/dev/null
    psqlc "SELECT pg_create_physical_replication_slot('$SLOT', true)" >/dev/null
    db=none
  fi
  if [ "$db" = none ]; then
    # 대기 서버가 집 데이터베이스에 들어오는 문(Tailscale 안 5432)이 열려 있는지 먼저 본다. 닫혀 있으면 다시 열고, 못 열면 까닭을 보인다
    if ! tailscale serve status --json 2>/dev/null | jq -e '.TCP["5432"]' >/dev/null 2>&1; then
      so=$(timeout 30 tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432 2>&1 | tr -s '[:space:]' ' ' | cut -c1-200 | iconv -c -f UTF-8 -t UTF-8)
      tailscale serve status --json 2>/dev/null | jq -e '.TCP["5432"]' >/dev/null 2>&1 || { out false "집 서버가 Tailscale 에 데이터베이스 문을 열지 못했습니다: ${so:-까닭 모름}"; return 0; }
    fi
    log "대기 서버 데이터베이스 첫 복사 시작"
    io=$(T=7200 sshs "bash /opt/abs-standby/standby.sh init-db" 2>&1); rc=$?
    printf '%s\n' "$io" >> "$STATE/standby-init.log"
    if [ "$rc" -ne 0 ]; then
      why=$(printf '%s\n' "$io" | sed 's/\x1b\[[0-9;]*m//g; s/^[[:space:]✘]*//' | grep -v -e '^$' -e '첫 복사 실패(위 줄이 까닭)' | tail -n 1 | cut -c1-240 | iconv -c -f UTF-8 -t UTF-8)
      out false "데이터베이스 첫 복사에 실패했습니다(5분 뒤 다시 합니다): ${why:-까닭 모름}"; return 0
    fi
    VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null); [ -n "$VMST" ] || VMST=null
  fi
  # 3) 사진·서명 파일: 바뀐 것만 더한다(지우지 않음). 처음에는 양이 많아 오래 걸린다(그동안 이 차례가 이어서 돈다)
  vol=$(docker volume ls -q | grep -E '_files$' | head -1)
  src=""; [ -n "$vol" ] && src=$(docker volume inspect -f '{{.Mountpoint}}' "$vol" 2>/dev/null)
  dst=$(jq -r '.filesPath // ""' <<<"$VMST")
  if [ -n "$src" ] && [ -d "$src" ] && [ -n "$dst" ]; then
    # 사진 보내기는 처음에 몇 시간 걸린다. 그동안 화면의 '마지막 확인'이 지난 결과로 남지 않게 지금 상태를 먼저 적어 둔다
    out true "데이터베이스 확인 끝, 사진·첨부 파일 보내는 중"
    if timeout 6h rsync -a --numeric-ids --partial --bwlimit="${STANDBY_BWLIMIT:-0}" -e "ssh -i $KEY -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$KNOWN" "$src/" "root@$SIP:$dst/" 2>> "$STATE/standby-init.log"; then
      date -u +%FT%TZ > "$STATE/standby-files-at"
    else
      out false "사진·첨부 파일을 보내지 못했습니다(다음 차례에 이어서 보냅니다)"; return 0
    fi
  fi
  out true "보냄"
  ;;

status)
  ready=false; [ -f "$STATE/standby-ready" ] && ready=true
  inst=false; command -v tailscale >/dev/null && inst=true
  url=""; tst=$(ts_state)
  [ "$tst" != Running ] && url=$(grep -o 'https://login.tailscale.com/[A-Za-z0-9/._-]*' "$STATE/ts-up.log" 2>/dev/null | tail -n 1)
  pub=""; [ -f "$KEY.pub" ] && pub=$(cat "$KEY.pub")
  jq -nc --argjson ready "$ready" --argjson inst "$inst" --arg st "$tst" --arg url "$url" --arg ip "$( [ "$tst" = Running ] && my_ts_ip)" --arg pub "$pub" \
    --argjson sync "$(cat "$STATE/standby-sync.json" 2>/dev/null || echo null)" \
    '{ready:$ready, ts:{installed:$inst, state:$st, loginUrl:$url, ip:$ip}, pubKey:$pub, sync:$sync}'
  ;;
*) echo "사용: standby-primary.sh prepare|sync|status"; return 1 ;;
esac
}
main "$@"; exit $?
