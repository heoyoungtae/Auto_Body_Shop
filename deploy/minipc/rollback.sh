#!/usr/bin/env bash
# 이전 버전으로 되돌리기(대표 2026-12-02 '업데이트 뒤 버그가 나면 고치는 동안 업무가 막힌다').
# update.sh 가 새 버전을 올릴 때마다 그때까지 돌던 앱 이미지를 auto-body-shop-app:v-<기록 번호 7자> 로 직전 3개까지 남겨 둔다.
# 이 스크립트는 그 이미지로 바꿔 끼운다. 새로 만들지 않으므로 1분 안에 끝난다.
# DB 는 그대로 둔다(그날 입력한 수리 건·견적이 남는다). 새 버전이 더한 칸·표는 이전 버전이 쓰지 않을 뿐이다.
#   DB 변경은 '칸 추가'만 하도록 tests/unit/migration-rollback.test.ts 가 막아 둔다.
# 사용(미니 PC 터미널):
#   sudo bash ~/auto-body-shop/deploy/minipc/rollback.sh            보관된 버전 보기
#   sudo bash ~/auto-body-shop/deploy/minipc/rollback.sh 1a2b3c4    그 버전으로 되돌리기
# 앱 설정 › 서버의 '이 버전으로 되돌리기'는 agent.sh 가 button 으로, 새 버전이 열리지 않을 때는 update.sh 가 auto 로 부른다.
# 결과 줄(update.log 에 남고 앱 업데이트 이력이 읽음):
#   "되돌림 <지금> → <되돌린 버전> 앱에서|저절로(...)|터미널"  /  "되돌리기 실패: ..." · "되돌리기 실패(저절로): ..."
set -uo pipefail
# 도는 중에 git reset 으로 이 파일도 바뀐다. 바뀐 파일의 엉뚱한 자리를 읽지 않게 전체를 main 으로 감싸 처음에 다 읽어 둔다
main() {
export LC_ALL=C.UTF-8 LANG=C.UTF-8
DEPLOY="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(dirname "$DEPLOY")"
OWNER="$(stat -c %U "$REPO")"
g() { sudo -u "$OWNER" git -C "$REPO" "$@"; }
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
[ "$(id -u)" -eq 0 ] || { echo "sudo 를 붙여 실행하세요: sudo bash $0 ${1:-}"; return 1; }
cd "$DEPLOY"
set -a; . ./.env; set +a
IMG=auto-body-shop-app
# agent.sh 의 상태 폴더(설치한 사용자 집 아래). 터미널에서 sudo 로 돌려도 같은 곳을 쓴다
AST="$(getent passwd "$OWNER" | cut -d: -f6)/.server-agent"
to="${1:-}"; how="${2:-terminal}"
word="터미널"; fail="되돌리기 실패"
case "$how" in button) word="앱에서" ;; auto) word="저절로(새 버전이 열리지 않음)"; fail="되돌리기 실패(저절로)" ;; esac

if [ -z "$to" ]; then
  echo "지금 버전: $(g rev-parse --short=7 HEAD)"
  echo "되돌릴 수 있는 버전(최근 것부터):"
  docker image ls "$IMG" --format '{{.Tag}} {{.CreatedSince}}' | grep '^v-' | while read -r t since; do
    s=${t#v-}
    echo "  $s  $(sudo -u "$OWNER" env TZ=Asia/Seoul git -C "$REPO" log -1 --format='%cd %s' --date=format-local:'%m-%d %H:%M' "$s" 2>/dev/null)"
  done
  return 0
fi
[[ "$to" =~ ^[0-9a-f]{7,40}$ ]] || { log "$fail: 버전 번호가 틀림($to)"; return 1; }
to7=${to:0:7}
docker image inspect "$IMG:v-$to7" >/dev/null 2>&1 || { log "$fail: $to7 버전이 서버에 보관돼 있지 않음"; return 1; }
full=$(g rev-parse --verify -q "$to7^{commit}") || { log "$fail: $to7 기록을 찾을 수 없음"; return 1; }
cur=$(g rev-parse HEAD); cur7=${cur:0:7}
[ "$cur7" = "$to7" ] && { log "$fail: 이미 $to7 버전으로 돌고 있음"; return 1; }
# 지금 버전도 남겨 둔다(고친 뒤가 아니어도 다시 앞으로 갈 수 있게)
docker image inspect "$IMG:latest" >/dev/null 2>&1 && docker image tag "$IMG:latest" "$IMG:v-$cur7"

# $1 = 이미지 번호(7자), $2 = 기록 번호(전체). 앱 이미지·스크립트·Caddy 설정을 그 버전으로 맞추고 다시 띄운다
swap() {
  local prev; prev=$(g rev-parse HEAD)
  docker image tag "$IMG:v-$1" "$IMG:latest" || return 1
  g reset -q --hard "$2" || return 1
  if [ "${DIRECT:-}" = 1 ] && ! g diff --quiet "$prev" "$2" -- deploy/Caddyfile.direct 2>/dev/null; then
    if docker compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
      docker compose up -d --no-deps --force-recreate caddy >/dev/null
    fi
  fi
  # 버전마다 칸(서비스)이 다를 수 있어 그 버전에 있는 것만 띄운다. 만들지 않는다(--no-build)
  local svcs; svcs=$(docker compose config --services 2>/dev/null | grep -xE 'db|app|jobs|clamav' | tr '\n' ' ')
  # shellcheck disable=SC2086
  docker compose up -d --no-build --remove-orphans ${svcs:-db app jobs} || return 1
  if [ "${DIRECT:-}" = 1 ]; then docker compose up -d caddy; elif grep -q '^TUNNEL_TOKEN=.\+' .env; then docker compose up -d tunnel; fi
  docker compose restart jobs >/dev/null 2>&1
  return 0
}
opens() {
  local code i
  for i in $(seq 1 36); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/login || true)
    [ "$code" = 200 ] && return 0
    sleep 5
  done
  return 1
}

if swap "$to7" "$full" && opens; then
  # 이전 버전으로 갔으면 떠나온 버전을 자동 올리기에서 건너뛴다(그 뒤로 고친 새 버전이 나오면 다시 올린다). 앞으로 갔으면 건너뛰기를 푼다
  mkdir -p "$AST"
  if g merge-base --is-ancestor "$full" "$cur" 2>/dev/null; then echo "$cur" > "$AST/skip"; else rm -f "$AST/skip"; fi
  rm -f "$AST/slow"
  log "되돌림 $cur7 → $to7 $word"
  return 0
fi
# 되돌린 버전도 열리지 않으면 원래 버전으로 다시 돌린다
swap "$cur7" "$cur" >/dev/null 2>&1; opens
rm -f "$AST/slow"
log "$fail: $to7 버전이 열리지 않아 원래 버전($cur7)으로 다시 돌림"
return 1
}
main "$@"; exit $?
