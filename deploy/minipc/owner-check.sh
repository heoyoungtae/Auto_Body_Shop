#!/usr/bin/env bash
# 켤 때 확인(대표 2026-12-22, systemd abs-owner-check 가 도커가 켜진 바로 뒤 부름. agent.sh 가 깜).
# 사무실 대기 서버가 앱을 맡고 있으면(/etc/abs-not-owner 또는 DNS 글 _abs-owner = office) 도커가 저절로 다시 켠 앱·관문·터널을 바로 멈춘다.
# 인터넷이 아직 안 되면 1분까지 기다려 본다. 그 뒤에는 1분마다 도는 agent.sh 가 같은 확인을 한다.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0
set -a; . ./.env; set +a
OWNER_HOME=$(getent passwd "$(stat -c %U "$(dirname "$(pwd)")")" | cut -d: -f6)
STATE="${OWNER_HOME:-$HOME}/.server-agent"
stop() { docker compose stop app jobs caddy tunnel >/dev/null 2>&1; echo "$(TZ=Asia/Seoul date '+%F %R') 켤 때 확인: 사무실 대기 서버가 주인이라 앱을 멈춤" >> "${OWNER_HOME:-$HOME}/standby.log"; }
[ -f /etc/abs-not-owner ] && { stop; exit 0; }
[ -n "${SITE_HOST:-}" ] && [ "$SITE_HOST" != localhost ] || exit 0
for _ in $(seq 1 12); do
  r=$(curl -fsS -m 5 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=_abs-owner.$SITE_HOST&type=TXT" 2>/dev/null) && break
  sleep 5
done
own=$(jq -r '[.Answer[]? | select(.type == 16) | .data][0] // ""' <<<"${r:-}" 2>/dev/null | tr -d '"')
case "$own" in office*)
  ots=$(awk '{print $2}' <<<"$own"); back=$(cat "$STATE/owner-back" 2>/dev/null)
  if [ -z "$back" ] || [[ "$ots" > "$back" ]]; then echo "$own" > /etc/abs-not-owner; stop; fi ;;
esac
exit 0
