#!/usr/bin/env bash
# 복구 연습(대표 2026-12-08 '점검·계획 2단계'): 가장 최근 DB 백업을 '따로 띄운 빈 데이터베이스'에 되살려 보고 결과를 한 줄 남긴다.
# 운영 DB 는 건드리지 않는다(이름이 다른 임시 컨테이너, 저장은 메모리, 끝나면 지움). agent.sh 가 30일마다 새벽 4시에 돌린다(손으로: sudo HOME=$HOME bash deploy/restore-check.sh).
# 결과: ~/restore-check.log 마지막 줄 "날짜 ok=1 파일 · 표 N개 · 수리 건 N · 고객 N · 걸린 시간" → 설정 › 서버 '복구 연습'
set -uo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
log() { echo "$(TZ=Asia/Seoul date '+%F %R') $*"; }
f=$(ls -1t "$HOME"/backups/db-*.sql.gz.enc 2>/dev/null | head -n 1)
[ -n "$f" ] || { log "ok=0 되살릴 백업 파일 없음(~/backups)"; exit 1; }
name=abs-restore-check
pw=$(openssl rand -hex 12)
t0=$(date +%s)
docker rm -f "$name" >/dev/null 2>&1
cleanup() { docker rm -f "$name" >/dev/null 2>&1; }
trap cleanup EXIT
docker run -d --name "$name" --network none --tmpfs /var/lib/postgresql/data:size=4g -e POSTGRES_PASSWORD="$pw" -e POSTGRES_USER=shop -e POSTGRES_DB=shop postgres:17 >/dev/null \
  || { log "ok=0 임시 데이터베이스를 띄우지 못함"; exit 1; }
for _ in $(seq 1 60); do docker exec "$name" pg_isready -U shop -d shop >/dev/null 2>&1 && break; sleep 2; done
if ! openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$f" | gunzip | docker exec -i "$name" psql -q -v ON_ERROR_STOP=1 -U shop -d shop >/dev/null 2>"$HOME/restore-check.err"; then
  log "ok=0 $(basename "$f") 되살리기 실패: $(tail -n 1 "$HOME/restore-check.err" | cut -c1-120)"
  exit 1
fi
q() { docker exec "$name" psql -tA -U shop -d shop -c "$1" 2>/dev/null | tr -d '[:space:]'; }
tables=$(q "select count(*) from information_schema.tables where table_schema='public'")
ros=$(q "select count(*) from repair_order")
custs=$(q "select count(*) from customer")
[ "${tables:-0}" -gt 0 ] 2>/dev/null || { log "ok=0 $(basename "$f") 되살렸지만 표가 없음"; exit 1; }
log "ok=1 $(basename "$f") · 표 ${tables}개 · 수리 건 ${ros:-?} · 고객 ${custs:-?} · $(( $(date +%s) - t0 ))초"
