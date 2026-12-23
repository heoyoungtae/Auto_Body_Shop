#!/usr/bin/env bash
# 미니 PC 앱을 새 버전으로 올린다. 매일 21:30 저절로 돈다(install.sh 가 /etc/cron.d 에 등록).
# 새 버전이 없으면 아무것도 하지 않는다. 지금 바로 올리려면 미니 PC 터미널에서:
#   sudo bash ~/auto-body-shop/deploy/minipc/update.sh
# 순서: 새 코드 확인 → 올리기 전 DB 백업 → 앱 새로 만들기(그동안 기존 앱은 계속 돎) → 바꿔 끼우기(몇 초) → 열리는지 확인
set -uo pipefail
DEPLOY="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(dirname "$DEPLOY")"
OWNER="$(stat -c %U "$REPO")"
g() { sudo -u "$OWNER" git -C "$REPO" "$@"; }
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
[ "$(id -u)" -eq 0 ] || { echo "sudo 를 붙여 실행하세요: sudo bash $0"; exit 1; }
cd "$DEPLOY"
set -a; . ./.env; set +a

branch=$(g rev-parse --abbrev-ref HEAD)
g fetch -q origin "$branch" || { log "새 버전 확인 실패(인터넷 연결 확인)"; exit 1; }
cur=$(g rev-parse HEAD)
new=$(g rev-parse FETCH_HEAD)
if [ "$cur" = "$new" ] && docker image inspect auto-body-shop-app:latest >/dev/null 2>&1 && [ "${1:-}" != "force" ]; then
  log "이미 최신 ${cur:0:7}"
  exit 0
fi

# 올리기 전 DB 백업(새 버전이 DB 모양을 바꾸므로)
dir="$HOME/backups"; mkdir -p "$dir"; chmod 700 "$dir"
stamp=$(TZ=Asia/Seoul date +%Y%m%d-%H%M)
if docker compose ps --status running --services | grep -qx db; then
  if ! docker compose exec -T db pg_dump -U shop -d shop --no-owner | gzip | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE > "$dir/db-before-update-$stamp.sql.gz.enc" || [ ! -s "$dir/db-before-update-$stamp.sql.gz.enc" ]; then
    log "올리기 전 백업 실패: 새 버전을 올리지 않음"
    exit 1
  fi
fi

g reset -q --hard "$new"
# 이전 버전 되돌리기(대표 2026-12-02): 지금까지 돌던 앱 이미지를 기록 번호로 남겨 둔다(직전 3개까지, 아래 정리에서). minipc/rollback.sh 가 쓴다
if [ "$cur" != "$new" ] && docker image inspect auto-body-shop-app:latest >/dev/null 2>&1; then
  docker image tag auto-body-shop-app:latest "auto-body-shop-app:v-${cur:0:7}"
fi
# 만들기 실패(대표 2026-12-23): 까닭을 골라 $STATE/build-fail.json 에 남긴다. agent.sh 가 앱에 보내 오류 기록·설정 › 서버에 뜨고,
# 인터넷·메모리·까닭 모름(일시적)이면 10분 뒤 한 번 더, 그 밖이거나 두 번째면 더 새 버전이 나올 때까지 그 버전은 올리지 않는다
bstate="$(getent passwd "$OWNER" | cut -d: -f6)/.server-agent"; mkdir -p "$bstate"
bout=$(mktemp)
# -q 를 빼야 오류 줄이 남는다(-q 면 '어느 단계에서 실패' 요약만 나와 까닭을 알 수 없었다, 대표 12-23 15:19). 파일로 받으면 한 줄씩 찍힌다
if ! COMPOSE_PROGRESS=plain BUILDKIT_PROGRESS=plain docker compose build app > "$bout" 2>&1; then
  # 오류 줄(앞쪽에 찍힘) + 마지막 줄 + 그때 메모리
  btail=$({
    grep -iE 'error|failed|killed|sigkill|exit code|out of memory|heap|ENOSPC|ETIMEDOUT|ECONN' "$bout" | grep -v '^\s*$' | tail -n 20
    grep -v '^\s*$' "$bout" | tail -n 12
    awk '/^MemTotal|^MemAvailable/ { printf "%s %dMB  ", $1, $2 / 1024 } END { print "" }' /proc/meminfo
  } | cut -c1-300 | awk '!seen[$0]++' | tail -n 40)
  if grep -qiE 'no space left on device|ENOSPC' "$bout"; then bkind=disk
  elif grep -qiE 'exit code: 137|signal: killed|SIGKILL|\bKilled\b|out of memory|heap limit|ENOMEM|cannot allocate memory' "$bout"; then bkind=mem
  elif grep -qiE 'ETIMEDOUT|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ENOTFOUND|ENETUNREACH|socket hang up|TLS handshake timeout|i/o timeout|unexpected EOF|temporary failure in name resolution|failed to resolve source metadata|failed to do request|DeadlineExceeded|connection reset|429 Too Many|50[234] (Bad Gateway|Service Unavailable|Gateway Time)|fetch failed|network (error|timeout)' "$bout"; then bkind=net
  # 코드 문제는 오류 글이 분명할 때만(모르면 일시적인 것으로 보고 한 번 더 해 본다)
  elif grep -qE 'Type error|Failed to compile|Module not found|SyntaxError|Cannot find module|ReferenceError|TypeError:|npm (ERR!|error) (code E(RESOLVE|NOTARGET|INTEGRITY)|ERESOLVE)' "$bout"; then bkind=code
  else bkind=unknown; fi
  bprev=$(jq -r --arg v "${new:0:7}" 'if .ver == $v then .count else 0 end' "$bstate/build-fail.json" 2>/dev/null || echo 0)
  [[ "$bprev" =~ ^[0-9]+$ ]] || bprev=0
  printf '%s\n' "$btail" | jq -Rsc --arg v "${new:0:7}" --arg at "$(date -u +%FT%TZ)" --arg k "$bkind" --argjson n $((bprev + 1)) \
    '{ver:$v, at:$at, kind:$k, count:$n, tail:(split("\n") | map(select(length > 0)))}' > "$bstate/build-fail.json.tmp" && mv -f "$bstate/build-fail.json.tmp" "$bstate/build-fail.json"
  chown "$OWNER" "$bstate/build-fail.json" 2>/dev/null
  printf '%s\n' "$btail" | sed 's/^/  | /'
  rm -f "$bout"
  case "$bkind" in net) bwhy="인터넷 연결 문제";; mem) bwhy="메모리 부족";; disk) bwhy="저장 공간 부족";; code) bwhy="새 버전 코드 문제";; *) bwhy="까닭 모름";; esac
  log "새 버전 만들기 실패(${bwhy}): 이전 버전(${cur:0:7})을 그대로 씀"
  g reset -q --hard "$cur"
  exit 1
fi
rm -f "$bout" "$bstate/build-fail.json"
# 사무실 대기 서버가 주인이면(넘겨받은 뒤, 대표 2026-12-21) 새 버전만 받아 두고 앱은 켜지 않는다(돌아오기 때 켬)
if [ -f /etc/abs-not-owner ]; then log "사무실 대기 서버가 주인이라 앱은 켜지 않음(새 버전 ${new:0:7} 만 받아 둠)"; exit 0; fi
# Caddy 설정이 바뀌었으면 다시 읽힌다(파일 하나만 붙여 두어 바뀐 파일을 저절로 보지 못한다)
# 앱을 바꿔 끼우기 전에 한다(그래야 바꿔 끼우는 동안 새 설정의 안내 화면이 나온다, 대표 2026-11-20 '아직도 502').
# 새 설정을 먼저 시험해 보고 맞을 때만 바꾼다(틀리면 이전 설정으로 계속 돈다)
if [ "${DIRECT:-}" = 1 ] && ! g diff --quiet "$cur" "$new" -- deploy/Caddyfile.direct 2>/dev/null; then
  if docker compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    docker compose up -d --no-deps --force-recreate caddy >/dev/null
  else
    log "Caddy 새 설정이 맞지 않아 이전 설정을 그대로 씀(앱은 그대로 쓰면 됨)"
  fi
fi
docker compose up -d --remove-orphans db app jobs clamav
if [ "${DIRECT:-}" = 1 ]; then docker compose up -d caddy; elif grep -q '^TUNNEL_TOKEN=.\+' .env; then docker compose up -d tunnel; fi
# jobs.sh 는 시작할 때 한 번 읽히므로 다시 띄운다
docker compose restart jobs >/dev/null
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login || true)
  [ "$code" = 200 ] && break
  sleep 5
done
# 앱 설정 › 서버 화면 연결(agent.sh, '지금 새 버전 올리기')이 아직 없으면 등록한다.
# 주의: 이 파일은 도는 중에 위 git reset 으로 바뀐다. bash 는 바뀐 파일을 같은 위치부터 이어 읽으므로 reset 줄 위쪽은 글자 하나도 바꾸지 말 것.
# 자택에 가지 않아도 밤 업데이트 뒤 저절로 켜진다
if [ ! -f /etc/cron.d/auto-body-shop-agent ] && [ -f "$DEPLOY/minipc/agent.sh" ]; then
  home=$(getent passwd "$OWNER" | cut -d: -f6)
  printf 'SHELL=/bin/bash\n* * * * * root HOME=%s bash %s/minipc/agent.sh >/dev/null 2>&1\n' "$home" "$DEPLOY" > /etc/cron.d/auto-body-shop-agent
  chmod 644 /etc/cron.d/auto-body-shop-agent
  command -v jq >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq jq >/dev/null 2>&1 || true
  log "앱 설정 › 서버 연결을 켰습니다"
fi
# 보관 버전은 직전 3개까지(최근 것부터 남긴다. 지금 버전은 latest 로 따로 있다)
docker image ls auto-body-shop-app --format '{{.Tag}}' | grep '^v-' | grep -vx "v-${new:0:7}" | tail -n +4 | while read -r t; do
  docker image rm "auto-body-shop-app:$t" >/dev/null 2>&1
done
docker image prune -f >/dev/null
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
find "$dir" -name 'db-before-update-*.enc' -mtime +30 -delete
if [ "$code" = 200 ]; then
  log "새 버전 올림 ${cur:0:7} → ${new:0:7}"
elif [ "$cur" != "$new" ] && docker image inspect "auto-body-shop-app:v-${cur:0:7}" >/dev/null 2>&1; then
  # 새 버전이 열리지 않으면 보관해 둔 직전 버전으로 저절로 되돌린다(대표 2026-12-02). DB 는 그대로 둔다
  log "새 버전 ${new:0:7} 을 올렸지만 앱이 열리지 않음: 직전 버전(${cur:0:7})으로 저절로 되돌림"
  bash "$DEPLOY/minipc/rollback.sh" "${cur:0:7}" auto
  exit 1
else
  log "새 버전 ${new:0:7} 을 올렸지만 앱이 열리지 않음(docker compose logs app 확인). 되돌릴 백업: $dir/db-before-update-$stamp.sql.gz.enc"
  exit 1
fi
