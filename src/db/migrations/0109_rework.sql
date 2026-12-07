-- 대표 2026-12-07: 테크베이 재접수(보증 재작업). 수리 건에 보증 재작업 기록, 견적 줄에 받지 않는 원래 금액. 칸만 더한다
ALTER TABLE "repair_order" ADD COLUMN "rework" jsonb;--> statement-breakpoint
ALTER TABLE "estimate_line" ADD COLUMN "warranty_won" integer;
