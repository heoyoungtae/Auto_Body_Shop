#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21)의 집 미니 PC 쪽. agent.sh(root)가 부른다. 사람이 직접 돌려도 된다(sudo).
#   prepare : 앱 설정 › 서버 › 대기 서버의 '집 서버 준비' 단추. Tailscale 확인(없으면 설치·로그인 주소), 복제 계정·복제 슬롯·
#             데이터베이스 문(Tailscale 안에서만), 대기 서버에 보낼 열쇠를 만든다. 몇 번 돌려도 같다
#   sync    : 5분마다(agent.sh 가 따로 띄움). 사무실 대기 서버(Tailscale 이름 abs-standby)를 찾아 서버 설정(.env)과 사진을 보내고,
#             데이터베이스 첫 복사가 안 됐거나 끊겨 못 따라잡으면 통째 다시 복사를 시킨다
#   watch   : 바로 보내기(agent.sh 가 첫 사진 복사 뒤 띄워 둠). 파일 보관함·서버 설정을 지켜보다 새로 생기거나 바뀐 것만
#             몇 초 안에 보낸다. 놓친 것은 5분마다 하는 sync 가 채운다
#   check   : 1분마다(agent.sh 가 따로 띄움). 집 상태(UPS·보낼 사진·따라 받기)를 대기 서버에 알리고, 대기 서버 화면에서 누른 전환 요청을 받아 간다.
#             '대기 서버로 전환'이면 handover, '본래 서버로 전환'이면 failback (대표 2026-12-22)
#   handover: 집이 살아 있을 때 대기 서버로 전환. 집 앱·데이터베이스를 먼저 멈추고 마지막 사진·기록까지 보낸 뒤 사무실이 넘겨받는다(잃는 것 없음).
#             넘긴 뒤 이 PC 는 앱을 열지 않는다(/etc/abs-not-owner)
#   follow  : 사무실이 앱을 맡는 동안 1분마다(agent.sh). 이 PC 의 데이터베이스가 사무실 기록을 실시간으로 따라 받게 하고(집이 갑자기 꺼져
#             갈라진 몇 초는 사무실 것으로 맞춤, 맞추기 전 집 데이터는 이 PC 안에 통째로 보관), 사진·첨부 파일을 사무실에서 받아 온다(지우지 않음)
#   failback: 본래 서버로 전환. 사무실 앱을 멈추고 마지막 기록까지 받은 뒤 이 PC 가 다시 주인이 된다(사무실은 다시 따라 받음)
#   status  : 앱에 알릴 상태 한 줄(JSON)
# 원칙: 주인은 하나다(DNS 글 _abs-owner·/etc/abs-not-owner). 주인이 아닌 쪽은 받기만 한다. 사진은 보내기만 하고 대기 서버에서 지우지 않는다(집에서 실수로 지워도 남게).
set -uo pipefail
main() {
exec 9>&-   # agent.sh 의 잠금을 물려받았으면 놓는다(긴 첫 복사 동안 agent 가 멈추지 않게)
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
files_src() { local v; v=$(docker volume ls -q | grep -E '_files$' | head -1); [ -n "$v" ] && docker volume inspect -f '{{.Mountpoint}}' "$v" 2>/dev/null; }
rsh() { echo "ssh -i $KEY -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$KNOWN"; }
# 서버 설정(.env + 집 Tailscale 주소)을 대기 서버에 보낸다. 두 번째 값이 지금 대기 서버에 있는 것과 같으면 보내지 않는다
push_env() {
  local t h; t=$(mktemp /run/abs-standby-env.XXXXXX)
  { cat ./.env; printf '\nSTANDBY_PRIMARY_HOST=%s\n' "$(my_ts_ip)"; } > "$t"
  h=$(md5sum < "$t" | cut -c1-32)
  if [ "$h" != "${1:-}" ]; then
    T=60 sshs "umask 077; mkdir -p /opt/abs-standby && cat > /opt/abs-standby/primary.env.new && mv -f /opt/abs-standby/primary.env.new /opt/abs-standby/primary.env" < "$t" || { rm -f "$t"; return 1; }
  fi
  rm -f "$t"
}
# 코드 폴더는 abs 계정 것이고 이 스크립트는 root 로 돈다. 그냥 git 을 부르면 '소유자가 다른 폴더'라며 거절해 버전이 빈 값이 된다
# (대기 서버 코드가 12-21 낮 버전에 멈춰 있던 까닭, 2026-12-22). 그래서 이 폴더만 믿는다고 알려 주고 부른다
hgit() { git -c safe.directory="$(pwd -P)" -c safe.directory="$(cd .. && pwd -P)" "$@"; }
sshs() { timeout "${T:-60}" ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN" -o ServerAliveInterval=15 "root@$SIP" "$@"; }

# 대기 서버 화면에 전환 진행 글을 적는다: note running|ok|fail 글
note() { printf '%s' "$2" | T=20 sshs "bash /opt/abs-standby/standby.sh note $1" >/dev/null 2>&1; }
# 멈춘 데이터베이스 볼륨에 대고 명령(postgres 이미지 안, $DATA·$SRC·$SH·$RP 를 씀)
dbrun() { docker compose run --rm --no-deps -T -e DATA=/var/lib/postgresql/data -e SRC="${src:-}" -e SH="${SIP:-}" -e RP="${STANDBY_REPL_PASSWORD:-}" --entrypoint bash db -c "$1"; }
restart_home() {
  docker compose up -d db app jobs >/dev/null 2>&1
  if [ "${DIRECT:-}" = 1 ]; then docker compose up -d caddy >/dev/null 2>&1; elif grep -q '^TUNNEL_TOKEN=.\+' .env; then docker compose up -d tunnel >/dev/null 2>&1; fi
}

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
  [ -f /etc/abs-not-owner ] && return 0   # 사무실이 넘겨받은 뒤에는 보내지 않는다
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
  # 사무실이 이미 넘겨받았으면(집이 끊긴 동안 대표가 넘겨받기를 누름) 이 PC 는 더 이상 주인이 아니다
  if [ "$(jq -r '.owner // ""' <<<"$VMST")" = office ]; then
    echo "office $(date -u +%FT%TZ) 대기 서버가 넘겨받음" > /etc/abs-not-owner
    out false "사무실 대기 서버가 넘겨받았습니다. 이 PC 는 앱을 열지 않습니다"; return 0
  fi
  # 0) 대기 서버 코드를 집과 똑같은 버전으로 맞추기(집 버전이 바뀐 뒤 한 번). 고친 내용이 사무실 쪽에도 저절로 들어가고, 미리 만드는 앱도 집과 같은 버전이 되게
  hv=$(hgit rev-parse HEAD 2>/dev/null)
  vm_mark="$STATE/standby-vm-upd-${hv:0:7}"
  if [ -n "$hv" ] && [ ! -f "$vm_mark" ] && T=180 sshs "git -C /opt/abs-standby/repo fetch -q origin && git -C /opt/abs-standby/repo reset -q --hard $hv && install -m 700 /opt/abs-standby/repo/deploy/standby/standby.sh /opt/abs-standby/standby.sh" >/dev/null 2>&1; then
    rm -f "$STATE"/standby-vm-upd-*; touch "$vm_mark"
    # 1분 점검·대기 서버 화면(끊김 알아채기·전환)·standby 주소 터널을 깔거나 새로 고친다
    T=120 sshs "bash /opt/abs-standby/standby.sh setup" >/dev/null 2>&1
  fi
  # 넘겨받을 때 바로 쓰게 집과 같은 버전의 앱 이미지를 대기 서버에서 미리 만든다(이미 있으면 아무것도 안 함, 뒤에서 돎)
  T=20 sshs "setsid nohup bash /opt/abs-standby/standby.sh build >> /opt/abs-standby/build.log 2>&1 < /dev/null &" >/dev/null 2>&1
  # 복제 암호가 서버 설정에 없으면(처음 준비 때 적히지 않은 경우) 새로 만들어 적고 복제 계정 암호도 맞춘다
  if [ -z "${STANDBY_REPL_PASSWORD:-}" ]; then
    STANDBY_REPL_PASSWORD=$(openssl rand -hex 24)
    printf 'STANDBY_REPL_PASSWORD=%s\n' "$STANDBY_REPL_PASSWORD" | bash ./set-env.sh >/dev/null
    grep -q "^STANDBY_REPL_PASSWORD=$STANDBY_REPL_PASSWORD\$" "$(readlink -f .env)" || { out false "복제 암호를 서버 설정(.env)에 적지 못했습니다"; return 0; }
    psqlc "ALTER ROLE $ROLE WITH REPLICATION LOGIN PASSWORD '$STANDBY_REPL_PASSWORD'" >/dev/null || { out false "복제 계정 암호를 맞추지 못했습니다(데이터베이스가 켜져 있는지 확인)"; return 0; }
    log "복제 암호를 새로 만들어 적음"
  fi
  # 1) 서버 설정: 집 .env + 집 Tailscale 주소. 바뀐 때만 보낸다(대기 서버가 넘겨받을 때 같은 열쇠로 데이터를 읽어야 함)
  push_env "$(jq -r '.envHash // ""' <<<"$VMST")" || { out false "서버 설정을 보내지 못했습니다"; return 0; }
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
  src=$(files_src)
  dst=$(jq -r '.filesPath // ""' <<<"$VMST")
  if [ -n "$src" ] && [ -d "$src" ] && [ -n "$dst" ]; then
    # 사진 보내기는 처음에 몇 시간 걸린다. 그동안 화면의 '마지막 확인'이 지난 결과로 남지 않게 지금 상태를 먼저 적어 둔다
    out true "데이터베이스 확인 끝, 사진·첨부 파일 보내는 중"
    # 진행률(화면의 첫 복사 n%)을 위해 집 쪽 전체 크기와 rsync 진행 줄을 남긴다
    du -sb "$src" 2>/dev/null | cut -f1 > "$STATE/standby-files-total"
    timeout 6h rsync -a --numeric-ids --partial --no-inc-recursive --info=progress2 --bwlimit="${STANDBY_BWLIMIT:-0}" -e "$(rsh)" "$src/" "root@$SIP:$dst/" 2>> "$STATE/standby-init.log" \
      | stdbuf -oL tr '\r' '\n' | grep --line-buffered -E '[0-9]+%' > "$STATE/standby-rsync.progress"
    rc=${PIPESTATUS[0]}
    rm -f "$STATE/standby-rsync.progress"
    if [ "$rc" -eq 0 ]; then
      date -u +%FT%TZ > "$STATE/standby-files-at"
      # 화면의 '대기 서버에 n'·디스크가 보내기 전 값으로 남지 않게 다시 읽는다
      v=$(T=60 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null); [ -n "$v" ] && VMST=$v
    else
      out false "사진·첨부 파일을 보내지 못했습니다(다음 차례에 이어서 보냅니다)"; return 0
    fi
  fi
  out true "보냄"
  ;;

watch)
  # 바로 보내기: 첫 사진 복사가 끝난 뒤에만(그 전에는 5분 차례가 통째로 보낸다). 한 개만 돈다
  [ -f "$STATE/standby-ready" ] && [ -f "$STATE/standby-files-at" ] || return 0
  exec 7>/run/abs-standby-watch.lock
  flock -n 7 || return 0
  if ! command -v inotifywait >/dev/null; then
    [ -n "$(find "$STATE/standby-inotify-tried" -mmin -60 2>/dev/null)" ] && return 0
    touch "$STATE/standby-inotify-tried"
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq inotify-tools >/dev/null 2>&1 || return 0
  fi
  src=$(files_src); [ -n "$src" ] && [ -d "$src" ] || return 0
  envf=$(readlink -f .env); envd=$(dirname "$envf")
  Q="$STATE/standby-watch.queue"; W="$STATE/standby-watch.json"
  : > "$Q"
  # 큐 파일은 inotifywait 가 연 채로 계속 덧붙인다. 옮기거나 새로 만들면 inotifywait 는 지워진 옛 파일에 쓰게 되어
  # 첫 묶음 뒤로 새 파일을 하나도 못 보낸다(2026-12-22 '마지막으로 보낸 것'이 멈춘 까닭). 그래서 파일은 그대로 두고 읽은 곳(off)만 앞으로 옮긴다
  off=0
  qsize() { stat -c %s "$Q" 2>/dev/null || echo 0; }
  me=$(stat -c %Y "$0" 2>/dev/null)
  sent=0; lastN=0; sentAt=""; err=""
  wout() { jq -nc --arg at "$(date -u +%FT%TZ)" --arg sentAt "$sentAt" --argjson sent "$sent" --argjson lastN "$lastN" --argjson pending "$(tail -c +$((off + 1)) "$Q" 2>/dev/null | sort -u | grep -c .)" --arg err "$err" \
    '{at:$at, sentAt:$sentAt, sent:$sent, lastN:$lastN, pending:$pending, err:$err, gen:2}' > "$W"; }
  inotifywait -m -r -q -e close_write,moved_to --format '%w%f' "$src" "$envd" >> "$Q" 2>/dev/null &
  ipid=$!
  trap 'kill $ipid 2>/dev/null' EXIT
  wout
  log "바로 보내기 시작($src)"
  last=$SECONDS
  while kill -0 "$ipid" 2>/dev/null; do
    sleep 3
    # 1분마다 살아 있음을 적는다(앱이 '바로 보내기 켜짐'을 안다)
    # 새 버전이 올라오면(이 스크립트가 바뀜) 멈춘다. agent 가 1분 안에 새 것으로 다시 띄운다
    [ "$(stat -c %Y "$0" 2>/dev/null)" = "$me" ] || break
    if [ "$(qsize)" -le "$off" ]; then [ $((SECONDS - last)) -ge 60 ] && { wout; last=$SECONDS; }; continue; fi
    sleep 2   # 한꺼번에 올라오는 파일을 묶는다
    # 5분 차례(sync)가 도는 중이면 기다린다(같은 곳에 동시에 쓰지 않게). 큐는 그대로 둔다
    exec 8>/run/abs-standby-sync.lock
    flock -n 8 || { wout; continue; }
    batch=$(mktemp /run/abs-standby-batch.XXXXXX)
    # 끝까지 다 쓴 줄만 가져간다(쓰는 중인 마지막 줄은 다음 차례에)
    tail -c +$((off + 1)) "$Q" > "$batch.raw"
    head -n "$(wc -l < "$batch.raw")" "$batch.raw" > "$batch"; rm -f "$batch.raw"
    off=$((off + $(wc -c < "$batch")))
    p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
    err=""
    if [ -z "$SIP" ] || [ "$(jq -r '.Online' <<<"$p")" != true ]; then
      err="사무실 대기 서버가 꺼져 있거나 인터넷이 끊김"; sort -u "$batch" >> "$Q"
    else
      ok=1
      if grep -qxF "$envf" "$batch"; then push_env "" || { ok=0; err="서버 설정을 보내지 못함"; }; fi
      list=$(mktemp /run/abs-standby-list.XXXXXX)
      sort -u "$batch" | grep -F "$src/" | sed "s#^$src/##" | while IFS= read -r f; do [ -f "$src/$f" ] && printf '%s\n' "$f"; done > "$list"
      if [ -s "$list" ]; then
        dst=$(T=20 sshs "docker volume inspect -f '{{.Mountpoint}}' deploy_files" 2>/dev/null)
        if [ -n "$dst" ] && timeout 30m rsync -a --numeric-ids --partial --files-from="$list" -e "$(rsh)" "$src/" "root@$SIP:$dst/" 2>> "$STATE/standby-init.log"; then
          lastN=$(grep -c . "$list"); sent=$((sent + lastN))
        else ok=0; err="사진·첨부 파일을 보내지 못함(5분 점검이 다시 보냄)"; grep -F "$src/" "$batch" | sort -u >> "$Q"
        fi
      fi
      rm -f "$list"
      [ "$ok" = 1 ] && sentAt=$(date -u +%FT%TZ)
    fi
    rm -f "$batch"
    flock -u 8
    wout; last=$SECONDS
    [ -f "$STATE/standby-ready" ] || break
    [ -f /etc/abs-not-owner ] && break
  done
  log "바로 보내기 멈춤(5분 점검은 그대로, 1분 안에 다시 시작)"
  ;;

handover)
  # 대기 서버로 전환(집이 살아 있을 때). 순서: 요청 받아 감 → 집 앱·데이터베이스 멈춤 → 마지막 사진·설정 보냄 → 마지막 기록 위치 → 사무실이 그 위치까지 받은 뒤 넘겨받음
  [ -f "$STATE/standby-ready" ] || { log "✘ 집 서버 준비가 아직 안 됐습니다"; return 3; }
  [ -f /etc/abs-not-owner ] && { log "✘ 이미 사무실 대기 서버가 주인입니다"; return 3; }
  p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
  [ -n "$SIP" ] && [ "$(jq -r '.Online' <<<"$p")" = true ] || { log "✘ 사무실 대기 서버가 꺼져 있거나 인터넷이 끊겼습니다"; return 3; }
  # 사무실이 2분을 넘겨 이미 넘겨받기 시작했으면 아무것도 하지 않는다
  [ "$(T=30 sshs "bash /opt/abs-standby/standby.sh claim office" 2>/dev/null)" = yes ] || { log "사무실이 이미 넘겨받는 중이라 넘기지 않음"; return 3; }
  bail() { note fail "$1"; restart_home; log "✘ $1"; return 3; }
  exec 8>/run/abs-standby-sync.lock
  flock -w 90 8 || { note fail "본래 서버가 사진을 보내는 중이라 넘기지 못했습니다. 몇 분 뒤 다시 누르세요"; return 3; }
  VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  [ -n "$VMST" ] || { note fail "본래 서버가 대기 서버에 들어가지 못했습니다"; return 3; }
  [ "$(jq -r .db <<<"$VMST")" = streaming ] || { note fail "대기 서버 데이터베이스가 실시간으로 따라오고 있지 않습니다"; return 3; }
  [ "$(jq -r '.appReady or .appPrev' <<<"$VMST")" = true ] || { note fail "사무실 앱을 아직 만드는 중입니다. 10~20분 뒤 다시 누르세요"; return 3; }
  log "대기 서버로 전환 시작: 집 앱 멈춤"
  note running "본래 서버가 앱을 멈추고 마지막 기록을 보내는 중"
  docker compose stop app jobs caddy tunnel >/dev/null 2>&1
  # 마지막 사진·첨부 파일·서버 설정(바뀐 것만, 몇 초)
  push_env "" || { bail "서버 설정을 보내지 못해 그만두고 본래 서버 앱을 다시 열었습니다"; return 3; }
  src=$(files_src); dst=$(jq -r '.filesPath // ""' <<<"$VMST")
  if [ -n "$src" ] && [ -n "$dst" ]; then
    timeout 20m rsync -a --numeric-ids --partial -e "$(rsh)" "$src/" "root@$SIP:$dst/" 2>> "$STATE/standby-init.log" \
      || { bail "마지막 사진을 보내지 못해 그만두고 본래 서버 앱을 다시 열었습니다"; return 3; }
  fi
  # 데이터베이스를 깨끗이 닫는다: 닫는 기록까지 사무실로 간 뒤 닫혀서, 나중에 이 PC 가 사무실을 따라 받을 때 맞출 것이 없다
  psqlc "CHECKPOINT" >/dev/null
  docker compose stop db >/dev/null 2>&1
  lsn=$(dbrun 'gosu postgres pg_controldata -D "$DATA"' 2>/dev/null | sed -n 's/^Latest checkpoint location: *//p' | tr -d '[:space:]')
  [[ "$lsn" =~ ^[0-9A-F]+/[0-9A-F]+$ ]] || { bail "데이터베이스 기록 위치를 읽지 못해 그만두고 본래 서버 앱을 다시 열었습니다"; return 3; }
  log "마지막 기록 위치 $lsn, 사무실이 넘겨받는 중"
  T=1500 sshs "bash /opt/abs-standby/standby.sh takeover $lsn" >> "$STATE/standby-init.log" 2>&1; rc=$?
  if [ "$rc" = 3 ]; then
    restart_home; log "✘ 사무실이 넘겨받지 않아 본래 서버 앱을 다시 열었습니다"; return 3
  fi
  # 사무실 데이터베이스가 주인이 된 뒤다(rc 0 또는 1). 이 PC 는 다시 열지 않는다(데이터베이스는 follow 가 사무실을 따라 받게 켠다)
  echo "office $(date -u +%FT%TZ) 대기 서버로 전환" > /etc/abs-not-owner
  pkill -f 'standby-primary\.sh watch' 2>/dev/null
  log "$([ "$rc" = 0 ] && echo "✔ 대기 서버로 전환했습니다" || echo "✘ 사무실이 넘겨받다 멈췄습니다(대기 서버 화면에서 다시 누르면 이어서 합니다)")"
  [ "$rc" = 0 ] && return 0 || return 1
  ;;

check)
  # 1분마다(agent.sh). 집 상태를 대기 서버에 알리고 전환 요청을 받아 간다
  [ -f "$STATE/standby-ready" ] || return 0
  exec 6>/run/abs-standby-check.lock
  flock -n 6 || return 0
  p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
  [ -n "$SIP" ] && [ "$(jq -r '.Online' <<<"$p")" = true ] || return 0
  ups=null
  if command -v apcaccess >/dev/null; then
    ups=$(apcaccess -u 2>/dev/null | awk -F': *' '/^STATUS/{s=$2}/^BCHARGE/{c=$2}/^TIMELEFT/{m=$2}END{gsub(/ +$/,"",s); if(s!="")printf "{\"status\":\"%s\",\"charge\":%d,\"minutes\":%d}", s, c, m}')
    [ -n "$ups" ] || ups=null
  fi
  fenced=false; [ -f /etc/abs-not-owner ] && fenced=true
  lag=$(psqlc "SELECT coalesce(extract(epoch FROM replay_lag), 0)::int FROM pg_stat_replication WHERE application_name = '$SLOT' LIMIT 1")
  fol=$(psqlc "SELECT coalesce((SELECT status FROM pg_stat_wal_receiver LIMIT 1), '')")
  pend=$(jq -r '.pending // empty' "$STATE/standby-watch.json" 2>/dev/null)
  jq -nc --argjson ups "$ups" --argjson fenced "$fenced" --arg lag "$lag" --arg fol "$fol" --arg pend "$pend" --arg v "$(hgit rev-parse --short=7 HEAD 2>/dev/null)" \
    '{ups:$ups, fenced:$fenced, version:$v, follow:$fol} + (if ($lag | test("^[0-9]+$")) then {lagSec:($lag | tonumber)} else {} end) + (if ($pend | test("^[0-9]+$")) then {pending:($pend | tonumber)} else {} end)' \
    | T=20 sshs "bash /opt/abs-standby/standby.sh home-note" >/dev/null 2>&1
  VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  dir=$(jq -r '.req.dir // ""' <<<"${VMST:-null}" 2>/dev/null)
  if [ "$dir" = office ] && [ "$fenced" = false ]; then
    log "대기 서버 화면에서 '대기 서버로 전환'"
    bash "$DEPLOY/minipc/standby-primary.sh" handover
  elif [ "$dir" = home ] && [ "$fenced" = true ]; then
    log "대기 서버 화면에서 '본래 서버로 전환'"
    bash "$DEPLOY/minipc/standby-primary.sh" failback
  fi
  ;;

follow)
  # 사무실이 앱을 맡는 동안(1분마다): 이 PC 데이터베이스가 사무실을 따라 받게, 사진은 사무실에서 받아 온다
  [ -f /etc/abs-not-owner ] && [ -f "$STATE/standby-ready" ] || return 0
  [ -n "${STANDBY_REPL_PASSWORD:-}" ] || return 0
  exec 6>/run/abs-standby-follow.lock
  flock -n 6 || return 0
  p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
  [ -n "$SIP" ] && [ "$(jq -r '.Online' <<<"$p")" = true ] || return 0
  VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  [ "$(jq -r '.owner // ""' <<<"${VMST:-null}")" = office ] && [ "$(jq -r '.db // ""' <<<"$VMST")" = primary ] || return 0
  pull() {
    local src dst
    [ -n "$(find "$STATE/standby-pull-at" -mmin -4 2>/dev/null)" ] && [ "${1:-}" != now ] && return 0
    src=$(files_src); dst=$(jq -r '.filesPath // ""' <<<"$VMST")
    [ -n "$src" ] && [ -d "$src" ] && [ -n "$dst" ] || return 0
    timeout 30m rsync -a --numeric-ids --partial -e "$(rsh)" "root@$SIP:$dst/" "$src/" 2>> "$STATE/standby-init.log" && touch "$STATE/standby-pull-at"
  }
  if [ -n "$(docker compose ps -q --status running db 2>/dev/null)" ]; then
    if [ "$(psqlc "SELECT pg_is_in_recovery()")" = t ]; then pull; return 0; fi
    log "이 PC 데이터베이스를 사무실 기록을 따라 받게 바꿈"
    docker compose stop db >/dev/null 2>&1
  fi
  src="host=$SIP port=5432 user=shop password=$DB_PASSWORD dbname=shop"
  out=$(dbrun 'gosu postgres pg_rewind --dry-run -D "$DATA" --source-server="$SRC"' 2>&1); rc=$?
  how=rewind
  if [ "$rc" != 0 ]; then how=copy
  elif grep -qi 'no rewind required' <<<"$out"; then how=none; fi
  if [ "$how" != none ]; then
    # 사무실 기록으로 맞추기 전에 이 PC 데이터를 통째로 보관(갑자기 꺼져 사무실로 가지 못한 몇 초 기록이 들어 있을 수 있음). 가장 최근 것 하나만
    docker volume create deploy_homecopy >/dev/null 2>&1
    docker run --rm -v deploy_db:/src:ro -v deploy_homecopy:/dst --entrypoint bash postgres:17 -c \
      'rm -f /dst/*.tgz; tar czf "/dst/home-$(date +%Y%m%d-%H%M).tgz" -C /src .' || { log "✘ 이 PC 데이터 보관에 실패해 맞추지 않음(1분 뒤 다시)"; docker compose up -d db >/dev/null 2>&1; return 0; }
    log "갈라진 기록이 있어 이 PC 데이터를 보관함(deploy_homecopy 볼륨)"
  fi
  if [ "$how" = rewind ]; then
    dbrun 'gosu postgres pg_rewind -D "$DATA" --source-server="$SRC"' >> "$STATE/standby-init.log" 2>&1 || how=copy
  fi
  if [ "$how" = copy ]; then
    log "맞추지 못해 사무실에서 통째로 받아 옴"
    dbrun 'find "$DATA" -mindepth 1 -delete && gosu postgres pg_basebackup -d "host=$SH port=5432 user='"$ROLE"' password=$RP" -D "$DATA" -X stream -c fast' >> "$STATE/standby-init.log" 2>&1 \
      || { log "✘ 사무실에서 받아 오지 못함(1분 뒤 다시)"; return 0; }
  fi
  dbrun 'sed -i "/^primary_conninfo\|^primary_slot_name/d" "$DATA/postgresql.auto.conf" 2>/dev/null
    printf "primary_conninfo = '"'"'host=%s port=5432 user='"$ROLE"' password=%s application_name=abs_home'"'"'\nprimary_slot_name = '"'"'abs_home'"'"'\n" "$SH" "$RP" >> "$DATA/postgresql.auto.conf"
    touch "$DATA/standby.signal"; chown postgres:postgres "$DATA/standby.signal" "$DATA/postgresql.auto.conf"' >/dev/null 2>&1
  docker compose up -d db >/dev/null 2>&1
  for _ in $(seq 1 36); do [ "$(psqlc "SELECT status FROM pg_stat_wal_receiver")" = streaming ] && break; sleep 5; done
  log "$([ "$(psqlc "SELECT status FROM pg_stat_wal_receiver")" = streaming ] && echo "✔ 사무실 기록을 실시간으로 따라 받는 중" || echo "✘ 아직 사무실과 이어지지 않음")"
  pull now
  ;;

failback)
  # 본래 서버로 전환(대기 서버 화면의 단추, check 가 받아 옴). 사무실 앱 멈춤 → 마지막 기록 받기 → 주인 표시 → 이 PC 가 주인 → 앱 주소 → 사무실은 다시 따라 받음
  [ -f /etc/abs-not-owner ] || return 3
  p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
  [ -n "$SIP" ] || return 3
  [ "$(T=30 sshs "bash /opt/abs-standby/standby.sh claim home" 2>/dev/null)" = yes ] || return 0
  undo() { T=300 sshs "bash /opt/abs-standby/standby.sh office-start" >/dev/null 2>&1; note fail "$1"; log "✘ $1"; }
  [ "$(psqlc "SELECT status FROM pg_stat_wal_receiver")" = streaming ] || { note fail "본래 서버가 사무실 기록을 따라 받고 있지 않습니다. 몇 분 뒤 다시 누르세요"; return 3; }
  note running "사무실 앱을 멈추는 중"
  lsn=$(T=180 sshs "bash /opt/abs-standby/standby.sh office-stop" 2>/dev/null | tail -n 1 | tr -d '[:space:]')
  [[ "$lsn" =~ ^[0-9A-F]+/[0-9A-F]+$ ]] || { undo "사무실의 마지막 기록 위치를 받지 못해 그만두었습니다(사무실 앱은 다시 켰습니다)"; return 3; }
  note running "마지막 기록을 받는 중"
  got=""
  for _ in $(seq 1 60); do [ "$(psqlc "SELECT pg_last_wal_replay_lsn() >= '$lsn'::pg_lsn")" = t ] && { got=1; break; }; sleep 2; done
  [ -n "$got" ] || { undo "2분 안에 마지막 기록까지 받지 못해 그만두었습니다(사무실 앱은 다시 켰습니다)"; return 3; }
  src=$(files_src); dst=$(T=20 sshs "docker volume inspect -f '{{.Mountpoint}}' deploy_files" 2>/dev/null)
  if [ -n "$src" ] && [ -n "$dst" ]; then
    note running "마지막 사진을 받는 중"
    timeout 20m rsync -a --numeric-ids --partial -e "$(rsh)" "root@$SIP:$dst/" "$src/" 2>> "$STATE/standby-init.log" || { undo "마지막 사진을 받지 못해 그만두었습니다(사무실 앱은 다시 켰습니다)"; return 3; }
  fi
  note running "주인 표시를 본래 서버로 바꾸는 중"
  back=$(date -u +%FT%TZ)
  ( . ./minipc/cf.sh; ZONE_ID=$(retry cf_zone_id) || exit 1
    own="_abs-owner.$SITE_HOST"; orec=$(cf GET "/zones/$ZONE_ID/dns_records?name=$own" | jq -c '.result[0] // empty') || exit 1
    body=$(jq -nc --arg n "$own" --arg c "home $back" '{type:"TXT",name:$n,content:$c,ttl:60}')
    if [ -n "$orec" ]; then cf PUT "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$orec")" "$body" >/dev/null; else cf POST "/zones/$ZONE_ID/dns_records" "$body" >/dev/null; fi
  ) || { undo "클라우드플레어에 주인 표시를 적지 못해 그만두었습니다(사무실 앱은 다시 켰습니다)"; return 3; }
  echo "$back" > "$STATE/owner-back"
  note running "본래 서버 데이터베이스를 주인으로 바꾸는 중"
  psqlc "SELECT pg_promote(true, 60)" >/dev/null
  [ "$(psqlc "SELECT pg_is_in_recovery()")" = f ] || { note fail "본래 서버 데이터베이스를 주인으로 바꾸지 못했습니다. 다시 누르세요"; return 1; }
  rm -f /etc/abs-not-owner
  psqlc "SELECT pg_drop_replication_slot('$SLOT') FROM pg_replication_slots WHERE slot_name = '$SLOT' AND NOT active" >/dev/null
  psqlc "SELECT pg_create_physical_replication_slot('$SLOT', true) WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = '$SLOT')" >/dev/null
  psqlc "UPDATE app_config SET data = data || jsonb_build_object('owner', jsonb_build_object('who', 'home', 'at', '$back')), updated_at = now() WHERE key = 'server_standby'" >/dev/null
  note running "앱 주소를 본래 서버로 돌리는 중"
  if [ "${DIRECT:-}" = 1 ]; then
    ( . ./minipc/cf.sh; ip=$(retry public_ip) || exit 1; ZONE_ID=$(retry cf_zone_id) || exit 1
      rec=$(cf_record)
      if [ -n "$rec" ] && [ "$(jq -r .type <<<"$rec")" != A ]; then cf DELETE "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$rec")" >/dev/null || exit 1; rec=""; fi
      if [ -n "$rec" ]; then cf PATCH "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$rec")" "$(jq -nc --arg ip "$ip" '{content:$ip}')" >/dev/null
      else cf POST "/zones/$ZONE_ID/dns_records" "$(jq -nc --arg n "$SITE_HOST" --arg ip "$ip" '{type:"A",name:$n,content:$ip,proxied:false,ttl:60}')" >/dev/null; fi
    ) || log "✘ 앱 주소를 본래 서버로 돌리지 못함(5분마다 주소 자동 고치기가 다시 함)"
  fi
  restart_home
  code=""
  for _ in $(seq 1 60); do code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/api/health || true); [ "$code" = 200 ] && break; sleep 5; done
  T=30 sshs "setsid nohup bash /opt/abs-standby/standby.sh refollow >> /opt/abs-standby/refollow.log 2>&1 < /dev/null &" >/dev/null 2>&1
  if [ "$code" = 200 ]; then note ok "본래 서버로 전환했습니다"; log "✔ 본래 서버로 전환했습니다"
  else note fail "본래 서버 앱이 5분 안에 열리지 않았습니다(본래 서버가 주인입니다). 설정 › 서버를 확인하세요"; fi
  ;;

status)
  # 첫 사진 복사 진행: rsync 진행 줄 끝(보낸 바이트·n%)과 집 쪽 전체 크기
  prog() {
    local l pct tot
    l=$(tail -n 1 "$STATE/standby-rsync.progress" 2>/dev/null); [ -n "$l" ] || { echo null; return; }
    pct=$(grep -oE '[0-9]+%' <<<"$l" | head -1 | tr -d %)
    tot=$(cat "$STATE/standby-files-total" 2>/dev/null)
    jq -nc --argjson p "${pct:-0}" --argjson t "${tot:-0}" '{pct:$p, total:$t}'
  }
  ready=false; [ -f "$STATE/standby-ready" ] && ready=true
  inst=false; command -v tailscale >/dev/null && inst=true
  url=""; tst=$(ts_state)
  [ "$tst" != Running ] && url=$(grep -o 'https://login.tailscale.com/[A-Za-z0-9/._-]*' "$STATE/ts-up.log" 2>/dev/null | tail -n 1)
  pub=""; [ -f "$KEY.pub" ] && pub=$(cat "$KEY.pub")
  jq -nc --argjson ready "$ready" --argjson inst "$inst" --arg st "$tst" --arg url "$url" --arg ip "$( [ "$tst" = Running ] && my_ts_ip)" --arg pub "$pub" \
    --argjson sync "$(cat "$STATE/standby-sync.json" 2>/dev/null || echo null)" \
    --argjson watch "$( [ -n "$(pgrep -f 'standby-primary\.sh watch')" ] && cat "$STATE/standby-watch.json" 2>/dev/null || echo null)" \
    --argjson progress "$(prog)" \
    '{ready:$ready, ts:{installed:$inst, state:$st, loginUrl:$url, ip:$ip}, pubKey:$pub, sync:$sync, watch:$watch, progress:$progress}'
  ;;
*) echo "사용: standby-primary.sh prepare|sync|watch|check|handover|follow|failback|status"; return 1 ;;
esac
}
main "$@"; exit $?
