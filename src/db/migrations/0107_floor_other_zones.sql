-- 대표 2026-12-06: 관제에는 '출고 대기'·'자리 안 정해짐' 구역이 없고, '원진 판금 구역'·'모빌리티 판금 구역'은 다른 회사 구역 → 작업장에서 뺀다.
-- 지우지 않고 사용 중지(지난 공정·설비·5S 기록이 그 작업장을 가리킬 수 있음). 아직 시작 안 한 공정만 작업장을 비워 다시 자동으로 채우게 한다.
UPDATE "work_step" SET "workplace_id" = NULL WHERE "started_at" IS NULL AND "workplace_id" IN (SELECT "id" FROM "workplace" WHERE "name" IN ('출고 대기', '자리 안 정해짐', '원진 판금 구역', '모빌리티 판금 구역'));--> statement-breakpoint
UPDATE "workplace" SET "active" = false, "note" = trim(both ' ·' from "note" || ' · 관제에 없는 구역·다른 회사 구역이라 사용 중지(2026-12-06)') WHERE "name" IN ('출고 대기', '자리 안 정해짐', '원진 판금 구역', '모빌리티 판금 구역') AND "active" = true;--> statement-breakpoint
-- A구역 = 제이모터스 판금 구역(대표 2026-12-06)
UPDATE "workplace" SET "kind" = 'panel', "bays" = GREATEST("bays", 1) WHERE "name" = 'A구역';
