#!/usr/bin/env bash
# '국내 직접 접속'일 때 5분마다 돈다(direct.sh on 이 /etc/cron.d 에 등록). 인터넷 회사가 공업사 주소(공인 IP)를 바꾸면
# 클라우드플레어 DNS 의 앱 주소를 새 주소로 고친다. 고정 IP 가 없어도 주소가 따라간다.
set -uo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
[ "${DIRECT:-}" = 1 ] || exit 0
# 사무실 대기 서버가 넘겨받은 뒤(대표 2026-12-21 2단계)에는 앱 주소를 집으로 되돌리지 않는다
[ -f /etc/abs-not-owner ] && exit 0
. ./minipc/cf.sh
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
# 마지막 확인 결과 한 줄(대표 2026-12-07: 서버 화면에 '마지막 확인 ○시 ○분 정상'). 기록(ddns.log)에는 바뀜·실패만 남기고,
# 여기는 5분마다 덮어쓴다. agent.sh 가 읽어 앱에 보낸다. "날짜 시각 ok|fail 내용"
last() { echo "$(TZ=Asia/Seoul date '+%F %R') $*" > ./.ddns-last 2>/dev/null || true; }
fail() { log "$*"; last "fail $*"; exit 1; }
ip=$(retry public_ip) || fail "공인 IP 확인 실패(인터넷?)"
[ -n "$ip" ] || fail "공인 IP 확인 실패(빈 값)"
ZONE_ID=$(retry cf_zone_id) || fail "클라우드플레어 연결 실패"
rec=$(cf_record)
[ -n "$rec" ] || fail "DNS 기록 없음: $SITE_HOST"
# 홈페이지 주소(homepage.sh, 회색 구름 A 기록)도 같은 주소로 따라가게 한다
for h in ${HOMEPAGE_HOST//,/ }; do
  hr=$(cf GET "/zones/$ZONE_ID/dns_records?name=$h" | jq -c '.result[0] // empty')
  [ -n "$hr" ] && [ "$(jq -r .type <<<"$hr")" = A ] && [ "$(jq -r .content <<<"$hr")" != "$ip" ] || continue
  cf PATCH "/zones/$ZONE_ID/dns_records/$(jq -r .id <<<"$hr")" "$(jq -nc --arg ip "$ip" '{content:$ip}')" >/dev/null \
    && log "홈페이지 주소 고침: $h → $ip" || log "홈페이지 DNS 고치기 실패: $h"
done
cur=$(jq -r .content <<<"$rec"); type=$(jq -r .type <<<"$rec")
[ "$type" = A ] && [ "$cur" = "$ip" ] && { last "ok 주소 그대로($ip)"; exit 0; }
[ "$type" = A ] || { log "DNS 기록이 A 가 아님($type): 직접 접속이 꺼진 것으로 보고 손대지 않음"; last "ok 직접 접속 아님(손대지 않음)"; exit 0; }
id=$(jq -r .id <<<"$rec")
if cf PATCH "/zones/$ZONE_ID/dns_records/$id" "$(jq -nc --arg ip "$ip" '{content:$ip}')" >/dev/null; then
  log "공업사 주소 바뀜: $cur → $ip (DNS 고침)"; last "ok 주소 바뀜·고침($cur → $ip)"
else
  fail "DNS 고치기 실패"
fi
