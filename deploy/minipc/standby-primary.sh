#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21)의 집 미니 PC 쪽. agent.sh(root)가 부른다. 사람이 직접 돌려도 된다(sudo).
#   prepare : 앱 설정 › 서버 › 대기 서버의 '집 서버 준비' 단추. Tailscale 확인(없으면 설치·로그인 주소), 복제 계정·복제 슬롯·
#             데이터베이스 문(Tailscale 안에서만), 대기 서버에 보낼 열쇠를 만든다. 몇 번 돌려도 같다
#   sync    : 5분마다(agent.sh 가 따로 띄움). 사무실 대기 서버(Tailscale 이름 abs-standby)를 찾아 서버 설정(.env)과 사진을 보내고,
#             데이터베이스 첫 복사가 안 됐거나 끊겨 못 따라잡으면 통째 다시 복사를 시킨다
#   watch   : 바로 보내기(agent.sh 가 첫 사진 복사 뒤 띄워 둠). 파일 보관함·서버 설정을 지켜보다 새로 생기거나 바뀐 것만
#             몇 초 안에 보낸다. 놓친 것은 5분마다 하는 sync 가 채운다
#   handover: 앱 설정 › 서버 › 대기 서버의 '사무실로 넘기기' 단추(대표 2026-12-21 2단계). 집이 살아 있을 때(UPS 정전 등)
#             집 앱을 먼저 멈추고 마지막 사진·기록까지 보낸 뒤 사무실이 넘겨받는다(잃는 것 없음). 넘긴 뒤 이 PC 는 앱을 열지 않는다(/etc/abs-not-owner)
#   status  : 앱에 알릴 상태 한 줄(JSON)
# 원칙: 집이 주인이다. 대기 서버는 받기만 한다. 사진은 보내기만 하고 대기 서버에서 지우지 않는다(집에서 실수로 지워도 남게).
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
  # 0) 대기 서버 스크립트를 집 버전에 맞춰 새로 받기(집 버전이 바뀐 뒤 한 번). 고친 내용이 사무실 쪽에도 저절로 들어가게
  vm_mark="$STATE/standby-vm-upd-$(git rev-parse --short=7 HEAD 2>/dev/null)"
  if [ ! -f "$vm_mark" ] && T=120 sshs "git -C /opt/abs-standby/repo pull -q --ff-only && install -m 700 /opt/abs-standby/repo/deploy/standby/standby.sh /opt/abs-standby/standby.sh" >/dev/null 2>&1; then
    rm -f "$STATE"/standby-vm-upd-*; touch "$vm_mark"
    # 1분 점검(집이 멈추면 대표에게 문자)·대기 서버 화면(넘겨받기)을 깔거나 새로 고친다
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
  sent=0; sentAt=""; err=""
  wout() { jq -nc --arg at "$(date -u +%FT%TZ)" --arg sentAt "$sentAt" --argjson sent "$sent" --argjson pending "$(sort -u "$Q" 2>/dev/null | grep -c .)" --arg err "$err" \
    '{at:$at, sentAt:$sentAt, sent:$sent, pending:$pending, err:$err}' > "$W"; }
  inotifywait -m -r -q -e close_write,moved_to --format '%w%f' "$src" "$envd" >> "$Q" 2>/dev/null &
  ipid=$!
  trap 'kill $ipid 2>/dev/null' EXIT
  wout
  log "바로 보내기 시작($src)"
  last=$SECONDS
  while kill -0 "$ipid" 2>/dev/null; do
    sleep 3
    # 1분마다 살아 있음을 적는다(앱이 '바로 보내기 켜짐'을 안다)
    if [ ! -s "$Q" ]; then [ $((SECONDS - last)) -ge 60 ] && { wout; last=$SECONDS; }; continue; fi
    sleep 2   # 한꺼번에 올라오는 파일을 묶는다
    # 5분 차례(sync)가 도는 중이면 기다린다(같은 곳에 동시에 쓰지 않게). 큐는 그대로 둔다
    exec 8>/run/abs-standby-sync.lock
    flock -n 8 || { wout; continue; }
    batch=$(mktemp /run/abs-standby-batch.XXXXXX)
    mv -f "$Q" "$batch"; : >> "$Q"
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
          sent=$((sent + $(grep -c . "$list")))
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
  # 사무실로 넘기기(집이 살아 있을 때). 순서: 확인 → 집 앱 멈춤 → 마지막 사진·설정 보냄 → 마지막 기록 위치 → 사무실이 그 위치까지 받은 뒤 넘겨받음
  [ -f "$STATE/standby-ready" ] || { log "✘ 집 서버 준비가 아직 안 됐습니다"; return 3; }
  [ -f /etc/abs-not-owner ] && { log "✘ 이미 사무실 대기 서버가 주인입니다"; return 3; }
  exec 8>/run/abs-standby-sync.lock
  flock -w 120 8 || { log "✘ 사진 보내기가 끝나지 않아 넘기지 못했습니다(몇 분 뒤 다시)"; return 3; }
  p=$(peer); SIP=$(jq -r '.TailscaleIPs[0] // ""' <<<"${p:-null}" 2>/dev/null)
  [ -n "$SIP" ] && [ "$(jq -r '.Online' <<<"$p")" = true ] || { log "✘ 사무실 대기 서버가 꺼져 있거나 인터넷이 끊겼습니다"; return 3; }
  VMST=$(T=30 sshs "bash /opt/abs-standby/standby.sh state" 2>/dev/null | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  [ -n "$VMST" ] || { log "✘ 사무실 대기 서버에 들어가지 못했습니다"; return 3; }
  [ "$(jq -r .db <<<"$VMST")" = streaming ] || { log "✘ 사무실 데이터베이스가 실시간으로 따라오고 있지 않습니다($(jq -r .db <<<"$VMST"))"; return 3; }
  here=$(git rev-parse --short=7 HEAD 2>/dev/null)
  [ "$(jq -r .app <<<"$VMST")" = "$here" ] || { log "✘ 사무실 앱(버전 $here)을 아직 만드는 중입니다. 10~20분 뒤 다시 누르세요"; return 3; }
  log "사무실로 넘기기 시작: 집 앱 멈춤"
  restart_home() {
    docker compose up -d app jobs >/dev/null 2>&1
    if [ "${DIRECT:-}" = 1 ]; then docker compose up -d caddy >/dev/null 2>&1; elif grep -q '^TUNNEL_TOKEN=.\+' .env; then docker compose up -d tunnel >/dev/null 2>&1; fi
  }
  docker compose stop app jobs caddy tunnel >/dev/null 2>&1
  # 마지막 사진·첨부 파일·서버 설정(바뀐 것만, 몇 초)
  push_env "" || { restart_home; log "✘ 서버 설정을 보내지 못해 그만두고 집 앱을 다시 열었습니다"; return 3; }
  src=$(files_src); dst=$(jq -r '.filesPath // ""' <<<"$VMST")
  if [ -n "$src" ] && [ -n "$dst" ]; then
    timeout 20m rsync -a --numeric-ids --partial -e "$(rsh)" "$src/" "root@$SIP:$dst/" 2>> "$STATE/standby-init.log" \
      || { restart_home; log "✘ 마지막 사진을 보내지 못해 그만두고 집 앱을 다시 열었습니다"; return 3; }
  fi
  psqlc "CHECKPOINT" >/dev/null
  lsn=$(psqlc "SELECT pg_current_wal_lsn()")
  [[ "$lsn" =~ ^[0-9A-F]+/[0-9A-F]+$ ]] || { restart_home; log "✘ 데이터베이스 기록 위치를 읽지 못해 그만두고 집 앱을 다시 열었습니다"; return 3; }
  log "마지막 기록 위치 $lsn, 사무실이 넘겨받는 중"
  T=1200 sshs "bash /opt/abs-standby/standby.sh takeover $lsn" >> "$STATE/standby-init.log" 2>&1; rc=$?
  tk=$(T=30 sshs "cat /opt/abs-standby/takeover.json" 2>/dev/null | jq -r '.message // ""' 2>/dev/null)
  if [ "$rc" = 3 ]; then
    restart_home; log "✘ 사무실이 넘겨받지 않아 집 앱을 다시 열었습니다: ${tk:-까닭 모름}"; return 3
  fi
  # 사무실 데이터베이스가 주인이 된 뒤다(rc 0 또는 1). 이 PC 는 다시 열지 않는다
  echo "office $(date -u +%FT%TZ) 앱 설정에서 넘김" > /etc/abs-not-owner
  pkill -f 'standby-primary\.sh watch' 2>/dev/null
  if [ "$rc" = 0 ]; then log "✔ ${tk:-사무실로 넘겼습니다}"; return 0; fi
  log "✘ 사무실이 넘겨받다 멈췄습니다: ${tk:-까닭 모름}. 사무실 PC 브라우저로 http://192.168.77.10:8088 을 열어 '넘겨받기'를 다시 누르세요"
  return 1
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
*) echo "사용: standby-primary.sh prepare|sync|watch|status"; return 1 ;;
esac
}
main "$@"; exit $?
