-- 관제에 없는 부품 칸을 앱만 칸으로(대표 2026-12-21 266소4055 '진행'). 부품 칸은 견적 승인 때 저절로 시작해서
-- 관제 읽기가 '시작 전 칸'만 앱만으로 돌리던 탓에 관제 짝도 앱만 표시도 없이 남았다(태블릿에서 누르면 막힘).
-- 관제 칸이 있는 파츠×작업 지시서의 도착 전 부품 칸 중 관제 짝이 없는 칸만. 기록은 그대로 두고 표시만 바꾼다.
UPDATE "work_step" s SET "rsc_local" = true
FROM "work_order" wo
WHERE wo."id" = s."work_order_id"
  AND wo."mode" = 'parts'
  AND s."process" = 'parts'
  AND s."part" IS NOT NULL
  AND s."rsc_task_id" IS NULL
  AND s."rsc_local" = false
  AND s."ended_at" IS NULL
  AND EXISTS (SELECT 1 FROM "work_step" x WHERE x."work_order_id" = wo."id" AND x."rsc_task_id" IS NOT NULL);
