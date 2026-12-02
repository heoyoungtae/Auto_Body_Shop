#!/bin/sh
# 앱 시작(컨테이너 안). 앱은 관리자(root)가 아닌 node 사용자로 돈다(대표 2026-12-02 '파일 올리기 보안' F6):
# 혹시 앱이 뚫려도 컨테이너 안 시스템 파일을 바꾸지 못하게. 보관 폴더는 시작할 때 node 것으로 맞춘다(예전에 root 로 만든 파일 포함).
set -e
mkdir -p "${STORAGE_DIR:-/data/files}"
find "${STORAGE_DIR:-/data/files}" ! -user node -exec chown node:node {} + 2>/dev/null || true
RUN='node scripts/migrate.mjs && exec ./node_modules/.bin/next start'
if command -v setpriv >/dev/null 2>&1 && id node >/dev/null 2>&1; then
  exec env HOME=/home/node setpriv --reuid=node --regid=node --clear-groups -- sh -c "$RUN"
fi
# setpriv 가 없으면 예전처럼 root 로라도 띄운다(앱이 안 뜨는 것보다 낫다)
echo "start.sh: setpriv 없음 — root 로 실행" >&2
exec sh -c "$RUN"
