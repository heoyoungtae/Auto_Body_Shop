-- 대표 2026-12-07: 부품대기 출고 뒤 같은 수리 건으로 재입고. 칸만 더한다
ALTER TABLE "repair_order" ADD COLUMN "parts_out" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "work_step" ADD COLUMN "wait_parts" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ro_photo" ADD COLUMN "visit" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "portal_order" ADD COLUMN "repair_order_id" uuid;
