-- 차체 탈거·장착 자동(대표 2026-12-22 "차체의 탈거, 장착은 사람이 누를 필요가 없다", '진행').
-- 1) 바꾸는 날 이미 사람이 누른 차체 칸 표시(누른 그대로 둠, 나머지는 자동)
ALTER TABLE "work_step" ADD COLUMN IF NOT EXISTS "body_manual" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE "work_step" s SET "body_manual" = true
FROM "work_order" wo
WHERE wo."id" = s."work_order_id"
  AND wo."mode" = 'parts'
  AND wo."status" IN ('planned', 'working')
  AND s."part" IN ('차체', '차량전체')
  AND s."process" IN ('detach', 'assemble')
  AND s."started_at" IS NOT NULL;
--> statement-breakpoint
-- 2) 파츠가 2개 이상인 차의 차체 탈거·장착 칸 = 자동(작업 시간·평가에서 뺌, 지난 기간 포함 — 대표 "이미 반영된 시간"). 관제만 칸은 그대로
UPDATE "work_step" s SET "stat" = 'follow'
FROM "work_order" wo
WHERE wo."id" = s."work_order_id"
  AND wo."mode" = 'parts'
  AND s."part" IN ('차체', '차량전체')
  AND s."process" IN ('detach', 'assemble')
  AND s."stat" IS NULL
  AND EXISTS (
    SELECT 1 FROM "work_step" x
    WHERE x."work_order_id" = wo."id" AND x."part" IS NOT NULL AND x."part" NOT IN ('차체', '차량전체') AND x."process" IN ('detach', 'assemble')
  );
--> statement-breakpoint
-- 3) 지난 '상품화 완료로 회사 처리' 칸(작업자 비움)을 회사 계정 직원으로(관제 회사 계정 아이디 = 그 직원의 관제 계정, 한 사람일 때만)
WITH c AS (
  SELECT u."id" FROM "app_user" u, "app_config" a
  WHERE a."key" = 'techbay-rsc' AND u."active" = true AND u."rsc_login" IS NOT NULL
    AND lower(trim(u."rsc_login")) = lower(trim(a."data"->>'username')) AND coalesce(trim(a."data"->>'username'), '') <> ''
)
UPDATE "work_step" s SET
  "ended_by" = (SELECT "id" FROM c),
  "started_by" = coalesce(s."started_by", (SELECT "id" FROM c)),
  "assignee" = coalesce(s."assignee", (SELECT "id" FROM c))
WHERE s."rsc_auto" = true
  AND s."ended_by" IS NULL
  AND s."note" LIKE '%상품화 완료로 회사 처리%'
  AND (SELECT count(*) FROM c) = 1;
