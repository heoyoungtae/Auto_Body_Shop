-- 대표 2026-12-06 "진행하라": 요청 번호(요N)·작업항목 번호(②-1)·관제 작업 번호를 저장한다. 새 칸만 더하고 원래 값(메모 글 등)은 바꾸지 않는다
ALTER TABLE "ro_damage" ADD COLUMN "req_nos" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "estimate_line" ADD COLUMN "sub_no" integer;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "rsc_task_id" integer;--> statement-breakpoint
-- 지난 진단 줄: 메모 글 '테크베이 요청 N번'에서 요청 번호를 옮긴다(메모는 그대로)
UPDATE "ro_damage" SET "req_nos" = jsonb_build_array((substring("note" from '테크베이 요청 ([0-9]+)번'))::int) WHERE "note" ~ '테크베이 요청 [0-9]+번';--> statement-breakpoint
-- 지난 견적 줄: 처음 줄(앞 차수 없는 줄)은 수리 건·부위 번호마다 차수·줄 차례대로 1부터
WITH o AS (
  SELECT l."id", row_number() OVER (PARTITION BY e."repair_order_id", l."damage_id" ORDER BY e."rev", l."seq") AS n
  FROM "estimate_line" l JOIN "estimate" e ON e."id" = l."estimate_id"
  WHERE l."from_line_id" IS NULL
)
UPDATE "estimate_line" SET "sub_no" = o.n FROM o WHERE "estimate_line"."id" = o."id";--> statement-breakpoint
-- 새 차수로 베낀 줄은 처음 줄의 번호를 이어 받는다
UPDATE "estimate_line" c SET "sub_no" = r."sub_no" FROM "estimate_line" r WHERE c."from_line_id" = r."id" AND c."sub_no" IS NULL;
