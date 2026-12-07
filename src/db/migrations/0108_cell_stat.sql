-- 대표 2026-12-07: 작업 칸 통계·평가 구분. 칸·작업 기록은 그대로, 구분 칸만 더한다
ALTER TABLE "work_step" ADD COLUMN "stat" text;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "panels" integer;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "stat_fixed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- 차체 탈착·부착: 파츠 탈부착과 함께 하는 일 → 진행만(평가 뺌)
UPDATE "work_step" SET "stat" = 'follow' WHERE "part" IN ('차체', '차량전체') AND "process" IN ('detach', 'assemble');--> statement-breakpoint
-- 차체 샌딩·조색/도장: 여러 판을 한 번에 → 공통, 판 수 = 도장 작업항목 수(없으면 1)
UPDATE "work_step" s SET "stat" = 'common', "panels" = GREATEST(1, (SELECT count(*) FROM "estimate_line" l WHERE l."id"::text IN (SELECT jsonb_array_elements_text(s."line_ids")) AND l."category" IN ('paint', 'spot'))) WHERE s."part" IN ('차체', '차량전체') AND s."process" IN ('putty', 'paint');--> statement-breakpoint
-- 테크베이 차: 견적에 탈부착 작업항목이 없는데 관제가 붙인 파츠 탈착·부착 → 관제만
UPDATE "work_step" s SET "stat" = 'rsc_only' WHERE s."rsc_task_id" IS NOT NULL AND s."part" IS NOT NULL AND s."part" NOT IN ('차체', '차량전체') AND s."process" IN ('detach', 'assemble') AND NOT EXISTS (SELECT 1 FROM "estimate_line" l WHERE l."id"::text IN (SELECT jsonb_array_elements_text(s."line_ids")) AND l."category" = 'detach');
