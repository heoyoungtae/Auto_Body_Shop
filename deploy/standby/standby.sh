#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21): 사무실 Windows PC 안 Hyper-V 가상 PC(우분투)에 설치한다. 설명서: deploy/minipc/README.md 12단계.
# 설치(가상 PC 의 abs 계정, 설정 › 서버 › 대기 서버에 나오는 명령을 그대로 붙여 넣음):
#   bash <(wget -qO- https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/standby.sh) 'ssh-ed25519 AAAA… abs-server-to-standby'
# 그 뒤에는 집 미니 PC 가 Tailscale 로 들어와 이 파일(/opt/abs-standby/standby.sh)을 부른다(root):
#   state    : 상태 한 줄(JSON)
#   init-db  : 데이터베이스를 집에서 통째로 복사해 실시간 복제를 시작한다(있던 복제본은 지움)
#   setup    : 1분 점검(cron)·대기 서버 화면(console.py, 8088)을 깐다. 몇 번 돌려도 같다(집이 새 버전마다 부름)
#   build    : 집과 같은 버전의 앱 이미지를 미리 만들어 둔다(넘겨받을 때 몇 분 아끼게). 이미 있으면 아무것도 안 함
#   takeover [LSN] : 넘겨받기(대표 2026-12-21 2단계). 데이터베이스를 주인으로 바꾸고 앱·밤 작업·터널을 켜고 앱 주소를 터널로 돌린다.
#              LSN 을 주면(집이 살아 있어 먼저 멈춘 경우) 그 기록까지 다 받은 것을 확인한 뒤에야 바꾼다(잃는 것 없음).
#              끝 코드: 0 = 넘겨받음, 3 = 아무것도 바꾸지 않고 그만둠(집은 그대로 다시 열면 됨), 1 = 바꾸다가 멈춤(화면의 까닭을 보고 다시 누름)
#   tick     : 1분마다(cron). 집이 10분 넘게 응답하지 않으면 대표에게 문자를 보낸다(60분에 한 번 더)
# 평소에는 받기만 한다. 앱은 넘겨받을 때만 띄운다.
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
pe() { sed -n "s/^$1=//p" "$BASE/primary.env" 2>/dev/null | tail -n 1; }
# 클라우드플레어 DNS 일(집 서버 설정의 토큰·앱 주소로). 하위 셸에서 돈다: withcf 함수이름
withcf() (
  set -a; . "$BASE/primary.env"; set +a
  . "$D/minipc/cf.sh"
  ZONE_ID=$(retry cf_zone_id) || exit 1
  TID=$(cut -d. -f1 <<<"$TUNNEL_TOKEN" | base64 -d 2>/dev/null | jq -r '.t // empty' 2>/dev/null)
  [ -z "$TID" ] && TID=$(base64 -d <<<"$TUNNEL_TOKEN" 2>/dev/null | jq -r '.t // empty' 2>/dev/null)
  [ -n "$TID" ] || exit 2
  "$@"
)
# 앱 주소를 이 서버의 터널로. 처음 기록(집 주소)은 $BASE/dns-before.json 에 남긴다(되돌릴 때 씀). 이미 터널이면 그대로
dns_to_tunnel() {
  local rec
  rec=$(cf_record)
  if [ "$(jq -r '.type // ""' <<<"$rec")" = CNAME ] && [ "$(jq -r .content <<<"$rec")" = "$TID.cfargotunnel.com" ]; then
    [ -f "$BASE/dns-before.json" ] || echo same > "$BASE/dns-before.json"
    return 0
  fi
  [ -n "$rec" ] && { jq -c '{type,name,content,proxied,ttl}' <<<"$rec" > "$BASE/dns-before.json"; cf DELETE "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$rec")" >/dev/null || return 1; }
  cf POST "/zones/$ZONE_ID/dns_records" "$(jq -nc --arg n "$SITE_HOST" --arg c "$TID.cfargotunnel.com" '{type:"CNAME",name:$n,content:$c,proxied:true,ttl:1}')" >/dev/null
}
# 안내 화면을 거둘 때: 앱 주소를 처음 기록(집)으로 되돌린다. 집 주소가 그새 바뀌었으면 집의 주소 자동 고치기(5분)가 고친다
dns_restore() {
  local rec
  [ -f "$BASE/dns-before.json" ] || return 0
  if [ "$(cat "$BASE/dns-before.json")" != same ]; then
    rec=$(cf_record)
    if [ "$(jq -r '.type // ""' <<<"$rec")" = CNAME ] && [ "$(jq -r .content <<<"$rec")" = "$TID.cfargotunnel.com" ]; then
      cf DELETE "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$rec")" >/dev/null || return 1
      cf POST "/zones/$ZONE_ID/dns_records" "$(cat "$BASE/dns-before.json")" >/dev/null || return 1
    fi
  fi
  rm -f "$BASE/dns-before.json"
}
# 주인 표시(집 미니 PC 가 1분마다 읽고, office 면 앱을 열지 않는다)
dns_owner_office() {
  local own="_abs-owner.$SITE_HOST" orec body
  orec=$(cf GET "/zones/$ZONE_ID/dns_records?name=$own" | jq -c '.result[0] // empty')
  body=$(jq -nc --arg n "$own" --arg c "office $(date -u +%FT%TZ)" '{type:"TXT",name:$n,content:$c,ttl:60}')
  if [ -n "$orec" ]; then cf PUT "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$orec")" "$body" >/dev/null
  else cf POST "/zones/$ZONE_ID/dns_records" "$body" >/dev/null; fi
}
tunnel_up() {
  local _
  for _ in $(seq 1 24); do
    grep -q 'Registered tunnel connection' < <(dc logs --since 10m tunnel 2>/dev/null) && return 0
    sleep 5
  done
  return 1
}

# 대표에게 문자(앱의 문자 설정·대표 휴대폰 번호를 복제본에서 읽어 미리 만든 앱 이미지로 보낸다. 데이터베이스에는 쓰지 않음)
alert() {
  local p k
  docker image inspect auto-body-shop-app:latest >/dev/null 2>&1 || { echo "앱 이미지가 없어 문자를 못 보냄"; return 1; }
  p=$(sed -n 's/^DB_PASSWORD=//p' "$BASE/primary.env" | tail -n 1)
  k=$(sed -n 's/^APP_ENCRYPTION_KEY=//p' "$BASE/primary.env" | tail -n 1)
  timeout 120 docker run --rm --network deploy_default -e "DATABASE_URL=postgres://shop:$p@db:5432/shop" -e "APP_ENCRYPTION_KEY=$k" \
    -e "SENSITIVE_ENCRYPTION_KEY=$(sed -n 's/^SENSITIVE_ENCRYPTION_KEY=//p' "$BASE/primary.env" | tail -n 1)" -e NODE_ENV=production \
    auto-body-shop-app:latest node_modules/.bin/tsx scripts/standby-alert.ts "$1"
}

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
  owner=""; [ -f "$BASE/owner" ] && owner=office
  built=$(cat "$BASE/app-built" 2>/dev/null)
  memtotal=$(awk '/^MemTotal:/{print $2}' /proc/meminfo); memavail=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
  jq -nc --arg db "$db" --arg fp "$fp" --arg eh "$eh" --arg host "$(hostname)" \
    --arg disk "$(df -h --output=avail,size /var/lib/docker 2>/dev/null | tail -1 | awk '{print $1" 남음 / "$2}')" \
    --arg mem "$(awk -v t="$memtotal" -v a="$memavail" 'BEGIN{if(t>0)printf "%.1fG 사용 / %.1fG", (t-a)/1048576, t/1048576}')" \
    --arg version "$(git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null)" --arg uptime "$(uptime -p 2>/dev/null)" \
    --arg files "$( [ -n "$fp" ] && du -sh "$fp" 2>/dev/null | cut -f1)" --arg owner "$owner" --arg app "$built" \
    --arg building "$(pgrep -f 'standby\.sh build' >/dev/null && echo 1)" \
    --argjson takeover "$(jq -c 'if type == "object" then . else null end' "$BASE/takeover.json" 2>/dev/null || echo null)" \
    '{db:$db, filesPath:$fp, envHash:$eh, host:$host, disk:$disk, memory:$mem, version:$version, uptime:$uptime, files:$files, owner:$owner, app:$app, building:($building == "1"), takeover:$takeover}'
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

setup)
  # 1분 점검과 대기 서버 화면. 집이 새 버전을 보낼 때마다 부르므로 몇 번 돌려도 같게
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  command -v python3 >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3 >/dev/null
  printf 'SHELL=/bin/bash\n* * * * * root bash %s/standby.sh tick >> %s/tick.log 2>&1\n' "$BASE" "$BASE" > /etc/cron.d/abs-standby.new
  cmp -s /etc/cron.d/abs-standby.new /etc/cron.d/abs-standby && rm -f /etc/cron.d/abs-standby.new || { mv -f /etc/cron.d/abs-standby.new /etc/cron.d/abs-standby; chmod 644 /etc/cron.d/abs-standby; }
  cat > /etc/systemd/system/abs-standby-console.service.new <<UNIT
[Unit]
Description=사무실 대기 서버 화면(넘겨받기)
After=network-online.target docker.service
[Service]
ExecStart=/usr/bin/python3 $REPO/deploy/standby/console.py
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
  if ! cmp -s /etc/systemd/system/abs-standby-console.service.new /etc/systemd/system/abs-standby-console.service; then
    mv -f /etc/systemd/system/abs-standby-console.service.new /etc/systemd/system/abs-standby-console.service
    systemctl daemon-reload
  else rm -f /etc/systemd/system/abs-standby-console.service.new; fi
  systemctl enable -q abs-standby-console 2>/dev/null
  # 화면 프로그램이 바뀌었으면(새 버전) 다시 띄운다
  h=$(md5sum < "$REPO/deploy/standby/console.py" | cut -c1-32)
  if [ "$(cat "$BASE/console.hash" 2>/dev/null)" != "$h" ] || ! systemctl is-active -q abs-standby-console; then
    systemctl restart abs-standby-console && echo "$h" > "$BASE/console.hash"
  fi
  ;;

build)
  # 넘겨받을 때 바로 쓰게 집과 같은 버전의 앱 이미지를 미리 만든다. 넘겨받은 뒤(주인일 때)는 만들지 않는다
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  [ -f "$BASE/owner" ] && exit 0
  exec 7>/run/abs-standby-build.lock
  flock -n 7 || exit 0
  want=$(git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null)
  [ -n "$want" ] || exit 0
  [ "$(cat "$BASE/app-built" 2>/dev/null)" = "$want" ] && exit 0
  echo "$(date '+%F %R') 앱 이미지 만들기 시작($want)"
  docker pull -q cloudflare/cloudflared:latest >/dev/null 2>&1
  docker pull -q curlimages/curl:8.10.1 >/dev/null 2>&1
  docker pull -q caddy:2 >/dev/null 2>&1
  if nice -n 10 docker build -q -t auto-body-shop-app:latest -f "$D/Dockerfile" "$REPO" >/dev/null; then
    echo "$want" > "$BASE/app-built"
    docker image prune -f >/dev/null 2>&1
    echo "$(date '+%F %R') 앱 이미지 만듦($want)"
  else
    echo "$(date '+%F %R') 앱 이미지 만들기 실패($want)"; exit 1
  fi
  ;;

takeover)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  exec 6>/run/abs-standby-takeover.lock
  flock -n 6 || { echo "이미 넘겨받는 중입니다"; exit 3; }
  LSN="${2:-}"
  started=$(date -u +%FT%TZ)
  how=console; [ -n "$LSN" ] && how=home
  step() { echo "$(date '+%F %R') $*"; jq -nc --arg at "$started" --arg m "$*" --arg how "$how" '{at:$at, running:true, ok:false, how:$how, message:$m}' > "$BASE/takeover.json"; }
  done_() { jq -nc --arg at "$started" --arg end "$(date -u +%FT%TZ)" --argjson ok "$1" --arg m "$2" --arg how "$how" '{at:$at, end:$end, running:false, ok:$ok, how:$how, message:$m}' > "$BASE/takeover.json"; echo "$(date '+%F %R') $([ "$1" = true ] && echo ✔ || echo ✘) $2"; }
  refuse() { done_ false "$*"; exit 3; }
  partial() { done_ false "$*"; exit 1; }
  step "넘겨받기 시작"
  [ -f "$BASE/primary.env" ] || refuse "집 서버 설정을 받은 적이 없습니다"
  for k in DB_PASSWORD APP_ENCRYPTION_KEY JOBS_TOKEN TUNNEL_TOKEN CF_API_TOKEN SITE_HOST; do
    [ -n "$(pe "$k")" ] || refuse "집 서버 설정에 $k 가 없어 넘겨받을 수 없습니다"
  done
  sq() { dc exec -T db psql -U shop -d shop -XtAc "$1" 2>/dev/null; }
  rec=$(sq "SELECT pg_is_in_recovery()")
  if [ "$rec" = t ]; then
    [ -f "$BASE/owner" ] && refuse "주인 표시와 데이터베이스 상태가 맞지 않습니다"
    want=$(git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null)
    [ "$(cat "$BASE/app-built" 2>/dev/null)" = "$want" ] || refuse "사무실 앱을 아직 만드는 중입니다(버전 $want). 몇 분 뒤 다시 누르세요"
    if [ -n "$LSN" ]; then
      [[ "$LSN" =~ ^[0-9A-F]+/[0-9A-F]+$ ]] || refuse "집에서 받은 기록 위치가 이상합니다($LSN)"
      step "집의 마지막 기록($LSN)까지 받기를 기다리는 중"
      ok=""
      for _ in $(seq 1 60); do
        [ "$(sq "SELECT pg_last_wal_replay_lsn() >= '$LSN'::pg_lsn")" = t ] && { ok=1; break; }
        sleep 2
      done
      [ -n "$ok" ] || refuse "2분 안에 집의 마지막 기록까지 받지 못했습니다(사무실 인터넷 확인)"
    fi
    step "데이터베이스를 주인으로 바꾸는 중"
    sq "SELECT pg_promote(true, 60)" >/dev/null
    [ "$(sq "SELECT pg_is_in_recovery()")" = f ] || refuse "데이터베이스를 주인으로 바꾸지 못했습니다"
  elif [ "$rec" != f ]; then
    refuse "사무실 데이터베이스가 켜져 있지 않습니다"
  fi
  # 여기부터는 사무실이 주인이다(되돌리지 않는다). 아래가 실패하면 고친 뒤 다시 누르면 이어서 한다
  date -u +%FT%TZ > "$BASE/owner"
  umask 077
  { grep -vE '^(COMPOSE_[A-Z_]*|STANDBY_PRIMARY_HOST)=' "$BASE/primary.env"; } > "$D/.env.new" && mv -f "$D/.env.new" "$D/.env"
  step "앱·밤 작업·터널 켜는 중"
  # 안내 화면(집이 멈췄을 때 앱 주소로 보이던 것)을 먼저 치운다(같은 이름 app 이 둘이 되지 않게)
  dc --profile notice rm -sf notice >/dev/null 2>&1
  dc --profile takeover up -d app jobs tunnel >/dev/null 2>&1 || partial "앱을 켜지 못했습니다(사무실 가상 PC 터미널에서 sudo $BASE/standby.sh takeover 로 다시)"
  code=""
  for _ in $(seq 1 60); do
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/login || true)
    [ "$code" = 200 ] && break
    sleep 5
  done
  [ "$code" = 200 ] || partial "앱이 5분 안에 열리지 않았습니다(코드 ${code:-없음})"
  tunnel_up || partial "클라우드플레어 터널이 붙지 않았습니다(집 서버 설정의 터널 토큰 확인)"
  step "앱 주소를 사무실로 돌리는 중"
  withcf dns_owner_office; r=$?
  [ "$r" = 0 ] && { withcf dns_to_tunnel; r=$?; }
  [ "$r" = 2 ] && partial "터널 토큰에서 터널 번호를 읽지 못했습니다"
  [ "$r" = 0 ] || partial "클라우드플레어 DNS 를 바꾸지 못했습니다(인터넷·토큰 확인)"
  rm -f "$BASE/notice" "$BASE/dns-before.json"
  # 앱 화면(설정 › 서버)에 지금 주인이 사무실임을 남긴다
  sq "UPDATE app_config SET data = data || jsonb_build_object('owner', jsonb_build_object('who', 'office', 'at', '$(cat "$BASE/owner")', 'how', '$how')), updated_at = now() WHERE key = 'server_standby'" >/dev/null
  done_ true "넘겨받았습니다. 1~2분 안에 $(pe SITE_HOST) 가 사무실 서버로 열립니다"
  alert "[대기 서버] 사무실 서버가 넘겨받았습니다. 1~2분 뒤 앱이 다시 열립니다. 집 미니 PC 는 다시 켜져도 앱을 열지 않습니다." >/dev/null 2>&1 &
  ;;

tick)
  # 1분마다. 집이 살아 있는지: 데이터베이스 복제가 이어져 있으면 산 것. 끊겼으면 집 앱 주소도 열어 본다(복제만 끊긴 것일 수 있음).
  # 정한 시간(설정 › 서버 › 대기 서버 '끊김 판단', 처음 3분) 넘게 둘 다 안 되면 앱 주소를 이 서버의 안내 화면으로 돌리고 대표에게 문자.
  # 대표가 그 화면에서 대표 아이디·비밀번호로 '넘겨받기'를 눌러야 넘겨받는다(저절로 넘겨받지 않음). 그 전에 집이 살아나면 주소를 되돌린다
  [ -f "$BASE/db-ready" ] || exit 0
  [ -f "$BASE/owner" ] && exit 0
  exec 5>/run/abs-standby-tick.lock
  flock -n 5 || exit 0
  [ -f "$BASE/takeover.json" ] && [ "$(jq -r '.running // false' "$BASE/takeover.json" 2>/dev/null)" = true ] && pgrep -f 'standby\.sh takeover' >/dev/null && exit 0
  sq() { timeout 10 docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" exec -T db psql -U shop -d shop -XtAc "$1" 2>/dev/null; }
  w=$(sq "SELECT coalesce((SELECT status FROM pg_stat_wal_receiver LIMIT 1), 'none')")
  host=$(pe SITE_HOST)
  alive=""
  [ "$w" = streaming ] && alive=1
  if [ -z "$alive" ] && [ -n "$host" ]; then
    if [ -f "$BASE/notice" ]; then
      # 앱 주소가 지금 이 서버를 가리키므로 집 공인 주소로 바로 열어 본다(집이 터널 방식이었으면 복제로만 판단)
      hip=$(jq -r 'select(.type == "A") | .content' "$BASE/dns-before.json" 2>/dev/null)
      [ -n "$hip" ] && c=$(curl -s -o /dev/null -m 15 -w '%{http_code}' --resolve "$host:443:$hip" "https://$host/login" || true) || c=""
    else
      c=$(curl -s -o /dev/null -m 15 -w '%{http_code}' "https://$host/login" || true)
    fi
    [ "${c:-}" = 200 ] && alive=1
  fi
  if [ -n "$alive" ]; then
    touch "$BASE/home-ok"; rm -f "$BASE/alerted-60"
    if [ -f "$BASE/notice" ]; then
      echo "$(date '+%F %R') 집 서버가 돌아옴: 안내 화면을 거두고 앱 주소를 되돌림"
      if withcf dns_restore; then
        dc --profile notice rm -sf notice tunnel >/dev/null 2>&1
        rm -f "$BASE/notice"
        alert "[대기 서버] 집 서버가 다시 응답해 앱 주소를 집으로 되돌렸습니다. 넘겨받지 않았으므로 바뀐 것은 없습니다." >/dev/null 2>&1
      else echo "$(date '+%F %R') 앱 주소 되돌리기 실패(1분 뒤 다시)"; fi
    fi
    exit 0
  fi
  # 이 가상 PC 인터넷이 끊긴 것이면 아무것도 하지 않는다(집 탓인지 모름)
  curl -fsS -m 10 -o /dev/null https://1.1.1.1/cdn-cgi/trace || exit 0
  [ -f "$BASE/home-ok" ] || exit 0
  secs=$(( $(date +%s) - $(stat -c %Y "$BASE/home-ok") ))
  lim=$(sq "SELECT coalesce(data->>'downMin', '') FROM app_config WHERE key = 'server_standby'")
  [[ "$lim" =~ ^[0-9]+$ ]] && [ "$lim" -ge 1 ] && [ "$lim" -le 60 ] || lim=3
  if [ ! -f "$BASE/notice" ] && [ "$secs" -ge $((lim * 60)) ]; then
    echo "$(date '+%F %R') 집 서버 $((secs / 60))분째 응답 없음: 앱 주소를 안내 화면으로"
    if [ "$(cat "$BASE/app-built" 2>/dev/null)" = "" ]; then echo "  앱 이미지가 아직 없어 안내 화면을 못 띄움"; exit 0; fi
    TUNNEL_TOKEN=$(pe TUNNEL_TOKEN) dc --profile notice up -d notice tunnel >/dev/null 2>&1
    if ! tunnel_up; then echo "  터널이 붙지 않음(1분 뒤 다시)"; TUNNEL_TOKEN=$(pe TUNNEL_TOKEN) dc --profile notice rm -sf notice tunnel >/dev/null 2>&1; exit 0; fi
    if ! withcf dns_to_tunnel; then echo "  앱 주소를 돌리지 못함(1분 뒤 다시)"; exit 0; fi
    date -u +%FT%TZ > "$BASE/notice"
    alert "[대기 서버] 집 서버(미니 PC)가 $((secs / 60))분째 응답하지 않습니다. 앱 주소($host)를 열면 대기 서버 화면이 나옵니다. 대표 아이디·비밀번호로 '넘겨받기'를 누르면 1~2분 뒤 앱이 다시 열립니다. 집이 그 전에 살아나면 저절로 되돌립니다."
  fi
  if [ "$secs" -ge 3600 ] && [ ! -f "$BASE/alerted-60" ]; then
    touch "$BASE/alerted-60"
    alert "[대기 서버] 집 서버가 1시간째 응답하지 않습니다. 아직 넘겨받지 않았다면 앱 주소($host)를 열어 '넘겨받기'를 누르세요." >/dev/null 2>&1
  fi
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
