-- 335부1065(WO-2612-0241) 공정 칸 견적 줄 바로잡기(대표 2026-12-25 '진행', 새 규칙 + 변경 견적 잇기 고침과 같은 결과로).
-- 관제 앞범퍼(요청 없음)는 '①-1 앞범퍼 탈부착' 줄만, 관제 가니시(요1 클래딩)에서는 그 줄을 뺀다.
-- 변경 견적(①-5 클래딩 부품) 잇기가 옛 견적으로 요청 줄을 찾아 앞범퍼에 만든 앱에만 부품 칸은 가니시로 옮긴다.
-- 칸·작업 기록(시작·끝·작업자)은 그대로.
UPDATE "work_step" SET "line_ids" = '["4461d248-ae7e-4d99-b84c-35934bbc4665"]'::jsonb
  WHERE "work_order_id" = '87cbf7b3-5a88-48ab-bbed-62273a417862' AND "part" = '앞범퍼' AND "rsc_task_id" IN (100191, 100192)
    AND "line_ids" @> '["4461d248-ae7e-4d99-b84c-35934bbc4665"]'::jsonb;
--> statement-breakpoint
UPDATE "work_step" SET "line_ids" = "line_ids" - '4461d248-ae7e-4d99-b84c-35934bbc4665'
  WHERE "work_order_id" = '87cbf7b3-5a88-48ab-bbed-62273a417862' AND "part" = '가니시' AND "rsc_task_id" IN (100193, 100194, 100195, 100196)
    AND "line_ids" @> '["4461d248-ae7e-4d99-b84c-35934bbc4665"]'::jsonb AND jsonb_array_length("line_ids") > 1;
--> statement-breakpoint
UPDATE "work_step" SET "part" = '가니시'
  WHERE "id" = 'fc8b34c7-f7dd-4143-84b2-fe5814b7646d' AND "work_order_id" = '87cbf7b3-5a88-48ab-bbed-62273a417862'
    AND "part" = '앞범퍼' AND "process" = 'parts' AND "rsc_task_id" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "work_step" x WHERE x."work_order_id" = '87cbf7b3-5a88-48ab-bbed-62273a417862' AND x."part" = '가니시' AND x."process" = 'parts' AND x."id" <> 'fc8b34c7-f7dd-4143-84b2-fe5814b7646d');
