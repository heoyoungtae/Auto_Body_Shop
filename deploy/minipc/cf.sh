# direct.sh·ddns.sh 가 함께 쓰는 클라우드플레어 DNS 도우미. .env 를 읽은 뒤 source 한다.
# CF_API_TOKEN: 클라우드플레어 'Edit zone DNS' API 토큰(설명서 9단계). SITE_HOST: app.jmotors.co.kr 같은 앱 주소.
CF_API="https://api.cloudflare.com/client/v4"
cf() { # cf METHOD PATH [JSON]
  local m="$1" p="$2" d="${3:-}"
  if [ -n "$d" ]; then
    curl -fsS -m 30 -X "$m" -H "Authorization: Bearer $CF_API_TOKEN" -H 'Content-Type: application/json' --data "$d" "$CF_API$p"
  else
    curl -fsS -m 30 -X "$m" -H "Authorization: Bearer $CF_API_TOKEN" "$CF_API$p"
  fi
}
# 앱 주소가 속한 영역(zone) id. .env 의 CF_ZONE_ID 가 있으면 그것, 없으면 토큰이 볼 수 있는 영역 중 주소 끝이 같은 것.
# 새 토큰 화면(Zone policy)으로 만든 토큰은 영역 목록 응답 모양이 달라 목록을 못 읽을 수 있어 이름으로도 찾아본다.
cf_zone_id() {
  [ -n "${CF_ZONE_ID:-}" ] && { echo "$CF_ZONE_ID"; return 0; }
  local h="$SITE_HOST" id
  while [[ "$h" == *.* ]]; do
    id=$(cf GET "/zones?name=$h" 2>/dev/null | jq -r '(.result // []) | if type=="array" then .[] else . end | objects | .id // empty' 2>/dev/null | head -1)
    [ -n "$id" ] && { echo "$id"; return 0; }
    h="${h#*.}"
  done
  cf GET "/zones?per_page=50" 2>/dev/null | jq -r --arg h "$SITE_HOST" '(.result // []) | if type=="array" then .[] else . end | objects | select(($h == .name) or ($h | endswith("." + .name))) | .id' 2>/dev/null | head -1
}
cf_record() { # 앱 주소의 DNS 기록(JSON 한 줄). 없으면 빈 줄
  cf GET "/zones/$ZONE_ID/dns_records?name=$SITE_HOST" | jq -c '.result[0] // empty'
}
public_ip() { # 이 PC 가 인터넷에 나갈 때 쓰는 공인 IPv4
  # 한 곳만 물으면 그곳이 잠깐 늦을 때 실패로 남아(2026-11-26~12-03 아침 몇 번) 여러 곳을 차례로 묻는다
  local u ip
  for u in https://1.1.1.1/cdn-cgi/trace https://1.0.0.1/cdn-cgi/trace https://api.ipify.org https://ipv4.icanhazip.com; do
    ip=$(curl -4 -fsS -m 8 "$u" 2>/dev/null | sed -n 's/^ip=//p; /^[0-9.]*$/p' | head -1)
    [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] && { echo "$ip"; return 0; }
  done
  return 1
}
# 잠깐 끊김(공유기 다시 켜짐 등)은 실패로 남기지 않게 20초 간격으로 3번까지 해 본다. retry 명령 [인자…]
retry() {
  local i out
  for i in 1 2 3; do
    out=$("$@") && [ -n "$out" ] && { echo "$out"; return 0; }
    [ "$i" -lt 3 ] && sleep 20
  done
  return 1
}
