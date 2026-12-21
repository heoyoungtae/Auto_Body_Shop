#!/usr/bin/env bash
# 서버 .env 에 값 넣기/바꾸기. 표준입력으로 KEY=VALUE 줄을 받는다(비밀값이 명령줄·로그에 남지 않게).
# 값이 빈 줄은 건너뛴다(서버에서 직접 넣은 값을 지우지 않음). 허용한 이름만 받는다.
# 사용: printf 'BACKUP_PAR_URL=%s\n' "$URL" | bash deploy/set-env.sh
set -euo pipefail
cd "$(dirname "$0")"
ALLOWED="BACKUP_PAR_URL INIT_OWNER_LOGIN INIT_OWNER_PASSWORD INIT_OWNER_NAME SITE_HOST APP_URL TUNNEL_TOKEN BACKUP_COPY_DIR DIRECT TRUST_CF_IP SERVER_LAN_CIDR COMPOSE_PROFILES CF_API_TOKEN CF_ZONE_ID SERVER_ON_SITE HOMEPAGE_HOST STANDBY_REPL_PASSWORD STANDBY_TUNNEL_TOKEN"
# 도난 대비(minipc/vault.sh)가 켜져 있으면 .env 는 암호화 저장 공간 안 파일을 가리키는 링크다. 링크를 파일로 덮어쓰지 않게 진짜 파일에 쓴다
ENVF=$(readlink -f .env)
touch "$ENVF" && chmod 600 "$ENVF"
changed=0
while IFS= read -r line || [ -n "$line" ]; do
  name="${line%%=*}"
  value="${line#*=}"
  [ -z "$value" ] && continue
  case " $ALLOWED " in *" $name "*) ;; *) echo "받지 않는 이름: $name" >&2; continue ;; esac
  if [ "$(grep -E "^$name=" "$ENVF" | head -1 | cut -d= -f2-)" != "$value" ]; then
    grep -vE "^$name=" "$ENVF" > "$ENVF.tmp" || true
    printf '%s=%s\n' "$name" "$value" >> "$ENVF.tmp"
    chmod 600 "$ENVF.tmp" && mv "$ENVF.tmp" "$ENVF"
    echo "$name 설정함"
    changed=1
  fi
done
[ "$changed" = 0 ] && echo "바뀐 값 없음"
exit 0
