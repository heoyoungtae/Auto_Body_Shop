-- 새 버전 뒤 옛 화면에서 저장을 눌러 난 오류는 고장이 아니므로 오류 기록에서 뺀다(대표 2026-12-02).
-- 이제부터는 화면이 새로 고쳐 해결하고 쌓지 않는다(_version-watch.tsx). 이미 쌓인 것만 지운다(오류 기록일 뿐, 업무 자료 아님)
DELETE FROM "error_log" WHERE "message" LIKE 'Server Action "%" was not found on the server%' OR "message" LIKE '%Failed to find Server Action%';
