#!/usr/bin/env bash
# 사무실 대기 서버(대표 2026-12-21): 사무실 Windows PC 안 Hyper-V 가상 PC(우분투)에 설치한다. 설명서: deploy/minipc/README.md 12단계.
# 설치(가상 PC 의 abs 계정, 설정 › 서버 › 대기 서버에 나오는 명령을 그대로 붙여 넣음):
#   bash <(wget -qO- https://raw.githubusercontent.com/heoyoungtae/Auto_Body_Shop/claude/project-thread-asspnw/deploy/standby/standby.sh) 'ssh-ed25519 AAAA… abs-server-to-standby'
# 그 뒤에는 집 미니 PC 가 Tailscale 로 들어와 이 파일(/opt/abs-standby/standby.sh)을 부른다(root). 대기 서버 화면(console.py)도 부른다.
#   state      : 상태 한 줄(JSON). 집이 1분마다 읽는다(전환 요청 req 도 여기 실려 간다)
#   init-db    : 데이터베이스를 집에서 통째로 복사해 실시간 복제를 시작한다(있던 복제본은 지움)
#   setup      : 1분 점검(cron)·대기 서버 화면(console.py, 8088)·standby 주소 터널·데이터베이스 문을 깐다. 몇 번 돌려도 같다
#   build      : 집과 같은 버전의 앱 이미지를 미리 만들어 둔다(바로 앞 버전 하나도 남겨 둠)
#   switch     : 대기 서버 화면의 전환 단추(대표 2026-12-22). 사무실이 주인이 아니면 '대기 서버로 전환', 주인이면 '본래 서버로 전환'.
#                대기 서버로: 본래 서버가 살아 있으면 요청만 적고(집이 1분 안에 받아 앱을 멈추고 마지막 기록까지 보낸 뒤 넘김, 잃는 것 없음),
#                2분 안에 받아 가지 않거나 본래 서버가 끊겼으면 다시 묻지 않고 바로 넘겨받는다(takeover).
#                본래 서버로: 요청만 적는다. 집이 받아 사무실 앱을 멈추고 마지막 기록까지 받은 뒤 주인이 된다(사무실은 다시 따라 받음)
#   takeover [LSN] : 넘겨받기. 주인 표시(DNS 글)를 먼저 사무실로 → 데이터베이스를 주인으로 → 앱·바이러스 검사·밤 작업·터널 → 앱 주소
#                LSN 을 주면(집이 앱을 멈추고 넘겨준 경우) 그 기록까지 다 받은 뒤에야 바꾼다(잃는 것 없음).
#                끝 코드: 0 = 넘겨받음, 3 = 아무것도 바꾸지 않고 그만둠(집은 다시 열면 됨), 1 = 바꾸다가 멈춤(화면의 까닭을 보고 다시 누름)
#   claim DIR  : 집이 전환 요청을 받아 간다고 알림(2분이 지나 사무실이 이미 넘겨받기 시작했으면 no)
#   note run|ok|fail : 전환 진행 글(표준 입력)을 화면에 적는다(집이 부름)
#   home-note  : 집 상태(UPS·따라 받기·보낼 사진, 표준 입력 JSON)를 받아 둔다(집이 1분마다)
#   office-stop / office-start : 본래 서버로 전환할 때 사무실 앱을 멈추고 마지막 기록 위치를 알림 / 그만둘 때 다시 켬
#   refollow   : 본래 서버로 전환한 뒤 사무실 데이터베이스를 다시 집을 따라 받게(갈라진 몇 초만 맞춤)
#   push WHO [이유] : 대표(owner)·공장장(manager) 휴대폰 앱 알림(문자 아님). 미리 만든 앱 이미지로 보낸다
#   tick       : 1분마다(cron). 바이러스 정의 하루 한 번 미리 받기·standby 주소 터널 켜 두기·옛 요청 정리
# 집이 끊겼는지는 대기 서버 화면(console.py)이 5초마다 본다(설정 › 서버 › 대기 서버의 확인 간격·끊김 판단).
set -uo pipefail
main() {
export LC_ALL=C.UTF-8 LANG=C.UTF-8
REPO_URL="https://github.com/heoyoungtae/Auto_Body_Shop.git"
BRANCH="claude/project-thread-asspnw"
BASE=/opt/abs-standby
REPO="$BASE/repo"
D="$REPO/deploy"
SLOT=abs_standby
HSLOT=abs_home      # 사무실이 주인일 때 집이 따라 받는 복제 슬롯
ROLE=abs_replicator
IMG=auto-body-shop-app
say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m  ✔ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m  ✘ %s\033[0m\n' "$*"; exit 1; }
log() { echo "$(date '+%F %T') $*"; }
dc() { docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" "$@"; }
pe() { sed -n "s/^$1=//p" "$BASE/primary.env" 2>/dev/null | tail -n 1; }
sq() { timeout "${SQT:-20}" docker compose --project-directory "$D" -p deploy -f "$D/compose.standby.yml" --env-file "$D/.env" exec -T db psql -U shop -d shop -XtAc "$1" 2>/dev/null; }
now() { date -u +%FT%TZ; }
# .env: 평소에는 데이터베이스 암호·standby 주소 터널 토큰만, 주인일 때는 집 서버 설정 통째(앱이 같은 열쇠로 데이터를 읽어야 함)
envfile() {
  [ -f "$BASE/primary.env" ] || return 0
  umask 077
  if [ "$1" = full ]; then
    grep -vE '^(COMPOSE_[A-Z_]*|STANDBY_PRIMARY_HOST)=' "$BASE/primary.env" > "$D/.env.new"
  else
    { printf 'DB_PASSWORD=%s\n' "$(pe DB_PASSWORD)"; t=$(pe STANDBY_TUNNEL_TOKEN); [ -n "$t" ] && printf 'STANDBY_TUNNEL_TOKEN=%s\n' "$t"; } > "$D/.env.new"
  fi
  if cmp -s "$D/.env.new" "$D/.env"; then rm -f "$D/.env.new"; else mv -f "$D/.env.new" "$D/.env"; fi
}
# standby 주소 터널: 토큰이 있으면 늘 켜 둔다(없으면 끔)
otunnel() {
  if grep -q '^STANDBY_TUNNEL_TOKEN=.' "$D/.env" 2>/dev/null; then dc up -d otunnel >/dev/null 2>&1
  else dc rm -sf otunnel >/dev/null 2>&1; fi
}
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
# 앱 주소를 앱 주소 터널로. 처음 기록(집 주소)은 $BASE/dns-before.json 에 남긴다. 이미 터널이면 그대로
dns_to_tunnel() {
  local rec
  rec=$(cf_record)
  if [ "$(jq -r '.type // ""' <<<"$rec")" = CNAME ] && [ "$(jq -r .content <<<"$rec")" = "$TID.cfargotunnel.com" ]; then return 0; fi
  [ -n "$rec" ] && { jq -c '{type,name,content,proxied,ttl}' <<<"$rec" > "$BASE/dns-before.json"; cf DELETE "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$rec")" >/dev/null || return 1; }
  cf POST "/zones/$ZONE_ID/dns_records" "$(jq -nc --arg n "$SITE_HOST" --arg c "$TID.cfargotunnel.com" '{type:"CNAME",name:$n,content:$c,proxied:true,ttl:1}')" >/dev/null
}
# 주인 표시(집 미니 PC 가 1분마다·켤 때 읽고, office 면 앱을 열지 않는다)
dns_owner_office() {
  local own="_abs-owner.$SITE_HOST" orec body
  orec=$(cf GET "/zones/$ZONE_ID/dns_records?name=$own" | jq -c '.result[0] // empty') || return 1
  body=$(jq -nc --arg n "$own" --arg c "office $(now)" '{type:"TXT",name:$n,content:$c,ttl:60}')
  if [ -n "$orec" ]; then cf PUT "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$orec")" "$body" >/dev/null
  else cf POST "/zones/$ZONE_ID/dns_records" "$body" >/dev/null; fi
}
tunnel_up() { # $1 = 서비스 이름
  local _
  for _ in $(seq 1 24); do
    grep -q 'Registered tunnel connection' < <(dc logs --since 10m "$1" 2>/dev/null) && return 0
    sleep 5
  done
  return 1
}
# 전환 진행(대기 서버 화면이 읽음): {dir, at, running, ok, message, end}
SW="$BASE/switch.json"
swset() { # running|ok|fail 글 [방향]
  local dir at
  dir=${3:-$(jq -r '.dir // "office"' "$SW" 2>/dev/null)}; at=$(jq -r '.at // ""' "$SW" 2>/dev/null)
  [ "${NEWSW:-}" = 1 ] && { at=$(now); NEWSW=0; }
  [ -n "$at" ] || at=$(now)
  jq -nc --arg dir "$dir" --arg at "$at" --arg st "$1" --arg m "$2" --arg end "$( [ "$1" != running ] && now)" --arg up "$(now)" \
    '{dir:$dir, at:$at, running:($st == "running"), ok:($st == "ok"), message:$m, end:$end, updated:$up}' > "$SW.new" && mv -f "$SW.new" "$SW"
  log "$([ "$1" = ok ] && echo ✔ || { [ "$1" = fail ] && echo ✘; }) $2"
}
# 바로 앞 버전 앱으로 열어도 되는가: 그 사이 데이터베이스 바꾸기에 '되돌리면 안 됨'(-- rollback-unsafe:) 표시가 없을 때만
prev_ok() { # 앞 버전 지금 버전
  local f
  [ -n "$1" ] && docker image inspect "$IMG:$1" >/dev/null 2>&1 || return 1
  git -C "$REPO" cat-file -e "$1^{commit}" 2>/dev/null || return 1
  for f in $(git -C "$REPO" diff --name-only "$1" "$2" -- src/db/migrations/ 2>/dev/null | grep '\.sql$'); do
    [ -f "$REPO/$f" ] && grep -qiE -- '--[[:space:]]*rollback-unsafe:' "$REPO/$f" && return 1
  done
  return 0
}
want_ver() { git -C "$REPO" rev-parse --short=7 HEAD 2>/dev/null; }
# 열 앱 이미지: 지금 버전이 있으면 그것, 만드는 중이면 바로 앞 버전(되돌려도 되는 경우), 아니면 다 만들 때까지 기다림
pick_image() {
  local want built t
  want=$(want_ver); built=$(cat "$BASE/app-built" 2>/dev/null)
  if [ -n "$want" ] && [ "$built" = "$want" ]; then APPIMG="$IMG:latest"; return 0; fi
  if prev_ok "$built" "$want"; then APPIMG="$IMG:$built"; PREV=1; return 0; fi
  pgrep -f 'standby\.sh build' >/dev/null || setsid nohup bash "$BASE/standby.sh" build >> "$BASE/build.log" 2>&1 < /dev/null &
  for t in $(seq 1 360); do
    [ "$(cat "$BASE/app-built" 2>/dev/null)" = "$want" ] && { APPIMG="$IMG:latest"; return 0; }
    [ $((t % 12)) = 1 ] && swset running "사무실 앱을 만드는 중입니다($((t / 12))분째, 보통 10~20분)"
    if [ "$t" -gt 12 ] && ! pgrep -f 'standby\.sh build' >/dev/null; then return 1; fi
    sleep 5
  done
  return 1
}
app_up() { # 앱 켜기(이미지 APPIMG)
  ABS_APP_IMAGE="${APPIMG:-$IMG:latest}" dc --profile takeover up -d app clamav jobs tunnel >/dev/null 2>&1
}
home_ip() { pe STANDBY_PRIMARY_HOST; }

case "${1:-}" in
state)
  db=none
  if [ -f "$BASE/db-ready" ]; then
    if [ -z "$(dc ps -q --status running db 2>/dev/null)" ]; then db=stopped
    else
      w=$(SQT=10 sq "SELECT coalesce((SELECT status FROM pg_stat_wal_receiver LIMIT 1), 'none') || ' ' || pg_is_in_recovery()::text")
      case "$w" in "streaming true") db=streaming ;; *" true") db=connecting ;; *" false") db=primary ;; *) db=starting ;; esac
    fi
  fi
  fp=$(docker volume inspect -f '{{.Mountpoint}}' deploy_files 2>/dev/null)
  eh=""; [ -f "$BASE/primary.env" ] && eh=$(md5sum < "$BASE/primary.env" | cut -c1-32)
  owner=""; [ -f "$BASE/owner" ] && owner=office
  built=$(cat "$BASE/app-built" 2>/dev/null); want=$(want_ver)
  ready=false; { [ -n "$built" ] && [ "$built" = "$want" ]; } && ready=true
  prev=false; [ "$ready" = false ] && prev_ok "$built" "$want" && prev=true
  memtotal=$(awk '/^MemTotal:/{print $2}' /proc/meminfo); memavail=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
  ot=none
  if grep -q '^STANDBY_TUNNEL_TOKEN=.' "$D/.env" 2>/dev/null; then
    # 붙었는지는 cloudflared 가 스스로 알려 주는 준비 상태(/ready)로 본다. 예전엔 '지난 24시간 기록에 붙음 줄'을 찾아서,
    # 하루 넘게 끊김 없이 붙어 있으면 오히려 '아직 붙지 않음'으로 보였다(2026-12-23 대표)
    ot=off; [ -n "$(dc ps -q --status running otunnel 2>/dev/null)" ] && curl -fsS -m 3 -o /dev/null http://127.0.0.1:20241/ready 2>/dev/null && ot=on
  fi
  # 사무실이 주인일 때 집이 따라 받는 상태
  follow=null
  [ "$db" = primary ] && follow=$(SQT=10 sq "SELECT json_build_object('state', state, 'lagBytes', coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn), 0)::bigint)::text FROM pg_stat_replication WHERE application_name = '$HSLOT' LIMIT 1")
  [ -n "$follow" ] || follow=null
  blips=$(jq -c --arg since "$(date -u -d '7 days ago' +%FT%TZ)" '[.[]? | select(. >= $since)] | length' "$BASE/blips.json" 2>/dev/null); [[ "$blips" =~ ^[0-9]+$ ]] || blips=0
  jq -nc --arg db "$db" --arg fp "$fp" --arg eh "$eh" --arg host "$(hostname)" \
    --arg disk "$(df -h --output=avail,size /var/lib/docker 2>/dev/null | tail -1 | awk '{print $1" 남음 / "$2}')" \
    --arg mem "$(awk -v t="$memtotal" -v a="$memavail" 'BEGIN{if(t>0)printf "%.1fG 사용 / %.1fG", (t-a)/1048576, t/1048576}')" \
    --arg version "$want" --arg uptime "$(uptime -p 2>/dev/null)" \
    --arg files "$( [ -n "$fp" ] && du -sh "$fp" 2>/dev/null | cut -f1)" --arg owner "$owner" --arg app "$built" \
    --argjson ready "$ready" --argjson prev "$prev" \
    --arg building "$(pgrep -f 'standby\.sh build' >/dev/null && echo 1)" --arg ot "$ot" --argjson blips "$blips" \
    --argjson sw "$(jq -c 'if type == "object" then . else null end' "$SW" 2>/dev/null || echo null)" \
    --argjson live "$(jq -c 'if type == "object" then . else null end' "$BASE/live.json" 2>/dev/null || echo null)" \
    --argjson req "$(jq -c 'if type == "object" then . else null end' "$BASE/req.json" 2>/dev/null || echo null)" \
    --argjson follow "$follow" \
    '{db:$db, filesPath:$fp, envHash:$eh, host:$host, disk:$disk, memory:$mem, version:$version, uptime:$uptime, files:$files, owner:$owner, app:$app,
      appReady:$ready, appPrev:$prev, building:($building == "1"), otunnel:$ot, blips7:$blips, switch:$sw, live:$live, req:$req, follow:$follow}'
  ;;

init-db)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  [ -f "$BASE/primary.env" ] || die "집 서버 설정(primary.env)을 아직 받지 못했습니다"
  [ -f "$BASE/owner" ] && die "사무실이 앱을 맡고 있어 복제본을 다시 만들지 않습니다"
  H=$(home_ip); P=$(pe STANDBY_REPL_PASSWORD)
  [[ "$H" =~ ^100\.[0-9.]+$ ]] && [ -n "$P" ] || die "집 서버 주소·복제 암호가 없습니다(집 서버에서 '집 서버 준비'를 다시)"
  # 지우기 전에 집 데이터베이스 문에 닿는지부터 본다(닿지 않으면 있던 복제본을 그대로 둔다)
  timeout 8 bash -c "exec 3<>/dev/tcp/$H/5432" 2>/dev/null || die "집 서버 데이터베이스 문(${H}:5432)에 닿지 못했습니다. 집 서버의 Tailscale 문이 닫혔거나 이 가상 PC 의 Tailscale 이 끊긴 상태입니다"
  envfile normal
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
    s=$(sq "SELECT status FROM pg_stat_wal_receiver")
    [ "$s" = streaming ] && break
    sleep 5
  done
  [ "$s" = streaming ] || { echo "$(date '+%F %R') 켰지만 집과 이어지지 않음(상태: ${s:-모름})"; exit 1; }
  touch "$BASE/db-ready"
  echo "$(date '+%F %R') 첫 복사 끝, 실시간 복제 중"
  ;;

setup)
  # 1분 점검·대기 서버 화면·standby 주소 터널·데이터베이스 문. 집이 새 버전을 보낼 때마다 부르므로 몇 번 돌려도 같게
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  command -v python3 >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3 >/dev/null
  printf 'SHELL=/bin/bash\n* * * * * root bash %s/standby.sh tick >> %s/tick.log 2>&1\n' "$BASE" "$BASE" > /etc/cron.d/abs-standby.new
  if cmp -s /etc/cron.d/abs-standby.new /etc/cron.d/abs-standby; then rm -f /etc/cron.d/abs-standby.new; else mv -f /etc/cron.d/abs-standby.new /etc/cron.d/abs-standby; chmod 644 /etc/cron.d/abs-standby; fi
  cat > /etc/systemd/system/abs-standby-console.service.new <<UNIT
[Unit]
Description=사무실 대기 서버 화면(전환·끊김 알아채기)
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
  # 사무실이 주인일 때 집 데이터베이스가 여기서 따라 받는 문(Tailscale 안에서만)
  tailscale serve status --json 2>/dev/null | jq -e '.TCP["5432"]' >/dev/null 2>&1 || timeout 30 tailscale serve --bg --tcp=5432 tcp://127.0.0.1:5432 >/dev/null 2>&1
  if [ ! -f "$BASE/owner" ]; then envfile normal; fi
  # 데이터베이스 설정이 바뀌었으면(새 버전) 다시 띄운다(복제본은 몇 초 멈췄다 이어 받음)
  [ -f "$BASE/db-ready" ] && dc up -d db >/dev/null 2>&1
  otunnel
  ;;

build)
  # 전환할 때 바로 쓰게 집과 같은 버전의 앱 이미지를 미리 만든다. 바로 앞 버전 하나는 남겨 둔다(새 버전을 만드는 중에 전환하면 그것으로 엶)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  exec 7>/run/abs-standby-build.lock
  flock -n 7 || exit 0
  want=$(want_ver)
  [ -n "$want" ] || exit 0
  built=$(cat "$BASE/app-built" 2>/dev/null)
  [ "$built" = "$want" ] && exit 0
  echo "$(date '+%F %R') 앱 이미지 만들기 시작($want)"
  docker pull -q cloudflare/cloudflared:latest >/dev/null 2>&1
  docker pull -q curlimages/curl:8.10.1 >/dev/null 2>&1
  docker pull -q clamav/clamav:1.4 >/dev/null 2>&1
  if nice -n 10 docker build -q -t "$IMG:latest" -t "$IMG:$want" -f "$D/Dockerfile" "$REPO" >/dev/null; then
    [ -n "$built" ] && echo "$built" > "$BASE/app-prev"
    echo "$want" > "$BASE/app-built"
    # 지금·바로 앞 버전만 남긴다
    for t in $(docker images "$IMG" --format '{{.Tag}}' 2>/dev/null); do
      case "$t" in latest|"$want"|"$built") ;; *) docker rmi "$IMG:$t" >/dev/null 2>&1 ;; esac
    done
    docker image prune -f >/dev/null 2>&1
    echo "$(date '+%F %R') 앱 이미지 만듦($want)"
    # 사무실이 앞 버전으로 맡고 있었으면 새 버전으로 바꾼다
    if [ -f "$BASE/owner" ] && [ -n "$(dc ps -q --status running app 2>/dev/null)" ]; then
      APPIMG="$IMG:latest" app_up && echo "$(date '+%F %R') 사무실 앱을 새 버전($want)으로 바꿈"
    fi
  else
    echo "$(date '+%F %R') 앱 이미지 만들기 실패($want)"; exit 1
  fi
  ;;

switch)
  # 대기 서버 화면의 전환 단추. 화면이 뒤에서 띄운다(기다리지 않음). 진행은 switch.json
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  exec 4>/run/abs-standby-switch-run.lock
  flock -n 4 || exit 0
  BY="${2:-}"
  if [ -f "$BASE/owner" ]; then
    # 본래 서버로 전환: 집이 1분 안에 받아 간다(집이 하는 일: 사무실 앱 멈춤 → 마지막 기록 받기 → 주인 → 앱 주소)
    NEWSW=1 swset running "본래 서버에 알리는 중(1분 안에 받아 갑니다)" home
    jq -nc --arg at "$(now)" --arg by "$BY" '{dir:"home", at:$at, by:$by}' > "$BASE/req.json"
    rm -f "$BASE/req-claim"
    for _ in $(seq 1 75); do
      [ -f "$BASE/req-claim" ] && exit 0
      sleep 2
    done
    exec 3>/run/abs-standby-switch.lock; flock 3
    if [ -f "$BASE/req-claim" ]; then exit 0; fi
    rm -f "$BASE/req.json"
    swset fail "본래 서버가 2분 안에 응답하지 않았습니다. 본래 서버(집 미니 PC)가 켜져 있고 인터넷이 되는지 확인한 뒤 다시 누르세요"
    exit 0
  fi
  NEWSW=1 swset running "전환 준비 중" office
  st=$(jq -r '.state // ""' "$BASE/live.json" 2>/dev/null); dbok=$(jq -r '.db // false' "$BASE/live.json" 2>/dev/null)
  if [ "$st" = ok ] || [ "$st" = broken ] || [ "$dbok" = true ]; then
    # 본래 서버가 살아 있다: 요청만 적고 집이 1분 안에 받아 가길 기다린다(잃는 것 없이 넘김). 2분 안에 안 받으면 바로 넘겨받는다
    jq -nc --arg at "$(now)" --arg by "$BY" '{dir:"office", at:$at, by:$by}' > "$BASE/req.json"
    rm -f "$BASE/req-claim"
    swset running "본래 서버에 넘겨 달라고 알리는 중(1분 안에 받아 갑니다)"
    for _ in $(seq 1 60); do
      [ -f "$BASE/req-claim" ] && exit 0
      sleep 2
    done
    exec 3>/run/abs-standby-switch.lock; flock 3
    [ -f "$BASE/req-claim" ] && exit 0
    echo forced > "$BASE/req-claim"
    flock -u 3
    swset running "본래 서버가 2분 안에 받지 않아 바로 넘겨받습니다"
  fi
  rm -f "$BASE/req.json"
  bash "$BASE/standby.sh" takeover
  rm -f "$BASE/req-claim"
  ;;

claim)
  # 집이 전환 요청을 받아 감(집이 부름). 2분이 지나 사무실이 이미 넘겨받기 시작했으면 no
  exec 3>/run/abs-standby-switch.lock; flock 3
  if [ "$(jq -r '.dir // ""' "$BASE/req.json" 2>/dev/null)" = "${2:-}" ] && [ ! -f "$BASE/req-claim" ]; then
    echo home > "$BASE/req-claim"; rm -f "$BASE/req.json"; echo yes
  else echo no; fi
  ;;

note)
  # 집이 전환 진행 글을 적는다(표준 입력 한 줄)
  m=$(head -c 400 | tr -d '\000-\037')
  case "${2:-}" in running|ok|fail) swset "$2" "$m" ;; esac
  [ "${2:-}" != running ] && rm -f "$BASE/req-claim"
  ;;

home-note)
  # 집 상태(1분마다): UPS·따라 받기·보낼 사진
  j=$(head -c 4000 | jq -c 'if type == "object" then . else empty end' 2>/dev/null)
  [ -n "$j" ] && jq -c --arg at "$(now)" '. + {at:$at}' <<<"$j" > "$BASE/home.json.new" && mv -f "$BASE/home.json.new" "$BASE/home.json"
  ;;

takeover)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  exec 6>/run/abs-standby-takeover.lock
  flock -n 6 || { echo "이미 넘겨받는 중입니다"; exit 3; }
  LSN="${2:-}"
  refuse() { swset fail "$*"; exit 3; }
  partial() { swset fail "$*"; exit 1; }
  [ -n "$LSN" ] && NEWSW=1
  swset running "대기 서버로 전환 시작" office
  [ -f "$BASE/primary.env" ] || refuse "본래 서버 설정을 받은 적이 없습니다"
  for k in DB_PASSWORD APP_ENCRYPTION_KEY JOBS_TOKEN TUNNEL_TOKEN CF_API_TOKEN SITE_HOST; do
    [ -n "$(pe "$k")" ] || refuse "본래 서버 설정에 $k 가 없어 전환할 수 없습니다"
  done
  rec=$(sq "SELECT pg_is_in_recovery()")
  PREV=""
  if [ "$rec" = t ]; then
    [ -f "$BASE/owner" ] && refuse "주인 표시와 데이터베이스 상태가 맞지 않습니다"
    pick_image || refuse "사무실 앱을 만들지 못했습니다(가상 PC 의 $BASE/build.log 확인)"
    if [ -n "$LSN" ]; then
      [[ "$LSN" =~ ^[0-9A-F]+/[0-9A-F]+$ ]] || refuse "본래 서버에서 받은 기록 위치가 이상합니다($LSN)"
      swset running "본래 서버의 마지막 기록까지 받는 중"
      got=""
      for _ in $(seq 1 60); do
        [ "$(sq "SELECT pg_last_wal_replay_lsn() >= '$LSN'::pg_lsn")" = t ] && { got=1; break; }
        sleep 2
      done
      [ -n "$got" ] || refuse "2분 안에 본래 서버의 마지막 기록까지 받지 못했습니다(사무실 인터넷 확인)"
    fi
    # 주인 표시를 먼저 바꾼다: 본래 서버가 다시 살아나도 앱을 열지 않게(1분 안에 읽음)
    swset running "주인 표시를 사무실로 바꾸는 중"
    withcf dns_owner_office || refuse "클라우드플레어에 주인 표시를 적지 못했습니다(사무실 인터넷·토큰 확인). 아무것도 바꾸지 않았습니다"
    swset running "데이터베이스를 주인으로 바꾸는 중"
    sq "SELECT pg_promote(true, 60)" >/dev/null
    [ "$(sq "SELECT pg_is_in_recovery()")" = f ] || partial "데이터베이스를 주인으로 바꾸지 못했습니다. 다시 누르세요"
  elif [ "$rec" = f ]; then
    # 이미 주인(앞서 멈춘 전환을 이어서)
    pick_image || partial "사무실 앱을 만들지 못했습니다(가상 PC 의 $BASE/build.log 확인)"
  else
    refuse "사무실 데이터베이스가 켜져 있지 않습니다"
  fi
  # 여기부터는 사무실이 주인이다(되돌리지 않는다). 아래가 실패하면 고친 뒤 다시 누르면 이어서 한다
  [ -f "$BASE/owner" ] || now > "$BASE/owner"
  envfile full
  # 사무실이 맡는 동안 본래 서버가 따라 받을 슬롯
  sq "SELECT pg_create_physical_replication_slot('$HSLOT', true) WHERE NOT EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = '$HSLOT')" >/dev/null
  sq "ALTER SYSTEM SET max_slot_wal_keep_size = '10GB'" >/dev/null; sq "SELECT pg_reload_conf()" >/dev/null
  swset running "앱 켜는 중$([ -n "$PREV" ] && echo "(새 버전을 만드는 중이라 바로 앞 버전으로 엽니다)")"
  app_up || partial "앱을 켜지 못했습니다(대기 서버 화면에서 다시 누르세요)"
  code=""
  for _ in $(seq 1 60); do
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:3000/api/health || true)
    [ "$code" = 200 ] && break
    sleep 5
  done
  [ "$code" = 200 ] || partial "앱이 5분 안에 열리지 않았습니다(코드 ${code:-없음}). 다시 누르세요"
  tunnel_up tunnel || partial "앱 주소 터널이 붙지 않았습니다(본래 서버 설정의 터널 토큰 확인)"
  swset running "앱 주소를 사무실로 돌리는 중"
  withcf dns_owner_office; r=$?
  [ "$r" = 0 ] && { withcf dns_to_tunnel; r=$?; }
  [ "$r" = 2 ] && partial "터널 토큰에서 터널 번호를 읽지 못했습니다"
  [ "$r" = 0 ] || partial "클라우드플레어 DNS 를 바꾸지 못했습니다(인터넷·토큰 확인). 다시 누르세요"
  # 앱 화면(설정 › 서버)에 지금 주인이 사무실임을 남긴다(본래 서버 설정 화면·새 버전 올리기를 막음)
  sq "INSERT INTO app_config (key, data, updated_at) VALUES ('server_standby', jsonb_build_object('owner', jsonb_build_object('who', 'office', 'at', '$(cat "$BASE/owner")', 'how', '$([ -n "$LSN" ] && echo home || echo forced)')), now())
      ON CONFLICT (key) DO UPDATE SET data = app_config.data || EXCLUDED.data, updated_at = now()" >/dev/null
  [ -n "$PREV" ] && { pgrep -f 'standby\.sh build' >/dev/null || setsid nohup bash "$BASE/standby.sh" build >> "$BASE/build.log" 2>&1 < /dev/null & }
  rm -f "$BASE/req.json"
  swset ok "대기 서버로 전환했습니다"
  ;;

office-stop)
  # 본래 서버로 전환(집이 부름): 사무실 앱·밤 작업·터널·검사를 멈추고 마지막 기록 위치를 알린다
  [ -f "$BASE/owner" ] || { echo "사무실이 주인이 아닙니다"; exit 3; }
  dc --profile takeover stop app jobs tunnel clamav >/dev/null 2>&1
  sq "CHECKPOINT" >/dev/null
  sq "SELECT pg_current_wal_lsn()"
  ;;

office-start)
  # 본래 서버로 전환을 그만둘 때(집이 부름): 사무실 앱을 다시 켠다
  [ -f "$BASE/owner" ] || exit 3
  envfile full
  APPIMG="$IMG:latest"; [ "$(cat "$BASE/app-built" 2>/dev/null)" = "$(want_ver)" ] || pick_image
  app_up
  ;;

refollow)
  # 본래 서버로 전환한 뒤(집이 주인이 된 다음, 집이 부름): 사무실 데이터베이스를 다시 집을 따라 받게. 갈라진 몇 초만 맞춘다(통째 복사 없음)
  [ "$(id -u)" = 0 ] || die "root 로 실행"
  exec 6>/run/abs-standby-takeover.lock; flock 6
  H=$(home_ip); P=$(pe STANDBY_REPL_PASSWORD); DBP=$(pe DB_PASSWORD)
  log "다시 따라 받기 시작(집 $H)"
  dc --profile takeover rm -sf app jobs tunnel clamav >/dev/null 2>&1
  sq "SELECT pg_drop_replication_slot('$HSLOT') FROM pg_replication_slots WHERE slot_name = '$HSLOT' AND NOT active" >/dev/null
  dc stop db >/dev/null 2>&1
  if dc run --rm --no-deps -T -e H="$H" -e P="$P" -e DBP="$DBP" --entrypoint bash db -c '
      set -e
      DATA=/var/lib/postgresql/data
      gosu postgres pg_rewind -D "$DATA" --source-server="host=$H port=5432 user=shop password=$DBP dbname=shop"
      sed -i "/^primary_conninfo\|^primary_slot_name/d" "$DATA/postgresql.auto.conf"
      printf "primary_conninfo = '"'"'host=%s port=5432 user='"$ROLE"' password=%s application_name='"$SLOT"''"'"'\nprimary_slot_name = '"'"''"$SLOT"''"'"'\n" "$H" "$P" >> "$DATA/postgresql.auto.conf"
      touch "$DATA/standby.signal"; chown postgres:postgres "$DATA/standby.signal" "$DATA/postgresql.auto.conf"'; then
    dc up -d db >/dev/null 2>&1
    s=""
    for _ in $(seq 1 60); do s=$(sq "SELECT status FROM pg_stat_wal_receiver"); [ "$s" = streaming ] && break; sleep 5; done
  else s=""; fi
  rm -f "$BASE/owner" "$BASE/dns-before.json"
  envfile normal
  if [ "$s" = streaming ]; then touch "$BASE/db-ready"; log "✔ 다시 실시간으로 따라 받는 중"
  else
    # 맞추지 못했으면 집이 5분 안에 통째로 다시 복사시킨다
    rm -f "$BASE/db-ready"; dc up -d db >/dev/null 2>&1; log "✘ 다시 따라 받지 못함(집이 통째로 다시 복사시킵니다)"
  fi
  otunnel
  ;;

push)
  # 휴대폰 앱 알림(문자 아님). 미리 만든 앱 이미지로 복제본의 알림 열쇠·대표(공장장) 기기를 읽어 깨운다. 데이터베이스에는 쓰지 않는다
  docker image inspect "$IMG:latest" >/dev/null 2>&1 || { echo "앱 이미지가 없어 알림을 못 보냄"; exit 1; }
  timeout 120 docker run --rm --network deploy_default -e "DATABASE_URL=postgres://shop:$(pe DB_PASSWORD)@db:5432/shop" \
    -e "APP_ENCRYPTION_KEY=$(pe APP_ENCRYPTION_KEY)" -e "SENSITIVE_ENCRYPTION_KEY=$(pe SENSITIVE_ENCRYPTION_KEY)" -e "APP_URL=$(pe APP_URL)" -e NODE_ENV=production \
    "$IMG:latest" node_modules/.bin/tsx scripts/standby-push.ts "${2:-owner}"
  ;;

tick)
  # 1분마다(cron)
  [ -f "$BASE/primary.env" ] || exit 0
  exec 5>/run/abs-standby-tick.lock
  flock -n 5 || exit 0
  [ -f "$BASE/owner" ] || envfile normal
  otunnel
  # 바이러스 정의를 하루 한 번 미리 받아 둔다(전환 뒤 검사가 바로 시작되게). 주인일 때는 검사 칸이 스스로 받는다
  if [ ! -f "$BASE/owner" ] && [ "$(cat "$BASE/clamdb-day" 2>/dev/null)" != "$(date +%F)" ] && [ "$(date +%H)" -ge 2 ] && docker image inspect clamav/clamav:1.4 >/dev/null 2>&1; then
    date +%F > "$BASE/clamdb-day"
    nice -n 10 timeout 1800 docker run --rm -v deploy_clamdb:/var/lib/clamav --entrypoint freshclam clamav/clamav:1.4 --stdout >> "$BASE/freshclam.log" 2>&1
  fi
  # 1시간 넘은 요청은 버린다
  [ -f "$BASE/req.json" ] && [ -n "$(find "$BASE/req.json" -mmin +60 2>/dev/null)" ] && rm -f "$BASE/req.json"
  systemctl is-active -q abs-standby-console || systemctl restart abs-standby-console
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
